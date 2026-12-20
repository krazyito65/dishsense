import AsyncStorage from "@react-native-async-storage/async-storage";
import { initializeApp, type FirebaseApp } from "firebase/app";
import * as FirebaseAuth from "firebase/auth";
import { getFirestore, type Firestore } from "firebase/firestore";
import { getStorage, type FirebaseStorage } from "firebase/storage";

export const MOBILE_AUTH_STORAGE = AsyncStorage;

export function isMobileFirebaseConfigured(): boolean {
  return Boolean(
    process.env.EXPO_PUBLIC_FIREBASE_API_KEY &&
      process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID &&
      process.env.EXPO_PUBLIC_FIREBASE_API_KEY !== "your_firebase_web_api_key",
  );
}

let cachedMobileApp: FirebaseApp | null = null;
let cachedMobileAuth: FirebaseAuth.Auth | null = null;

function initMobileAuth(app: FirebaseApp): FirebaseAuth.Auth {
  if (cachedMobileAuth) return cachedMobileAuth;
  // getReactNativePersistence is exposed under the react-native export condition
  // at runtime in Metro, so we look it up dynamically to keep Node/tsc clean.
  const maybeGetRnPersistence = (
    FirebaseAuth as unknown as {
      getReactNativePersistence?: (
        storage: typeof AsyncStorage,
      ) => FirebaseAuth.Persistence;
    }
  ).getReactNativePersistence;

  if (typeof maybeGetRnPersistence === "function") {
    try {
      cachedMobileAuth = FirebaseAuth.initializeAuth(app, {
        persistence: maybeGetRnPersistence(AsyncStorage),
      });
      return cachedMobileAuth;
    } catch {
      // Already initialized (e.g., Fast Refresh) — fall back to getAuth.
    }
  }
  cachedMobileAuth = FirebaseAuth.getAuth(app);
  return cachedMobileAuth;
}

export function getMobileFirebaseServices(): {
  app: FirebaseApp;
  auth: FirebaseAuth.Auth;
  db: Firestore;
  storage: FirebaseStorage;
} {
  if (!isMobileFirebaseConfigured()) {
    throw new Error("EXPO_PUBLIC_FIREBASE_* env vars are not configured.");
  }
  if (!cachedMobileApp) {
    cachedMobileApp = initializeApp({
      apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
      authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
      projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
      storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
      appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
    });
  }
  const auth = initMobileAuth(cachedMobileApp);
  return {
    app: cachedMobileApp,
    auth,
    db: getFirestore(cachedMobileApp),
    storage: getStorage(cachedMobileApp),
  };
}

export function getMobileApiBaseUrl(): string {
  const configured = (process.env.EXPO_PUBLIC_API_BASE_URL ?? "").trim();
  if (configured) {
    return configured.replace(/\/$/, "");
  }
  const projectId = (process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID ?? "").trim();
  if (projectId) {
    return `https://${projectId}.web.app`;
  }
  return "";
}
