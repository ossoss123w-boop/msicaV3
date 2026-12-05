import { useSyncExternalStore } from "react";
import { artwork } from "./media";
import { usePlayer } from "./player";
import { usePrefs } from "./prefs";
import { getThemePreset, resolvePresetAccent } from "./ytm-themes";

type DocumentPictureInPictureApi = {
  window: Window | null;
  requestWindow: (options?: {
    width?: number;
    height?: number;
    disallowReturnToOpener?: boolean;
    preferInitialWindowPlacement?: boolean;
  }) => Promise<Window>;
};

type PipSnapshot = {
  mode: "closed" | "document" | "video";
  host: HTMLElement | null;
  pipWindow: Window | null;
};

let snapshot: PipSnapshot = {
  mode: "closed",
  host: null,
  pipWindow: null,
};

const listeners = new Set<() => void>();
let videoCanvasTimer = 0;
let pipVideoEl: HTMLVideoElement | null = null;
let pipCanvasEl: HTMLCanvasElement | null = null;
let cachedCoverUrl = "";
let cachedCoverImg: HTMLImageElement | null = null;

function emit() {
  for (const listener of listeners) listener();
}

export function subscribeExternalPip(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getExternalPipSnapshot(): PipSnapshot {
  return snapshot;
}

export function useExternalPip(): PipSnapshot {
  return useSyncExternalStore(subscribeExternalPip, getExternalPipSnapshot, getExternalPipSnapshot);
}

export function hasDocumentPipSupport(): boolean {
  return typeof window !== "undefined" && "documentPictureInPicture" in window;
}

export function hasAnyPipSupport(): boolean {
  if (typeof window === "undefined") return false;
  if (hasDocumentPipSupport()) return true;
  return typeof document !== "undefined" && Boolean((document as Document & { pictureInPictureEnabled?: boolean }).pictureInPictureEnabled);
}

function syncThemeToPipWindow(pipWin: Window) {
  const srcRoot = document.documentElement;
  const dstRoot = pipWin.document.documentElement;
  dstRoot.className = srcRoot.className;
  for (const prop of [
    "--color-ink",
    "--color-fg",
    "--color-muted",
    "--color-accent",
    "--color-accent-fg",
    "--color-glass",
    "--ytm-font",
    "--ytm-glass-blur",
    "--ytm-glass-alpha",
  ]) {
    const val = getComputedStyle(srcRoot).getPropertyValue(prop);
    if (val) dstRoot.style.setProperty(prop, val);
  }
}

export function refreshExternalPipTheme() {
  if (snapshot.mode === "document" && snapshot.pipWindow && !snapshot.pipWindow.closed) {
    syncThemeToPipWindow(snapshot.pipWindow);
  }
}

function copyStylesToPipWindow(pipWin: Window) {
  const head = pipWin.document.head;
  head.innerHTML = "";

  const base = pipWin.document.createElement("base");
  base.href = window.location.href;
  head.appendChild(base);

  const meta = pipWin.document.createElement("meta");
  meta.name = "viewport";
  meta.content = "width=device-width, initial-scale=1";
  head.appendChild(meta);

  const title = pipWin.document.createElement("title");
  title.textContent = "BY MONTA — Mini reproductor";
  head.appendChild(title);

  for (const node of Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))) {
    if (node.tagName === "LINK") {
      const srcLink = node as HTMLLinkElement;
      const clone = pipWin.document.createElement("link");
      clone.rel = "stylesheet";
      clone.href = srcLink.href;
      head.appendChild(clone);
    } else if (node.tagName === "STYLE") {
      const clone = pipWin.document.createElement("style");
      clone.textContent = node.textContent;
      head.appendChild(clone);
    }
  }

  const overrideStyle = pipWin.document.createElement("style");
  overrideStyle.textContent = `
    html, body, #pip-mini-root {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: var(--color-ink, #0a0a0c);
      color: var(--color-fg, #f3f3f6);
      font-family: var(--ytm-font, ui-sans-serif, system-ui, sans-serif);
      user-select: none;
    }
  `;
  head.appendChild(overrideStyle);
  syncThemeToPipWindow(pipWin);
}

