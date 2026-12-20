import {
  emptyNutrientProfile,
  METRIC_LABELS,
  type FoodEntry,
  type GoalRule,
  type GoalsMap,
  type MealSlot,
  type MetricKey,
  type NutrientProfile,
  type WaterLog,
} from "./schemas.js";
import { formatLocalDateTime, getLocalDayKey } from "./time.js";
import { mlToFlOz, roundTo, sodiumMgToSaltGrams, type UnitPrefs } from "./units.js";

export type GoalStatus =
  | "met"
  | "under_goal"
  | "within_limit"
  | "near_limit"
  | "over_limit"
  | "neutral";

export interface GoalEvaluation {
  metric: MetricKey;
  actual: number;
  status: GoalStatus;
  ratio: number;
  label: string;
  deltaFromTarget: number | null;
}

export function evaluateGoalProgress(
  metric: MetricKey,
  actual: number,
  rule?: GoalRule,
): GoalEvaluation {
  if (!rule || rule.mode === "track_only") {
    return {
      metric,
      actual,
      status: "neutral",
      ratio: 0,
      label: "Tracking",
      deltaFromTarget: null,
    };
  }

  if (rule.mode === "min_goal") {
    const target = rule.target ?? rule.min ?? 0;
    if (target <= 0) {
      return { metric, actual, status: "neutral", ratio: 0, label: "No target", deltaFromTarget: null };
    }
    const ratio = actual / target;
    const met = actual >= target;
    return {
      metric,
      actual,
      status: met ? "met" : "under_goal",
      ratio,
      label: met ? "Goal met" : "Below goal",
      deltaFromTarget: roundTo(actual - target, 1),
    };
  }

  if (rule.mode === "max_limit") {
    const limit = rule.target ?? rule.max ?? 0;
    if (limit <= 0) {
      return { metric, actual, status: "neutral", ratio: 0, label: "No limit", deltaFromTarget: null };
    }
    const ratio = actual / limit;
    let status: GoalStatus = "within_limit";
    let label = "Within limit";
    if (ratio > 1) {
      status = "over_limit";
      label = "Over limit";
    } else if (ratio >= 0.85) {
      status = "near_limit";
      label = "Near limit";
    }
    return {
      metric,
      actual,
      status,
      ratio,
      label,
      deltaFromTarget: roundTo(actual - limit, 1),
    };
  }

  // range mode
  const min = rule.min ?? 0;
  const max = rule.max ?? Infinity;
  const inRange = actual >= min && actual <= max;
  const ratio = Number.isFinite(max) && max > 0 ? actual / max : min > 0 ? actual / min : 0;
  return {
    metric,
    actual,
    status: inRange ? "met" : actual > max ? "over_limit" : "under_goal",
    ratio,
    label: inRange ? "In range" : actual > max ? "Above range" : "Below range",
    deltaFromTarget: inRange ? 0 : roundTo(actual > max ? actual - max : actual - min, 1),
  };
}

export interface DailyMetricTotals extends NutrientProfile {
  water_ml: number;
}

export interface DailySummary {
  dayKey: string; // YYYY-MM-DD in viewer's IANA timezone
  totals: DailyMetricTotals;
  entryCount: number;
  waterLogCount: number;
  byMealSlot: Record<MealSlot, NutrientProfile>;
}

function emptyTotals(): DailyMetricTotals {
  return { ...emptyNutrientProfile(), water_ml: 0 };
}

function addNutrients(target: NutrientProfile, source: NutrientProfile): void {
  target.calories += source.calories;
  target.protein_g += source.protein_g;
  target.carbs_g += source.carbs_g;
  target.fat_g += source.fat_g;
  target.sodium_mg += source.sodium_mg;
  target.fiber_g += source.fiber_g;
  target.sugar_g += source.sugar_g;
  target.net_carbs_g += source.net_carbs_g;
  target.saturated_fat_g += source.saturated_fat_g;
  target.cholesterol_mg += source.cholesterol_mg;
}

function roundTotals(t: DailyMetricTotals): DailyMetricTotals {
  return {
    calories: Math.round(t.calories),
    protein_g: roundTo(t.protein_g, 1),
    carbs_g: roundTo(t.carbs_g, 1),
    fat_g: roundTo(t.fat_g, 1),
    sodium_mg: Math.round(t.sodium_mg),
    fiber_g: roundTo(t.fiber_g, 1),
    sugar_g: roundTo(t.sugar_g, 1),
    net_carbs_g: roundTo(t.net_carbs_g, 1),
    saturated_fat_g: roundTo(t.saturated_fat_g, 1),
    cholesterol_mg: Math.round(t.cholesterol_mg),
    water_ml: Math.round(t.water_ml),
  };
}

