import { useState } from "react";
import { ArrowLeft, Cookie, FileText, Home, Search, ShieldCheck, Trash2 } from "lucide-react";
import { usePrivacyStore } from "@/lib/privacy-analytics";
import { usePlayer } from "@/lib/player";
import type { AppView } from "@/lib/types";

function RouteLink({
  href,
  view,
  children,
  className = "text-xs text-[var(--color-muted)] hover:text-[var(--color-fg)] hover:underline transition-colors",
}: {
  href: string;
  view: AppView;
  children: React.ReactNode;
  className?: string;
}) {
  const setView = usePlayer((state) => state.setView);
  return (
    <a
      href={href}
      className={className}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        setView(view);
      }}
    >
      {children}
    </a>
  );
}

export function PrivacyView() {
  const setView = usePlayer((state) => state.setView);
  const consent = usePrivacyStore((state) => state.consent);
  const metrics = usePrivacyStore((state) => state.metrics);
  const openPreferences = usePrivacyStore((state) => state.openPreferences);
  const clearAnalytics = usePrivacyStore((state) => state.clearAnalytics);
  const showToast = usePlayer((state) => state.showToast);

  return (
    <article className="max-w-3xl mx-auto space-y-5">
      <button type="button" className="back-btn" onClick={() => setView("home")}>
        <ArrowLeft className="w-4 h-4" />
        <span>Volver al inicio</span>
      </button>

      <header className="space-y-2">
        <p className="kicker flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5" />
          Privacidad y protección de datos
        </p>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Política de Privacidad y Cookies</h1>
        <p className="text-sm text-[var(--color-muted)]">
          Última actualización: diciembre de 2026. BY MONTA está diseñado para funcionar sin cuentas obligatorias ni
          rastreadores publicitarios de terceros.
        </p>
      </header>

      <section className="panel p-5 space-y-3">
        <h2 className="text-base font-bold">1. Qué datos se guardan en tu dispositivo</h2>
        <p className="text-sm text-[var(--color-muted)] leading-relaxed">
          Tus preferencias visuales (tema, foto de fondo, ecualizador), playlists creadas, canciones con Me gusta,
          pistas descargadas sin conexión y posición exacta de reproducción se almacenan exclusivamente en el navegador
          de tu dispositivo mediante <code>localStorage</code> e <code>IndexedDB</code>. Ningún tercero comercializa estos
          datos.
        </p>
      </section>

      <section className="panel p-5 space-y-3">
        <h2 className="text-base font-bold">2. Almacenamiento técnico vs. analítica de uso</h2>
        <ul className="space-y-2 text-sm text-[var(--color-muted)] list-disc pl-5">
          <li>
            <strong className="text-[var(--color-fg)]">Esenciales (siempre activas):</strong> guardan tu configuración
            de cookies, volumen, listas guardadas y audio offline para que el reproductor funcione correctamente.
          </li>
          <li>
            <strong className="text-[var(--color-fg)]">Analítica local opcional:</strong> solo si pulsas «Aceptar todo»
            se contabilizan de forma local vistas de secciones, búsquedas y reproducciones en tu propio dispositivo para
            que puedas consultar tus métricas en Ajustes.
          </li>
        </ul>

        <div className="pt-2 flex flex-wrap items-center gap-2.5">
          <button type="button" className="solid-btn text-xs" onClick={openPreferences}>
            <Cookie className="w-4 h-4" />
            <span>
              Configurar cookies ({consent.analytics ? "Analítica activa" : "Solo esenciales"})
            </span>
          </button>
          {metrics.tracksPlayed > 0 || metrics.searchesRun > 0 ? (
            <button
              type="button"
              className="ghost-btn glass text-xs"
              onClick={() => {
                clearAnalytics();
                showToast({ message: "Métricas de analítica borradas", kind: "success" });
              }}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Borrar analítica ({metrics.tracksPlayed} reproducciones)</span>
            </button>
          ) : null}
        </div>
      </section>

      <section className="panel p-5 space-y-3">
        <h2 className="text-base font-bold">3. Peticiones de red y seguridad HTTPS</h2>
        <p className="text-sm text-[var(--color-muted)] leading-relaxed">
          Al buscar canciones, importar playlists o cargar letras sincronizadas, BY MONTA realiza peticiones cifradas
          mediante HTTPS hacia nuestro servidor proxy sin almacenar contraseñas ni claves privadas en el navegador. Los
          formularios cuentan con validación estricta y limitación de frecuencia para evitar abusos automáticos.
        </p>
      </section>

      <section className="panel p-5 space-y-3">
        <h2 className="text-base font-bold">4. Tus derechos de control y borrado</h2>
        <p className="text-sm text-[var(--color-muted)] leading-relaxed">
          Puedes revocar el permiso de analítica o eliminar todo tu historial y archivos offline en cualquier momento
          desde la pestaña <strong>Privacidad</strong> en Configuración o desde tus{' '}
          <RouteLink href="/terminos" view="terms" className="text-[var(--color-accent)] font-semibold hover:underline">
            Términos de uso
          </RouteLink>
          .
        </p>
      </section>
    </article>
  );
}

