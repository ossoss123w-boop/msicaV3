import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import { isCapacitorNativeRuntime } from "./lib/api-url";
import App from "./App.tsx";
import "./index.css";

const isNative =
  typeof window !== "undefined" &&
  isCapacitorNativeRuntime({
    protocol: window.location?.protocol,
    hasCapacitorNative: Boolean(
      (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.(),
    ),
  });

if (!isNative) {
  registerSW({ immediate: true });
}

createRoot(document.getElementById("root")!).render(<App />);
