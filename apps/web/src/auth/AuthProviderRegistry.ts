import {
  GithubAuthProvider,
  GoogleAuthProvider,
  OAuthProvider,
  type AuthProvider,
} from "firebase/auth";

export interface OAuthProviderDescriptor {
  id: "google.com" | "apple.com" | "github.com" | "microsoft.com";
  label: string;
  enabled: boolean;
  createProvider: () => AuthProvider;
}

function isFlagEnabled(raw: string | undefined, defaultValue = false): boolean {
  if (!raw) return defaultValue;
  return ["1", "true", "yes", "on"].includes(raw.toLowerCase());
}

/**
 * Modular federated OAuth registry.
 * Google is enabled by default; additional providers can be activated via Firebase Console
 * and matching VITE_ENABLE_*_OAUTH env flags so users can link multiple logins to one UID.
 */
export const OAUTH_PROVIDER_REGISTRY: readonly OAuthProviderDescriptor[] = [
  {
    id: "google.com",
    label: "Google",
    enabled: true,
    createProvider: () => {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      return provider;
    },
  },
  {
    id: "apple.com",
    label: "Apple",
    enabled: isFlagEnabled(import.meta.env.VITE_ENABLE_APPLE_OAUTH),
    createProvider: () => new OAuthProvider("apple.com"),
  },
  {
    id: "github.com",
    label: "GitHub",
    enabled: isFlagEnabled(import.meta.env.VITE_ENABLE_GITHUB_OAUTH),
    createProvider: () => new GithubAuthProvider(),
  },
  {
    id: "microsoft.com",
    label: "Microsoft",
    enabled: isFlagEnabled(import.meta.env.VITE_ENABLE_MICROSOFT_OAUTH),
    createProvider: () => new OAuthProvider("microsoft.com"),
  },
];

export function getProviderDescriptor(providerId: string): OAuthProviderDescriptor | undefined {
  return OAUTH_PROVIDER_REGISTRY.find((p) => p.id === providerId);
}