export function TermsView() {
  const setView = usePlayer((state) => state.setView);

  return (
    <article className="max-w-3xl mx-auto space-y-5">
      <button type="button" className="back-btn" onClick={() => setView("home")}>
        <ArrowLeft className="w-4 h-4" />
        <span>Volver al inicio</span>
      </button>

      <header className="space-y-2">
        <p className="kicker flex items-center gap-1.5">
          <FileText className="w-3.5 h-3.5" />
          Condiciones de servicio
        </p>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Términos y Condiciones de Uso</h1>
        <p className="text-sm text-[var(--color-muted)]">
          Al utilizar BY MONTA aceptas las siguientes condiciones de uso personal y responsable.
        </p>
      </header>

      <section className="panel p-5 space-y-3">
        <h2 className="text-base font-bold">1. Uso personal de la aplicación</h2>
        <p className="text-sm text-[var(--color-muted)] leading-relaxed">
          BY MONTA es un reproductor web y aplicación móvil orientada al consumo personal de música, organización de
          playlists, escucha compartida en salas Jam y reproducción offline de archivos propios o en caché local.
        </p>
      </section>

      <section className="panel p-5 space-y-3">
        <h2 className="text-base font-bold">2. Contenidos externos y archivos propios</h2>
        <p className="text-sm text-[var(--color-muted)] leading-relaxed">
          Las búsquedas y reproducciones en línea consultan catálogos y transmisiones públicas de terceros (como
          SoundCloud, YouTube Music, Audius o LRCLIB) cuya disponibilidad puede variar. Al subir audio local o transferir
          listas de reproducción eres responsable de contar con los derechos o permisos de uso correspondientes.
        </p>
      </section>

      <section className="panel p-5 space-y-3">
        <h2 className="text-base font-bold">3. Uso legítimo y protección antispam</h2>
        <p className="text-sm text-[var(--color-muted)] leading-relaxed">
          Queda prohibido el uso automatizado masivo, el envío de enlaces maliciosos en comentarios o la saturación
          intencionada de la API de búsqueda, importación o salas Jam. El sistema aplica límites automáticos por IP para
          garantizar la estabilidad del servicio para todos los usuarios.
        </p>
      </section>

      <section className="panel p-5 space-y-3">
        <h2 className="text-base font-bold">4. Privacidad y modificaciones</h2>
        <p className="text-sm text-[var(--color-muted)] leading-relaxed">
          El tratamiento del almacenamiento local y la analítica opcional se rige por nuestra{' '}
          <RouteLink
            href="/privacidad"
            view="privacy"
            className="text-[var(--color-accent)] font-semibold hover:underline"
          >
            Política de Privacidad
          </RouteLink>
          . Nos reservamos el derecho a actualizar estas condiciones para reflejar mejoras técnicas o legales.
        </p>
      </section>
    </article>
  );
}

export function NotFoundView() {
  const setView = usePlayer((state) => state.setView);
  const setQuery = usePlayer((state) => state.setQuery);
  const [needle, setNeedle] = useState("");
  const [searchError, setSearchError] = useState<string | null>(null);
  const currentPath = typeof window !== "undefined" ? window.location.pathname : "/desconocida";

  return (
    <section className="max-w-xl mx-auto py-8 sm:py-12">
      <div className="panel p-6 sm:p-8 text-center space-y-5">
        <span className="inline-flex items-center justify-center px-3 py-1 rounded-full text-xs font-bold bg-[color-mix(in_oklab,var(--color-accent)_18%,transparent)] text-[var(--color-accent)]">
          Error 404
        </span>
        <div className="space-y-2">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Esta ruta no existe en BY MONTA</h1>
          <p className="text-sm text-[var(--color-muted)]">
            No pudimos encontrar <code>{currentPath}</code>. Es posible que el enlace haya cambiado o esté mal escrito.
          </p>
        </div>

        <form
          className="space-y-1.5"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            const q = needle.trim();
            if (q.length < 2) {
              setSearchError("Escribe al menos 2 caracteres para buscar.");
              return;
            }
            setSearchError(null);
            setQuery(q);
            setView("search");
          }}
        >
          <div className="flex gap-2">
            <input
              type="search"
              value={needle}
              onChange={(e) => {
                setNeedle(e.target.value);
                if (searchError) setSearchError(null);
              }}
              placeholder="Buscar una canción o artista..."
              aria-label="Buscar desde la página 404"
              required
              className="flex-1 rounded-xl px-3.5 py-2.5 text-sm bg-[color-mix(in_oklab,var(--color-ink)_40%,transparent)] border border-[color-mix(in_oklab,var(--color-fg)_16%,transparent)]"
            />
            <button type="submit" className="ghost-btn glass text-xs">
              <Search className="w-4 h-4" />
              <span>Buscar</span>
            </button>
          </div>
          {searchError ? (
            <p className="form-error text-left" role="alert">
              {searchError}
            </p>
          ) : null}
        </form>

        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <button type="button" className="solid-btn" onClick={() => setView("home")}>
            <Home className="w-4 h-4" />
            <span>Volver al inicio</span>
          </button>
          <button type="button" className="ghost-btn glass text-xs" onClick={() => setView("explore")}>
            Explorar música
          </button>
        </div>
      </div>
    </section>
  );
}
