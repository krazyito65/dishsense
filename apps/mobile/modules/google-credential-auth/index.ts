import { requireOptionalNativeModule } from "expo";

export type NativeGoogleSignInResult =
  | { cancelled: true; reason?: string | null }
  | {
      cancelled: false;
      idToken: string;
      email?: string | null;
      displayName?: string | null;
    };

interface GoogleCredentialAuthNativeModule {
  signIn(webClientId: string): Promise<NativeGoogleSignInResult>;
  signOut(): Promise<void>;
}

function getNativeModule(): GoogleCredentialAuthNativeModule | null {
  try {
    return requireOptionalNativeModule<GoogleCredentialAuthNativeModule>("GoogleCredentialAuth");
  } catch {
    return null;
  }
}

export function isNativeGoogleSignInAvailable(): boolean {
  return getNativeModule() !== null;
}

export async function signInNativeGoogle(
  webClientId: string,
): Promise<NativeGoogleSignInResult> {
  const mod = getNativeModule();
  if (!mod) {
    throw new Error("GoogleCredentialAuth native module is unavailable.");
  }
  return mod.signIn(webClientId);
}

export async function clearNativeGoogleSignInState(): Promise<void> {
  const mod = getNativeModule();
  if (!mod) {
    return;
  }
  try {
    await mod.signOut();
  } catch {
    // Clearing cached credential state is best-effort during sign-out.
  }
}