/**
 * Aggregates completed food entries and water logs into local-timezone calendar days.
 */
export function aggregateByLocalDay(
  entries: readonly FoodEntry[],
  waterLogs: readonly WaterLog[],
  timeZone: string,
  fromDay?: string,
  toDay?: string,
): DailySummary[] {
  const buckets = new Map<string, DailySummary>();

  const ensureDay = (dayKey: string): DailySummary => {
    let summary = buckets.get(dayKey);
    if (!summary) {
      summary = {
        dayKey,
        totals: emptyTotals(),
        entryCount: 0,
        waterLogCount: 0,
        byMealSlot: {
          breakfast: emptyNutrientProfile(),
          lunch: emptyNutrientProfile(),
          dinner: emptyNutrientProfile(),
          snack: emptyNutrientProfile(),
        },
      };
      buckets.set(dayKey, summary);
    }
    return summary;
  };

  for (const entry of entries) {
    if (entry.status !== "completed") continue;
    const dayKey = getLocalDayKey(entry.loggedAtUtc, timeZone);
    if (fromDay && dayKey < fromDay) continue;
    if (toDay && dayKey > toDay) continue;
    const bucket = ensureDay(dayKey);
    addNutrients(bucket.totals, entry.totals);
    addNutrients(bucket.byMealSlot[entry.mealSlot], entry.totals);
    bucket.entryCount += 1;
  }

  for (const log of waterLogs) {
    const dayKey = getLocalDayKey(log.loggedAtUtc, timeZone);
    if (fromDay && dayKey < fromDay) continue;
    if (toDay && dayKey > toDay) continue;
    const bucket = ensureDay(dayKey);
    bucket.totals.water_ml += log.amountMl;
    bucket.waterLogCount += 1;
  }

  return Array.from(buckets.values())
    .sort((a, b) => a.dayKey.localeCompare(b.dayKey))
    .map((day) => ({ ...day, totals: roundTotals(day.totals) }));
}

export interface PeriodMetricStats {
  metric: MetricKey;
  periodAAvg: number;
  periodBAvg: number;
  deltaAbsolute: number;
  deltaPercent: number | null;
  periodACompliancePct: number | null;
  periodBCompliancePct: number | null;
}

export interface PeriodComparisonReport {
  periodADayCount: number;
  periodBDayCount: number;
  metrics: Record<MetricKey, PeriodMetricStats>;
}

function isCompliant(status: GoalStatus): boolean {
  return status === "met" || status === "within_limit" || status === "near_limit";
}

function computePeriodAverage(days: readonly DailySummary[], metric: MetricKey): number {
  if (days.length === 0) return 0;
  const total = days.reduce((acc, d) => acc + d.totals[metric], 0);
  return roundTo(total / days.length, metric === "calories" || metric === "sodium_mg" ? 0 : 1);
}

function computeCompliancePct(
  days: readonly DailySummary[],
  metric: MetricKey,
  rule?: GoalRule,
): number | null {
  if (!rule || rule.mode === "track_only" || days.length === 0) return null;
  const hitCount = days.filter((d) => isCompliant(evaluateGoalProgress(metric, d.totals[metric], rule).status)).length;
  return roundTo((hitCount / days.length) * 100, 1);
}

export function comparePeriods(
  periodADays: readonly DailySummary[],
  periodBDays: readonly DailySummary[],
  goals: GoalsMap,
): PeriodComparisonReport {
  const keys = Object.keys(METRIC_LABELS) as MetricKey[];
  const metrics = {} as Record<MetricKey, PeriodMetricStats>;

  for (const metric of keys) {
    const aAvg = computePeriodAverage(periodADays, metric);
    const bAvg = computePeriodAverage(periodBDays, metric);
    const deltaAbsolute = roundTo(aAvg - bAvg, metric === "calories" || metric === "sodium_mg" ? 0 : 1);
    const deltaPercent = bAvg === 0 ? null : roundTo(((aAvg - bAvg) / bAvg) * 100, 1);
    const rule = goals[metric];
    metrics[metric] = {
      metric,
      periodAAvg: aAvg,
      periodBAvg: bAvg,
      deltaAbsolute,
      deltaPercent,
      periodACompliancePct: computeCompliancePct(periodADays, metric, rule),
      periodBCompliancePct: computeCompliancePct(periodBDays, metric, rule),
    };
  }

  return {
    periodADayCount: periodADays.length,
    periodBDayCount: periodBDays.length,
    metrics,
  };
}

