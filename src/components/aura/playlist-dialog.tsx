import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Plus, X } from "lucide-react";
import { importSpotifyPlaylistApi, type SpotifyImportProgress } from "@/lib/api";
import {
  HONEYPOT_FIELD_NAME,
  createCooldownGuard,
  isHoneypotFilled,
  validatePlaylistName,
  validateSpotifyUrlInput,
} from "@/lib/form-security";
import { usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";
import { usePrivacyStore } from "@/lib/privacy-analytics";

export function NewPlaylistButton({ className = "plus-btn" }: { className?: string }) {
  const createPlaylist = usePrefs((state) => state.createPlaylist);
  const importPlaylist = usePrefs((state) => state.importPlaylist);
  const setView = usePlayer((state) => state.setView);
  const setFocus = usePlayer((state) => state.setLibraryFocus);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [progress, setProgress] = useState<SpotifyImportProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [cooldown] = useState(() => createCooldownGuard(1400));

  function openPlaylist(id: string) {
    setOpen(false);
    setFocus(id);
    setView("playlist");
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setError(null);
          setNote(null);
          setProgress(null);
          setBusy(false);
          setHoneypot("");
        }
      }}
    >
      <Dialog.Trigger className={className} type="button" aria-label="Nueva playlist">
        <Plus />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content glass" aria-describedby="playlist-ayuda">
          <div className="dialog-head">
            <div>
              <Dialog.Title asChild>
                <h2>Nueva playlist</h2>
              </Dialog.Title>
              <Dialog.Description id="playlist-ayuda" className="note">
                Créala vacía o pega un enlace de playlist, álbum o canción de Spotify. Importa todas las canciones.
              </Dialog.Description>
            </div>
            <Dialog.Close className="icon-btn" aria-label="Cerrar">
              <X />
            </Dialog.Close>
          </div>
          <form
            className="create-row"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (isHoneypotFilled(honeypot)) return;
              const check = validatePlaylistName(name);
              if (!check.ok) {
                setError(check.error ?? "Escribe un nombre válido.");
                return;
              }
              const id = createPlaylist(check.value);
              if (!id) {
                setError("No se pudo crear la playlist.");
                return;
              }
              setName("");
              setError(null);
              openPlaylist(id);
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
            <input
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                if (error) setError(null);
              }}
              placeholder="Nombre"
              aria-label="Nombre de la playlist"
              maxLength={60}
            />
            <button type="submit" className="solid-btn">
              Crear
            </button>
          </form>
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (isHoneypotFilled(honeypot)) return;
              const check = validateSpotifyUrlInput(url);
              if (!check.ok) {
                setError(check.error ?? "Introduce un enlace válido de Spotify.");
                return;
              }
              const guard = cooldown.canProceed();
              if (!guard.allowed) {
                setError(`Espera ${guard.waitSec}s antes de iniciar otra importación.`);
                return;
              }
              setError(null);
              setNote(null);
              setProgress(null);
              setBusy(true);
              void importSpotifyPlaylistApi(check.value, (p) => setProgress(p))
                .then((result) => {
                  const id = importPlaylist(result.name, result.tracks);
                  if (!id) {
                    setError("No se pudo guardar la playlist.");
                    return;
                  }
                  usePrivacyStore.getState().trackEvent("playlist_import", "spotify");
                  setUrl("");
                  setNote(
                    result.tracks.length < result.requested
                      ? `Se añadieron ${result.tracks.length} de ${result.requested} canciones.`
                      : `Lista lista con ${result.tracks.length} canciones.`,
                  );
                  openPlaylist(id);
                })
                .catch((reason: unknown) => {
                  setError(reason instanceof Error ? reason.message : "No se pudo importar.");
                })
                .finally(() => {
                  setBusy(false);
                  setProgress(null);
                });
            }}
          >
            <label className="field-label" htmlFor="spotify-url">
              Enlace de Spotify
            </label>
            <div className="url-row">
              <input
                id="spotify-url"
                value={url}
                onChange={(event) => {
                  setUrl(event.target.value);
                  if (error) setError(null);
                }}
                placeholder="https://open.spotify.com/playlist/…"
                inputMode="url"
                aria-label="Enlace de playlist de Spotify"
                maxLength={400}
              />
              <button type="submit" className="solid-btn" disabled={busy}>
                {busy ? "…" : "Importar"}
              </button>
            </div>
          </form>
          {busy ? (
            <p className="note" aria-live="polite">
              {progress && progress.total > 0
                ? `Importando ${progress.done} de ${progress.total} canciones${progress.name ? ` de «${progress.name}»` : ""}…`
                : "Leyendo canciones de Spotify…"}
            </p>
          ) : null}
          {note ? <p className="note">{note}</p> : null}
          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
