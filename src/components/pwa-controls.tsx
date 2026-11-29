import { useState } from "react";
import { Download, Smartphone, WifiOff, X } from "lucide-react";
import { useOnlineStatus, usePWAInstall } from "@/lib/use-pwa-install";

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button type="button" className="ghost-btn glass install-btn" onClick={() => void install()}>
        <Download />
        <span className="full-label">Instalar app</span>
        <span className="short-label">Instalar</span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        className="ghost-btn glass install-btn"
        aria-label="Cómo instalar en el móvil"
        onClick={() => setShowGuide(true)}
      >
        <Smartphone />
        <span className="full-label">{isIOS ? "Instalar en iOS" : "App móvil"}</span>
        <span className="short-label">App</span>
      </button>

      {showGuide ? (
        <div className="dialog-overlay" onClick={() => setShowGuide(false)}>
          <div
            className="dialog-content glass"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pwa-guide-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="dialog-head">
              <div>
                <h2 id="pwa-guide-title">Instalar BY MONTA en tu móvil</h2>
                <p className="note">Úsala como app en tu pantalla de inicio y con controles en pantalla de bloqueo.</p>
              </div>
              <button type="button" className="icon-btn" aria-label="Cerrar" onClick={() => setShowGuide(false)}>
                <X />
              </button>
            </div>
            <div className="guide-steps">
              {isIOS ? (
                <>
                  <p className="note">
                    1. Abre esta página en <strong>Safari</strong> y pulsa el botón <strong>Compartir</strong>.
                  </p>
                  <p className="note">
                    2. Desliza y toca <strong>Añadir a pantalla de inicio</strong>.
                  </p>
                </>
              ) : (
                <>
                  <p className="note">
                    1. En <strong>Chrome</strong> (Android), abre el menú <strong>⋮</strong> arriba a la derecha.
                  </p>
                  <p className="note">
                    2. Toca <strong>Instalar aplicación</strong> o <strong>Añadir a pantalla de inicio</strong>.
                  </p>
                </>
              )}
              <p className="note">
                Consejo: todas las canciones siguen activas en <strong>2º plano</strong> con controles de avanzar,
                retroceder y pausar en la pantalla de bloqueo, y tus archivos subidos funcionan incluso sin conexión.
              </p>
            </div>
            <button type="button" className="solid-btn guide-close" onClick={() => setShowGuide(false)}>
              Entendido
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="offline-pill glass" role="status" aria-live="polite">
      <WifiOff />
      <span>Sin conexión — Tus canciones locales siguen disponibles</span>
    </div>
  );
}
