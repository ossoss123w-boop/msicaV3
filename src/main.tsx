import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import { AppErrorBoundary } from "./components/aura/error-boundary";
import { isCapacitorNativeRuntime } from "./lib/api-url";
import App from "./App.tsx";
import "./index.css";

function isLocalHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    !h ||
    h === "localhost" ||
    h === "127.0.0.1" ||
    h === "0.0.0.0" ||
    h === "[::1]" ||
    h.endsWith(".local") ||
    /^10\./.test(h) ||
    /^192\.168\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(h)
  );
}

const isNative =
  typeof window !== "undefined" &&
  isCapacitorNativeRuntime({
    protocol: window.location?.protocol,
    hasCapacitorNative: Boolean(
      (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.(),
    ),
  });

if (
  typeof window !== "undefined" &&
  !isNative &&
  window.location.protocol === "http:" &&
  !isLocalHostname(window.location.hostname)
) {
  window.location.replace(window.location.href.replace(/^http:/i, "https:"));
}

if (!isNative) {
  registerSW({ immediate: true });
}

createRoot(document.getElementById("root")!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>,
);
