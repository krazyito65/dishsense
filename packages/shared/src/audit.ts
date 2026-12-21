import { AUDIT_LOG_RETENTION_DAYS, type FoodEntry, type FoodItem, type MealSlot } from "./schemas.js";
import { nowUtcIso } from "./time.js";

export interface AuditTimestamps {
  createdAtUtc: string;
  expiresAtUtc: string;
  expiresAtDate: Date;
}

/**
 * Generates strict UTC timestamps and a native Date for Firestore TTL auto-expiry
 * (default: 90-day rolling window).
 */
export function computeAuditTimestamps(
  nowUtc: string = nowUtcIso(),
  retentionDays: number = AUDIT_LOG_RETENTION_DAYS,
): AuditTimestamps {
  const baseMs = Date.parse(nowUtc);
  const startMs = Number.isFinite(baseMs) ? baseMs : Date.now();
  const createdAtUtc = new Date(startMs).toISOString();
  const expiresAtDate = new Date(startMs + retentionDays * 86_400_000);
  return {
    createdAtUtc,
    expiresAtUtc: expiresAtDate.toISOString(),
    expiresAtDate,
  };
}

export interface MealEditDiffResult {
  summary: string;
  diff: Record<string, unknown>;
}

function summarizeItemSnapshot(item: FoodItem): Record<string, unknown> {
  return {
    id: item.id,
    name: item.name,
    portionDescription: item.portionDescription,
    source: item.source,
    calories: item.nutrients.calories,
    protein_g: item.nutrients.protein_g,
    carbs_g: item.nutrients.carbs_g,
    fat_g: item.nutrients.fat_g,
    sodium_mg: item.nutrients.sodium_mg,
  };
}

function itemsDiffer(a: FoodItem, b: FoodItem): boolean {
  return (
    a.name !== b.name ||
    a.portionDescription !== b.portionDescription ||
    a.nutrients.calories !== b.nutrients.calories ||
    a.nutrients.protein_g !== b.nutrients.protein_g ||
    a.nutrients.carbs_g !== b.nutrients.carbs_g ||
    a.nutrients.fat_g !== b.nutrients.fat_g ||
    a.nutrients.sugar_g !== b.nutrients.sugar_g ||
    a.nutrients.fiber_g !== b.nutrients.fiber_g ||
    a.nutrients.sodium_mg !== b.nutrients.sodium_mg
  );
}

/**
 * Computes a compact before/after diff for debugging AI mistakes when a user edits a meal.
 */
export function diffMealEditForAudit(
  before: Pick<FoodEntry, "mealSlot" | "rawInput" | "items" | "totals">,
  after: {
    mealSlot?: MealSlot;
    text?: string;
    restaurant?: string;
    items: readonly FoodItem[];
    totals: FoodEntry["totals"];
  },
): MealEditDiffResult {
  const beforeById = new Map(before.items.map((item) => [item.id, item]));
  const afterById = new Map(after.items.map((item) => [item.id, item]));

  const removedItems = before.items
    .filter((item) => !afterById.has(item.id))
    .map(summarizeItemSnapshot);
  const addedItems = after.items
    .filter((item) => !beforeById.has(item.id))
    .map(summarizeItemSnapshot);
  const modifiedItems = after.items
    .filter((item) => {
      const prev = beforeById.get(item.id);
      return prev !== undefined && itemsDiffer(prev, item);
    })
    .map((item) => ({
      id: item.id,
      before: summarizeItemSnapshot(beforeById.get(item.id)!),
      after: summarizeItemSnapshot(item),
    }));

  const metaChanges: Record<string, { before: unknown; after: unknown }> = {};
  if (after.mealSlot !== undefined && after.mealSlot !== before.mealSlot) {
    metaChanges.mealSlot = { before: before.mealSlot, after: after.mealSlot };
  }
  if (after.text !== undefined && after.text !== before.rawInput.text) {
    metaChanges.text = { before: before.rawInput.text, after: after.text };
  }
  if (after.restaurant !== undefined && after.restaurant !== before.rawInput.restaurant) {
    metaChanges.restaurant = {
      before: before.rawInput.restaurant ?? null,
      after: after.restaurant ?? null,
    };
  }

  const parts: string[] = [];
  if (removedItems.length > 0) {
    const names = removedItems.map((i) => String(i.name)).join(", ");
    parts.push(`Removed ${names}`);
  }
  if (addedItems.length > 0) {
    const names = addedItems.map((i) => String(i.name)).join(", ");
    parts.push(`Added ${names}`);
  }
  if (modifiedItems.length > 0) {
    parts.push(`Updated ${modifiedItems.length} item(s)`);
  }
  if (Object.keys(metaChanges).length > 0) {
    parts.push(`Changed ${Object.keys(metaChanges).join(", ")}`);
  }
  if (before.totals.calories !== after.totals.calories) {
    parts.push(`calories ${Math.round(before.totals.calories)} -> ${Math.round(after.totals.calories)} kcal`);
  }

  const summary = (parts.length > 0 ? parts.join("; ") : "Saved meal edits").slice(0, 290);
  return {
    summary,
    diff: {
      removedItems,
      addedItems,
      modifiedItems,
      metaChanges,
      totalsBefore: { ...before.totals },
      totalsAfter: { ...after.totals },
    },
  };
}
