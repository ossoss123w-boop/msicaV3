import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.bymonta.app",
  appName: "BY MONTA",
  webDir: "dist",
  server: {
    androidScheme: "https",
    iosScheme: "capacitor",
    allowNavigation: [
      "msicav3.ossoss123w.workers.dev",
      "*.youtube.com",
      "*.ytimg.com",
      "*.soundcloud.com",
      "*.sndcdn.com",
      "*.soundcloud.cloud",
      "*.googleusercontent.com",
    ],
  },
  ios: {
    contentInset: "automatic",
    allowsLinkPreview: false,
    backgroundColor: "#0a0a0a",
  },
  android: {
    backgroundColor: "#0a0a0a",
    allowMixedContent: false,
  },
};

export default config;
