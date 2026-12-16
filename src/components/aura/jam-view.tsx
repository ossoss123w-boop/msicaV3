import { useEffect, useRef, useState } from "react";
import { Check, Copy, DoorOpen, Play, PlusCircle, Radio, Users } from "lucide-react";
import { createJamRoomApi, getJamRoomApi, joinJamRoomApi, syncJamRoomApi } from "@/lib/api";
import {
  HONEYPOT_FIELD_NAME,
  createCooldownGuard,
  isHoneypotFilled,
  validateDisplayName,
  validateJamCode,
} from "@/lib/form-security";
import { artwork, onArtworkError } from "@/lib/media";
import { playTrack } from "@/lib/playback";
import { useCurrentTrack, usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";
import type { JamQueueOrder, JamRoom } from "@/lib/types";

export function JamView() {
  const accountName = usePrefs((state) => state.accountName);
  const currentTrack = useCurrentTrack();
  const queue = usePlayer((state) => state.queue);
  const playing = usePlayer((state) => state.playing);
  const progress = usePlayer((state) => state.progress);
  const jamRoom = usePlayer((state) => state.jamRoom);
  const jamRole = usePlayer((state) => state.jamRole);
  const setJamState = usePlayer((state) => state.setJamState);
  const showToast = usePlayer((state) => state.showToast);

  const [hostName, setHostName] = useState(accountName || "DJ Host");
  const [queueOrder, setQueueOrder] = useState<JamQueueOrder>("fifo");
  const [allowGuestAdd, setAllowGuestAdd] = useState(true);
  const [allowGuestControl, setAllowGuestControl] = useState(false);

  const [joinCode, setJoinCode] = useState("");
  const [guestName, setGuestName] = useState(accountName || "Invitado");
  const [honeypot, setHoneypot] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cooldownRef = useRef(createCooldownGuard(1400));

  // Sync Jam room across tabs + polling while in a room
  useEffect(() => {
    if (!jamRoom?.code) return;
    const code = jamRoom.code;
    const ch = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(`bymonta-jam-${code}`) : null;

    if (ch) {
      ch.onmessage = (ev) => {
        const incoming = ev.data as JamRoom | undefined;
        if (!incoming?.code) return;
        setJamState(incoming);
        if (jamRole === "guest" && incoming.currentTrack && currentTrack?.id !== incoming.currentTrack.id) {
          void playTrack(incoming.currentTrack, incoming.queue.length ? incoming.queue : [incoming.currentTrack]);
        }
      };
    }

    const timer = window.setInterval(() => {
      if (jamRole === "host") {
        void syncJamRoomApi(code, {
          currentTrack,
          queue,
          playing,
          positionSec: progress,
          queueOrder,
          allowGuestAdd,
          allowGuestControl,
        }).then((updated) => {
          if (updated) {
            setJamState(updated, "host");
            ch?.postMessage(updated);
          }
        });
      } else {
        void getJamRoomApi(code).then((remote) => {
          if (!remote) return;
          setJamState(remote, "guest");
          if (remote.currentTrack && currentTrack?.id !== remote.currentTrack.id) {
            void playTrack(remote.currentTrack, remote.queue.length ? remote.queue : [remote.currentTrack]);
          }
        });
      }
    }, 3000);

    return () => {
      window.clearInterval(timer);
      ch?.close();
    };
  }, [
    jamRoom?.code,
    jamRole,
    currentTrack,
    queue,
    playing,
    progress,
    queueOrder,
    allowGuestAdd,
    allowGuestControl,
    setJamState,
  ]);

  async function handleCreate() {
    if (isHoneypotFilled(honeypot)) {
      setError("Solicitud bloqueada por protección antispam.");
      return;
    }
    const cd = cooldownRef.current.canProceed();
    if (!cd.allowed) {
      setError(`Espera ${cd.waitSec}s antes de intentarlo de nuevo.`);
      return;
    }
    const nameCheck = validateDisplayName(hostName, "Anfitrión");
    if (!nameCheck.ok) {
      setError(nameCheck.error ?? "Nombre de anfitrión inválido.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const room = await createJamRoomApi({
        hostName: nameCheck.value,
        queueOrder,
        allowGuestAdd,
        allowGuestControl,
        currentTrack,
        queue,
        playing,
        positionSec: progress,
        ...(honeypot ? { [HONEYPOT_FIELD_NAME]: honeypot } : {}),
      });
      setJamState(room, "host");
      showToast({ message: `Sala Jam ${room.code} abierta`, kind: "success" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo crear la sala.");
    } finally {
      setBusy(false);
    }
  }

  async function handleJoin() {
    if (isHoneypotFilled(honeypot)) {
      setError("Solicitud bloqueada por protección antispam.");
      return;
    }
    const cd = cooldownRef.current.canProceed();
    if (!cd.allowed) {
      setError(`Espera ${cd.waitSec}s antes de intentarlo de nuevo.`);
      return;
    }
    const codeCheck = validateJamCode(joinCode);
    if (!codeCheck.ok) {
      setError(codeCheck.error ?? "Escribe el código de la sala Jam.");
      return;
    }
    const nameCheck = validateDisplayName(guestName, "Invitado");
    if (!nameCheck.ok) {
      setError(nameCheck.error ?? "Nombre de invitado inválido.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const room = await joinJamRoomApi(codeCheck.value, nameCheck.value, honeypot);
      setJamState(room, "guest");
      if (room.currentTrack) {
        void playTrack(room.currentTrack, room.queue.length ? room.queue : [room.currentTrack]);
      }
      showToast({ message: `Conectado a la sala ${room.code}`, kind: "success" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sala no encontrada.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-4xl mx-auto">
      <div className="library-head">
        <div>
          <p className="kicker flex items-center gap-1.5">
            <Radio className="w-3.5 h-3.5" />
            Escuchar juntos (Jam)
          </p>
          <h2>Sesiones musicales compartidas en tiempo real</h2>
          <p className="text-xs text-[var(--color-muted)] mt-0.5">
            Crea una sala y comparte el código para escuchar la misma cola sincronizada con amigos.
          </p>
        </div>
      </div>

      {jamRoom ? (
        <div className="panel p-6 mt-5 space-y-5 border-[var(--color-accent)]">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <span className="text-xs uppercase tracking-wider font-semibold text-[var(--color-accent)]">
                {jamRole === "host" ? "Eres el anfitrión" : "Conectado como invitado"}
              </span>
              <div className="flex items-center gap-3 mt-1">
                <h3 className="text-3xl font-extrabold tracking-widest">{jamRoom.code}</h3>
                <button
                  type="button"
                  className="ghost-btn glass !min-h-9 text-xs"
                  onClick={() => {
                    void navigator.clipboard?.writeText(jamRoom.code);
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1800);
                  }}
                >
                  {copied ? <Check className="w-4 h-4 text-[var(--color-accent)]" /> : <Copy className="w-4 h-4" />}
                  <span>{copied ? "Copiado" : "Copiar código"}</span>
                </button>
              </div>
            </div>

            <button
              type="button"
              className="ghost-btn glass text-[var(--color-danger)] font-semibold"
              onClick={() => {
                setJamState(null, "none");
                showToast({ message: "Saliste de la sala Jam.", kind: "info" });
              }}
            >
              <DoorOpen className="w-4 h-4" />
              <span>{jamRole === "host" ? "Cerrar sala" : "Salir"}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Users className="w-4 h-4 text-[var(--color-muted)]" />
            <span className="text-xs text-[var(--color-muted)]">Oyentes ({jamRoom.listeners.length}):</span>
            {jamRoom.listeners.map((name) => (
              <span key={name} className="chip !min-h-7 text-xs">
                {name}
              </span>
            ))}
          </div>

          {jamRoom.currentTrack ? (
            <div className="p-3 rounded-2xl bg-[color-mix(in_oklab,var(--color-fg)_6%,transparent)] flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  className="w-14 h-14 rounded-xl object-cover shrink-0"
                  src={artwork(jamRoom.currentTrack)}
                  alt={`Portada de ${jamRoom.currentTrack.title} de ${jamRoom.currentTrack.artist}`}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={onArtworkError}
                />
                <div className="min-w-0">
                  <span className="block text-[11px] uppercase tracking-wider text-[var(--color-accent)] font-semibold">
                    Sonando en la sala
                  </span>
                  <strong className="block text-sm font-bold truncate">{jamRoom.currentTrack.title}</strong>
                  <span className="block text-xs text-[var(--color-muted)] truncate">{jamRoom.currentTrack.artist}</span>
                </div>
              </div>
              <button
                type="button"
                className="play-btn"
                onClick={() =>
                  void playTrack(
                    jamRoom.currentTrack!,
                    jamRoom.queue.length ? jamRoom.queue : [jamRoom.currentTrack!],
                  )
                }
                aria-label="Sincronizar reproducción"
              >
                <Play />
              </button>
            </div>
          ) : (
            <p className="note">Pon cualquier canción en reproducción para compartirla en la sala.</p>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-5">
          {/* Host Card */}
          <form
            noValidate
            className="panel p-5 space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void handleCreate();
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
              className="sr-only"
            />
            <div className="flex items-center gap-2.5">
              <PlusCircle className="w-5 h-5 text-[var(--color-accent)]" />
              <h3 className="text-lg font-bold">Crear sala Jam</h3>
            </div>
            <div>
              <label className="block text-xs text-[var(--color-muted)] mb-1" htmlFor="jam-host-name">
                Tu nombre
              </label>
              <input
                id="jam-host-name"
                className="w-full rounded-xl px-3 py-2 text-sm bg-[color-mix(in_oklab,var(--color-ink)_40%,transparent)] border border-[color-mix(in_oklab,var(--color-fg)_15%,transparent)]"
                value={hostName}
                onChange={(e) => {
                  setHostName(e.target.value);
                  if (error) setError(null);
                }}
                maxLength={32}
              />
            </div>

            <div>
              <span className="block text-xs text-[var(--color-muted)] mb-1.5">Orden de la cola</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  className={`chip !min-h-8 text-xs flex-1 ${
                    queueOrder === "fifo" ? "!bg-[var(--color-accent)] !text-[var(--color-accent-fg)]" : ""
                  }`}
                  onClick={() => setQueueOrder("fifo")}
                >
                  Por orden (FIFO)
                </button>
                <button
                  type="button"
                  className={`chip !min-h-8 text-xs flex-1 ${
                    queueOrder === "round_robin" ? "!bg-[var(--color-accent)] !text-[var(--color-accent-fg)]" : ""
                  }`}
                  onClick={() => setQueueOrder("round_robin")}
                >
                  Turnos alternos
                </button>
              </div>
            </div>

            <div className="space-y-2 text-sm">
              <label className="flex items-center justify-between cursor-pointer min-h-10">
                <span>Invitados pueden añadir canciones</span>
                <input
                  type="checkbox"
                  checked={allowGuestAdd}
                  onChange={(e) => setAllowGuestAdd(e.target.checked)}
                />
              </label>
              <label className="flex items-center justify-between cursor-pointer min-h-10">
                <span>Invitados pueden controlar reproducción</span>
                <input
                  type="checkbox"
                  checked={allowGuestControl}
                  onChange={(e) => setAllowGuestControl(e.target.checked)}
                />
              </label>
            </div>

            <button type="submit" className="solid-btn w-full" disabled={busy}>
              <Radio className="w-4 h-4" />
              <span>Crear sala y generar código</span>
            </button>
          </form>

          {/* Join Card */}
          <form
            noValidate
            className="panel p-5 space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void handleJoin();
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
              className="sr-only"
            />
            <div className="flex items-center gap-2.5">
              <Users className="w-5 h-5 text-[var(--color-accent)]" />
              <h3 className="text-lg font-bold">Unirse a una sala</h3>
            </div>
            <div>
              <label className="block text-xs text-[var(--color-muted)] mb-1" htmlFor="jam-code-input">
                Código de 6 caracteres
              </label>
              <input
                id="jam-code-input"
                className="w-full rounded-xl px-3 py-2 text-base font-bold uppercase tracking-widest bg-[color-mix(in_oklab,var(--color-ink)_40%,transparent)] border border-[color-mix(in_oklab,var(--color-fg)_15%,transparent)]"
                value={joinCode}
                onChange={(e) => {
                  setJoinCode(e.target.value.toUpperCase());
                  if (error) setError(null);
                }}
                placeholder="EJ: X4K9P2"
                maxLength={8}
                required
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--color-muted)] mb-1" htmlFor="jam-guest-name">
                Tu nombre
              </label>
              <input
                id="jam-guest-name"
                className="w-full rounded-xl px-3 py-2 text-sm bg-[color-mix(in_oklab,var(--color-ink)_40%,transparent)] border border-[color-mix(in_oklab,var(--color-fg)_15%,transparent)]"
                value={guestName}
                onChange={(e) => {
                  setGuestName(e.target.value);
                  if (error) setError(null);
                }}
                maxLength={32}
              />
            </div>
            <button type="submit" className="solid-btn w-full" disabled={busy}>
              <DoorOpen className="w-4 h-4" />
              <span>Entrar en la sala</span>
            </button>
          </form>
        </div>
      )}

      {error ? (
        <p className="form-error mt-3" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
