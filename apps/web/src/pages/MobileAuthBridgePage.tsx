import { GoogleAuthProvider, signInWithPopup } from "firebase/auth";
import { ArrowRight, CheckCircle2, Moon, Sun, UtensilsCrossed } from "lucide-react";
import { useMemo, useState } from "react";
import { formatAuthError, getFirebaseServices, isFirebaseConfigured } from "../lib/firebase.js";
import type { ThemeMode } from "../lib/theme.js";

export interface MobileAuthCallbackTokens {
  idToken?: string | null;
  accessToken?: string | null;
}

export function buildMobileAuthCallbackUrl(
  redirect: string,
  state: string,
  tokens: MobileAuthCallbackTokens,
): string {
  const cleanRedirect = redirect.trim();
  if (!cleanRedirect.startsWith("dishsense://")) {
    throw new Error("Invalid mobile redirect URI. Only dishsense:// links are permitted.");
  }
  const cleanState = state.trim();
  if (!cleanState) {
    throw new Error("Missing authentication state parameter.");
  }
  const idToken = tokens.idToken?.trim() || "";
  const accessToken = tokens.accessToken?.trim() || "";
  if (!idToken && !accessToken) {
    throw new Error("Google sign-in did not return an ID token or access token.");
  }
  const frag = new URLSearchParams();
  frag.set("state", cleanState);
  if (idToken) frag.set("id_token", idToken);
  if (accessToken) frag.set("access_token", accessToken);
  return `${cleanRedirect}#${frag.toString()}`;
}

interface MobileAuthBridgePageProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
}

export function MobileAuthBridgePage({ theme, onToggleTheme }: MobileAuthBridgePageProps) {
  const params = useMemo(() => {
    if (typeof window === "undefined") {
      return { state: "", redirect: "", mode: "signin" as const };
    }
    const sp = new URLSearchParams(window.location.search);
    return {
      state: sp.get("state") ?? "",
      redirect: sp.get("redirect") ?? "",
      mode: sp.get("mode") === "reauth" ? ("reauth" as const) : ("signin" as const),
    };
  }, []);

  const validationError = useMemo(() => {
    if (!params.redirect.startsWith("dishsense://")) {
      return "Invalid redirect address. Please start sign-in from the DishSense Android app.";
    }
    if (!params.state.trim()) {
      return "Missing session state. Please return to the DishSense Android app and try again.";
    }
    if (!isFirebaseConfigured()) {
      return "Firebase is not configured on this web host.";
    }
    return null;
  }, [params.redirect, params.state]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [callbackUrl, setCallbackUrl] = useState<string | null>(null);

  const handleContinue = async () => {
    if (validationError) return;
    setBusy(true);
    setError(null);
    try {
      const { auth } = getFirebaseServices();
      const provider = new GoogleAuthProvider();
      provider.addScope("openid");
      provider.addScope("email");
      provider.addScope("profile");
      provider.setCustomParameters({ prompt: "select_account" });

      const result = await signInWithPopup(auth, provider);
      const cred = GoogleAuthProvider.credentialFromResult(result);
      const nextUrl = buildMobileAuthCallbackUrl(params.redirect, params.state, {
        idToken: cred?.idToken ?? null,
        accessToken: cred?.accessToken ?? null,
      });
      setCallbackUrl(nextUrl);
      window.location.replace(nextUrl);
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const activeError = validationError ?? error;

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#FAF8F5] px-4 text-center dark:bg-[#141210]">
      <div className="soft-card w-full max-w-md rounded-3xl border border-stone-200 bg-white p-8 dark:border-stone-800 dark:bg-[#1E1B18]">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300">
          {callbackUrl ? (
            <CheckCircle2 className="h-6 w-6" />
          ) : (
            <UtensilsCrossed className="h-6 w-6" />
          )}
        </div>
        <h1 className="mt-4 text-2xl font-bold tracking-tight text-stone-900 dark:text-stone-50">
          {callbackUrl
            ? "Returning to DishSense"
            : params.mode === "reauth"
              ? "Confirm your Google account"
              : "Sign in to DishSense"}
        </h1>
        <p className="mt-2 text-sm text-stone-500 dark:text-stone-400">
          {callbackUrl
            ? "Sign-in succeeded. If the Android app did not open automatically, tap below."
            : params.mode === "reauth"
              ? "Please verify your Google account before permanently deleting your DishSense data."
              : "Connect your Google account securely to open your DishSense Android journal."}
        </p>

        {activeError && (
          <div
            role="alert"
            className="mt-5 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-left text-xs leading-relaxed text-rose-900 dark:border-rose-500/30 dark:bg-rose-950/30 dark:text-rose-100"
          >
            {activeError}
          </div>
        )}

        <div className="mt-6 space-y-3">
          {callbackUrl ? (
            <a
              href={callbackUrl}
              className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-teal-700 py-3 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500"
            >
              Return to DishSense App
              <ArrowRight className="h-4 w-4" />
            </a>
          ) : (
            <button
              type="button"
              disabled={busy || Boolean(validationError)}
              onClick={() => void handleContinue()}
              className="w-full rounded-full bg-teal-700 py-3 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 disabled:opacity-50 dark:bg-teal-600 dark:hover:bg-teal-500"
            >
              {busy ? "Signing in..." : "Continue with Google"}
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onToggleTheme}
          className="mt-6 inline-flex items-center gap-1.5 text-xs text-stone-500 hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-200"
        >
          {theme === "light" ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
          {theme === "light" ? "Switch to Dark" : "Switch to Light"}
        </button>
      </div>
    </div>
  );
}
