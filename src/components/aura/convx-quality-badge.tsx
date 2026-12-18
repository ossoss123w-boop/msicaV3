import { useState } from "react";
import { AudioLines, Disc3, SlidersHorizontal, Sparkles } from "lucide-react";
import { resolveTrackAudioQuality } from "@/lib/convx-quality";
import { usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";
import type { Track } from "@/lib/types";

export function ConvxQualityBadge({ track }: { track: Track | null | undefined }) {
  const highQuality = usePrefs((s) => s.highQuality);
  const openSettings = usePlayer((s) => s.openSettings);
  const setNowPlayingOpen = usePlayer((s) => s.setNowPlayingOpen);
  const [modalOpen, setModalOpen] = useState(false);

  const info = resolveTrackAudioQuality(track, highQuality);

  return (
    <>
      <button
        type="button"
        className="convx-quality-pill"
        aria-label={`Calidad de audio: ${info.badge}. Pulsar para ver detalles`}
        onClick={() => setModalOpen(true)}
      >
        {info.badge === "Lossless" ? (
          <Disc3 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        ) : info.badge === "Hi-Res" ? (
          <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <AudioLines className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        )}
        <span>{info.badge}</span>
      </button>

      {modalOpen ? (
        <div
          className="convx-quality-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Detalles de calidad de audio"
          onClick={() => setModalOpen(false)}
        >
          <div className="convx-quality-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="convx-quality-emblem" aria-hidden="true">
              {info.badge === "Lossless" ? (
                <Disc3 className="w-7 h-7 text-white" />
              ) : info.badge === "Hi-Res" ? (
                <Sparkles className="w-7 h-7 text-white" />
              ) : (
                <AudioLines className="w-7 h-7 text-white" />
              )}
            </div>
            <strong className="block text-base font-bold text-white tracking-tight">{info.title}</strong>
            <span className="block text-xs font-mono text-white/80 mt-1">{info.detail}</span>
            <p className="text-xs text-white/60 mt-1.5">{info.subtitle}</p>

            <div className="flex items-center gap-2.5 mt-5 w-full">
              <button
                type="button"
                className="flex-1 min-h-[44px] px-3 rounded-full bg-white/14 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 border border-white/15"
                onClick={() => {
                  setModalOpen(false);
                  setNowPlayingOpen(false);
                  openSettings("sound");
                }}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Ajustes</span>
              </button>
              <button
                type="button"
                className="flex-1 min-h-[44px] px-4 rounded-full bg-white text-black text-xs font-bold"
                onClick={() => setModalOpen(false)}
              >
                OK
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
