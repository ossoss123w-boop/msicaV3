export const DEFAULT_MOBILE_API_BASE = "https://msicav3.ossoss123w.workers.dev";

export function isCapacitorNativeRuntime(params: {
  protocol?: string;
  hasCapacitorNative?: boolean;
}): boolean {
  if (params.hasCapacitorNative) return true;
  const proto = (params.protocol ?? "").toLowerCase();
  return proto === "capacitor:" || proto === "ionic:";
}

export function resolveApiBase(params: {
  envBase?: string;
  protocol?: string;
  hasCapacitorNative?: boolean;
}): string {
  const cleanEnv = (params.envBase ?? "").trim().replace(/\/+$/, "");
  if (/^https?:\/\//i.test(cleanEnv)) {
    return cleanEnv;
  }
  if (isCapacitorNativeRuntime(params)) {
    return DEFAULT_MOBILE_API_BASE;
  }
  return "";
}

export function buildApiUrl(pathOrUrl: string, apiBase: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  const base = apiBase.trim().replace(/\/+$/, "");
  if (!base) return pathOrUrl;
  return `${base}${pathOrUrl.startsWith("/") ? pathOrUrl : `/${pathOrUrl}`}`;
}
