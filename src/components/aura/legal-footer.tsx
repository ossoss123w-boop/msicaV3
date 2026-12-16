import { usePlayer } from "@/lib/player";
import { usePrivacyStore } from "@/lib/privacy-analytics";
import type { AppView } from "@/lib/types";

function RouteLink({
  href,
  view,
  children,
}: {
  href: string;
  view: AppView;
  children: React.ReactNode;
}) {
  const setView = usePlayer((state) => state.setView);
  return (
    <a
      href={href}
      className="text-xs text-[var(--color-muted)] hover:text-[var(--color-fg)] hover:underline transition-colors"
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

export function LegalFooter() {
  const openPreferences = usePrivacyStore((state) => state.openPreferences);
  return (
    <footer
      aria-label="Enlaces legales y navegación"
      className="mt-10 pt-5 pb-3 border-t border-[color-mix(in_oklab,var(--color-fg)_10%,transparent)] flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--color-muted)]"
    >
      <span>© {new Date().getFullYear()} BY MONTA · Reproductor musical privado</span>
      <nav aria-label="Navegación legal" className="flex flex-wrap items-center gap-4">
        <RouteLink href="/privacidad" view="privacy">
          Privacidad
        </RouteLink>
        <RouteLink href="/terminos" view="terms">
          Términos
        </RouteLink>
        <button
          type="button"
          className="text-xs text-[var(--color-muted)] hover:text-[var(--color-fg)] hover:underline bg-transparent border-0 p-0"
          onClick={openPreferences}
        >
          Cookies
        </button>
        <RouteLink href="/explorar" view="explore">
          Explorar
        </RouteLink>
        <RouteLink href="/transferir" view="transfer">
          Transferir
        </RouteLink>
      </nav>
    </footer>
  );
}
