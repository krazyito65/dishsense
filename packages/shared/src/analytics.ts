import {
  emptyNutrientProfile,
  METRIC_LABELS,
  type FoodEntry,
  type GoalHistoryEntry,
  type GoalRule,
  type GoalsMap,
  type MealSlot,
  type MetricKey,
  type NutrientProfile,
  type WaterLog,
} from "./schemas.js";
import {
  countCalendarDaysInclusive,
  formatLocalDateTime,
  getLocalDayKey,
  getLocalHour,
  isWeekendDayKey,
  shiftDayKey,
} from "./time.js";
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

function roundNutrients(t: NutrientProfile): NutrientProfile {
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
  };
}

function roundTotals(t: DailyMetricTotals): DailyMetricTotals {
  return {
    ...roundNutrients(t),
    water_ml: Math.round(t.water_ml),
  };
}

export type FoodMetricKey = Exclude<MetricKey, "water_ml">;

export const ALL_FOOD_METRIC_KEYS: readonly FoodMetricKey[] = [
  "calories",
  "protein_g",
  "carbs_g",
  "net_carbs_g",
  "fiber_g",
  "sugar_g",
  "fat_g",
  "saturated_fat_g",
  "cholesterol_mg",
  "sodium_mg",
];

function metricDecimals(metric: MetricKey): number {
  return metric === "calories" ||
    metric === "sodium_mg" ||
    metric === "cholesterol_mg" ||
    metric === "water_ml"
    ? 0
    : 1;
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

/**
 * Resolves the effective goals active on a given YYYY-MM-DD local day.
 */
export function resolveGoalsForDay(
  dayKey: string,
  fallbackGoals: GoalsMap,
  goalHistory?: readonly GoalHistoryEntry[],
): GoalsMap {
  if (!goalHistory || goalHistory.length === 0) {
    return fallbackGoals;
  }
  const sorted = [...goalHistory].sort((a, b) =>
    a.effectiveFromDay.localeCompare(b.effectiveFromDay),
  );
  let active: GoalHistoryEntry | null = null;
  for (const entry of sorted) {
    if (entry.effectiveFromDay <= dayKey) {
      active = entry;
    } else {
      break;
    }
  }
  return active ? active.goals : sorted[0]!.goals;
}

function stableGoalsSignature(goals: GoalsMap): string {
  const keys = Object.keys(goals).sort() as MetricKey[];
  const ordered: Record<string, GoalRule | undefined> = {};
  for (const key of keys) {
    ordered[key] = goals[key];
  }
  return JSON.stringify(ordered);
}

/**
 * Inserts or updates an effective-dated goal snapshot in chronological order.
 * If no prior history exists and goals changed, seeds a baseline entry so past days
 * retain the previous targets instead of being retroactively rewritten.
 */
export function upsertGoalHistory(params: {
  existingHistory?: readonly GoalHistoryEntry[];
  previousGoals?: GoalsMap;
  profileCreatedDay?: string;
  effectiveFromDay: string;
  nextGoals: GoalsMap;
  nowUtc: string;
  note?: string;
}): GoalHistoryEntry[] {
  const list: GoalHistoryEntry[] = (params.existingHistory ?? []).map((entry) => ({
    ...entry,
    goals: { ...entry.goals },
  }));

  if (
    list.length === 0 &&
    params.previousGoals &&
    stableGoalsSignature(params.previousGoals) !== stableGoalsSignature(params.nextGoals)
  ) {
    const baselineDay =
      params.profileCreatedDay && params.profileCreatedDay < params.effectiveFromDay
        ? params.profileCreatedDay
        : shiftDayKey(params.effectiveFromDay, -1);
    list.push({
      effectiveFromDay: baselineDay,
      goals: { ...params.previousGoals },
      updatedAtUtc: params.nowUtc,
      note: "Previous goals",
    });
  }

  const nextEntry: GoalHistoryEntry = {
    effectiveFromDay: params.effectiveFromDay,
    goals: { ...params.nextGoals },
    updatedAtUtc: params.nowUtc,
    ...(params.note?.trim() ? { note: params.note.trim() } : {}),
  };

  const existingIdx = list.findIndex(
    (entry) => entry.effectiveFromDay === params.effectiveFromDay,
  );
  if (existingIdx >= 0) {
    list[existingIdx] = nextEntry;
  } else {
    list.push(nextEntry);
  }

  return list.sort((a, b) => a.effectiveFromDay.localeCompare(b.effectiveFromDay));
}

export interface PeriodMetricStats {
  metric: MetricKey;
  periodAAvg: number;
  periodBAvg: number;
  deltaAbsolute: number;
  deltaPercent: number | null;
  periodACompliancePct: number | null;
  periodBCompliancePct: number | null;
  periodACompliantDays: number | null;
  periodAEligibleDays: number | null;
  periodBCompliantDays: number | null;
  periodBEligibleDays: number | null;
}

export interface PeriodComparisonReport {
  periodADayCount: number;
  periodBDayCount: number;
  metrics: Record<MetricKey, PeriodMetricStats>;
}

function isCompliant(status: GoalStatus): boolean {
  return status === "met" || status === "within_limit" || status === "near_limit";
}

function eligibleDaysForMetric(
  days: readonly DailySummary[],
  metric: MetricKey,
): DailySummary[] {
  return metric === "water_ml" ? [...days] : days.filter((d) => d.entryCount > 0);
}

function computePeriodAverage(days: readonly DailySummary[], metric: MetricKey): number {
  const eligible = eligibleDaysForMetric(days, metric);
  if (eligible.length === 0) return 0;
  const total = eligible.reduce((acc, d) => acc + d.totals[metric], 0);
  return roundTo(total / eligible.length, metric === "calories" || metric === "sodium_mg" ? 0 : 1);
}

function computeComplianceStats(
  days: readonly DailySummary[],
  metric: MetricKey,
  fallbackGoals: GoalsMap,
  goalHistory?: readonly GoalHistoryEntry[],
): { pct: number | null; compliantDays: number | null; eligibleDays: number | null } {
  const eligible = eligibleDaysForMetric(days, metric);
  if (eligible.length === 0) {
    return { pct: null, compliantDays: null, eligibleDays: null };
  }
  const trackedDays = eligible.filter((d) => {
    const rule = resolveGoalsForDay(d.dayKey, fallbackGoals, goalHistory)[metric];
    return Boolean(rule && rule.mode !== "track_only");
  });
  if (trackedDays.length === 0) {
    return { pct: null, compliantDays: null, eligibleDays: null };
  }
  const hitCount = trackedDays.filter((d) => {
    const rule = resolveGoalsForDay(d.dayKey, fallbackGoals, goalHistory)[metric];
    return isCompliant(evaluateGoalProgress(metric, d.totals[metric], rule).status);
  }).length;
  return {
    pct: roundTo((hitCount / trackedDays.length) * 100, 1),
    compliantDays: hitCount,
    eligibleDays: trackedDays.length,
  };
}

export function comparePeriods(
  periodADays: readonly DailySummary[],
  periodBDays: readonly DailySummary[],
  goals: GoalsMap,
  goalHistory?: readonly GoalHistoryEntry[],
): PeriodComparisonReport {
  const keys = Object.keys(METRIC_LABELS) as MetricKey[];
  const metrics = {} as Record<MetricKey, PeriodMetricStats>;

  for (const metric of keys) {
    const aAvg = computePeriodAverage(periodADays, metric);
    const bAvg = computePeriodAverage(periodBDays, metric);
    const deltaAbsolute = roundTo(aAvg - bAvg, metric === "calories" || metric === "sodium_mg" ? 0 : 1);
    const deltaPercent = bAvg === 0 ? null : roundTo(((aAvg - bAvg) / bAvg) * 100, 1);
    const aStats = computeComplianceStats(periodADays, metric, goals, goalHistory);
    const bStats = computeComplianceStats(periodBDays, metric, goals, goalHistory);
    metrics[metric] = {
      metric,
      periodAAvg: aAvg,
      periodBAvg: bAvg,
      deltaAbsolute,
      deltaPercent,
      periodACompliancePct: aStats.pct,
      periodBCompliancePct: bStats.pct,
      periodACompliantDays: aStats.compliantDays,
      periodAEligibleDays: aStats.eligibleDays,
      periodBCompliantDays: bStats.compliantDays,
      periodBEligibleDays: bStats.eligibleDays,
    };
  }

  return {
    periodADayCount: periodADays.length,
    periodBDayCount: periodBDays.length,
    metrics,
  };
}

export interface WeekdayWeekendMetricAvg {
  weekdayAvg: number | null;
  weekendAvg: number | null;
}

export interface MealSlotShare {
  slot: MealSlot;
  calories: number;
  calorieSharePct: number;
  protein_g: number;
  entryCount: number;
}

export interface LateNightStats {
  cutoffHourLocal: number;
  entryCount: number;
  calories: number;
  totalCalories: number;
  calorieSharePct: number;
}

export interface TopFoodSummary {
  name: string;
  count: number;
  totalCalories: number;
  totalProteinG: number;
  avgCalories: number;
}

export interface ConfidenceBucketStats {
  count: number;
  calories: number;
  calorieSharePct: number;
}

export interface ConfidenceSummary {
  high: ConfidenceBucketStats;
  medium: ConfidenceBucketStats;
  low: ConfidenceBucketStats;
  totalItems: number;
  lowConfidenceWarning: boolean;
  lowCoverageWarning: boolean;
}

export interface PeriodInsightsReport {
  totalCalendarDays: number;
  foodLoggedDays: number;
  weekdayVsWeekend: {
    weekdayCount: number;
    weekendCount: number;
    metrics: Record<MetricKey, WeekdayWeekendMetricAvg>;
  };
  mealSlotShares: MealSlotShare[];
  lateNight: LateNightStats;
  topFoods: TopFoodSummary[];
  confidenceSummary: ConfidenceSummary;
}

function maybeAvg(days: readonly DailySummary[], metric: MetricKey): number | null {
  const eligible = eligibleDaysForMetric(days, metric);
  if (eligible.length === 0) return null;
  const total = eligible.reduce((acc, d) => acc + d.totals[metric], 0);
  return roundTo(total / eligible.length, metric === "calories" || metric === "sodium_mg" ? 0 : 1);
}

/**
 * Computes pattern insights and data-quality diagnostics for completed meals in [fromDay, toDay].
 */
export function computePeriodInsights(params: {
  entries: readonly FoodEntry[];
  periodADays: readonly DailySummary[];
  timeZone: string;
  fromDay: string;
  toDay: string;
}): PeriodInsightsReport {
  const totalCalendarDays = countCalendarDaysInclusive(params.fromDay, params.toDay);
  const foodLoggedDays = params.periodADays.filter((d) => d.entryCount > 0).length;

  const weekdayDays = params.periodADays.filter((d) => !isWeekendDayKey(d.dayKey));
  const weekendDays = params.periodADays.filter((d) => isWeekendDayKey(d.dayKey));
  const weekdayFoodCount = weekdayDays.filter((d) => d.entryCount > 0).length;
  const weekendFoodCount = weekendDays.filter((d) => d.entryCount > 0).length;

  const metricKeys = Object.keys(METRIC_LABELS) as MetricKey[];
  const wwMetrics = {} as Record<MetricKey, WeekdayWeekendMetricAvg>;
  for (const metric of metricKeys) {
    wwMetrics[metric] = {
      weekdayAvg: maybeAvg(weekdayDays, metric),
      weekendAvg: maybeAvg(weekendDays, metric),
    };
  }

  const slotOrder: MealSlot[] = ["breakfast", "lunch", "dinner", "snack"];
  const slotMap: Record<MealSlot, { calories: number; protein_g: number; entryCount: number }> = {
    breakfast: { calories: 0, protein_g: 0, entryCount: 0 },
    lunch: { calories: 0, protein_g: 0, entryCount: 0 },
    dinner: { calories: 0, protein_g: 0, entryCount: 0 },
    snack: { calories: 0, protein_g: 0, entryCount: 0 },
  };

  let totalEntryCalories = 0;
  let lateNightCount = 0;
  let lateNightCalories = 0;

  const foodGroups = new Map<
    string,
    { displayName: string; count: number; totalCalories: number; totalProteinG: number }
  >();

  let highCount = 0;
  let highCalories = 0;
  let medCount = 0;
  let medCalories = 0;
  let lowCount = 0;
  let lowCalories = 0;
  let totalItemCalories = 0;

  for (const entry of params.entries) {
    if (entry.status !== "completed") continue;
    const dayKey = getLocalDayKey(entry.loggedAtUtc, params.timeZone);
    if (dayKey < params.fromDay || dayKey > params.toDay) continue;

    slotMap[entry.mealSlot].calories += entry.totals.calories;
    slotMap[entry.mealSlot].protein_g += entry.totals.protein_g;
    slotMap[entry.mealSlot].entryCount += 1;
    totalEntryCalories += entry.totals.calories;

    if (getLocalHour(entry.loggedAtUtc, params.timeZone) >= 20) {
      lateNightCount += 1;
      lateNightCalories += entry.totals.calories;
    }

    for (const item of entry.items) {
      const trimmed = item.name.trim() || "Unnamed dish";
      const key = trimmed.toLowerCase();
      const existing = foodGroups.get(key);
      if (existing) {
        existing.count += 1;
        existing.totalCalories += item.nutrients.calories;
        existing.totalProteinG += item.nutrients.protein_g;
      } else {
        foodGroups.set(key, {
          displayName: trimmed,
          count: 1,
          totalCalories: item.nutrients.calories,
          totalProteinG: item.nutrients.protein_g,
        });
      }

      totalItemCalories += item.nutrients.calories;
      if (item.confidence >= 0.8) {
        highCount += 1;
        highCalories += item.nutrients.calories;
      } else if (item.confidence >= 0.5) {
        medCount += 1;
        medCalories += item.nutrients.calories;
      } else {
        lowCount += 1;
        lowCalories += item.nutrients.calories;
      }
    }
  }

  const mealSlotShares: MealSlotShare[] = slotOrder.map((slot) => {
    const s = slotMap[slot];
    return {
      slot,
      calories: Math.round(s.calories),
      calorieSharePct:
        totalEntryCalories > 0 ? roundTo((s.calories / totalEntryCalories) * 100, 1) : 0,
      protein_g: roundTo(s.protein_g, 1),
      entryCount: s.entryCount,
    };
  });

  const topFoods: TopFoodSummary[] = Array.from(foodGroups.values())
    .map((g) => ({
      name: g.displayName,
      count: g.count,
      totalCalories: Math.round(g.totalCalories),
      totalProteinG: roundTo(g.totalProteinG, 1),
      avgCalories: Math.round(g.totalCalories / g.count),
    }))
    .sort((a, b) => b.totalCalories - a.totalCalories || b.count - a.count)
    .slice(0, 10);

  const shareOf = (cal: number) =>
    totalItemCalories > 0 ? roundTo((cal / totalItemCalories) * 100, 1) : 0;

  const lowBucket: ConfidenceBucketStats = {
    count: lowCount,
    calories: Math.round(lowCalories),
    calorieSharePct: shareOf(lowCalories),
  };

  return {
    totalCalendarDays,
    foodLoggedDays,
    weekdayVsWeekend: {
      weekdayCount: weekdayFoodCount,
      weekendCount: weekendFoodCount,
      metrics: wwMetrics,
    },
    mealSlotShares,
    lateNight: {
      cutoffHourLocal: 20,
      entryCount: lateNightCount,
      calories: Math.round(lateNightCalories),
      totalCalories: Math.round(totalEntryCalories),
      calorieSharePct:
        totalEntryCalories > 0 ? roundTo((lateNightCalories / totalEntryCalories) * 100, 1) : 0,
    },
    topFoods,
    confidenceSummary: {
      high: {
        count: highCount,
        calories: Math.round(highCalories),
        calorieSharePct: shareOf(highCalories),
      },
      medium: {
        count: medCount,
        calories: Math.round(medCalories),
        calorieSharePct: shareOf(medCalories),
      },
      low: lowBucket,
      totalItems: highCount + medCount + lowCount,
      lowConfidenceWarning: lowBucket.calorieSharePct >= 25,
      lowCoverageWarning:
        totalCalendarDays >= 4 && foodLoggedDays < Math.ceil(totalCalendarDays / 2),
    },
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
    "Saturated Fat (g)",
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

export interface MetricRangeStats {
  metric: MetricKey;
  eligibleDays: number;
  total: number;
  avg: number;
  median: number | null;
  min: number | null;
  max: number | null;
  minDayKey: string | null;
  maxDayKey: string | null;
}

/**
 * Computes distribution stats (total, average, median, min/max with dates) for a single metric.
 * Food nutrients ignore water-only days; water_ml includes every day in the provided summary slice.
 */
export function computeMetricRangeStats(
  days: readonly DailySummary[],
  metric: MetricKey,
): MetricRangeStats {
  const eligible = eligibleDaysForMetric(days, metric);
  if (eligible.length === 0) {
    return {
      metric,
      eligibleDays: 0,
      total: 0,
      avg: 0,
      median: null,
      min: null,
      max: null,
      minDayKey: null,
      maxDayKey: null,
    };
  }

  const decimals = metricDecimals(metric);
  const rawValues = eligible.map((d) => d.totals[metric]);
  const sorted = [...rawValues].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const rawMedian =
    sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;

  let minDay = eligible[0]!;
  let maxDay = eligible[0]!;
  let sum = 0;
  for (const d of eligible) {
    const val = d.totals[metric];
    sum += val;
    if (val < minDay.totals[metric]) minDay = d;
    if (val > maxDay.totals[metric]) maxDay = d;
  }

  return {
    metric,
    eligibleDays: eligible.length,
    total: roundTo(sum, decimals),
    avg: roundTo(sum / eligible.length, decimals),
    median: roundTo(rawMedian, decimals),
    min: roundTo(minDay.totals[metric], decimals),
    max: roundTo(maxDay.totals[metric], decimals),
    minDayKey: minDay.dayKey,
    maxDayKey: maxDay.dayKey,
  };
}

export interface FoodNutrientRankRow {
  name: string;
  count: number;
  totalValue: number;
  avgValue: number;
  totalCalories: number;
  totalProteinG: number;
  totals: NutrientProfile;
}

/**
 * Ranks completed food items within [fromDay, toDay] descending by any food nutrient.
 */
export function rankFoodsByMetric(params: {
  entries: readonly FoodEntry[];
  timeZone: string;
  fromDay: string;
  toDay: string;
  metric: FoodMetricKey;
  limit?: number;
}): FoodNutrientRankRow[] {
  const maxRows = params.limit ?? 10;
  const groups = new Map<
    string,
    { displayName: string; count: number; totals: NutrientProfile }
  >();

  for (const entry of params.entries) {
    if (entry.status !== "completed") continue;
    const dayKey = getLocalDayKey(entry.loggedAtUtc, params.timeZone);
    if (dayKey < params.fromDay || dayKey > params.toDay) continue;

    for (const item of entry.items) {
      const trimmed = item.name.trim() || "Unnamed dish";
      const key = trimmed.toLowerCase();
      let group = groups.get(key);
      if (!group) {
        group = { displayName: trimmed, count: 0, totals: emptyNutrientProfile() };
        groups.set(key, group);
      }
      group.count += 1;
      addNutrients(group.totals, item.nutrients);
    }
  }

  const decimals = metricDecimals(params.metric);
  return Array.from(groups.values())
    .map((g) => {
      const rounded = roundNutrients(g.totals);
      return {
        name: g.displayName,
        count: g.count,
        totalValue: roundTo(g.totals[params.metric], decimals),
        avgValue: roundTo(g.totals[params.metric] / g.count, decimals),
        totalCalories: rounded.calories,
        totalProteinG: rounded.protein_g,
        totals: rounded,
      };
    })
    .sort(
      (a, b) =>
        b.totalValue - a.totalValue ||
        b.count - a.count ||
        b.totalCalories - a.totalCalories,
    )
    .slice(0, maxRows);
}

export interface MealSlotNutrientRow {
  slot: MealSlot;
  entryCount: number;
  totals: NutrientProfile;
}

export interface MealTimingNutrientBreakdown {
  slots: MealSlotNutrientRow[];
  totals: NutrientProfile;
  lateNightEntryCount: number;
  lateNightTotals: NutrientProfile;
  cutoffHourLocal: number;
}

/**
 * Aggregates completed entries in [fromDay, toDay] across all 10 food nutrients
 * by meal slot and late-night window (>= 20:00 local time).
 */
export function computeMealSlotNutrients(params: {
  entries: readonly FoodEntry[];
  timeZone: string;
  fromDay: string;
  toDay: string;
}): MealTimingNutrientBreakdown {
  const slotOrder: MealSlot[] = ["breakfast", "lunch", "dinner", "snack"];
  const slotMap: Record<MealSlot, { entryCount: number; totals: NutrientProfile }> = {
    breakfast: { entryCount: 0, totals: emptyNutrientProfile() },
    lunch: { entryCount: 0, totals: emptyNutrientProfile() },
    dinner: { entryCount: 0, totals: emptyNutrientProfile() },
    snack: { entryCount: 0, totals: emptyNutrientProfile() },
  };
  const totalAcc = emptyNutrientProfile();
  const lateAcc = emptyNutrientProfile();
  let lateNightEntryCount = 0;

  for (const entry of params.entries) {
    if (entry.status !== "completed") continue;
    const dayKey = getLocalDayKey(entry.loggedAtUtc, params.timeZone);
    if (dayKey < params.fromDay || dayKey > params.toDay) continue;

    slotMap[entry.mealSlot].entryCount += 1;
    addNutrients(slotMap[entry.mealSlot].totals, entry.totals);
    addNutrients(totalAcc, entry.totals);

    if (getLocalHour(entry.loggedAtUtc, params.timeZone) >= 20) {
      lateNightEntryCount += 1;
      addNutrients(lateAcc, entry.totals);
    }
  }

  return {
    slots: slotOrder.map((slot) => ({
      slot,
      entryCount: slotMap[slot].entryCount,
      totals: roundNutrients(slotMap[slot].totals),
    })),
    totals: roundNutrients(totalAcc),
    lateNightEntryCount,
    lateNightTotals: roundNutrients(lateAcc),
    cutoffHourLocal: 20,
  };
}

export interface MacroCalorieSplit {
  proteinCalories: number;
  carbsCalories: number;
  fatCalories: number;
  totalMacroCalories: number;
  proteinPct: number;
  carbsPct: number;
  fatPct: number;
}

/**
 * Computes calorie contribution percentages from protein (4/g), carbs (4/g), and fat (9/g).
 */
export function computeMacroCalorieSplit(
  totals: Pick<NutrientProfile, "protein_g" | "carbs_g" | "fat_g">,
): MacroCalorieSplit {
  const proteinCalories = roundTo(totals.protein_g * 4, 1);
  const carbsCalories = roundTo(totals.carbs_g * 4, 1);
  const fatCalories = roundTo(totals.fat_g * 9, 1);
  const totalMacroCalories = roundTo(proteinCalories + carbsCalories + fatCalories, 1);

  if (totalMacroCalories <= 0) {
    return {
      proteinCalories: 0,
      carbsCalories: 0,
      fatCalories: 0,
      totalMacroCalories: 0,
      proteinPct: 0,
      carbsPct: 0,
      fatPct: 0,
    };
  }

  return {
    proteinCalories,
    carbsCalories,
    fatCalories,
    totalMacroCalories,
    proteinPct: roundTo((proteinCalories / totalMacroCalories) * 100, 1),
    carbsPct: roundTo((carbsCalories / totalMacroCalories) * 100, 1),
    fatPct: roundTo((fatCalories / totalMacroCalories) * 100, 1),
  };
}

export function exportItemizedLogsCsv(
  entries: readonly FoodEntry[],
  waterLogs: readonly WaterLog[],
  timeZone: string,
  unitPrefs: UnitPrefs,
  options?: { fromDay?: string; toDay?: string },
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
    "Confidence (%)",
    "Edited",
    "Calories (kcal)",
    "Protein (g)",
    "Carbs (g)",
    "Net Carbs (g)",
    "Fiber (g)",
    "Sugar (g)",
    "Fat (g)",
    "Saturated Fat (g)",
    "Cholesterol (mg)",
    sodiumHeader,
    waterHeader,
  ];

  const rows: Array<Array<string | number>> = [];
  const fromDay = options?.fromDay;
  const toDay = options?.toDay;

  for (const entry of entries) {
    if (entry.status !== "completed") continue;
    const dayKey = getLocalDayKey(entry.loggedAtUtc, timeZone);
    if (fromDay && dayKey < fromDay) continue;
    if (toDay && dayKey > toDay) continue;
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
        Math.round(item.confidence * 100),
        entry.userEdited ? "yes" : "no",
        item.nutrients.calories,
        item.nutrients.protein_g,
        item.nutrients.carbs_g,
        item.nutrients.net_carbs_g,
        item.nutrients.fiber_g,
        item.nutrients.sugar_g,
        item.nutrients.fat_g,
        item.nutrients.saturated_fat_g,
        item.nutrients.cholesterol_mg,
        unitPrefs.sodiumDisplay === "salt_g"
          ? sodiumMgToSaltGrams(item.nutrients.sodium_mg)
          : item.nutrients.sodium_mg,
        "",
      ]);
    }
  }

  for (const log of waterLogs) {
    const dayKey = getLocalDayKey(log.loggedAtUtc, timeZone);
    if (fromDay && dayKey < fromDay) continue;
    if (toDay && dayKey > toDay) continue;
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
      "",
      "",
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
  insights?: PeriodInsightsReport;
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
  goalHistory?: readonly GoalHistoryEntry[];
  unitPrefs: UnitPrefs;
  entries?: readonly FoodEntry[];
  fromDay?: string;
  toDay?: string;
}): DoctorReportModel {
  const insights =
    params.entries && params.fromDay && params.toDay
      ? computePeriodInsights({
          entries: params.entries,
          periodADays: params.periodADays,
          timeZone: params.timeZone,
          fromDay: params.fromDay,
          toDay: params.toDay,
        })
      : undefined;
  return {
    generatedAtUtc: params.generatedAtUtc,
    timeZone: params.timeZone,
    periodALabel: params.periodALabel,
    periodBLabel: params.periodBLabel,
    pinnedMetrics: params.pinnedMetrics,
    goals: params.goals,
    unitPrefs: params.unitPrefs,
    comparison: comparePeriods(
      params.periodADays,
      params.periodBDays,
      params.goals,
      params.goalHistory,
    ),
    dailySummaries: [...params.periodADays],
    ...(insights ? { insights } : {}),
  };
}

/**
 * Formats a concise card headline for a meal entry so long pasted receipts
 * and photo-only meals display parsed dish names instead of raw boilerplate.
 */
export function formatMealHeadline(
  entry: Pick<FoodEntry, "status" | "rawInput" | "items" | "extractedWaterMl">,
): string {
  const raw = entry.rawInput.text.trim();
  const isLongOrMultiline = raw.includes("\n") || raw.length > 90;

  if (entry.status === "completed" && entry.items.length > 0 && (!raw || isLongOrMultiline)) {
    const names = entry.items.map((item) => item.name.trim()).filter(Boolean);
    if (names.length > 0) {
      const shown = names.slice(0, 3);
      const extra = names.length - shown.length;
      return extra > 0 ? `${shown.join(", ")}, +${extra} more` : shown.join(", ");
    }
  }

  if (raw) {
    if (raw.includes("\n")) {
      const firstLine = raw
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find(Boolean);
      if (firstLine) return firstLine;
    }
    return raw;
  }

  if (entry.extractedWaterMl !== undefined && entry.extractedWaterMl > 0) {
    return "Bottled Water";
  }

  return "Photo / Barcode Meal";
}
