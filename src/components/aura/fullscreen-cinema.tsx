import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Hls from "hls.js";
import {
  Clock,
  Heart,
  Image as ImageIcon,
  ListMusic,
  Minimize2,
  Palette,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Repeat1,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Smile,
  Sparkles,
  Trash2,
  Tv,
  Upload,
  X,
} from "lucide-react";
import { searchTracksApi } from "@/lib/api";
import { LYRIC_SOURCES } from "@/lib/eq-presets";
import { validateBgImageUrl } from "@/lib/form-security";
import {
  FULLSCREEN_FONTS,
  FULLSCREEN_PRESETS,
  computeActiveWordIndex,
  findKeywordEmoji,
  formatClockDisplay,
  resolveFullscreenFontStack,
  splitLineWords,
} from "@/lib/fullscreen-lyrics";
import { clearCustomFsBgImage, loadCustomFsBgImage, saveCustomFsBgImage } from "@/lib/local-library";
import { artwork, formatTime, onArtworkError } from "@/lib/media";
import {
  cycleRepeat,
  getLivePlaybackProgress,
  loadLyricsForCurrentTrack,
  next,
  playIndex,
  playTrack,
  prev,
  resolveTrackBackgroundVideo,
  seek,
  shuffleUpcomingQueue,
  togglePlay,
  toggleShuffle,
} from "@/lib/playback";
import { useCurrentTrack, usePlayer } from "@/lib/player";
import { CUSTOM_FS_BG_IDB_KEY, usePrefs } from "@/lib/prefs";
import { preloadApi } from "@/lib/youtube";
import type {
  FullscreenBgMode,
  FullscreenFontId,
  FullscreenPresetId,
  LyricsPayload,
  Track,
} from "@/lib/types";

type FullscreenCinemaProps = {
  onExitFullscreen: () => void;
};

type MenuPanel = "style" | "search" | null;

type BgYTPlayer = {
  loadVideoById: (opts: { videoId: string; startSeconds?: number }) => void;
  cueVideoById: (opts: { videoId: string; startSeconds?: number }) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  getCurrentTime?: () => number;
  getPlayerState?: () => number;
  setPlaybackRate?: (rate: number) => void;
  mute: () => void;
  destroy?: () => void;
};

function compressFsBgPhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const max = 1600;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        URL.revokeObjectURL(url);
        reject(new Error("canvas"));
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL("image/jpeg", 0.8);
      URL.revokeObjectURL(url);
      if (data.length > 1_400_000) {
        reject(new Error("size"));
        return;
      }
      resolve(data);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("img"));
    };
    img.src = url;
  });
}

function isHlsVideoUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return /\.m3u8(\?|$)|\/manifest\/|\/hls\//i.test(url);
}

type CinemaBackgroundStageProps = {
  track: Track;
  playing: boolean;
  fsPreset: FullscreenPresetId;
  fsShowVideoBg: boolean;
  fsBgMode: FullscreenBgMode;
  fsCustomImageUrl: string | null;
  fsCustomFallbackOnly: boolean;
};

