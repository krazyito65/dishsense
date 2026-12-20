/**
 * Canonical storage uses metric units (grams, milligrams, milliliters).
 * Frontend layers convert dynamically based on each user's UnitPrefs.
 */

export const ML_PER_FL_OZ = 29.5735295625;
export const SODIUM_MG_PER_GRAM_SALT = 393.4;

export interface UnitPrefs {
  waterUnit: "fl_oz" | "ml";
  sodiumDisplay: "sodium_mg" | "salt_g";
}

export const DEFAULT_UNIT_PREFS: UnitPrefs = {
  waterUnit: "fl_oz",
  sodiumDisplay: "sodium_mg",
};

export function roundTo(value: number, decimals = 1): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function flOzToMl(flOz: number): number {
  return roundTo(flOz * ML_PER_FL_OZ, 1);
}

export function mlToFlOz(ml: number): number {
  return roundTo(ml / ML_PER_FL_OZ, 1);
}

export function sodiumMgToSaltGrams(sodiumMg: number): number {
  return roundTo(sodiumMg / SODIUM_MG_PER_GRAM_SALT, 2);
}

export function saltGramsToSodiumMg(saltGrams: number): number {
  return roundTo(saltGrams * SODIUM_MG_PER_GRAM_SALT, 0);
}

export function formatWaterValue(amountMl: number, unit: UnitPrefs["waterUnit"]): string {
  if (unit === "ml") {
    return `${Math.round(amountMl)} mL`;
  }
  return `${roundTo(mlToFlOz(amountMl), 1)} fl oz`;
}

export function formatSodiumValue(sodiumMg: number, display: UnitPrefs["sodiumDisplay"]): string {
  if (display === "salt_g") {
    return `${sodiumMgToSaltGrams(sodiumMg).toFixed(2)} g salt`;
  }
  return `${Math.round(sodiumMg).toLocaleString()} mg sodium`;
}
