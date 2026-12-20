import { initializeApp, type FirebaseApp } from "firebase/app";
import { getAuth, type Auth } from "firebase/auth";
import { getFirestore, type Firestore } from "firebase/firestore";
import { getStorage, type FirebaseStorage } from "firebase/storage";

const DEV_DEMO_KEY = "dishsense.dev.demoOverride";

export function isDevDemoOverrideActive(): boolean {
  if (!import.meta.env.DEV || typeof window === "undefined") return false;
  try {
    if (new URLSearchParams(window.location.search).get("demo") === "1") return true;
    return window.sessionStorage.getItem(DEV_DEMO_KEY) === "1";
  } catch {
    return false;
  }
}

export function setDevDemoOverride(enabled: boolean): void {
  if (!import.meta.env.DEV || typeof window === "undefined") return;
  try {
    if (enabled) {
      window.sessionStorage.setItem(DEV_DEMO_KEY, "1");
    } else {
      window.sessionStorage.removeItem(DEV_DEMO_KEY);
      const url = new URL(window.location.href);
      if (url.searchParams.has("demo")) {
        url.searchParams.delete("demo");
        window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
      }
    }
  } catch {
    // ignore storage errors
  }
}

export function hasFirebaseEnvConfig(): boolean {
  return Boolean(
    import.meta.env.VITE_FIREBASE_API_KEY &&
      import.meta.env.VITE_FIREBASE_PROJECT_ID &&
      import.meta.env.VITE_FIREBASE_API_KEY !== "your_firebase_web_api_key",
  );
}

export function isFirebaseConfigured(): boolean {
  if (isDevDemoOverrideActive()) return false;
  return hasFirebaseEnvConfig();
}

export function formatAuthError(err: unknown): string {
  const code =
    typeof err === "object" && err !== null && "code" in err && typeof err.code === "string"
      ? err.code
      : "";
  const message =
    err instanceof Error
      ? err.message
      : typeof err === "object" &&
          err !== null &&
          "message" in err &&
          typeof err.message === "string"
        ? err.message
        : "";
  const combined = `${code} ${message}`;

  if (combined.includes("api-key-not-valid")) {
    return "Firebase Web API key looks invalid or truncated. Check VITE_FIREBASE_API_KEY in apps/web/.env (Firebase Web API keys are 39 characters starting with AIza) and restart Vite.";
  }
  if (combined.includes("unauthorized-domain")) {
    return "This domain is not authorized in Firebase Auth. Add this hostname under Firebase Console → Authentication → Settings → Authorized domains.";
  }
  if (combined.includes("operation-not-allowed")) {
    return "Google Sign-In is not enabled yet in Firebase Console → Authentication → Sign-in method.";
  }
  if (combined.includes("popup-blocked")) {
    return "Your browser blocked the sign-in popup. Allow popups for this site and try again.";
  }
  if (combined.includes("popup-closed-by-user")) {
    return "Sign-in popup was closed before completing. Try again.";
  }
  return message || "Sign-in failed. Check the browser console for details.";
}

let cachedApp: FirebaseApp | null = null;

export function getFirebaseServices(): {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  storage: FirebaseStorage;
} {
  if (!isFirebaseConfigured()) {
    throw new Error("Firebase environment variables are not configured.");
  }
  if (!cachedApp) {
    cachedApp = initializeApp({
      apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
      authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
      storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: import.meta.env.VITE_FIREBASE_APP_ID,
    });
  }
  return {
    app: cachedApp,
    auth: getAuth(cachedApp),
    db: getFirestore(cachedApp),
    storage: getStorage(cachedApp),
  };
}

export function getApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL;
  return typeof configured === "string" ? configured.replace(/\/$/, "") : "";
}
