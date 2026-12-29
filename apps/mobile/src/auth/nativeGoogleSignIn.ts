import type { NativeGoogleSignInResult } from "../../modules/google-credential-auth/index.js";

const USER_CANCEL_PHRASES = [
  "cancelled by the user",
  "canceled by the user",
  "user cancel",
  "dismissed",
  "aborted by user",
];

const BACKEND_ERROR_MARKERS = [
  "[16]",
  "16:",
  "[10]",
  "10:",
  "[8]",
  "8:",
  "reauth",
  "unregistered",
  "api_console",
  "developer",
  "caller",
  "configuration",
  "failed",
  "error",
];

export function isBackendFailureCancellationReason(reason?: string | null): boolean {
  const normalized = (reason ?? "").trim().toLowerCase();
  if (!normalized) {
    return false;
  }
  if (USER_CANCEL_PHRASES.some((phrase) => normalized.includes(phrase))) {
    return false;
  }
  return BACKEND_ERROR_MARKERS.some((marker) => normalized.includes(marker));
}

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
        if (isBackendFailureCancellationReason(nativeResult.reason)) {
          deps.onNativeFallback?.(
            new Error(nativeResult.reason ?? "Native Google Sign-In backend failure"),
          );
        } else {
          return { ok: false, cancelled: true, method: "native" };
        }
      } else if (nativeResult.idToken) {
        await deps.completeWithIdToken(nativeResult.idToken);
        return { ok: true, cancelled: false, method: "native" };
      }
    }
  }

  const browserOk = await deps.browserSignIn();
  return { ok: browserOk, cancelled: !browserOk, method: "browser" };
}
