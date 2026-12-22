import {
  ALL_METRIC_KEYS,
  computeMacroCalorieSplit,
  computeMetricRangeStats,
  formatShortDay,
  formatSodiumValue,
  formatWaterValue,
  METRIC_LABELS,
  mlToFlOz,
  roundTo,
  sodiumMgToSaltGrams,
  type DailySummary,
  type GoalsMap,
  type MetricKey,
  type UnitPrefs,
} from "@dishsense/shared";
import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { ThemeMode } from "../lib/theme.js";

interface ReportNutrientExplorerProps {
  periodADays: readonly DailySummary[];
  focusedMetric: MetricKey;
  onSelectMetric: (metric: MetricKey) => void;
  pinnedMetrics: readonly MetricKey[];
  goals: GoalsMap;
  unitPrefs: UnitPrefs;
  theme: ThemeMode;
  periodLabel: string;
}

const METRIC_COLORS: Record<MetricKey, string> = {
  calories: "#0F766E",
  protein_g: "#0D9488",
  fiber_g: "#059669",
  carbs_g: "#D97706",
  net_carbs_g: "#CA8A04",
  sugar_g: "#EA580C",
  fat_g: "#E11D48",
  saturated_fat_g: "#BE123C",
  cholesterol_mg: "#9333EA",
  sodium_mg: "#C2410C",
  water_ml: "#0284C7",
};

const QUICK_COMPARE_PRESETS: ReadonlyArray<{
  label: string;
  primary: MetricKey;
  secondary: MetricKey;
}> = [
  { label: "Protein & Carbs", primary: "protein_g", secondary: "carbs_g" },
  { label: "Carbs & Sugar", primary: "carbs_g", secondary: "sugar_g" },
  { label: "Fat & Saturated Fat", primary: "fat_g", secondary: "saturated_fat_g" },
  { label: "Sodium & Water", primary: "sodium_mg", secondary: "water_ml" },
];

export function metricDisplayName(metric: MetricKey, unitPrefs: UnitPrefs): string {
  if (metric === "sodium_mg") {
    return unitPrefs.sodiumDisplay === "salt_g" ? "Salt" : "Sodium";
  }
  if (metric === "water_ml") {
    return "Water";
  }
  if (metric === "calories") {
    return "Calories";
  }
  return METRIC_LABELS[metric].label;
}

export function metricUnitSuffix(metric: MetricKey, unitPrefs: UnitPrefs): string {
  if (metric === "water_ml") return unitPrefs.waterUnit === "fl_oz" ? "fl oz" : "mL";
  if (metric === "sodium_mg") return unitPrefs.sodiumDisplay === "salt_g" ? "g salt" : "mg sodium";
  return METRIC_LABELS[metric].unit;
}

export function convertMetricForDisplay(
  metric: MetricKey,
  value: number,
  unitPrefs: UnitPrefs,
): number {
  if (metric === "water_ml") {
    return unitPrefs.waterUnit === "fl_oz" ? mlToFlOz(value) : Math.round(value);
  }
  if (metric === "sodium_mg") {
    return unitPrefs.sodiumDisplay === "salt_g" ? sodiumMgToSaltGrams(value) : Math.round(value);
  }
  if (metric === "calories" || metric === "cholesterol_mg") {
    return Math.round(value);
  }
  return roundTo(value, 1);
}

export function formatMetricValue(
  metric: MetricKey,
  value: number,
  unitPrefs: UnitPrefs,
): string {
  if (metric === "water_ml") return formatWaterValue(value, unitPrefs.waterUnit);
  if (metric === "sodium_mg") return formatSodiumValue(value, unitPrefs.sodiumDisplay);
  if (metric === "calories" || metric === "cholesterol_mg") {
    return `${Math.round(value).toLocaleString()} ${METRIC_LABELS[metric].unit}`;
  }
  return `${roundTo(value, 1)} ${METRIC_LABELS[metric].unit}`;
}

