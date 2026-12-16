import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Settings, X } from "lucide-react";
import { validateBgImageUrl } from "@/lib/form-security";
import { usePrefs } from "@/lib/prefs";
import type { SceneId } from "@/lib/types";

const PRESETS: { id: SceneId; label: string }[] = [
  { id: "bruma", label: "Bruma" },
  { id: "nocturno", label: "Nocturno" },
  { id: "brasa", label: "Brasa" },
  { id: "niebla", label: "Niebla" },
  { id: "marea", label: "Marea" },
];

function compressImage(file: File) {
  return new Promise<string>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const max = 1400;
      const scale = Math.min(1, max / Math.max(image.width, image.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext("2d");
      if (!context) {
        URL.revokeObjectURL(url);
        reject(new Error("canvas"));
        return;
      }
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL("image/jpeg", 0.72);
      URL.revokeObjectURL(url);
      if (data.length > 750_000) {
        reject(new Error("grande"));
        return;
      }
      resolve(data);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("imagen"));
    };
    image.src = url;
  });
}

function Toggle({
  label,
  hint,
  on,
  onClick,
}: {
  label: string;
  hint: string;
  on: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className="toggle-row" aria-pressed={on} onClick={onClick}>
      <span>
        <strong>{label}</strong>
        <span className="track-artist">{hint}</span>
      </span>
      <span className={on ? "switch is-on" : "switch"} aria-hidden="true" />
    </button>
  );
}

export function SettingsButton() {
  const scene = usePrefs((state) => state.scene);
  const imageUrl = usePrefs((state) => state.imageUrl);
  const motion = usePrefs((state) => state.motion);
  const compact = usePrefs((state) => state.compact);
  const glassBlur = usePrefs((state) => state.glassBlur);
  const setScene = usePrefs((state) => state.setScene);
  const setImageUrl = usePrefs((state) => state.setImageUrl);
  const setMotion = usePrefs((state) => state.setMotion);
  const setCompact = usePrefs((state) => state.setCompact);
  const setGlassBlur = usePrefs((state) => state.setGlassBlur);
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);

  return (
    <Dialog.Root>
      <Dialog.Trigger type="button" className="icon-btn gear-btn" aria-label="Personalizar fondo">
        <Settings />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content glass" aria-describedby="bg-ayuda">
          <div className="dialog-head">
            <div>
              <Dialog.Title asChild>
                <h2>Personalizar fondo</h2>
              </Dialog.Title>
              <Dialog.Description id="bg-ayuda" className="note">
                Elige un degradado o pon una foto tuya detrás de los paneles.
              </Dialog.Description>
            </div>
            <Dialog.Close className="icon-btn" aria-label="Cerrar">
              <X />
            </Dialog.Close>
          </div>
          <div className="swatch-grid">
            {PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={scene === preset.id ? `swatch scene-${preset.id} is-selected` : `swatch scene-${preset.id}`}
                onClick={() => {
                  setError(null);
                  setScene(preset.id);
                }}
              >
                <span>{preset.label}</span>
              </button>
            ))}
          </div>
          <label className="solid-btn file-btn">
            Subir imagen
            <input
              className="sr-file"
              type="file"
              accept="image/*"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                void compressImage(file)
                  .then((data) => {
                    setImageUrl(data);
                    setScene("image");
                    setError(null);
                  })
                  .catch(() => setError("No se pudo usar esa imagen. Prueba con una más pequeña."));
              }}
            />
          </label>
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              const check = validateBgImageUrl(url);
              if (!check.ok) {
                setError(check.error ?? "Introduce una URL válida.");
                return;
              }
              setImageUrl(check.value);
              setScene("image");
              setError(null);
            }}
          >
            <label className="field-label" htmlFor="bg-url">
              O pega la URL de una imagen
            </label>
            <div className="url-row">
              <input
                id="bg-url"
                value={url}
                onChange={(event) => {
                  setUrl(event.target.value);
                  if (error) setError(null);
                }}
                placeholder="https://"
                inputMode="url"
                maxLength={500}
              />
              <button type="submit" className="solid-btn">
                Usar
              </button>
            </div>
          </form>
          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
          {scene === "image" && imageUrl ? (
            <button
              type="button"
              className="text-btn"
              onClick={() => {
                setImageUrl(null);
                setScene("nocturno");
              }}
            >
              Quitar imagen
            </button>
          ) : null}
          <div className="toggle-list">
            <Toggle label="Animaciones" hint="Movimiento de tarjetas y fondo" on={motion} onClick={() => setMotion(!motion)} />
            <Toggle label="Modo compacto" hint="Menos aire entre paneles" on={compact} onClick={() => setCompact(!compact)} />
            <div className="py-2 px-0.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <strong className="block text-sm font-semibold">Modo desenfocado</strong>
                  <span className="track-artist">Desenfoque en barra izquierda, reproductor y paneles</span>
                </div>
                <span className="text-xs font-mono font-semibold text-[var(--color-accent)]">{glassBlur}%</span>
              </div>
              <input
                type="range"
                className="range"
                aria-label="Modo desenfocado"
                min={0}
                max={100}
                step={1}
                value={glassBlur}
                style={{
                  background: `linear-gradient(to right, var(--color-accent) ${glassBlur}%, color-mix(in oklab, var(--color-fg) 22%, transparent) ${glassBlur}%)`,
                }}
                onChange={(event) => setGlassBlur(Number(event.target.value))}
              />
            </div>
          </div>
          <p className="note">
            Incluye controles multimedia en pantalla de bloqueo y reproducción sin conexión para los archivos MP3 que
            subas en Biblioteca.
          </p>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
