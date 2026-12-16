import {
  ArrowLeftRight,
  Cloud,
  CloudOff,
  History,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldCheck,
  User,
} from "lucide-react";
import { notifyCloudAccountNameChanged } from "@/lib/cloud-sync-bridge";
import { useAuthStore } from "@/lib/cloud-sync";
import { usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";

export function AccountPanelCard({
  compact = false,
  onCloseSheet,
}: {
  compact?: boolean;
  onCloseSheet?: () => void;
}) {
  const user = useAuthStore((s) => s.user);
  const authReady = useAuthStore((s) => s.authReady);
  const authLoading = useAuthStore((s) => s.authLoading);
  const syncing = useAuthStore((s) => s.syncing);
  const lastSyncedAt = useAuthStore((s) => s.lastSyncedAt);
  const cloudError = useAuthStore((s) => s.cloudError);
  const signInWithGoogle = useAuthStore((s) => s.signInWithGoogle);
  const signOutAccount = useAuthStore((s) => s.signOutAccount);
  const syncNow = useAuthStore((s) => s.syncNow);
  const clearCloudError = useAuthStore((s) => s.clearCloudError);

  const accountName = usePrefs((s) => s.accountName);
  const liked = usePrefs((s) => s.liked);
  const userPlaylists = usePrefs((s) => s.userPlaylists);
  const recents = usePrefs((s) => s.recents);
  const offlineTrackIds = usePrefs((s) => s.offlineTrackIds);
  const localTrackIds = usePrefs((s) => s.localTrackIds);
  const updatePrefs = usePrefs((s) => s.updatePrefs);

  const setView = usePlayer((s) => s.setView);

  return (
    <div className="space-y-4">
      {/* Main Auth + Sync Card */}
      <div className="panel p-5 space-y-4">
        {user ? (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={`Avatar de ${user.displayName}`}
                  className="w-14 h-14 rounded-full object-cover border border-[color-mix(in_oklab,var(--color-accent)_45%,transparent)] shrink-0"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-14 h-14 rounded-full grid place-items-center bg-[color-mix(in_oklab,var(--color-accent)_18%,transparent)] text-[var(--color-accent)] shrink-0">
                  <User className="w-6 h-6" />
                </div>
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <strong className="text-base font-bold truncate">{user.displayName}</strong>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[color-mix(in_oklab,var(--color-accent)_18%,transparent)] text-[var(--color-accent)]">
                    <ShieldCheck className="w-3 h-3" />
                    <span>Cuenta conectada</span>
                  </span>
                </div>
                {user.email ? <p className="text-xs text-[var(--color-muted)] truncate mt-0.5">{user.email}</p> : null}
                <p className="text-[11px] text-[var(--color-muted)] mt-1 flex items-center gap-1.5">
                  <Cloud className="w-3.5 h-3.5 text-[var(--color-accent)]" />
                  <span>
                    {syncing
                      ? "Sincronizando tus playlists e historial…"
                      : lastSyncedAt
                        ? `Última sincronización: ${new Date(lastSyncedAt).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })}`
                        : "Listo para guardar playlists e historial en tu cuenta"}
                  </span>
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="solid-btn !min-h-10 text-xs"
                disabled={syncing}
                onClick={() => void syncNow()}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} />
                <span>{syncing ? "Sincronizando…" : "Sincronizar ahora"}</span>
              </button>
              <button
                type="button"
                className="ghost-btn glass !min-h-10 text-xs"
                disabled={authLoading}
                onClick={() => void signOutAccount()}
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Cerrar sesión</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5 min-w-0">
              <div className="w-12 h-12 rounded-2xl grid place-items-center bg-[color-mix(in_oklab,var(--color-accent)_16%,transparent)] text-[var(--color-accent)] shrink-0">
                <CloudOff className="w-6 h-6" />
              </div>
              <div className="min-w-0">
                <strong className="block text-base font-bold">Guarda tus playlists y tu historial en la nube</strong>
                <p className="text-xs text-[var(--color-muted)] mt-1 leading-relaxed">
                  Inicia sesión con tu cuenta de Google para no perder tus playlists ni tus últimas 35 canciones escuchadas aunque cambies de móvil o navegador.
                </p>
              </div>
            </div>
            <button
              type="button"
              className="solid-btn shrink-0 !min-h-11"
              disabled={!authReady || authLoading}
              onClick={() => {
                clearCloudError();
                void signInWithGoogle();
              }}
            >
              <LogIn className="w-4 h-4" />
              <span>{authLoading ? "Conectando…" : "Iniciar sesión con Google"}</span>
            </button>
          </div>
        )}

        {cloudError ? (
          <div
            role="alert"
            className="p-3 rounded-xl border border-[color-mix(in_oklab,var(--color-danger)_50%,transparent)] bg-[color-mix(in_oklab,var(--color-danger)_14%,transparent)] text-xs text-[var(--color-fg)] flex items-start justify-between gap-3"
          >
            <span>{cloudError}</span>
            <button type="button" className="text-xs underline shrink-0" onClick={clearCloudError}>
              Cerrar
            </button>
          </div>
        ) : null}

        <div className="pt-2 border-t border-[color-mix(in_oklab,var(--color-fg)_10%,transparent)]">
          <label className="block text-xs text-[var(--color-muted)] mb-1">
            Nombre visible en BY MONTA y salas Jam
          </label>
          <input
            className="w-full rounded-xl px-3 py-2 text-sm bg-[color-mix(in_oklab,var(--color-ink)_35%,transparent)] border border-[color-mix(in_oklab,var(--color-fg)_15%,transparent)]"
            value={accountName}
            onChange={(e) => {
              const next = e.target.value.slice(0, 40);
              updatePrefs({ accountName: next });
              notifyCloudAccountNameChanged(next);
            }}
            maxLength={40}
            placeholder="Tu nombre"
          />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
          <div className="p-3 rounded-xl bg-[color-mix(in_oklab,var(--color-fg)_6%,transparent)]">
            <strong className="block text-lg font-bold">{userPlaylists.length}</strong>
            <span className="text-xs text-[var(--color-muted)]">Playlists</span>
          </div>
          <div className="p-3 rounded-xl bg-[color-mix(in_oklab,var(--color-fg)_6%,transparent)]">
            <strong className="block text-lg font-bold">{recents.length}</strong>
            <span className="text-xs text-[var(--color-muted)]">Historial reciente</span>
          </div>
          <div className="p-3 rounded-xl bg-[color-mix(in_oklab,var(--color-fg)_6%,transparent)]">
            <strong className="block text-lg font-bold">{liked.length}</strong>
            <span className="text-xs text-[var(--color-muted)]">Me gusta</span>
          </div>
          <div className="p-3 rounded-xl bg-[color-mix(in_oklab,var(--color-fg)_6%,transparent)]">
            <strong className="block text-lg font-bold">{offlineTrackIds.length + localTrackIds.length}</strong>
            <span className="text-xs text-[var(--color-muted)]">Offline</span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            type="button"
            className="ghost-btn glass w-full"
            onClick={() => {
              onCloseSheet?.();
              setView("history");
            }}
          >
            <History className="w-4 h-4" />
            <span>Ver historial ({recents.length})</span>
          </button>
          <button
            type="button"
            className="solid-btn w-full"
            onClick={() => {
              onCloseSheet?.();
              setView("transfer");
            }}
          >
            <ArrowLeftRight className="w-4 h-4" />
            <span>Transferir playlists</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function AccountView() {
  return (
    <div className="space-y-4">
      <div className="library-head">
        <div>
          <h2>Cuenta y sincronización</h2>
          <p className="note">Guarda tus playlists y tus últimas canciones escuchadas con tu cuenta de Google</p>
        </div>
      </div>
      <AccountPanelCard />
    </div>
  );
}
