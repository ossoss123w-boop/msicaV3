import { APP_ICONS } from "@/lib/eq-presets";
import { usePrefs } from "@/lib/prefs";

/** Icono dinámico de la app según el estilo elegido en Ajustes > Icono de la app. */
export function Logo({ className }: { className?: string }) {
  const appIcon = usePrefs((state) => state.appIcon);
  const src = APP_ICONS.find((icon) => icon.id === appIcon)?.badgeUrl ?? "/brand-mark.png";
  return <img className={className} src={src} alt="Logotipo de BY MONTA" draggable={false} />;
}
