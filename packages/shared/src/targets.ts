/**
 * Ephemeral Mifflin-St Jeor target calculator.
 *
 * Used strictly on-device to suggest starting nutrition targets.
 * DishSense does NOT store or track body weight.
 */

export type BiologicalSex = "male" | "female";

export type ActivityLevel = "sedentary" | "light" | "moderate" | "active" | "very_active";

export const ACTIVITY_MULTIPLIERS: Record<ActivityLevel, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  very_active: 1.9,
};

export const ACTIVITY_LABELS: Record<ActivityLevel, string> = {
  sedentary: "Sedentary (little or no exercise)",
  light: "Light (1-3 days/week)",
  moderate: "Moderate (3-5 days/week)",
  active: "Active (6-7 days/week)",
  very_active: "Very active (hard daily training)",
};

export interface TargetCalculatorInput {
  sex: BiologicalSex;
  ageYears: number;
  heightCm: number;
  weightKg: number;
  activity: ActivityLevel;
  goalRateLbPerWeek: number;
}

export interface SuggestedTargetsResult {
  bmr: number;
  tdee: number;
  calories: number;
  protein_g: number;
  fiber_g: number;
  sodium_mg: number;
  clinicalFloorKcal: number;
  belowClinicalFloor: boolean;
  cautionMessage: string | null;
  estimateNote: string;
}

export function lbToKg(lb: number): number {
  return Math.round(lb * 0.45359237 * 100) / 100;
}

export function feetInchesToCm(feet: number, inches: number): number {
  const totalInches = Math.max(0, feet) * 12 + Math.max(0, inches);
  return Math.round(totalInches * 2.54 * 10) / 10;
}

export function suggestTargetsMifflinStJeor(input: TargetCalculatorInput): SuggestedTargetsResult {
  const age = Math.max(1, input.ageYears);
  const height = Math.max(1, input.heightCm);
  const weight = Math.max(1, input.weightKg);
  const bmrRaw =
    10 * weight + 6.25 * height - 5 * age + (input.sex === "male" ? 5 : -161);
  const bmr = Math.round(bmrRaw);
  const tdee = Math.round(bmrRaw * ACTIVITY_MULTIPLIERS[input.activity]);
  const calories = Math.max(
    0,
    Math.round((tdee + input.goalRateLbPerWeek * 500) / 10) * 10,
  );
  const protein_g = Math.round(1.6 * weight);
  const fiber_g = 30;
  const sodium_mg = 2300;
  const clinicalFloorKcal = input.sex === "female" ? 1200 : 1500;
  const belowClinicalFloor = calories < clinicalFloorKcal;

  return {
    bmr,
    tdee,
    calories,
    protein_g,
    fiber_g,
    sodium_mg,
    clinicalFloorKcal,
    belowClinicalFloor,
    cautionMessage: belowClinicalFloor
      ? `Suggested intake (${calories} kcal) is below the typical ${clinicalFloorKcal} kcal/day general guideline. Check with a physician or registered dietitian before aiming this low.`
      : null,
    estimateNote:
      "These are non-medical starting estimates based on Mifflin-St Jeor — adjust after 2–3 weeks of real tracking.",
  };
}
