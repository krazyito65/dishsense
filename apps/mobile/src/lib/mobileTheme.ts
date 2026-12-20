export type MobileThemeMode = "light" | "dark";

export const DEFAULT_MOBILE_THEME: MobileThemeMode = "light";
export const MOBILE_THEME_STORAGE_KEY = "dishsense.mobile.theme";

export interface MobilePalette {
  canvas: string;
  surface: string;
  surfaceMuted: string;
  border: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  teal: string;
  tealSoft: string;
  tealText: string;
  sky: string;
  skySoft: string;
  skyText: string;
  amber: string;
  amberSoft: string;
  amberBorder: string;
  amberText: string;
  orange: string;
  orangeSoft: string;
  orangeText: string;
  rose: string;
  roseSoft: string;
  roseBorder: string;
  roseText: string;
  track: string;
}

export const MOBILE_THEME_PALETTES: Record<MobileThemeMode, MobilePalette> = {
  light: {
    canvas: "#FAF8F5",
    surface: "#FFFFFF",
    surfaceMuted: "#F4F1EC",
    border: "#E7E5E0",
    textPrimary: "#1C1917",
    textSecondary: "#57534E",
    textMuted: "#78716C",
    teal: "#0F766E",
    tealSoft: "#F0FDFA",
    tealText: "#115E59",
    sky: "#0284C7",
    skySoft: "#F0F9FF",
    skyText: "#0369A1",
    amber: "#D97706",
    amberSoft: "#FFFBEB",
    amberBorder: "#FDE68A",
    amberText: "#92400E",
    orange: "#EA580C",
    orangeSoft: "#FFF7ED",
    orangeText: "#9A3412",
    rose: "#BE123C",
    roseSoft: "#FFF1F2",
    roseBorder: "#FECDD3",
    roseText: "#9F1239",
    track: "#E7E5E0",
  },
  dark: {
    canvas: "#141210",
    surface: "#1E1B18",
    surfaceMuted: "#24201C",
    border: "#292524",
    textPrimary: "#F5F5F4",
    textSecondary: "#D6D3D1",
    textMuted: "#A8A29E",
    teal: "#0D9488",
    tealSoft: "rgba(20, 184, 166, 0.16)",
    tealText: "#5EEAD4",
    sky: "#0EA5E9",
    skySoft: "rgba(14, 165, 233, 0.16)",
    skyText: "#7DD3FC",
    amber: "#F59E0B",
    amberSoft: "rgba(245, 158, 11, 0.14)",
    amberBorder: "rgba(245, 158, 11, 0.35)",
    amberText: "#FCD34D",
    orange: "#F97316",
    orangeSoft: "rgba(249, 115, 22, 0.16)",
    orangeText: "#FDBA74",
    rose: "#E11D48",
    roseSoft: "rgba(225, 29, 72, 0.16)",
    roseBorder: "rgba(244, 63, 94, 0.4)",
    roseText: "#FDA4AF",
    track: "#2C2723",
  },
};

export function toggleMobileTheme(current: MobileThemeMode): MobileThemeMode {
  return current === "light" ? "dark" : "light";
}