const CinemaBackgroundStage = memo(function CinemaBackgroundStage({
  track,
  playing,
  fsPreset,
  fsShowVideoBg,
  fsBgMode,
  fsCustomImageUrl,
  fsCustomFallbackOnly,
}: CinemaBackgroundStageProps) {
  const showPureBlack = fsPreset === "kinetic_pure";
  const [hydratedCustomPhoto, setHydratedCustomPhoto] = useState<string | null>(() =>
    fsCustomImageUrl && fsCustomImageUrl !== CUSTOM_FS_BG_IDB_KEY ? fsCustomImageUrl : null,
  );

  useEffect(() => {
    if (!fsCustomImageUrl) {
      setHydratedCustomPhoto(null);
      return;
    }
    if (fsCustomImageUrl !== CUSTOM_FS_BG_IDB_KEY) {
      setHydratedCustomPhoto(fsCustomImageUrl);
      return;
    }
    let cancelled = false;
    void loadCustomFsBgImage().then((data) => {
      if (!cancelled) setHydratedCustomPhoto(data);
    });
    return () => {
      cancelled = true;
    };
  }, [fsCustomImageUrl]);

  const hasCustomPhoto = fsBgMode === "custom" && Boolean(hydratedCustomPhoto);
  const customOverridesVideo = hasCustomPhoto && !fsCustomFallbackOnly;
  const wantVideo =
    !showPureBlack &&
    !customOverridesVideo &&
    fsBgMode !== "cover" &&
    (fsBgMode === "auto" || (fsBgMode === "custom" && fsCustomFallbackOnly) || fsShowVideoBg);

  const [resolvedVideo, setResolvedVideo] = useState<{ videoId: string | null; streamUrl: string | null }>({
    videoId: null,
    streamUrl: null,
  });
  const [directStreamFailed, setDirectStreamFailed] = useState(false);
  const [videoReady, setVideoReady] = useState(false);

  const speed = usePrefs((s) => s.speed);
  const htmlVideoRef = useRef<HTMLVideoElement>(null);
  const hlsInstanceRef = useRef<Hls | null>(null);
  const ytContainerRef = useRef<HTMLDivElement>(null);
  const ytPlayerRef = useRef<BgYTPlayer | null>(null);
  const ytLoadedVideoIdRef = useRef<string | null>(null);
  const ytSettleTimerRef = useRef<number>(0);
  const ytFallbackTriedRef = useRef<Set<string>>(new Set());
  const playingRef = useRef(playing);
  const activeModeRef = useRef<"none" | "mp4" | "yt">("none");
  const lastDriftSeekAtRef = useRef<number>(0);

  const trackRef = useRef(track);
  trackRef.current = track;
  playingRef.current = playing;

  // Resolve Official Music Video (never lyric/topic) once per track.id so metadata updates never cut the video
  useEffect(() => {
    setDirectStreamFailed(false);
    setVideoReady(false);
    if (!wantVideo) {
      setResolvedVideo({ videoId: null, streamUrl: null });
      return;
    }

    const controller = new AbortController();
    void resolveTrackBackgroundVideo(trackRef.current, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setResolvedVideo((prev) =>
            prev.videoId === res.videoId && prev.streamUrl === res.streamUrl ? prev : res,
          );
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setResolvedVideo({ videoId: null, streamUrl: null });
        }
      });

    return () => {
      controller.abort();
    };
  }, [track.id, wantVideo]);

  const useDirectHtmlVideo = wantVideo && Boolean(resolvedVideo.streamUrl) && !directStreamFailed;
  const useYtFallback = wantVideo && !useDirectHtmlVideo && Boolean(resolvedVideo.videoId);
  activeModeRef.current = useDirectHtmlVideo ? "mp4" : useYtFallback ? "yt" : "none";

  // Attach MP4 or HLS stream to the custom HTML5 <video> player
  useEffect(() => {
    if (hlsInstanceRef.current) {
      hlsInstanceRef.current.destroy();
      hlsInstanceRef.current = null;
    }
    const vid = htmlVideoRef.current;
    const streamUrl = resolvedVideo.streamUrl;
    if (!vid || !useDirectHtmlVideo || !streamUrl) return;

    if (isHlsVideoUrl(streamUrl)) {
      if (vid.canPlayType("application/vnd.apple.mpegurl")) {
        vid.src = streamUrl;
      } else if (Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          maxBufferLength: 24,
        });
        hlsInstanceRef.current = hls;
        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (data.fatal) {
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
              try {
                hls.startLoad();
                return;
              } catch {
                /* fall through */
              }
            } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
              try {
                hls.recoverMediaError();
                return;
              } catch {
                /* fall through */
              }
            }
            setVideoReady(false);
            setDirectStreamFailed(true);
            hls.destroy();
            if (hlsInstanceRef.current === hls) hlsInstanceRef.current = null;
          }
        });
        hls.loadSource(streamUrl);
        hls.attachMedia(vid);
      } else {
        setDirectStreamFailed(true);
      }
    } else {
      vid.src = streamUrl;
    }

    return () => {
      if (hlsInstanceRef.current) {
        hlsInstanceRef.current.destroy();
        hlsInstanceRef.current = null;
      }
    };
  }, [useDirectHtmlVideo, resolvedVideo.streamUrl]);

  // Sync play / pause & playback speed smoothly on native HTML5 <video>
  useEffect(() => {
    const vid = htmlVideoRef.current;
    if (!vid || !useDirectHtmlVideo) return;
    try {
      vid.playbackRate = speed;
    } catch {
      /* ignore unsupported rate */
    }
    if (playing) {
      void vid.play().catch(() => undefined);
    } else {
      vid.pause();
    }
  }, [playing, speed, useDirectHtmlVideo, resolvedVideo.streamUrl]);

  // Mount & reuse a single non-interactive YT.Player fallback when direct MP4 stream isn't used
  useEffect(() => {
    if (!useYtFallback || !resolvedVideo.videoId) {
      if (ytPlayerRef.current) {
        if (!ytContainerRef.current) {
          try {
            ytPlayerRef.current.destroy?.();
          } catch {
            /* ignore */
          }
          ytPlayerRef.current = null;
          ytLoadedVideoIdRef.current = null;
        } else {
          try {
            ytPlayerRef.current.pauseVideo();
          } catch {
            /* ignore */
          }
        }
      }
      return;
    }

    const targetVideoId = resolvedVideo.videoId;
    let cancelled = false;

    void preloadApi()
      .then(() => {
        if (cancelled || !ytContainerRef.current || !window.YT?.Player) return;
        const startSeconds = Math.max(0, Math.floor(getLivePlaybackProgress()));

        if (ytPlayerRef.current && ytContainerRef.current.querySelector("iframe")) {
          if (ytLoadedVideoIdRef.current !== targetVideoId) {
            ytLoadedVideoIdRef.current = targetVideoId;
            setVideoReady(false);
            if (playingRef.current) {
              ytPlayerRef.current.loadVideoById({ videoId: targetVideoId, startSeconds });
            } else {
              ytPlayerRef.current.cueVideoById({ videoId: targetVideoId, startSeconds });
            }
          }
          return;
        }
        ytPlayerRef.current = null;
        ytLoadedVideoIdRef.current = null;

        const mountEl = document.createElement("div");
        mountEl.className = "fs-video-yt-node";
        ytContainerRef.current.replaceChildren(mountEl);

        const ytOptions = {
          host: "https://www.youtube.com",
          width: "100%",
          height: "100%",
          videoId: targetVideoId,
          playerVars: {
            autoplay: playingRef.current ? 1 : 0,
            mute: 1,
            controls: 0,
            disablekb: 1,
            enablejsapi: 1,
            fs: 0,
            cc_load_policy: 0,
            cc_lang_pref: "xx",
            hl: "es",
            modestbranding: 1,
            rel: 0,
            playsinline: 1,
            iv_load_policy: 3,
            start: startSeconds,
            ...(window.location.origin.startsWith("http") ? { origin: window.location.origin } : {}),
          },
          events: {
            onReady: (event: { target: BgYTPlayer }) => {
              if (cancelled) {
                try {
                  event.target.destroy?.();
                } catch {
                  /* ignore */
                }
                return;
              }
              ytPlayerRef.current = event.target;
              ytLoadedVideoIdRef.current = targetVideoId;
              try {
                event.target.mute();
                if (playingRef.current) {
                  event.target.playVideo();
                } else {
                  event.target.pauseVideo();
                }
              } catch {
                /* ignore */
              }
              const iframe = ytContainerRef.current?.querySelector("iframe");
              if (iframe) {
                iframe.setAttribute("tabindex", "-1");
                iframe.setAttribute("aria-hidden", "true");
                iframe.setAttribute("allow", "autoplay; encrypted-media");
                iframe.style.pointerEvents = "none";
                iframe.referrerPolicy = "strict-origin-when-cross-origin";
              }
              // Kick-start retry in case autoplay was briefly ignored during iframe hydration
              window.setTimeout(() => {
                if (cancelled || !ytPlayerRef.current || !playingRef.current) return;
                try {
                  const st = ytPlayerRef.current.getPlayerState?.();
                  if (st !== 1 && st !== 3) {
                    ytPlayerRef.current.mute();
                    ytPlayerRef.current.playVideo();
                  }
                } catch {
                  /* ignore */
                }
              }, 600);
            },
            onStateChange: (event: { data: number }) => {
              if (cancelled) return;
              if (event.data === 1) {
                if (ytSettleTimerRef.current) window.clearTimeout(ytSettleTimerRef.current);
                ytSettleTimerRef.current = window.setTimeout(() => {
                  ytSettleTimerRef.current = 0;
                  if (!cancelled && ytLoadedVideoIdRef.current === targetVideoId) {
                    setVideoReady(true);
                  }
                }, 120);
              } else if (event.data === 2 && ytPlayerRef.current && playingRef.current) {
                // Unexpected pause while audio is playing -> resume immediately so clip never freezes
                try {
                  ytPlayerRef.current.mute();
                  ytPlayerRef.current.playVideo();
                } catch {
                  /* ignore */
                }
              } else if (event.data === 0 && ytPlayerRef.current && playingRef.current) {
                try {
                  ytPlayerRef.current.seekTo(0, true);
                  ytPlayerRef.current.playVideo();
                } catch {
                  /* ignore */
                }
              }
            },
            onError: () => {
              if (ytSettleTimerRef.current) {
                window.clearTimeout(ytSettleTimerRef.current);
                ytSettleTimerRef.current = 0;
              }
              if (cancelled) return;
              if (
                targetVideoId !== track.id &&
                /^[A-Za-z0-9_-]{10,12}$/.test(track.id) &&
                !ytFallbackTriedRef.current.has(track.id)
              ) {
                ytFallbackTriedRef.current.add(track.id);
                setResolvedVideo({ videoId: track.id, streamUrl: null });
                return;
              }
              setVideoReady(false);
            },
          },
        };
        new window.YT.Player(mountEl, ytOptions as ConstructorParameters<typeof window.YT.Player>[1]);
      })
      .catch(() => {
        if (!cancelled) setVideoReady(false);
      });

    return () => {
      cancelled = true;
      if (ytSettleTimerRef.current) {
        window.clearTimeout(ytSettleTimerRef.current);
        ytSettleTimerRef.current = 0;
      }
    };
  }, [useYtFallback, resolvedVideo.videoId, track.id]);

  // Destroy YT fallback cleanly on unmount
  useEffect(() => {
    return () => {
      if (ytSettleTimerRef.current) {
        window.clearTimeout(ytSettleTimerRef.current);
        ytSettleTimerRef.current = 0;
      }
      try {
        ytPlayerRef.current?.destroy?.();
      } catch {
        /* ignore */
      }
      ytPlayerRef.current = null;
      ytLoadedVideoIdRef.current = null;
    };
  }, []);

  // Sync YT fallback play/pause immediately without reloading iframe
  useEffect(() => {
    if (!useYtFallback || !ytPlayerRef.current) return;
    try {
      ytPlayerRef.current.mute();
      if (playing) {
        ytPlayerRef.current.playVideo();
      } else {
        ytPlayerRef.current.pauseVideo();
      }
    } catch {
      /* ignore */
    }
  }, [playing, useYtFallback]);

  // Imperatively sync explicit user seeks (> 2.2s jump) without triggering React re-renders
  useEffect(() => {
    const unsub = usePlayer.subscribe((state, prevState) => {
      if (!wantVideo) return;
      if (state.index !== prevState.index) return;
      const jump = Math.abs(state.progress - prevState.progress);
      if (jump < 2.2) return;

      lastDriftSeekAtRef.current = Date.now();
      if (activeModeRef.current === "mp4" && htmlVideoRef.current) {
        const vid = htmlVideoRef.current;
        const maxDur = Number.isFinite(vid.duration) && vid.duration > 2 ? vid.duration - 0.5 : state.progress;
        try {
          vid.currentTime = Math.max(0, Math.min(state.progress, maxDur));
        } catch {
          /* ignore */
        }
      } else if (activeModeRef.current === "yt" && ytPlayerRef.current) {
        try {
          ytPlayerRef.current.seekTo(Math.max(0, Math.floor(state.progress)), true);
        } catch {
          /* ignore */
        }
      }
    });
    return unsub;
  }, [wantVideo]);

  // Active watchdog keeping music video playing & locked to live audio clock (never freezes/cuts out)
  useEffect(() => {
    if (!wantVideo || !playing) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      const audioPos = getLivePlaybackProgress();
      if (!Number.isFinite(audioPos) || audioPos < 0) return;

      if (activeModeRef.current === "mp4" && htmlVideoRef.current) {
        const vid = htmlVideoRef.current;
        if (vid.paused && playingRef.current) {
          void vid.play().catch(() => undefined);
        }
        try {
          if (Math.abs(vid.playbackRate - speed) > 0.01) vid.playbackRate = speed;
        } catch {
          /* ignore */
        }
        if (Number.isFinite(vid.duration) && vid.duration > 4 && audioPos < vid.duration - 1.5) {
          const drift = Math.abs(vid.currentTime - audioPos);
          if (drift > 0.75 && now - lastDriftSeekAtRef.current >= 3200) {
            lastDriftSeekAtRef.current = now;
            try {
              vid.currentTime = Math.max(0, Math.min(audioPos, vid.duration - 0.5));
            } catch {
              /* ignore */
            }
          }
        }
      } else if (activeModeRef.current === "yt" && ytPlayerRef.current) {
        try {
          const ytState = ytPlayerRef.current.getPlayerState?.();
          if (playingRef.current && (ytState === -1 || ytState === 2 || ytState === 5)) {
            ytPlayerRef.current.mute();
            ytPlayerRef.current.playVideo();
          }
          ytPlayerRef.current.setPlaybackRate?.(speed);
          const ytCur = ytPlayerRef.current.getCurrentTime?.();
          if (typeof ytCur === "number" && Number.isFinite(ytCur) && ytState === 1) {
            const drift = Math.abs(ytCur - audioPos);
            if (drift > 1.8 && now - lastDriftSeekAtRef.current >= 5000) {
              lastDriftSeekAtRef.current = now;
              ytPlayerRef.current.seekTo(Math.max(0, audioPos), true);
            }
          }
        } catch {
          /* ignore */
        }
      }
    }, 1200);
    return () => window.clearInterval(timer);
  }, [wantVideo, playing, speed]);

  if (showPureBlack) {
    return <div className="fs-pure-frame" aria-hidden="true" />;
  }

  const videoVisibleClass = videoReady ? (playing ? "is-ready" : "is-ready is-paused") : "";

  const isVideoShowing = Boolean(videoVisibleClass);
  const showCustomBackdrop = !isVideoShowing && hasCustomPhoto && Boolean(hydratedCustomPhoto);

  return (
    <div className="fs-bg-layer" aria-hidden="true">
      {showCustomBackdrop && hydratedCustomPhoto ? (
        <img
          src={hydratedCustomPhoto}
          alt=""
          decoding="async"
          referrerPolicy="no-referrer"
          className="fs-bg-custom-img"
        />
      ) : (
        <div className={`fs-bg-cover-stage ${isVideoShowing ? "is-dimmed-behind-video" : ""}`}>
          <img
            src={artwork(track)}
            alt=""
            decoding="async"
            referrerPolicy="no-referrer"
            onError={onArtworkError}
            className="fs-bg-cover-ambient"
          />
          <img
            src={artwork(track)}
            alt=""
            decoding="async"
            referrerPolicy="no-referrer"
            onError={onArtworkError}
            className="fs-bg-cover-showcase"
          />
        </div>
      )}

      {fsPreset === "kinetic_chill" ? <div className="fs-chill-mist" /> : null}
      {fsPreset === "constellation" ? <div className="fs-constellation-aura" /> : null}

      {useDirectHtmlVideo && resolvedVideo.streamUrl ? (
        <div className={`fs-video-wrap ${videoVisibleClass}`}>
          <video
            ref={htmlVideoRef}
            key={resolvedVideo.streamUrl}
            muted
            playsInline
            loop
            autoPlay={playing}
            preload="auto"
            disablePictureInPicture
            controls={false}
            tabIndex={-1}
            className="fs-video-media"
            onLoadedMetadata={(e) => {
              const vid = e.currentTarget;
              const cur = getLivePlaybackProgress();
              if (cur > 1 && Number.isFinite(vid.duration) && vid.duration > 4) {
                try {
                  vid.currentTime = Math.min(cur, vid.duration - 1);
                } catch {
                  /* ignore */
                }
              }
              if (playingRef.current) {
                void vid.play().catch(() => undefined);
              }
              setVideoReady(true);
            }}
            onCanPlay={() => setVideoReady(true)}
            onEnded={(e) => {
              const vid = e.currentTarget;
              if (playingRef.current) {
                try {
                  vid.currentTime = 0;
                  void vid.play().catch(() => undefined);
                } catch {
                  /* ignore */
                }
              }
            }}
            onStalled={(e) => {
              const vid = e.currentTarget;
              if (playingRef.current && vid.paused) {
                void vid.play().catch(() => undefined);
              }
            }}
            onError={() => {
              setVideoReady(false);
              setDirectStreamFailed(true);
            }}
          />
        </div>
      ) : null}

      {useYtFallback ? (
        <div className={`fs-video-wrap ${videoVisibleClass}`}>
          <div ref={ytContainerRef} className="fs-video-iframe-shell" />
        </div>
      ) : null}

      <div
        className={`fs-bg-scrim ${
          isVideoShowing ? "is-video-active" : showCustomBackdrop ? "is-custom-active" : ""
        }`}
      />
    </div>
  );
});