export function ReportNutrientExplorer({
  periodADays,
  focusedMetric,
  onSelectMetric,
  pinnedMetrics,
  goals,
  unitPrefs,
  theme,
  periodLabel,
}: ReportNutrientExplorerProps) {
  const [secondaryMetric, setSecondaryMetric] = useState<MetricKey | "none">("none");

  const activeSecondary = secondaryMetric === focusedMetric ? "none" : secondaryMetric;

  const stats = useMemo(
    () => computeMetricRangeStats(periodADays, focusedMetric),
    [periodADays, focusedMetric],
  );

  const macroSplit = useMemo(() => {
    const totals = periodADays.reduce(
      (acc, d) => ({
        protein_g: acc.protein_g + d.totals.protein_g,
        carbs_g: acc.carbs_g + d.totals.carbs_g,
        fat_g: acc.fat_g + d.totals.fat_g,
      }),
      { protein_g: 0, carbs_g: 0, fat_g: 0 },
    );
    const split = computeMacroCalorieSplit(totals);
    const proteinAvg = computeMetricRangeStats(periodADays, "protein_g").avg;
    const carbsAvg = computeMetricRangeStats(periodADays, "carbs_g").avg;
    const fatAvg = computeMetricRangeStats(periodADays, "fat_g").avg;
    return { ...split, proteinAvg, carbsAvg, fatAvg };
  }, [periodADays]);

  const chartData = useMemo(
    () =>
      periodADays.map((d) => ({
        day: formatShortDay(d.dayKey),
        primary: convertMetricForDisplay(focusedMetric, d.totals[focusedMetric], unitPrefs),
        ...(activeSecondary !== "none"
          ? {
              secondary: convertMetricForDisplay(
                activeSecondary,
                d.totals[activeSecondary],
                unitPrefs,
              ),
            }
          : {}),
      })),
    [periodADays, focusedMetric, activeSecondary, unitPrefs],
  );

  const referenceLines = useMemo(() => {
    const rule = goals[focusedMetric];
    if (!rule || rule.mode === "track_only") return [];
    const lines: Array<{ y: number; label: string; color: string }> = [];
    if (rule.mode === "min_goal" && rule.target && rule.target > 0) {
      lines.push({
        y: convertMetricForDisplay(focusedMetric, rule.target, unitPrefs),
        label: `Goal: ${formatMetricValue(focusedMetric, rule.target, unitPrefs)}`,
        color: "#0F766E",
      });
    } else if (rule.mode === "max_limit" && rule.target && rule.target > 0) {
      lines.push({
        y: convertMetricForDisplay(focusedMetric, rule.target, unitPrefs),
        label: `Limit: ${formatMetricValue(focusedMetric, rule.target, unitPrefs)}`,
        color: "#C2410C",
      });
    } else if (rule.mode === "range") {
      if (rule.min !== undefined && rule.min > 0) {
        lines.push({
          y: convertMetricForDisplay(focusedMetric, rule.min, unitPrefs),
          label: `Minimum: ${formatMetricValue(focusedMetric, rule.min, unitPrefs)}`,
          color: "#0F766E",
        });
      }
      if (rule.max !== undefined && rule.max > 0) {
        lines.push({
          y: convertMetricForDisplay(focusedMetric, rule.max, unitPrefs),
          label: `Maximum: ${formatMetricValue(focusedMetric, rule.max, unitPrefs)}`,
          color: "#C2410C",
        });
      }
    }
    return lines;
  }, [goals, focusedMetric, unitPrefs]);

  const isDark = theme === "dark";
  const gridStroke = isDark ? "#292524" : "#E7E5E0";
  const axisColor = isDark ? "#A8A29E" : "#57534E";
  const tooltipStyle = {
    background: isDark ? "#1E1B18" : "#FFFFFF",
    borderColor: isDark ? "#44403C" : "#E7E5E0",
    color: isDark ? "#F5F5F4" : "#1C1917",
    borderRadius: "12px",
    fontSize: "12px",
  };

  const primaryLabel = `${metricDisplayName(focusedMetric, unitPrefs)} (${metricUnitSuffix(focusedMetric, unitPrefs)})`;
  const secondaryLabel =
    activeSecondary !== "none"
      ? `${metricDisplayName(activeSecondary, unitPrefs)} (${metricUnitSuffix(activeSecondary, unitPrefs)})`
      : null;

  return (
    <section className="print-card soft-card min-w-0 space-y-5 rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-6 dark:border-stone-800 dark:bg-[#1E1B18]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-50 print:text-stone-900">
            Interactive Nutrient Trend Explorer ({periodLabel})
          </h2>
          <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
            Select any of the 11 tracked nutrients to inspect daily values, spread, and goals.
          </p>
        </div>

        <div className="no-print flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-2 text-xs text-stone-600 dark:text-stone-300">
            <span>Compare with:</span>
            <select
              value={activeSecondary}
              onChange={(e) => setSecondaryMetric(e.target.value as MetricKey | "none")}
              className="rounded-xl border border-stone-200 bg-[#FAF8F5] px-2.5 py-1.5 text-xs font-medium text-stone-800 dark:border-stone-700 dark:bg-stone-950 dark:text-stone-100"
            >
              <option value="none">None (single nutrient)</option>
              {ALL_METRIC_KEYS.filter((k) => k !== focusedMetric).map((key) => (
                <option key={key} value={key}>
                  {metricDisplayName(key, unitPrefs)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {/* All-11 Nutrient Selector Pills */}
      <div className="no-print space-y-2.5">
        <div className="flex flex-wrap gap-1.5">
          {ALL_METRIC_KEYS.map((metric) => {
            const active = metric === focusedMetric;
            const isPinned = pinnedMetrics.includes(metric);
            return (
              <button
                key={metric}
                type="button"
                onClick={() => onSelectMetric(metric)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "border-teal-700 bg-teal-700 text-white shadow-xs dark:border-teal-500 dark:bg-teal-600"
                    : "border-stone-200 bg-[#FAF8F5] text-stone-700 hover:border-teal-400 hover:bg-teal-50/60 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200 dark:hover:border-teal-500/50"
                }`}
              >
                {isPinned && (
                  <span
                    title="Tracked goal"
                    className={`h-1.5 w-1.5 rounded-full ${
                      active ? "bg-teal-200" : "bg-teal-600 dark:bg-teal-400"
                    }`}
                  />
                )}
                <span>{metricDisplayName(metric, unitPrefs)}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-stone-500 dark:text-stone-400">
          <span className="mr-1 font-medium">Quick pairs:</span>
          {QUICK_COMPARE_PRESETS.map((preset) => {
            const isPresetActive =
              focusedMetric === preset.primary && activeSecondary === preset.secondary;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  onSelectMetric(preset.primary);
                  setSecondaryMetric(preset.secondary);
                }}
                className={`rounded-full px-2.5 py-1 font-medium transition-colors ${
                  isPresetActive
                    ? "bg-teal-50 text-teal-800 ring-1 ring-teal-300 dark:bg-teal-950/50 dark:text-teal-200 dark:ring-teal-500/40"
                    : "bg-stone-100 text-stone-600 hover:bg-stone-200 dark:bg-stone-800 dark:text-stone-300 dark:hover:bg-stone-700"
                }`}
              >
                {preset.primary === "sodium_mg" && unitPrefs.sodiumDisplay === "salt_g"
                  ? "Salt & Water"
                  : preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Summary Stats Strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-2xl border border-stone-200/70 bg-[#FAF8F5] px-3.5 py-2.5 dark:border-stone-800 dark:bg-[#24201C]">
          <div className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
            Daily Average
          </div>
          <div className="mt-0.5 text-sm font-bold tabular-nums text-stone-900 dark:text-stone-50 print:text-stone-900">
            {stats.eligibleDays > 0
              ? formatMetricValue(focusedMetric, stats.avg, unitPrefs)
              : "—"}
          </div>
          <div className="text-[10px] text-stone-400">
            {stats.eligibleDays} {stats.eligibleDays === 1 ? "day" : "days"} counted
          </div>
        </div>

        <div className="rounded-2xl border border-stone-200/70 bg-[#FAF8F5] px-3.5 py-2.5 dark:border-stone-800 dark:bg-[#24201C]">
          <div className="text-[11px] font-medium text-stone-500 dark:text-stone-400">Median</div>
          <div className="mt-0.5 text-sm font-bold tabular-nums text-stone-900 dark:text-stone-50 print:text-stone-900">
            {stats.median !== null
              ? formatMetricValue(focusedMetric, stats.median, unitPrefs)
              : "—"}
          </div>
          <div className="text-[10px] text-stone-400">Middle logged day</div>
        </div>

        <div className="rounded-2xl border border-stone-200/70 bg-[#FAF8F5] px-3.5 py-2.5 dark:border-stone-800 dark:bg-[#24201C]">
          <div className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
            Lowest Day
          </div>
          <div className="mt-0.5 text-sm font-bold tabular-nums text-stone-900 dark:text-stone-50 print:text-stone-900">
            {stats.min !== null ? formatMetricValue(focusedMetric, stats.min, unitPrefs) : "—"}
          </div>
          <div className="text-[10px] text-stone-400">
            {stats.minDayKey ? formatShortDay(stats.minDayKey) : "No data"}
          </div>
        </div>

        <div className="rounded-2xl border border-stone-200/70 bg-[#FAF8F5] px-3.5 py-2.5 dark:border-stone-800 dark:bg-[#24201C]">
          <div className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
            Highest Day
          </div>
          <div className="mt-0.5 text-sm font-bold tabular-nums text-stone-900 dark:text-stone-50 print:text-stone-900">
            {stats.max !== null ? formatMetricValue(focusedMetric, stats.max, unitPrefs) : "—"}
          </div>
          <div className="text-[10px] text-stone-400">
            {stats.maxDayKey ? formatShortDay(stats.maxDayKey) : "No data"}
          </div>
        </div>

        <div className="col-span-2 rounded-2xl border border-stone-200/70 bg-[#FAF8F5] px-3.5 py-2.5 sm:col-span-1 dark:border-stone-800 dark:bg-[#24201C]">
          <div className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
            Period Total
          </div>
          <div className="mt-0.5 text-sm font-bold tabular-nums text-stone-900 dark:text-stone-50 print:text-stone-900">
            {stats.eligibleDays > 0
              ? formatMetricValue(focusedMetric, stats.total, unitPrefs)
              : "—"}
          </div>
          <div className="text-[10px] text-stone-400">Sum across range</div>
        </div>
      </div>

      {/* Daily Trend Chart */}
      {chartData.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-stone-200 py-14 text-center text-xs text-stone-400 dark:border-stone-800">
          No meals or water logged in this date range.
        </div>
      ) : (
        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 16, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
              <XAxis dataKey="day" stroke={axisColor} fontSize={11} />
              <YAxis
                yAxisId="primary"
                stroke={METRIC_COLORS[focusedMetric]}
                fontSize={11}
              />
              {activeSecondary !== "none" && (
                <YAxis
                  yAxisId="secondary"
                  orientation="right"
                  stroke={METRIC_COLORS[activeSecondary]}
                  fontSize={11}
                />
              )}
              <Tooltip contentStyle={tooltipStyle} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              {referenceLines.map((line) => (
                <ReferenceLine
                  key={line.label}
                  yAxisId="primary"
                  y={line.y}
                  stroke={line.color}
                  strokeDasharray="4 4"
                  strokeWidth={1.5}
                  label={{
                    value: line.label,
                    position: "insideTopRight",
                    fill: isDark ? "#E7E5E4" : "#292524",
                    fontSize: 10,
                  }}
                />
              ))}
              <Bar
                yAxisId="primary"
                dataKey="primary"
                name={primaryLabel}
                fill={METRIC_COLORS[focusedMetric]}
                radius={[6, 6, 0, 0]}
                maxBarSize={44}
                isAnimationActive={false}
              />
              {activeSecondary !== "none" && secondaryLabel && (
                <Bar
                  yAxisId="secondary"
                  dataKey="secondary"
                  name={secondaryLabel}
                  fill={METRIC_COLORS[activeSecondary]}
                  radius={[6, 6, 0, 0]}
                  maxBarSize={44}
                  isAnimationActive={false}
                />
              )}
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* Macro Calorie Split Strip */}
      <div className="space-y-2 rounded-2xl border border-stone-200/70 bg-[#FAF8F5] px-4 py-3 dark:border-stone-800 dark:bg-[#24201C]">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-stone-800 dark:text-stone-100 print:text-stone-900">
            Calorie Source Breakdown (Macro Share)
          </span>
          <span className="text-[11px] text-stone-500 dark:text-stone-400">
            Based on 4 calories/g protein &amp; carbs, 9 calories/g fat
          </span>
        </div>

        <div className="flex h-3 w-full overflow-hidden rounded-full bg-stone-200/70 dark:bg-stone-800">
          {macroSplit.totalMacroCalories > 0 && (
            <>
              <div
                className="h-full bg-teal-600"
                style={{ width: `${macroSplit.proteinPct}%` }}
                title={`Protein: ${macroSplit.proteinPct}%`}
              />
              <div
                className="h-full bg-amber-500"
                style={{ width: `${macroSplit.carbsPct}%` }}
                title={`Carbs: ${macroSplit.carbsPct}%`}
              />
              <div
                className="h-full bg-rose-500"
                style={{ width: `${macroSplit.fatPct}%` }}
                title={`Fat: ${macroSplit.fatPct}%`}
              />
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs tabular-nums text-stone-700 dark:text-stone-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-teal-600" />
            <span>
              <strong>{macroSplit.proteinPct}%</strong> Protein ({macroSplit.proteinAvg} g/day)
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
            <span>
              <strong>{macroSplit.carbsPct}%</strong> Carbs ({macroSplit.carbsAvg} g/day)
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-500" />
            <span>
              <strong>{macroSplit.fatPct}%</strong> Fat ({macroSplit.fatAvg} g/day)
            </span>
          </span>
        </div>
      </div>
    </section>
  );
}
