import type { NativeGoogleSignInResult } from "../../modules/google-credential-auth/index.js";

export function resolveMobileGoogleWebClientId(rawValue?: string): string | null {
  const trimmed = (rawValue ?? "").trim();
  if (!trimmed || /^your_/i.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export interface GoogleSignInWithFallbackDeps {
  platform: string;
  webClientId: string | null;
  nativeAvailable: boolean;
  nativeSignIn: (webClientId: string) => Promise<NativeGoogleSignInResult>;
  completeWithIdToken: (idToken: string) => Promise<void>;
  browserSignIn: () => Promise<boolean>;
  onNativeFallback?: (err: unknown) => void;
}

export interface GoogleSignInWithFallbackOutcome {
  ok: boolean;
  cancelled: boolean;
  method: "native" | "browser";
}

export async function runGoogleSignInWithFallback(
  deps: GoogleSignInWithFallbackDeps,
): Promise<GoogleSignInWithFallbackOutcome> {
  if (deps.platform === "android" && deps.webClientId && deps.nativeAvailable) {
    let nativeResult: NativeGoogleSignInResult | null = null;
    try {
      nativeResult = await deps.nativeSignIn(deps.webClientId);
    } catch (err) {
      deps.onNativeFallback?.(err);
    }

    if (nativeResult) {
      if (nativeResult.cancelled) {
        return { ok: false, cancelled: true, method: "native" };
      }
      if (nativeResult.idToken) {
        await deps.completeWithIdToken(nativeResult.idToken);
        return { ok: true, cancelled: false, method: "native" };
      }
    }
  }

  const browserOk = await deps.browserSignIn();
  return { ok: browserOk, cancelled: !browserOk, method: "browser" };
}
