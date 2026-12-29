import * as Crypto from "expo-crypto";
import * as WebBrowser from "expo-web-browser";
import {
  GoogleAuthProvider,
  reauthenticateWithCredential,
  signInWithCredential,
} from "firebase/auth";
import { Platform } from "react-native";
import {
  clearNativeGoogleSignInState,
  isNativeGoogleSignInAvailable,
  signInNativeGoogle,
} from "../../modules/google-credential-auth";
import {
  getMobileApiBaseUrl,
  getMobileFirebaseServices,
  isMobileFirebaseConfigured,
} from "../lib/firebaseMobile";
import { parseMobileAuthCallbackUrl, type ParsedMobileAuthCallback } from "./authCallback";
import {
  resolveMobileGoogleWebClientId,
  runGoogleSignInWithFallback,
} from "./nativeGoogleSignIn";
export { MOBILE_OAUTH_PROVIDERS, type MobileOAuthDescriptor } from "./providers";
export { parseMobileAuthCallbackUrl, type ParsedMobileAuthCallback };

WebBrowser.maybeCompleteAuthSession();

async function completeFirebaseGoogleAuth(
  mode: "signin" | "reauth",
  idToken: string | null,
  accessToken: string | null = null,
): Promise<void> {
  const credential = GoogleAuthProvider.credential(idToken, accessToken);
  const { auth } = getMobileFirebaseServices();
  if (mode === "reauth" && auth.currentUser) {
    await reauthenticateWithCredential(auth.currentUser, credential);
  } else {
    await signInWithCredential(auth, credential);
  }
}

async function signInWithBrowserBridge(mode: "signin" | "reauth"): Promise<boolean> {
  const baseUrl = getMobileApiBaseUrl();
  if (!baseUrl) {
    throw new Error("Missing EXPO_PUBLIC_API_BASE_URL for mobile sign-in.");
  }

  const state = Crypto.randomUUID();
  const redirectUri = "dishsense://auth-callback";
  const authUrl =
    `${baseUrl}/mobile-auth` +
    `?state=${encodeURIComponent(state)}` +
    `&redirect=${encodeURIComponent(redirectUri)}` +
    `&mode=${encodeURIComponent(mode)}`;

  const result = await WebBrowser.openAuthSessionAsync(authUrl, redirectUri);
  if (result.type !== "success" || !result.url) {
    return false;
  }

  const { idToken, accessToken } = parseMobileAuthCallbackUrl(result.url, state);
  await completeFirebaseGoogleAuth(mode, idToken ?? null, accessToken ?? null);
  return true;
}

export async function signInMobileWithGoogle(
  mode: "signin" | "reauth" = "signin",
): Promise<boolean> {
  if (!isMobileFirebaseConfigured()) {
    return true;
  }

  const outcome = await runGoogleSignInWithFallback({
    platform: Platform.OS,
    webClientId: resolveMobileGoogleWebClientId(process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID),
    nativeAvailable: isNativeGoogleSignInAvailable(),
    nativeSignIn: signInNativeGoogle,
    completeWithIdToken: (idToken) => completeFirebaseGoogleAuth(mode, idToken),
    browserSignIn: () => signInWithBrowserBridge(mode),
    onNativeFallback: (err) => {
      console.warn(
        "[DishSense] Native Google Sign-In unavailable; falling back to browser OAuth:",
        err,
      );
    },
  });
  return outcome.ok;
}

export async function signOutMobileAccount(): Promise<void> {
  if (!isMobileFirebaseConfigured()) {
    return;
  }
  const { auth } = getMobileFirebaseServices();
  await clearNativeGoogleSignInState();
  await auth.signOut();
}

export async function requestMobileAccountDeletion(confirmationText: string): Promise<void> {
  if (confirmationText !== "DELETE") {
    throw new Error('Type "DELETE" exactly to confirm permanent account deletion.');
  }
  if (!isMobileFirebaseConfigured()) {
    return;
  }
  const { auth } = getMobileFirebaseServices();
  const user = auth.currentUser;
  if (!user) throw new Error("Not signed in.");

  const reauthed = await signInMobileWithGoogle("reauth");
  if (!reauthed) {
    throw new Error("Re-authentication was cancelled. Your account was not deleted.");
  }

  const freshUser = auth.currentUser;
  if (!freshUser) throw new Error("Not signed in.");
  const idToken = await freshUser.getIdToken(true);
  const resp = await fetch(`${getMobileApiBaseUrl()}/api/account/delete`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ confirmationText }),
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error ?? `Account deletion failed (${resp.status}).`);
  }
  await auth.signOut();
}
