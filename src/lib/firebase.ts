import { initializeApp, type FirebaseApp } from "firebase/app";
import { getAuth, GoogleAuthProvider, type Auth } from "firebase/auth";
import { doc, getDocFromServer, getFirestore, type Firestore } from "firebase/firestore";
import firebaseConfig from "../../firebase-applet-config.json";

export const PRIMARY_PRODUCTION_DOMAIN = "msicav3.ossoss123w.workers.dev";
export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIREBASE_AUTH_DOMAIN = firebaseConfig.authDomain;
export const FIREBASE_DB_ID = firebaseConfig.firestoreDatabaseId;
export const FIREBASE_AUTHORIZED_DOMAINS_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/settings`;

const app: FirebaseApp = initializeApp(firebaseConfig);
export const db: Firestore = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth: Auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function getSuggestedAuthorizedDomains(): string[] {
  const list = new Set<string>([PRIMARY_PRODUCTION_DOMAIN]);
  if (typeof window !== "undefined" && window.location?.hostname) {
    list.add(window.location.hostname);
  }
  return Array.from(list);
}

export function formatFirebaseErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const codeMatch = raw.match(/\bauth\/[a-z0-9-]+\b/i);
  const code = codeMatch ? codeMatch[0].toLowerCase() : "";

  if (code === "auth/unauthorized-domain") {
    const host = typeof window !== "undefined" ? window.location.hostname : PRIMARY_PRODUCTION_DOMAIN;
    return `Falta autorizar el dominio "${host}" en Firebase Authentication → Settings → Authorized domains.`;
  }
  if (code === "auth/popup-blocked") {
    return "El navegador bloqueó la ventana de Google. Permite las ventanas emergentes e inténtalo otra vez.";
  }
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
    return "Inicio de sesión cancelado antes de completarse.";
  }
  if (code === "auth/network-request-failed") {
    return "Sin conexión con Firebase. Comprueba tu red e inténtalo de nuevo.";
  }
  if (/quota exceeded/i.test(raw)) {
    return "Se ha superado la cuota gratuita diaria de Firestore. Se restablecerá mañana (medianoche hora del Pacífico).";
  }
  if (/Missing or insufficient permissions/i.test(raw)) {
    return "Permisos insuficientes en Firestore. Verifica que tu sesión esté activa y verificada.";
  }
  return raw || "No se pudo completar la operación en la nube.";
}

let connectionTested = false;

export async function testConnection(): Promise<void> {
  if (connectionTested || typeof window === "undefined") return;
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, "test", "connection"));
  } catch (error) {
    if (error instanceof Error && error.message.includes("the client is offline")) {
      console.error("Please check your Firebase configuration.");
    }
  }
}

if (typeof window !== "undefined") {
  void testConnection();
}
