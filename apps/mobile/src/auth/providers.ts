export interface MobileOAuthDescriptor {
  id: "google.com" | "apple.com" | "github.com" | "microsoft.com";
  label: string;
  enabled: boolean;
}

/**
 * Modular mobile OAuth registry. Google is enabled Day 1; Apple, GitHub, and Microsoft
 * can be activated later and linked onto the same Firebase UID.
 */
export const MOBILE_OAUTH_PROVIDERS: readonly MobileOAuthDescriptor[] = [
  { id: "google.com", label: "Google", enabled: true },
  { id: "apple.com", label: "Apple", enabled: process.env.EXPO_PUBLIC_ENABLE_APPLE_OAUTH === "true" },
  { id: "github.com", label: "GitHub", enabled: process.env.EXPO_PUBLIC_ENABLE_GITHUB_OAUTH === "true" },
  {
    id: "microsoft.com",
    label: "Microsoft",
    enabled: process.env.EXPO_PUBLIC_ENABLE_MICROSOFT_OAUTH === "true",
  },
];