/**
 * RFC-4180 CSV escaping with spreadsheet formula-injection protection.
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportDailySummaryCsv(days: readonly DailySummary[], unitPrefs: UnitPrefs): string {
  const sodiumHeader = unitPrefs.sodiumDisplay === "salt_g" ? "Salt (g)" : "Sodium (mg)";
  const waterHeader = unitPrefs.waterUnit === "ml" ? "Water (mL)" : "Water (fl oz)";
  const header = [
    "Date (Local)",
    "Meals",
    "Calories (kcal)",
    "Protein (g)",
    "Carbs (g)",
    "Net Carbs (g)",
    "Fiber (g)",
    "Sugar (g)",
    "Fat (g)",
    "Sat Fat (g)",
    "Cholesterol (mg)",
    sodiumHeader,
    waterHeader,
  ];
  const rows = days.map((d) => [
    d.dayKey,
    d.entryCount,
    d.totals.calories,
    d.totals.protein_g,
    d.totals.carbs_g,
    d.totals.net_carbs_g,
    d.totals.fiber_g,
    d.totals.sugar_g,
    d.totals.fat_g,
    d.totals.saturated_fat_g,
    d.totals.cholesterol_mg,
    unitPrefs.sodiumDisplay === "salt_g"
      ? sodiumMgToSaltGrams(d.totals.sodium_mg)
      : d.totals.sodium_mg,
    unitPrefs.waterUnit === "ml" ? d.totals.water_ml : mlToFlOz(d.totals.water_ml),
  ]);
  return [header, ...rows].map((row) => row.map(escapeCsvCell).join(",")).join("\r\n");
}

export function exportItemizedLogsCsv(
  entries: readonly FoodEntry[],
  waterLogs: readonly WaterLog[],
  timeZone: string,
  unitPrefs: UnitPrefs,
): string {
  const sodiumHeader = unitPrefs.sodiumDisplay === "salt_g" ? "Salt (g)" : "Sodium (mg)";
  const waterHeader = unitPrefs.waterUnit === "ml" ? "Water (mL)" : "Water (fl oz)";
  const header = [
    "Timestamp (Local)",
    "Timestamp (UTC)",
    "Type",
    "Meal Slot",
    "Item / Dish",
    "Portion / Note",
    "Source",
    "Calories (kcal)",
    "Protein (g)",
    "Carbs (g)",
    "Fat (g)",
    sodiumHeader,
    waterHeader,
  ];

  const rows: Array<Array<string | number>> = [];

  for (const entry of entries) {
    if (entry.status !== "completed") continue;
    const localTs = formatLocalDateTime(entry.loggedAtUtc, timeZone);
    for (const item of entry.items) {
      rows.push([
        localTs,
        entry.loggedAtUtc,
        "food",
        entry.mealSlot,
        item.restaurant ? `${item.name} (${item.restaurant})` : item.name,
        item.portionDescription,
        item.source,
        item.nutrients.calories,
        item.nutrients.protein_g,
        item.nutrients.carbs_g,
        item.nutrients.fat_g,
        unitPrefs.sodiumDisplay === "salt_g"
          ? sodiumMgToSaltGrams(item.nutrients.sodium_mg)
          : item.nutrients.sodium_mg,
        "",
      ]);
    }
  }

  for (const log of waterLogs) {
    rows.push([
      formatLocalDateTime(log.loggedAtUtc, timeZone),
      log.loggedAtUtc,
      "water",
      "",
      "Water",
      log.note ?? "",
      log.source,
      "",
      "",
      "",
      "",
      "",
      unitPrefs.waterUnit === "ml" ? Math.round(log.amountMl) : mlToFlOz(log.amountMl),
    ]);
  }

  rows.sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  return [header, ...rows].map((row) => row.map(escapeCsvCell).join(",")).join("\r\n");
}

export interface DoctorReportModel {
  generatedAtUtc: string;
  timeZone: string;
  periodALabel: string;
  periodBLabel: string;
  pinnedMetrics: MetricKey[];
  goals: GoalsMap;
  unitPrefs: UnitPrefs;
  comparison: PeriodComparisonReport;
  dailySummaries: DailySummary[];
}

export function buildDoctorReportModel(params: {
  generatedAtUtc: string;
  timeZone: string;
  periodALabel: string;
  periodBLabel: string;
  periodADays: readonly DailySummary[];
  periodBDays: readonly DailySummary[];
  pinnedMetrics: MetricKey[];
  goals: GoalsMap;
  unitPrefs: UnitPrefs;
}): DoctorReportModel {
  return {
    generatedAtUtc: params.generatedAtUtc,
    timeZone: params.timeZone,
    periodALabel: params.periodALabel,
    periodBLabel: params.periodBLabel,
    pinnedMetrics: params.pinnedMetrics,
    goals: params.goals,
    unitPrefs: params.unitPrefs,
    comparison: comparePeriods(params.periodADays, params.periodBDays, params.goals),
    dailySummaries: [...params.periodADays],
  };
}