const CinemaClock = memo(function CinemaClock({
  fsShowClock,
  fsPreset,
}: {
  fsShowClock: boolean;
  fsPreset: FullscreenPresetId;
}) {
  const [clock, setClock] = useState(() => formatClockDisplay(new Date()));

  useEffect(() => {
    if (!fsShowClock) return;
    setClock(formatClockDisplay(new Date()));
    const timer = window.setInterval(() => {
      setClock(formatClockDisplay(new Date()));
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [fsShowClock]);

  if (!fsShowClock) return null;

  return (
    <header
      className={`fs-clock-zone ${fsPreset === "cinema_video" ? "is-cinema" : "is-compact"}`}
      aria-label="Reloj"
    >
      {fsPreset === "cinema_video" ? (
        <>
          <span className="fs-clock-date">{clock.dateLabel}</span>
          <time className="fs-clock-time">{clock.time}</time>
        </>
      ) : (
        <time className="fs-clock-compact">{clock.time}</time>
      )}
    </header>
  );
});

type CinemaQueuePanelProps = {
  queue: Track[];
  index: number;
  visible: boolean;
  onHide: () => void;
};

const CinemaQueuePanel = memo(function CinemaQueuePanel({
  queue,
  index,
  visible,
  onHide,
}: CinemaQueuePanelProps) {
  return (
    <aside
      className={`fs-queue-card ${visible ? "is-shown" : "is-dimmed"}`}
      aria-label="Cola de reproducción"
    >
      <div className="fs-queue-head">
        <div className="min-w-0">
          <strong className="block text-xs font-semibold text-white/95 truncate">A continuación</strong>
          <span className="block text-[11px] text-white/55">{queue.length} canciones</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="fs-mini-btn"
            title="Mezclar cola"
            aria-label="Mezclar cola"
            onClick={shuffleUpcomingQueue}
          >
            <Shuffle className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className="fs-mini-btn"
            title="Ocultar cola"
            aria-label="Ocultar cola"
            onClick={onHide}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="fs-queue-list">
        {queue.map((item, idx) => {
          const active = idx === index;
          return (
            <button
              key={`${item.id}-${idx}`}
              type="button"
              className={`fs-queue-row ${active ? "is-active" : ""}`}
              onClick={() => void playIndex(idx)}
            >
              <img
                src={artwork(item)}
                alt={`Portada de ${item.title}`}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={onArtworkError}
                className="w-9 h-9 rounded-md object-cover shrink-0"
              />
              <div className="min-w-0 flex-1 text-left">
                <span className="block text-xs font-semibold text-white truncate">{item.title}</span>
                <span className="block text-[11px] text-white/60 truncate">{item.artist}</span>
              </div>
            </button>
          );
        })}
      </div>
    </aside>
  );
});

type CinemaLyricsStageProps = {
  trackTitle: string;
  trackArtist: string;
  trackId: string;
  playing: boolean;
  lyricsData: LyricsPayload | null;
  lyricsLoading: boolean;
  fsPreset: FullscreenPresetId;
  fsShowEmojis: boolean;
  fsShowQueue: boolean;
  totalOffsetMs: number;
  wordOffsetMs: number;
  onStageClick: () => void;
};

// Slight lead compensation for Web Audio decode buffer + frame paint latency
const VISUAL_LATENCY_LEAD_MS = 0;

function computeLyricIndices(
  synced: LyricsPayload["synced"],
  progressSec: number,
  totalOffsetMs: number,
  wordOffsetMs: number,
): { lineIdx: number; wordIdx: number } {
  if (synced.length === 0) return { lineIdx: -1, wordIdx: -1 };
  const effectiveMs = progressSec * 1000 + totalOffsetMs + VISUAL_LATENCY_LEAD_MS;

  let lineIdx = -1;
  for (let i = 0; i < synced.length; i += 1) {
    if ((synced[i]?.timeMs ?? 0) <= effectiveMs) {
      lineIdx = i;
    } else {
      break;
    }
  }

  if (lineIdx < 0) return { lineIdx: -1, wordIdx: -1 };
  const activeLine = synced[lineIdx];
  const nextLine = lineIdx + 1 < synced.length ? synced[lineIdx + 1] ?? null : null;
  if (!activeLine) return { lineIdx: -1, wordIdx: -1 };

  const words = activeLine.words?.length ? activeLine.words.map((w) => w.text) : splitLineWords(activeLine.text);
  const wordIdx =
    words.length > 0
      ? computeActiveWordIndex(
          words,
          effectiveMs + wordOffsetMs,
          activeLine.timeMs,
          nextLine ? nextLine.timeMs : null,
          activeLine.words,
          activeLine.endTimeMs,
        )
      : -1;

  return { lineIdx, wordIdx };
}

const CinemaLyricsStage = memo(function CinemaLyricsStage({
  trackTitle,
  trackArtist,
  trackId,
  playing,
  lyricsData,
  lyricsLoading,
  fsPreset,
  fsShowEmojis,
  fsShowQueue,
  totalOffsetMs,
  wordOffsetMs,
  onStageClick,
}: CinemaLyricsStageProps) {
  const progress = usePlayer((s) => s.progress);
  const synced = useMemo(() => lyricsData?.synced ?? [], [lyricsData]);

  const [cursor, setCursor] = useState<{ lineIdx: number; wordIdx: number }>(() =>
    computeLyricIndices(synced, getLivePlaybackProgress(), totalOffsetMs, wordOffsetMs),
  );

  // Sync immediately when track, lyrics, offset, or manual seek changes
  useEffect(() => {
    const nextCursor = computeLyricIndices(synced, getLivePlaybackProgress(), totalOffsetMs, wordOffsetMs);
    setCursor((prevCursor) =>
      prevCursor.lineIdx === nextCursor.lineIdx && prevCursor.wordIdx === nextCursor.wordIdx
        ? prevCursor
        : nextCursor,
    );
  }, [synced, progress, trackId, totalOffsetMs, wordOffsetMs]);

  // Sub-frame rAF clock sampler that ONLY triggers a React render when active line or word flips
  useEffect(() => {
    if (!playing || synced.length === 0) return;
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      let rafId = 0;
      const tick = () => {
        const nextCursor = computeLyricIndices(synced, getLivePlaybackProgress(), totalOffsetMs, wordOffsetMs);
        setCursor((prevCursor) => {
          if (prevCursor.lineIdx === nextCursor.lineIdx && prevCursor.wordIdx === nextCursor.wordIdx) {
            return prevCursor;
          }
          return nextCursor;
        });
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
      return () => window.cancelAnimationFrame(rafId);
    }

    const timer = window.setInterval(() => {
      const nextCursor = computeLyricIndices(synced, getLivePlaybackProgress(), totalOffsetMs, wordOffsetMs);
      setCursor((prevCursor) => {
        if (prevCursor.lineIdx === nextCursor.lineIdx && prevCursor.wordIdx === nextCursor.wordIdx) {
          return prevCursor;
        }
        return nextCursor;
      });
    }, 50);
    return () => window.clearInterval(timer);
  }, [playing, synced, totalOffsetMs, wordOffsetMs]);

  const activeLineIdx = cursor.lineIdx;
  const activeWordIdx = cursor.wordIdx;

  const prevLine = activeLineIdx > 0 ? synced[activeLineIdx - 1] ?? null : null;
  const activeLine = activeLineIdx >= 0 ? synced[activeLineIdx] ?? null : synced[0] ?? null;
  const nextLine =
    activeLineIdx >= 0 && activeLineIdx + 1 < synced.length
      ? synced[activeLineIdx + 1] ?? null
      : activeLineIdx === -1 && synced.length > 1
        ? synced[1] ?? null
        : null;

  const activeWords = useMemo(
    () =>
      activeLine
        ? activeLine.words?.length
          ? activeLine.words.map((w) => w.text)
          : splitLineWords(activeLine.text)
        : [],
    [activeLine],
  );

  const cinemaLineEmojis = useMemo(() => {
    if (!fsShowEmojis || !activeLine) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const word of splitLineWords(activeLine.text)) {
      const em = findKeywordEmoji(word);
      if (em && !seen.has(em)) {
        seen.add(em);
        out.push(em);
        if (out.length >= 2) break;
      }
    }
    return out;
  }, [fsShowEmojis, activeLine]);

  return (
    <main
      className={`fs-lyrics-center ${fsShowQueue ? "with-queue" : ""}`}
      onClick={onStageClick}
    >
      {lyricsLoading ? (
        <p className="text-sm sm:text-base text-white/65 tracking-wide">Buscando letra sincronizada…</p>
      ) : synced.length > 0 && activeLine ? (
        fsPreset === "cinema_video" ? (
          <div className="fs-cinema-lines">
            {prevLine ? (
              <button
                type="button"
                className="fs-cinema-line is-prev"
                onClick={() => seek(prevLine.timeMs / 1000)}
              >
                {prevLine.text}
              </button>
            ) : null}

            <button
              type="button"
              key={`active-${activeLineIdx}-${activeLine.timeMs}`}
              className="fs-cinema-line is-active"
              onClick={() => seek(activeLine.timeMs / 1000)}
            >
              {cinemaLineEmojis.length > 0 ? (
                <span className="inline-flex items-center gap-1 mr-2.5 align-middle" aria-hidden="true">
                  {cinemaLineEmojis.join(" ")}
                </span>
              ) : null}
              <span>{activeLine.text}</span>
              {activeLine.translation ? (
                <span className="block text-base sm:text-lg font-medium text-white/75 mt-2">
                  {activeLine.translation}
                </span>
              ) : null}
            </button>

            {nextLine ? (
              <button
                type="button"
                className="fs-cinema-line is-next"
                onClick={() => seek(nextLine.timeMs / 1000)}
              >
                {nextLine.text}
              </button>
            ) : null}
          </div>
        ) : (
          <div className="fs-kinetic-stage">
            <div key={`kinetic-${activeLineIdx}-${activeLine.timeMs}`} className="fs-kinetic-words">
              {activeWords.map((word, wIdx) => {
                const isWordActive = wIdx === activeWordIdx;
                const isWordSung = activeWordIdx !== -1 && wIdx < activeWordIdx;
                const emoji = fsShowEmojis ? findKeywordEmoji(word) : null;
                return (
                  <span
                    key={`${wIdx}-${word}`}
                    className={`fs-kinetic-word ${
                      isWordActive ? "is-word-active" : isWordSung ? "is-word-sung" : "is-word-idle"
                    }`}
                  >
                    {emoji ? (
                      <span className="fs-kinetic-emoji" aria-hidden="true">
                        {emoji}
                      </span>
                    ) : null}
                    <span>{word}</span>
                  </span>
                );
              })}
            </div>

            {activeLine.translation ? (
              <p className="text-base sm:text-xl text-white/70 font-medium mt-4 max-w-2xl text-center">
                {activeLine.translation}
              </p>
            ) : null}

            {nextLine ? (
              <button
                type="button"
                className="fs-kinetic-next"
                onClick={() => seek(nextLine.timeMs / 1000)}
              >
                {nextLine.text}
              </button>
            ) : null}
          </div>
        )
      ) : lyricsData?.plain ? (
        <div className="max-w-2xl max-h-[54vh] overflow-y-auto px-6 py-4 text-center scrollbar-none">
          <p className="whitespace-pre-wrap text-xl sm:text-2xl font-semibold leading-relaxed text-white/90 drop-shadow">
            {lyricsData.plain}
          </p>
        </div>
      ) : (
        <div className="text-center space-y-2.5 px-4">
          <p className="text-lg sm:text-2xl font-semibold text-white/85 drop-shadow">{trackTitle}</p>
          <p className="text-sm text-white/55">{trackArtist} · Sin letra sincronizada disponible</p>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-xs text-white/85 transition-colors"
            onClick={() => void loadLyricsForCurrentTrack(true)}
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Buscar letra</span>
          </button>
        </div>
      )}
    </main>
  );
});

const CinemaProgressBar = memo(function CinemaProgressBar({ fallbackDuration }: { fallbackDuration: number }) {
  const progress = usePlayer((s) => s.progress);
  const duration = usePlayer((s) => s.duration);
  const max = Math.max(duration || fallbackDuration || 0, 1);
  const ratio = Math.min(100, (progress / max) * 100);

  return (
    <div className="fs-dock-progress">
      <input
        type="range"
        min={0}
        max={max}
        step={0.25}
        value={Math.min(progress, max)}
        aria-label="Posición de la canción"
        className="fs-dock-range"
        style={{
          background: `linear-gradient(to right, rgba(255,255,255,0.92) ${ratio}%, rgba(255,255,255,0.2) ${ratio}%)`,
        }}
        onChange={(e) => seek(Number(e.target.value))}
      />
    </div>
  );
});

const CinemaTrackTime = memo(function CinemaTrackTime({ artist }: { artist: string }) {
  const progress = usePlayer((s) => s.progress);
  return (
    <span className="block text-[11px] text-white/60 truncate leading-tight">
      {artist} · {formatTime(progress)}
    </span>
  );
});

export function FullscreenCinema({ onExitFullscreen }: FullscreenCinemaProps) {
  const track = useCurrentTrack();
  const queue = usePlayer((state) => state.queue);
  const index = usePlayer((state) => state.index);
  const playing = usePlayer((state) => state.playing);
  const shuffle = usePlayer((state) => state.shuffle);
  const repeat = usePlayer((state) => state.repeat);
  const lyricsData = usePlayer((state) => state.lyricsData);
  const lyricsLoading = usePlayer((state) => state.lyricsLoading);

  const fsPreset = usePrefs((state) => state.fsPreset);
  const fsFont = usePrefs((state) => state.fsFont);
  const fsShowClock = usePrefs((state) => state.fsShowClock);
  const fsShowVideoBg = usePrefs((state) => state.fsShowVideoBg);
  const fsBgMode = usePrefs((state) => state.fsBgMode);
  const fsCustomImageUrl = usePrefs((state) => state.fsCustomImageUrl);
  const fsCustomFallbackOnly = usePrefs((state) => state.fsCustomFallbackOnly);
  const fsShowEmojis = usePrefs((state) => state.fsShowEmojis);
  const fsAutoHideControls = usePrefs((state) => state.fsAutoHideControls);
  const fsShowQueue = usePrefs((state) => state.fsShowQueue);
  const lyricSourcesOrder = usePrefs((state) => state.lyricSourcesOrder);
  const disabledLyricSources = usePrefs((state) => state.disabledLyricSources);
  const lyricOffsetMs = usePrefs((state) => state.lyricOffsetMs);
  const songLyricOffsets = usePrefs((state) => state.songLyricOffsets);
  const wordOffsetMs = usePrefs((state) => state.wordOffsetMs);
  const lineOffsetMs = usePrefs((state) => state.lineOffsetMs);
  const liked = usePrefs((state) => state.liked);
  const toggleLike = usePrefs((state) => state.toggleLike);
  const setSongLyricOffset = usePrefs((state) => state.setSongLyricOffset);
  const updatePrefs = usePrefs((state) => state.updatePrefs);
  const remember = usePrefs((state) => state.remember);
  const showToast = usePlayer((state) => state.showToast);

  const [controlsVisible, setControlsVisible] = useState(true);
  const [activeMenu, setActiveMenu] = useState<MenuPanel>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<Track[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [customUrlInput, setCustomUrlInput] = useState("");
  const [customBgError, setCustomBgError] = useState<string | null>(null);

  const idleTimerRef = useRef<number>(0);

  // Pause background Kawarp/Scene animations while Fullscreen Cinema is mounted (saves RAM & GPU)
  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.dataset.fsActive = "true";
    return () => {
      delete document.documentElement.dataset.fsActive;
    };
  }, []);

  const trackOffsetMs = track ? songLyricOffsets[track.id] ?? 0 : 0;
  const totalOffsetMs = lyricOffsetMs + trackOffsetMs + lineOffsetMs;
  const fontStack = useMemo(() => resolveFullscreenFontStack(fsFont), [fsFont]);

  const orderedLyricSources = useMemo(() => {
    const orderMap = new Map(lyricSourcesOrder.map((id, i) => [id, i]));
    return [...LYRIC_SOURCES].sort(
      (a, b) => (orderMap.get(a.id) ?? 99) - (orderMap.get(b.id) ?? 99),
    );
  }, [lyricSourcesOrder]);

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
    if (!fsAutoHideControls || !playing || activeMenu !== null) return;
    idleTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, 3400);
  }, [fsAutoHideControls, playing, activeMenu]);

  useEffect(() => {
    revealControls();
    return () => {
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
    };
  }, [revealControls]);

  // Debounced quick search inside fullscreen overlay
  useEffect(() => {
    if (activeMenu !== "search") return;
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchResults([]);
      setSearchLoading(false);
      return;
    }
    setSearchLoading(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void searchTracksApi(q, controller.signal)
        .then((res) => {
          remember(res.results);
          setSearchResults(res.results.slice(0, 14));
        })
        .catch(() => {
          if (!controller.signal.aborted) setSearchResults([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearchLoading(false);
        });
    }, 240);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [activeMenu, searchQuery, remember]);

  // Close open popover or exit fullscreen on Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (activeMenu !== null) {
        e.stopPropagation();
        setActiveMenu(null);
        return;
      }
      e.stopPropagation();
      onExitFullscreen();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [activeMenu, onExitFullscreen]);

  const uniqueArtists = useMemo(() => {
    const seen = new Set<string>();
    const list: Track[] = [];
    for (const item of searchResults) {
      const key = item.artist.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      list.push(item);
      if (list.length >= 6) break;
    }
    return list;
  }, [searchResults]);

  const handleHideQueue = useCallback(() => updatePrefs({ fsShowQueue: false }), [updatePrefs]);
  const handleStageClick = useCallback(() => {
    if (activeMenu) {
      setActiveMenu(null);
      return;
    }
    revealControls();
  }, [activeMenu, revealControls]);

  if (!track) return null;

  const isLiked = liked.includes(track.id);
  const showPureBlack = fsPreset === "kinetic_pure";

  const setPreset = (presetId: FullscreenPresetId) => {
    if (presetId === "kinetic_pure") {
      updatePrefs({ fsPreset: presetId, fsShowVideoBg: false });
    } else if (presetId === "cinema_video") {
      updatePrefs({ fsPreset: presetId, fsShowVideoBg: true });
    } else {
      updatePrefs({ fsPreset: presetId });
    }
  };

  return (
    <div
      className={`fs-cinema-stage fs-preset-${fsPreset} ${showPureBlack ? "is-pure-black" : ""} ${
        fsPreset === "neon_glow" ? "is-neon-mode" : ""
      }`}
      style={{ fontFamily: fontStack }}
      role="dialog"
      aria-modal="true"
      aria-label="Modo pantalla completa"
      onPointerMove={revealControls}
      onPointerDown={revealControls}
      onTouchStart={revealControls}
    >
      <CinemaBackgroundStage
        track={track}
        playing={playing}
        fsPreset={fsPreset}
        fsShowVideoBg={fsShowVideoBg}
        fsBgMode={fsBgMode}
        fsCustomImageUrl={fsCustomImageUrl}
        fsCustomFallbackOnly={fsCustomFallbackOnly}
      />

      <CinemaClock fsShowClock={fsShowClock} fsPreset={fsPreset} />

      {fsShowQueue ? (
        <CinemaQueuePanel
          queue={queue}
          index={index}
          visible={controlsVisible || activeMenu !== null}
          onHide={handleHideQueue}
        />
      ) : null}

      <CinemaLyricsStage
        trackTitle={track.title}
        trackArtist={track.artist}
        trackId={track.id}
        playing={playing}
        lyricsData={lyricsData}
        lyricsLoading={lyricsLoading}
        fsPreset={fsPreset}
        fsShowEmojis={fsShowEmojis}
        fsShowQueue={fsShowQueue}
        totalOffsetMs={totalOffsetMs}
        wordOffsetMs={wordOffsetMs}
        onStageClick={handleStageClick}
      />

      {activeMenu === "search" ? (
        <div
          className="fs-popover-card fs-search-card"
          role="dialog"
          aria-label="Buscar canciones y artistas"
        >
          <div className="flex items-center gap-2.5 pb-2.5 border-b border-white/12">
            <Search className="w-4 h-4 text-white/60 shrink-0" />
            <input
              type="search"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar canciones o artistas..."
              aria-label="Buscar canciones o artistas"
              className="flex-1 bg-transparent border-0 outline-none text-sm text-white placeholder:text-white/45"
            />
            <button
              type="button"
              className="fs-mini-btn"
              aria-label="Cerrar búsqueda"
              onClick={() => setActiveMenu(null)}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="max-h-[46vh] overflow-y-auto pt-3 space-y-4">
            {searchQuery.trim().length < 2 ? (
              <p className="text-xs text-white/55 py-4 text-center">
                Escribe el nombre de una canción o artista para reproducirlo aquí mismo.
              </p>
            ) : searchLoading ? (
              <p className="text-xs text-white/60 py-6 text-center">Buscando…</p>
            ) : searchResults.length === 0 ? (
              <p className="text-xs text-white/55 py-6 text-center">No encontramos resultados.</p>
            ) : (
              <>
                {uniqueArtists.length > 0 ? (
                  <div>
                    <span className="block text-[11px] font-semibold uppercase tracking-wider text-white/50 mb-2">
                      Artistas
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {uniqueArtists.map((artistHit) => (
                        <button
                          key={`art-${artistHit.id}`}
                          type="button"
                          className="flex items-center gap-2 px-2.5 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-xs text-white transition-colors"
                          onClick={() => setSearchQuery(artistHit.artist)}
                        >
                          <img
                            src={artwork(artistHit)}
                            alt=""
                            decoding="async"
                            referrerPolicy="no-referrer"
                            onError={onArtworkError}
                            className="w-5 h-5 rounded-full object-cover"
                          />
                          <span className="truncate max-w-[9rem]">{artistHit.artist}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div>
                  <span className="block text-[11px] font-semibold uppercase tracking-wider text-white/50 mb-2">
                    Mejores resultados
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {searchResults.map((hit) => (
                      <button
                        key={hit.id}
                        type="button"
                        className="flex items-center gap-2.5 p-2 rounded-xl bg-white/5 hover:bg-white/15 text-left transition-colors"
                        onClick={() => {
                          void playTrack(hit, searchResults);
                          setActiveMenu(null);
                        }}
                      >
                        <img
                          src={artwork(hit)}
                          alt={`Portada de ${hit.title}`}
                          decoding="async"
                          referrerPolicy="no-referrer"
                          onError={onArtworkError}
                          className="w-10 h-10 rounded-lg object-cover shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <span className="block text-xs font-semibold text-white truncate">{hit.title}</span>
                          <span className="block text-[11px] text-white/60 truncate">{hit.artist}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}

      {activeMenu === "style" ? (
        <div
          className="fs-popover-card fs-style-card max-h-[68vh] overflow-y-auto scrollbar-thin"
          role="dialog"
          aria-label="Estilos de pantalla completa"
        >
          <div className="flex items-center justify-between pb-2 border-b border-white/12 sticky top-0 bg-[rgba(15,15,20,0.92)] backdrop-blur-md z-10 -mx-1 px-1">
            <strong className="text-xs font-semibold uppercase tracking-wider text-white/80">
              Estilos y Letras
            </strong>
            <button
              type="button"
              className="fs-mini-btn"
              aria-label="Cerrar menú de estilos"
              onClick={() => setActiveMenu(null)}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-1.5 pt-2.5">
            <span className="block text-[11px] font-medium text-white/55">Interfaz</span>
            <div className="grid grid-cols-2 gap-1.5">
              {FULLSCREEN_PRESETS.map((p) => {
                const active = fsPreset === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`text-left px-2.5 py-2 rounded-xl border transition-colors ${
                      active
                        ? "bg-white text-black border-white"
                        : "bg-white/8 text-white border-white/10 hover:bg-white/15"
                    }`}
                    onClick={() => setPreset(p.id)}
                  >
                    <span className="block text-xs font-bold leading-tight">{p.label}</span>
                    <span
                      className={`block text-[10px] leading-tight mt-0.5 line-clamp-1 ${
                        active ? "text-black/70" : "text-white/55"
                      }`}
                    >
                      {p.subtitle}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5 pt-3">
            <span className="block text-[11px] font-medium text-white/55">Tipografía</span>
            <div className="flex flex-wrap gap-1.5">
              {FULLSCREEN_FONTS.map((f) => {
                const active = fsFont === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    style={{ fontFamily: f.stack }}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                      active ? "bg-white text-black" : "bg-white/10 text-white/85 hover:bg-white/18"
                    }`}
                    onClick={() => updatePrefs({ fsFont: f.id as FullscreenFontId })}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2 pt-3 border-t border-white/12 mt-3">
            <span className="block text-[11px] font-medium text-white/55">Fondo</span>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: "auto", label: "Videoclip 100%", icon: Tv },
                  { id: "cover", label: "Solo portada", icon: Sparkles },
                  { id: "custom", label: "Mi foto", icon: ImageIcon },
                ] as const
              ).map(({ id, label, icon: Icon }) => {
                const active = fsBgMode === id && fsPreset !== "kinetic_pure";
                return (
                  <button
                    key={id}
                    type="button"
                    className={`flex items-center justify-center gap-1.5 px-2 py-2 rounded-xl border text-[11px] font-semibold whitespace-nowrap transition-colors ${
                      active
                        ? "bg-white text-black border-white"
                        : "bg-white/8 text-white/85 border-white/10 hover:bg-white/16"
                    }`}
                    onClick={() =>
                      updatePrefs({
                        fsBgMode: id,
                        fsShowVideoBg: id === "auto",
                        ...(fsPreset === "kinetic_pure" ? { fsPreset: "cinema_video" } : {}),
                      })
                    }
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            {fsBgMode === "custom" ? (
              <div className="p-2.5 rounded-xl bg-white/6 border border-white/12 space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white text-black text-[11px] font-bold cursor-pointer hover:bg-white/90">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Subir foto</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-file"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (!file) return;
                        void compressFsBgPhoto(file)
                          .then((data) => {
                            void saveCustomFsBgImage(data);
                            updatePrefs({
                              fsBgMode: "custom",
                              fsCustomImageUrl: data,
                              ...(fsPreset === "kinetic_pure" ? { fsPreset: "cinema_video" } : {}),
                            });
                            setCustomBgError(null);
                            showToast({ message: "Foto aplicada en pantalla completa", kind: "success" });
                          })
                          .catch(() => setCustomBgError("Imagen incompatible o demasiado pesada."));
                      }}
                    />
                  </label>

                  <button
                    type="button"
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                      fsCustomFallbackOnly
                        ? "bg-white/20 border-white/40 text-white"
                        : "bg-white/8 border-white/12 text-white/75 hover:bg-white/15"
                    }`}
                    onClick={() => updatePrefs({ fsCustomFallbackOnly: !fsCustomFallbackOnly })}
                  >
                    {fsCustomFallbackOnly ? "Solo si no hay vídeo" : "Siempre mi foto"}
                  </button>

                  {fsCustomImageUrl ? (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-rose-500/20 text-rose-200 hover:bg-rose-500/35 text-[11px] font-semibold"
                      onClick={() => {
                        void clearCustomFsBgImage();
                        updatePrefs({ fsCustomImageUrl: null, fsBgMode: "auto", fsShowVideoBg: true });
                      }}
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Quitar</span>
                    </button>
                  ) : null}
                </div>

                <form
                  noValidate
                  className="flex gap-1.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const check = validateBgImageUrl(customUrlInput);
                    if (!check.ok) {
                      setCustomBgError(check.error ?? "Introduce una URL HTTPS válida.");
                      return;
                    }
                    void clearCustomFsBgImage();
                    updatePrefs({
                      fsBgMode: "custom",
                      fsCustomImageUrl: check.value,
                      ...(fsPreset === "kinetic_pure" ? { fsPreset: "cinema_video" } : {}),
                    });
                    setCustomBgError(null);
                    setCustomUrlInput("");
                    showToast({ message: "Foto externa aplicada", kind: "success" });
                  }}
                >
                  <input
                    type="url"
                    value={customUrlInput}
                    onChange={(e) => {
                      setCustomUrlInput(e.target.value);
                      if (customBgError) setCustomBgError(null);
                    }}
                    placeholder="https://... (URL de foto)"
                    aria-label="URL de foto de fondo"
                    className="flex-1 min-w-0 rounded-lg px-2.5 py-1.5 text-[11px] bg-black/45 border border-white/15 text-white placeholder:text-white/40 outline-none focus:border-white/45"
                  />
                  <button
                    type="submit"
                    className="px-2.5 py-1.5 rounded-lg bg-white/16 hover:bg-white/25 text-[11px] font-semibold text-white shrink-0"
                  >
                    Usar
                  </button>
                </form>

                {customBgError ? (
                  <p className="text-[11px] text-rose-300 font-medium" role="alert">
                    {customBgError}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="space-y-1.5 pt-3 border-t border-white/12 mt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="block text-[11px] font-medium text-white/55">Proveedores de letras</span>
              <button
                type="button"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-[10px] font-semibold text-white/85"
                onClick={() => void loadLyricsForCurrentTrack(true)}
              >
                <RefreshCw className="w-2.5 h-2.5" />
                <span>Recargar</span>
              </button>
            </div>
            <div className="space-y-1">
              {orderedLyricSources.map((src, idx) => {
                const enabled = !disabledLyricSources.includes(src.id);
                const isFirst = idx === 0 && enabled;
                return (
                  <div
                    key={src.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-white/6 border border-white/10"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[11px] font-semibold text-white truncate">{src.label}</span>
                        {src.recommended ? (
                          <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/25 text-emerald-200 text-[9px] font-bold whitespace-nowrap">
                            Recomendado
                          </span>
                        ) : null}
                      </div>
                      <span className="block text-[10px] text-white/50 truncate">{src.subtitle}</span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {!isFirst ? (
                        <button
                          type="button"
                          title="Usar como proveedor principal"
                          className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/22 text-[10px] font-bold text-white"
                          onClick={() => {
                            const nextOrder = [
                              src.id,
                              ...orderedLyricSources.map((s) => s.id).filter((id) => id !== src.id),
                            ];
                            const nextDisabled = disabledLyricSources.filter((id) => id !== src.id);
                            updatePrefs({
                              lyricSourcesOrder: nextOrder,
                              disabledLyricSources: nextDisabled,
                            });
                            window.setTimeout(() => void loadLyricsForCurrentTrack(true), 20);
                          }}
                        >
                          1º
                        </button>
                      ) : (
                        <span className="px-2 py-0.5 rounded-lg bg-white text-black text-[10px] font-bold">
                          1º
                        </span>
                      )}
                      <button
                        type="button"
                        aria-pressed={enabled}
                        className={`px-2 py-1 rounded-lg text-[10px] font-bold transition-colors ${
                          enabled
                            ? "bg-white/20 text-white"
                            : "bg-white/5 text-white/45 hover:bg-white/12"
                        }`}
                        onClick={() => {
                          const nextDisabled = enabled
                            ? [...disabledLyricSources, src.id]
                            : disabledLyricSources.filter((id) => id !== src.id);
                          updatePrefs({ disabledLyricSources: nextDisabled });
                          window.setTimeout(() => void loadLyricsForCurrentTrack(true), 20);
                        }}
                      >
                        {enabled ? "Activo" : "Off"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5 pt-3">
            <button
              type="button"
              className={`fs-toggle-pill ${fsShowClock ? "is-on" : ""}`}
              onClick={() => updatePrefs({ fsShowClock: !fsShowClock })}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>Reloj</span>
            </button>
            <button
              type="button"
              className={`fs-toggle-pill ${fsShowEmojis ? "is-on" : ""}`}
              onClick={() => updatePrefs({ fsShowEmojis: !fsShowEmojis })}
            >
              <Smile className="w-3.5 h-3.5" />
              <span>Emojis letras</span>
            </button>
            <button
              type="button"
              className={`fs-toggle-pill col-span-2 ${fsAutoHideControls ? "is-on" : ""}`}
              onClick={() => updatePrefs({ fsAutoHideControls: !fsAutoHideControls })}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Auto-ocultar controles</span>
            </button>
          </div>

          <div className="pt-3 border-t border-white/12 mt-3 flex items-center justify-between gap-2 text-xs">
            <span className="text-white/60">Sincronía:</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 text-white"
                onClick={() => setSongLyricOffset(track.id, trackOffsetMs - 500)}
              >
                -0.5s
              </button>
              <button
                type="button"
                className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 text-white"
                onClick={() => setSongLyricOffset(track.id, trackOffsetMs - 100)}
              >
                -0.1s
              </button>
              <button
                type="button"
                className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 text-white font-mono tabular-nums"
                title="Restablecer desfase"
                onClick={() => setSongLyricOffset(track.id, 0)}
              >
                {trackOffsetMs >= 0 ? `+${trackOffsetMs}` : trackOffsetMs} ms
              </button>
              <button
                type="button"
                className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 text-white"
                onClick={() => setSongLyricOffset(track.id, trackOffsetMs + 100)}
              >
                +0.1s
              </button>
              <button
                type="button"
                className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 text-white"
                onClick={() => setSongLyricOffset(track.id, trackOffsetMs + 500)}
              >
                +0.5s
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <footer
        className={`fs-bottom-dock ${controlsVisible || activeMenu !== null ? "is-shown" : "is-hidden"}`}
        aria-label="Controles de pantalla completa"
      >
        <CinemaProgressBar fallbackDuration={track.duration} />

        <div className="fs-dock-row">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              className="fs-dock-btn hidden sm:grid"
              aria-label="Aleatorio"
              aria-pressed={shuffle}
              onClick={toggleShuffle}
            >
              <Shuffle className={`w-3.5 h-3.5 ${shuffle ? "text-[var(--color-accent)]" : ""}`} />
            </button>
            <button type="button" className="fs-dock-btn" aria-label="Anterior" onClick={() => void prev()}>
              <SkipBack className="w-4 h-4" />
            </button>
            <button
              type="button"
              className="fs-dock-play"
              aria-label={playing ? "Pausar" : "Reproducir"}
              onClick={() => void togglePlay()}
            >
              {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
            </button>
            <button type="button" className="fs-dock-btn" aria-label="Siguiente" onClick={() => void next()}>
              <SkipForward className="w-4 h-4" />
            </button>
            <button
              type="button"
              className="fs-dock-btn hidden sm:grid"
              aria-label="Repetir"
              aria-pressed={repeat !== "off"}
              onClick={cycleRepeat}
            >
              {repeat === "one" ? (
                <Repeat1 className="w-3.5 h-3.5 text-[var(--color-accent)]" />
              ) : (
                <Repeat className={`w-3.5 h-3.5 ${repeat === "all" ? "text-[var(--color-accent)]" : ""}`} />
              )}
            </button>

            <div className="flex items-center gap-2 ml-1.5 min-w-0">
              <img
                src={artwork(track)}
                alt=""
                decoding="async"
                referrerPolicy="no-referrer"
                onError={onArtworkError}
                className="w-8 h-8 rounded-lg object-cover shrink-0"
              />
              <div className="min-w-0 max-w-[10.5rem] sm:max-w-[15rem]">
                <strong className="block text-xs font-semibold text-white truncate leading-tight">
                  {track.title}
                </strong>
                <CinemaTrackTime artist={track.artist} />
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              className="fs-dock-btn"
              title="Me gusta"
              aria-label="Me gusta"
              onClick={() => toggleLike(track)}
            >
              <Heart className={`w-4 h-4 ${isLiked ? "fill-rose-500 text-rose-500" : ""}`} />
            </button>
            <button
              type="button"
              className={`fs-dock-btn ${fsShowQueue ? "is-lit" : ""}`}
              title="Mostrar u ocultar cola"
              aria-label="Cola de reproducción"
              aria-pressed={fsShowQueue}
              onClick={() => updatePrefs({ fsShowQueue: !fsShowQueue })}
            >
              <ListMusic className="w-4 h-4" />
            </button>
            <button
              type="button"
              className={`fs-dock-btn ${activeMenu === "search" ? "is-lit" : ""}`}
              title="Buscar canción o artista"
              aria-label="Buscar"
              aria-expanded={activeMenu === "search"}
              onClick={() => setActiveMenu(activeMenu === "search" ? null : "search")}
            >
              <Search className="w-4 h-4" />
            </button>
            <button
              type="button"
              className={`fs-dock-btn ${activeMenu === "style" ? "is-lit" : ""}`}
              title="Estilos, fuentes y sincronía"
              aria-label="Estilos de pantalla completa"
              aria-expanded={activeMenu === "style"}
              onClick={() => setActiveMenu(activeMenu === "style" ? null : "style")}
            >
              <Palette className="w-4 h-4" />
            </button>
            <button
              type="button"
              className="fs-dock-btn"
              title="Salir de pantalla completa (Esc)"
              aria-label="Salir de pantalla completa"
              onClick={onExitFullscreen}
            >
              <Minimize2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
