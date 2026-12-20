import * as Crypto from "expo-crypto";
import * as WebBrowser from "expo-web-browser";
import {
  GoogleAuthProvider,
  reauthenticateWithCredential,
  signInWithCredential,
} from "firebase/auth";
import {
  getMobileApiBaseUrl,
  getMobileFirebaseServices,
  isMobileFirebaseConfigured,
} from "../lib/firebaseMobile";
import { parseMobileAuthCallbackUrl, type ParsedMobileAuthCallback } from "./authCallback";
export { MOBILE_OAUTH_PROVIDERS, type MobileOAuthDescriptor } from "./providers";
export { parseMobileAuthCallbackUrl, type ParsedMobileAuthCallback };

WebBrowser.maybeCompleteAuthSession();

export async function signInMobileWithGoogle(
  mode: "signin" | "reauth" = "signin",
): Promise<boolean> {
  if (!isMobileFirebaseConfigured()) {
    return true;
  }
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
  const credential = GoogleAuthProvider.credential(idToken ?? null, accessToken ?? null);
  const { auth } = getMobileFirebaseServices();

  if (mode === "reauth" && auth.currentUser) {
    await reauthenticateWithCredential(auth.currentUser, credential);
  } else {
    await signInWithCredential(auth, credential);
  }
  return true;
}

export async function signOutMobileAccount(): Promise<void> {
  if (!isMobileFirebaseConfigured()) {
    return;
  }
  const { auth } = getMobileFirebaseServices();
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