function drawCanvasMiniPlayer() {
  if (!pipCanvasEl) return;
  const ctx = pipCanvasEl.getContext("2d");
  if (!ctx) return;

  const w = pipCanvasEl.width;
  const h = pipCanvasEl.height;
  const playerState = usePlayer.getState();
  const prefsState = usePrefs.getState();
  const track = playerState.queue[playerState.index] ?? null;
  const preset = getThemePreset(prefsState.themeId);
  const accent = resolvePresetAccent(preset, false);

  ctx.clearRect(0, 0, w, h);
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, "#12131a");
  grad.addColorStop(1, "#090a0e");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle accent glow
  const glow = ctx.createRadialGradient(w * 0.18, h * 0.5, 10, w * 0.18, h * 0.5, w * 0.65);
  glow.addColorStop(0, `${accent}44`);
  glow.addColorStop(1, "transparent");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  const coverUrl = track ? artwork(track) : "";
  if (coverUrl && coverUrl !== cachedCoverUrl) {
    cachedCoverUrl = coverUrl;
    cachedCoverImg = null;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      cachedCoverImg = img;
    };
    img.src = coverUrl;
  }

  // Album cover box
  const pad = 20;
  const coverSize = h - pad * 2;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(pad, pad, coverSize, coverSize, 18);
  ctx.clip();
  if (cachedCoverImg) {
    ctx.drawImage(cachedCoverImg, pad, pad, coverSize, coverSize);
  } else {
    ctx.fillStyle = "#1f202a";
    ctx.fillRect(pad, pad, coverSize, coverSize);
  }
  ctx.restore();

  // Track title & artist
  const textX = pad + coverSize + 18;
  const maxTextW = w - textX - 24;
  ctx.fillStyle = accent;
  ctx.font = "700 13px sans-serif";
  ctx.fillText(playerState.playing ? "REPRODUCIENDO · BY MONTA" : "PAUSADO · BY MONTA", textX, 42);

  ctx.fillStyle = "#ffffff";
  ctx.font = "700 22px sans-serif";
  ctx.fillText((track?.title ?? "Elige una canción").slice(0, 32), textX, 74, maxTextW);

  ctx.fillStyle = "#a6a7b4";
  ctx.font = "500 16px sans-serif";
  ctx.fillText((track?.artist ?? "BY MONTA").slice(0, 38), textX, 102, maxTextW);

  // Progress bar
  const barY = h - 28;
  const barW = maxTextW;
  const pct =
    playerState.duration > 0 ? Math.max(0, Math.min(1, playerState.progress / playerState.duration)) : 0;
  ctx.fillStyle = "rgba(255,255,255,0.16)";
  ctx.beginPath();
  ctx.roundRect(textX, barY, barW, 6, 3);
  ctx.fill();

  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.roundRect(textX, barY, Math.max(6, barW * pct), 6, 3);
  ctx.fill();
}

function cleanupVideoPip() {
  if (videoCanvasTimer) {
    window.clearInterval(videoCanvasTimer);
    videoCanvasTimer = 0;
  }
  if (document.pictureInPictureElement && document.pictureInPictureElement === pipVideoEl) {
    void document.exitPictureInPicture().catch(() => undefined);
  }
  if (pipVideoEl) {
    const stream = pipVideoEl.srcObject as MediaStream | null;
    stream?.getTracks().forEach((t) => t.stop());
    pipVideoEl.srcObject = null;
    pipVideoEl.remove();
    pipVideoEl = null;
  }
  pipCanvasEl = null;
}

