import { useEffect, useState } from "react";
import { Cookie, ShieldCheck, SlidersHorizontal, X } from "lucide-react";
import { usePrivacyStore } from "@/lib/privacy-analytics";
import { usePlayer } from "@/lib/player";

export function CookieBanner() {
  const consent = usePrivacyStore((state) => state.consent);
  const preferencesOpen = usePrivacyStore((state) => state.preferencesOpen);
  const acceptAll = usePrivacyStore((state) => state.acceptAll);
  const rejectOptional = usePrivacyStore((state) => state.rejectOptional);
  const saveConsent = usePrivacyStore((state) => state.saveConsent);
  const openPreferences = usePrivacyStore((state) => state.openPreferences);
  const closePreferences = usePrivacyStore((state) => state.closePreferences);
  const setView = usePlayer((state) => state.setView);

  const [analyticsOptIn, setAnalyticsOptIn] = useState(consent.analytics);

  useEffect(() => {
    setAnalyticsOptIn(consent.analytics);
  }, [consent.analytics, preferencesOpen]);

  return (
    <>
      {!consent.decided && !preferencesOpen ? (
        <aside
          role="dialog"
          aria-live="polite"
          aria-label="Aviso de cookies y almacenamiento local"
          className="cookie-banner glass"
        >
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <Cookie className="w-4 h-4 text-[var(--color-accent)] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0 text-xs leading-relaxed">
              <strong className="font-semibold text-[var(--color-fg)]">Privacidad y cookies</strong>
              <span className="text-[var(--color-muted)]">
                {" "}
                Usamos almacenamiento esencial para tus listas y analítica local opcional. Consulta{" "}
                <a
                  href="/privacidad"
                  className="text-[var(--color-accent)] font-semibold hover:underline"
                  onClick={(e) => {
                    e.preventDefault();
                    setView("privacy");
                  }}
                >
                  Privacidad
                </a>
                .
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              className="ghost-btn glass !min-h-8 !px-2.5 text-xs"
              onClick={openPreferences}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Configurar</span>
            </button>
            <button
              type="button"
              className="ghost-btn glass !min-h-8 !px-2.5 text-xs"
              onClick={rejectOptional}
            >
              Solo esenciales
            </button>
            <button
              type="button"
              className="solid-btn !min-h-8 !px-3 text-xs"
              onClick={acceptAll}
            >
              Aceptar todo
            </button>
          </div>
        </aside>
      ) : null}

      {preferencesOpen ? (
        <div className="dialog-overlay z-[65]" onClick={closePreferences}>
          <div
            className="dialog-content glass !max-w-md space-y-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cookie-prefs-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="dialog-head">
              <div>
                <h2 id="cookie-prefs-title">Preferencias de privacidad</h2>
                <p className="note">Elige qué almacenamiento y métricas puede guardar tu navegador.</p>
              </div>
              <button
                type="button"
                className="icon-btn !w-8 !h-8"
                aria-label="Cerrar preferencias"
                onClick={closePreferences}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="panel p-3.5 flex items-center justify-between gap-3">
              <div>
                <strong className="block text-sm font-semibold">Esenciales del reproductor</strong>
                <span className="block text-xs text-[var(--color-muted)]">
                  Playlists, ajustes de sonido, tema y modo offline.
                </span>
              </div>
              <span className="text-xs font-semibold text-[var(--color-accent)] shrink-0">Siempre activas</span>
            </div>

            <button
              type="button"
              className="panel p-3.5 w-full flex items-center justify-between gap-3 text-left"
              aria-pressed={analyticsOptIn}
              onClick={() => setAnalyticsOptIn((prev) => !prev)}
            >
              <div>
                <strong className="block text-sm font-semibold">Analítica de uso local</strong>
                <span className="block text-xs text-[var(--color-muted)]">
                  Contadores locales de reproducciones, búsquedas e importaciones sin terceros.
                </span>
              </div>
              <span className={analyticsOptIn ? "switch is-on" : "switch"} aria-hidden="true" />
            </button>

            <div className="flex items-center justify-between text-xs text-[var(--color-muted)]">
              <a
                href="/privacidad"
                className="hover:text-[var(--color-fg)] hover:underline inline-flex items-center gap-1"
                onClick={(e) => {
                  e.preventDefault();
                  closePreferences();
                  setView("privacy");
                }}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Política de Privacidad</span>
              </a>
              <a
                href="/terminos"
                className="hover:text-[var(--color-fg)] hover:underline"
                onClick={(e) => {
                  e.preventDefault();
                  closePreferences();
                  setView("terms");
                }}
              >
                Términos de uso
              </a>
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button
                type="button"
                className="ghost-btn glass !min-h-9 text-xs"
                onClick={rejectOptional}
              >
                Rechazar opcionales
              </button>
              <button
                type="button"
                className="solid-btn !min-h-9 text-xs"
                onClick={() => saveConsent(analyticsOptIn)}
              >
                Guardar preferencias
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
