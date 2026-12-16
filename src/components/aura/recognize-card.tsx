import { useEffect, useRef, useState } from "react";
import { Mic, Search, X } from "lucide-react";
import { HONEYPOT_FIELD_NAME, isHoneypotFilled, validateSearchInput } from "@/lib/form-security";
import { usePlayer } from "@/lib/player";
import { usePrivacyStore } from "@/lib/privacy-analytics";

export function RecognizeCard() {
  const open = usePlayer((state) => state.recognizeOpen);
  const setOpen = usePlayer((state) => state.setRecognizeOpen);
  const setQuery = usePlayer((state) => state.setQuery);
  const setView = usePlayer((state) => state.setView);

  const [listening, setListening] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [bars, setBars] = useState<number[]>(() => new Array(16).fill(0.16));
  const [lyricText, setLyricText] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number>(0);

  useEffect(() => {
    if (!open) {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      window.cancelAnimationFrame(rafRef.current);
      setListening(false);
      setMicError(null);
      return;
    }

    let cancelled = false;
    async function startMic() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setMicError("El micrófono no está disponible en este navegador. Puedes buscar por un trozo de letra abajo.");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        setListening(true);
        const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return;
        const ctx = new Ctor();
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        src.connect(analyser);
        const buf = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          if (cancelled) return;
          analyser.getByteFrequencyData(buf);
          setBars(Array.from({ length: 16 }, (_, i) => Math.max(0.14, (buf[i] ?? 0) / 255)));
          rafRef.current = window.requestAnimationFrame(tick);
        };
        tick();
      } catch {
        setMicError("No se otorgó permiso de micrófono. Escribe un fragmento de letra o artista para identificarla.");
      }
    }
    void startMic();

    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      window.cancelAnimationFrame(rafRef.current);
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="dialog-overlay z-[60]" onClick={() => setOpen(false)}>
      <div className="dialog-content glass !max-w-md space-y-4" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Reconocer canción">
        <div className="dialog-head">
          <div>
            <h2>Reconocer canción</h2>
            <p className="note">Escucha audio ambiente o busca por fragmento de letra.</p>
          </div>
          <button type="button" className="icon-btn" aria-label="Cerrar" onClick={() => setOpen(false)}>
            <X />
          </button>
        </div>

        <div className="panel p-5 flex flex-col items-center gap-3">
          <div className={`w-16 h-16 rounded-full grid place-items-center bg-[color-mix(in_oklab,var(--color-accent)_22%,transparent)] text-[var(--color-accent)] ${listening ? "animate-pulse" : ""}`}>
            <Mic className="w-7 h-7" />
          </div>
          <div className="vis-bars">
            {bars.map((v, i) => (
              <span key={i} style={{ height: `${Math.round(v * 100)}%` }} />
            ))}
          </div>
          {micError ? (
            <p className="text-xs text-center text-[var(--color-muted)]">{micError}</p>
          ) : (
            <p className="text-xs text-[var(--color-muted)]">
              {listening ? "Escuchando sonido ambiental…" : "Activando micrófono…"}
            </p>
          )}
        </div>

        <form
          className="space-y-2"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (isHoneypotFilled(honeypot)) return;
            const check = validateSearchInput(lyricText);
            if (!check.ok) {
              setFormError(check.error ?? "Escribe al menos 2 caracteres de la letra.");
              return;
            }
            setFormError(null);
            usePrivacyStore.getState().trackEvent("search", check.value);
            setQuery(check.value);
            setOpen(false);
            setView("search");
          }}
        >
          <input
            type="text"
            name={HONEYPOT_FIELD_NAME}
            value={honeypot}
            onChange={(e) => setHoneypot(e.target.value)}
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
            className="sr-file"
          />
          <label className="text-xs text-[var(--color-muted)] block" htmlFor="recognize-lyric">
            O escribe una frase que recuerdes de la letra
          </label>
          <div className="url-row !mt-1">
            <input
              id="recognize-lyric"
              value={lyricText}
              onChange={(e) => {
                setLyricText(e.target.value);
                if (formError) setFormError(null);
              }}
              placeholder="Ej: quédate que la noche sin ti duele..."
              maxLength={120}
            />
            <button type="submit" className="solid-btn">
              <Search className="w-4 h-4" />
              <span>Identificar</span>
            </button>
          </div>
          {formError ? (
            <p className="form-error" role="alert">
              {formError}
            </p>
          ) : null}
        </form>
      </div>
    </div>
  );
}