export function closeExternalMiniPlayer() {
  if (snapshot.pipWindow && !snapshot.pipWindow.closed) {
    snapshot.pipWindow.close();
  }
  cleanupVideoPip();
  if (snapshot.mode !== "closed") {
    snapshot = { mode: "closed", host: null, pipWindow: null };
    emit();
  }
}

export async function openExternalMiniPlayer(): Promise<"document" | "video" | "unsupported"> {
  if (typeof window === "undefined") return "unsupported";

  // Refresh already open Document PiP window
  if (snapshot.mode === "document" && snapshot.pipWindow && !snapshot.pipWindow.closed) {
    syncThemeToPipWindow(snapshot.pipWindow);
    snapshot.pipWindow.focus();
    return "document";
  }

  closeExternalMiniPlayer();

  // 1. Try Chrome/Edge Document Picture-in-Picture (interactive exact Mini Player pill!)
  const docPip = (window as Window & { documentPictureInPicture?: DocumentPictureInPictureApi }).documentPictureInPicture;
  if (docPip?.requestWindow) {
    try {
      const pipWin = await docPip.requestWindow({
        width: 420,
        height: 112,
        disallowReturnToOpener: false,
      });
      copyStylesToPipWindow(pipWin);

      const host = pipWin.document.createElement("div");
      host.id = "pip-mini-root";
      pipWin.document.body.appendChild(host);

      const onClose = () => {
        if (snapshot.pipWindow === pipWin) {
          snapshot = { mode: "closed", host: null, pipWindow: null };
          emit();
        }
      };
      pipWin.addEventListener("pagehide", onClose, { once: true });
      pipWin.addEventListener("unload", onClose, { once: true });

      snapshot = { mode: "document", host, pipWindow: pipWin };
      emit();
      return "document";
    } catch {
      // Fall through cleanly to Canvas Video PiP fallback
    }
  }

  // 2. Fallback: Canvas stream Video Picture-in-Picture (works in Safari, Firefox, Chromium inside frames)
  const doc = document as Document & { pictureInPictureEnabled?: boolean };
  if (doc.pictureInPictureEnabled && typeof HTMLCanvasElement !== "undefined") {
    try {
      pipCanvasEl = document.createElement("canvas");
      pipCanvasEl.width = 520;
      pipCanvasEl.height = 156;
      drawCanvasMiniPlayer();

      const stream = pipCanvasEl.captureStream(4);
      pipVideoEl = document.createElement("video");
      pipVideoEl.muted = true;
      pipVideoEl.playsInline = true;
      pipVideoEl.autoplay = true;
      pipVideoEl.style.position = "fixed";
      pipVideoEl.style.left = "-9999px";
      pipVideoEl.style.top = "-9999px";
      pipVideoEl.style.width = "1px";
      pipVideoEl.style.height = "1px";
      pipVideoEl.srcObject = stream;
      document.body.appendChild(pipVideoEl);

      await pipVideoEl.play();
      await pipVideoEl.requestPictureInPicture();

      videoCanvasTimer = window.setInterval(drawCanvasMiniPlayer, 500);
      pipVideoEl.addEventListener(
        "leavepictureinpicture",
        () => {
          cleanupVideoPip();
          if (snapshot.mode === "video") {
            snapshot = { mode: "closed", host: null, pipWindow: null };
            emit();
          }
        },
        { once: true },
      );

      snapshot = { mode: "video", host: null, pipWindow: null };
      emit();
      return "video";
    } catch {
      cleanupVideoPip();
    }
  }

  return "unsupported";
}

export async function toggleExternalMiniPlayer(): Promise<void> {
  if (snapshot.mode !== "closed") {
    closeExternalMiniPlayer();
    return;
  }
  const res = await openExternalMiniPlayer();
  if (res === "unsupported") {
    usePlayer.getState().showToast({
      message: "Tu navegador bloqueó la ventana flotante externa aquí. Ábrelo desde la pestaña directa en Chrome/Edge.",
      kind: "info",
    });
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", () => {
    closeExternalMiniPlayer();
  });
}
