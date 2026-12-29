/**
 * Canonical source of truth for DishSense's Medical, AI-Accuracy, Non-HIPAA,
 * and No-Data-Security-Guarantee disclaimers (rendered on first-login gates,
 * persistent footers, /share/:token Doctor Portal, and printable PDF reports).
 */

export const CURRENT_DISCLAIMER_VERSION = "2026-12-v1";

export interface DisclaimerSection {
  id: "not_medical" | "ai_accuracy" | "not_hipaa" | "no_security_guarantee";
  title: string;
  body: string;
}

export const DISCLAIMER_SECTIONS: readonly DisclaimerSection[] = [
  {
    id: "not_medical",
    title: "Not Medical Professionals / Not Medical Advice",
    body: "DishSense and its contributors are not physicians, bariatric specialists, or registered dietitians. DishSense is a personal self-tracking software tool—not a medical device—and does not provide medical advice, diagnosis, or treatment.",
  },
  {
    id: "ai_accuracy",
    title: "AI & Nutrition Estimate Limitations",
    body: "Macros, calories, carbs, protein, and sodium/salt values are generated using AI models (cloud Gemini or local Ollama), speech-to-text, optional web menu lookups, community barcode catalogs (Open Food Facts), and reference tables (USDA). Outputs can hallucinate, misjudge portions, or omit allergens—always verify critical values independently.",
  },
  {
    id: "not_hipaa",
    title: "Not HIPAA-Compliant / No BAA",
    body: "DishSense is NOT HIPAA-compliant, provides no Business Associate Agreement (BAA), and is not certified as regulated clinical or EHR infrastructure. Shared reports are voluntary, user-initiated exports of self-reported estimates.",
  },
  {
    id: "no_security_guarantee",
    title: "No Guarantee of Data Security or Availability",
    body: "DishSense is provided \"AS IS\" with no guarantee against unauthorized access, security breaches, cloud/local worker outages, leaked Share Link URLs, or data loss. You input information at your own risk and are responsible for keeping independent backups.",
  },
] as const;

export const DISCLAIMER_CHECKBOX_LABEL =
  "I understand and agree that DishSense is not created or operated by medical professionals, is not medical advice, is not HIPAA-compliant, relies on AI estimates that can be inaccurate, and makes no guarantee regarding the security or availability of inputted data.";

export const CLINICAL_REPORT_DISCLAIMER_TEXT =
  "Self-reported & AI-estimated summary — NOT a medical device or medical advice. DishSense is NOT HIPAA-compliant (no BAA) and makes no guarantee of data accuracy, completeness, security, or availability. Verify nutrition figures independently before making clinical decisions.";

export function hasAcceptedCurrentDisclaimer(
  profile:
    | {
        disclaimerAcceptedVersion?: string;
        disclaimerAcceptedAtUtc?: string;
      }
    | null
    | undefined,
): boolean {
  return Boolean(
    profile &&
      profile.disclaimerAcceptedVersion === CURRENT_DISCLAIMER_VERSION &&
      profile.disclaimerAcceptedAtUtc,
  );
}
