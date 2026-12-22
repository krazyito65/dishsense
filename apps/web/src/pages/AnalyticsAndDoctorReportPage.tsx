import {
  aggregateByLocalDay,
  ALL_FOOD_METRIC_KEYS,
  ALL_METRIC_KEYS,
  buildDoctorReportModel,
  computeMealSlotNutrients,
  computeMetricRangeStats,
  countCalendarDaysInclusive,
  exportDailySummaryCsv,
  exportItemizedLogsCsv,
  formatLocalDateTime,
  getLocalDayKey,
  rankFoodsByMetric,
  roundTo,
  shiftDayKey,
  todayLocalDayKey,
  type FoodEntry,
  type FoodMetricKey,
  type GoalHistoryEntry,
  type GoalRule,
  type GoalsMap,
  type MetricKey,
  type UnitPrefs,
  type WaterLog,
} from "@dishsense/shared";
import { Download, Printer } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { ClinicalReportDisclaimerBanner } from "../components/DisclaimerComponents.js";
import { ReportGranularLog } from "../components/ReportGranularLog.js";
import {
  formatMetricValue,
  metricDisplayName,
  ReportNutrientExplorer,
} from "../components/ReportNutrientExplorer.js";
import type { ThemeMode } from "../lib/theme.js";

type RangePreset = "today" | "7d" | "14d" | "30d" | "all" | "custom";

interface AnalyticsPageProps {
  entries: FoodEntry[];
  waterLogs: WaterLog[];
  pinnedMetrics: MetricKey[];
  goals: GoalsMap;
  goalHistory?: GoalHistoryEntry[];
  unitPrefs: UnitPrefs;
  timeZone: string;
  theme?: ThemeMode;
  heading?: string;
  isSharedView?: boolean;
  includePhotos?: boolean;
  allowedDateFromUtc?: string | null;
  allowedDateToUtc?: string | null;
}

function downloadCsv(filename: string, csvText: string): void {
  const blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function computeLoggedDateBounds(
  entries: readonly FoodEntry[],
  waterLogs: readonly WaterLog[],
  timeZone: string,
): { earliestDay: string; latestDay: string } | null {
  let earliestDay: string | null = null;
  let latestDay: string | null = null;

  const touch = (utcIso: string) => {
    const dayKey = getLocalDayKey(utcIso, timeZone);
    if (!earliestDay || dayKey < earliestDay) earliestDay = dayKey;
    if (!latestDay || dayKey > latestDay) latestDay = dayKey;
  };

  for (const entry of entries) {
    if (entry.status === "completed") touch(entry.loggedAtUtc);
  }
  for (const log of waterLogs) {
    touch(log.loggedAtUtc);
  }

  if (!earliestDay || !latestDay) return null;
  return { earliestDay, latestDay };
}

function formatGoalSummary(
  metric: MetricKey,
  rule: GoalRule | undefined,
  unitPrefs: UnitPrefs,
): string {
  if (!rule || rule.mode === "track_only") return "Tracking";
  if (rule.mode === "min_goal") {
    const target = rule.target ?? rule.min ?? 0;
    return target > 0 ? `Goal ≥ ${formatMetricValue(metric, target, unitPrefs)}` : "Tracking";
  }
  if (rule.mode === "max_limit") {
    const limit = rule.target ?? rule.max ?? 0;
    return limit > 0 ? `Limit ≤ ${formatMetricValue(metric, limit, unitPrefs)}` : "Tracking";
  }
  if (rule.min !== undefined && rule.max !== undefined) {
    return `${formatMetricValue(metric, rule.min, unitPrefs)}–${formatMetricValue(metric, rule.max, unitPrefs)}`;
  }
  return "Range";
}

function computeInitialRange(params: {
  today: string;
  entries: readonly FoodEntry[];
  waterLogs: readonly WaterLog[];
  timeZone: string;
  isSharedView: boolean;
}): {
  preset: RangePreset;
  periodAFrom: string;
  periodATo: string;
  periodBFrom: string;
  periodBTo: string;
} {
  const defaultAFrom = shiftDayKey(params.today, -6);
  const defaultATo = params.today;
  const defaultBFrom = shiftDayKey(params.today, -13);
  const defaultBTo = shiftDayKey(params.today, -7);

  if (params.isSharedView) {
    const recentDays = aggregateByLocalDay(
      params.entries,
      params.waterLogs,
      params.timeZone,
      defaultAFrom,
      defaultATo,
    );
    const hasRecentData = recentDays.some((d) => d.entryCount > 0 || d.waterLogCount > 0);
    if (!hasRecentData) {
      const bounds = computeLoggedDateBounds(params.entries, params.waterLogs, params.timeZone);
      if (bounds) {
        const span = Math.max(1, countCalendarDaysInclusive(bounds.earliestDay, bounds.latestDay));
        return {
          preset: "all",
          periodAFrom: bounds.earliestDay,
          periodATo: bounds.latestDay,
          periodBFrom: shiftDayKey(bounds.earliestDay, -span),
          periodBTo: shiftDayKey(bounds.earliestDay, -1),
        };
      }
    }
  }

  return {
    preset: "7d",
    periodAFrom: defaultAFrom,
    periodATo: defaultATo,
    periodBFrom: defaultBFrom,
    periodBTo: defaultBTo,
  };
}

export function AnalyticsAndDoctorReportPage({
  entries,
  waterLogs,
  pinnedMetrics,
  goals,
  goalHistory,
  unitPrefs,
  timeZone,
  theme = "light",
  heading = "Trends & Reports",
  isSharedView = false,
  includePhotos = true,
  allowedDateFromUtc,
  allowedDateToUtc,
}: AnalyticsPageProps) {
  const today = todayLocalDayKey(timeZone);
  const loggedBounds = useMemo(
    () => computeLoggedDateBounds(entries, waterLogs, timeZone),
    [entries, waterLogs, timeZone],
  );

  const [initialRange] = useState(() =>
    computeInitialRange({ today, entries, waterLogs, timeZone, isSharedView }),
  );
  const [rangePreset, setRangePreset] = useState<RangePreset>(initialRange.preset);
  const [periodAFrom, setPeriodAFrom] = useState(initialRange.periodAFrom);
  const [periodATo, setPeriodATo] = useState(initialRange.periodATo);
  const [periodBFrom, setPeriodBFrom] = useState(initialRange.periodBFrom);
  const [periodBTo, setPeriodBTo] = useState(initialRange.periodBTo);

  const [metricScope, setMetricScope] = useState<"all" | "pinned">(
    isSharedView ? "all" : "pinned",
  );
  const [activeUnitPrefs, setActiveUnitPrefs] = useState<UnitPrefs>(unitPrefs);
  const [focusedMetric, setFocusedMetric] = useState<MetricKey>(
    isSharedView ? "calories" : (pinnedMetrics[0] ?? "calories"),
  );
  const [patternFoodMetric, setPatternFoodMetric] = useState<FoodMetricKey>(() => {
    const startMetric = isSharedView ? "calories" : (pinnedMetrics[0] ?? "calories");
    return startMetric === "water_ml" ? "calories" : startMetric;
  });

  useEffect(() => {
    setActiveUnitPrefs(unitPrefs);
  }, [unitPrefs.waterUnit, unitPrefs.sodiumDisplay]);

  const handleSelectMetric = (metric: MetricKey) => {
    setFocusedMetric(metric);
    if (metric !== "water_ml") {
      setPatternFoodMetric(metric);
    }
  };

  const applyPreset = (preset: Exclude<RangePreset, "custom">) => {
    setRangePreset(preset);
    if (preset === "all") {
      if (loggedBounds) {
        const span = Math.max(
          1,
          countCalendarDaysInclusive(loggedBounds.earliestDay, loggedBounds.latestDay),
        );
        setPeriodAFrom(loggedBounds.earliestDay);
        setPeriodATo(loggedBounds.latestDay);
        setPeriodBTo(shiftDayKey(loggedBounds.earliestDay, -1));
        setPeriodBFrom(shiftDayKey(loggedBounds.earliestDay, -span));
        return;
      }
      setPeriodATo(today);
      setPeriodAFrom(shiftDayKey(today, -6));
      setPeriodBTo(shiftDayKey(today, -7));
      setPeriodBFrom(shiftDayKey(today, -13));
      return;
    }

    const span = preset === "today" ? 1 : preset === "7d" ? 7 : preset === "14d" ? 14 : 30;
    setPeriodATo(today);
    setPeriodAFrom(shiftDayKey(today, -(span - 1)));
    setPeriodBTo(shiftDayKey(today, -span));
    setPeriodBFrom(shiftDayKey(today, -(span * 2 - 1)));
  };

  const periodADays = useMemo(
    () => aggregateByLocalDay(entries, waterLogs, timeZone, periodAFrom, periodATo),
    [entries, waterLogs, timeZone, periodAFrom, periodATo],
  );
  const periodBDays = useMemo(
    () => aggregateByLocalDay(entries, waterLogs, timeZone, periodBFrom, periodBTo),
    [entries, waterLogs, timeZone, periodBFrom, periodBTo],
  );

  const report = useMemo(
    () =>
      buildDoctorReportModel({
        generatedAtUtc: new Date().toISOString(),
        timeZone,
        periodALabel: `${periodAFrom} to ${periodATo}`,
        periodBLabel: `${periodBFrom} to ${periodBTo}`,
        periodADays,
        periodBDays,
        pinnedMetrics,
        goals,
        goalHistory,
        unitPrefs: activeUnitPrefs,
        entries,
        fromDay: periodAFrom,
        toDay: periodATo,
      }),
    [
      timeZone,
      periodAFrom,
      periodATo,
      periodBFrom,
      periodBTo,
      periodADays,
      periodBDays,
      pinnedMetrics,
      goals,
      goalHistory,
      activeUnitPrefs,
      entries,
    ],
  );

  const visibleMetrics: readonly MetricKey[] =
    metricScope === "all" ? ALL_METRIC_KEYS : pinnedMetrics;

  const weekdayWeekendMetrics: readonly MetricKey[] =
    metricScope === "all"
      ? ALL_METRIC_KEYS
      : Array.from(new Set<MetricKey>(["calories", ...pinnedMetrics]));

  const rangeStatsByMetric = useMemo(() => {
    const out = {} as Record<MetricKey, ReturnType<typeof computeMetricRangeStats>>;
    for (const m of ALL_METRIC_KEYS) {
      out[m] = computeMetricRangeStats(periodADays, m);
    }
    return out;
  }, [periodADays]);

  const mealTimingNutrients = useMemo(
    () => computeMealSlotNutrients({ entries, timeZone, fromDay: periodAFrom, toDay: periodATo }),
    [entries, timeZone, periodAFrom, periodATo],
  );

  const rankedFoods = useMemo(
    () =>
      rankFoodsByMetric({
        entries,
        timeZone,
        fromDay: periodAFrom,
        toDay: periodATo,
        metric: patternFoodMetric,
        limit: 10,
      }),
    [entries, timeZone, periodAFrom, periodATo, patternFoodMetric],
  );

  const patternTotal = mealTimingNutrients.totals[patternFoodMetric];
  const lateNightPatternVal = mealTimingNutrients.lateNightTotals[patternFoodMetric];
  const lateNightPatternPct =
    patternTotal > 0 ? roundTo((lateNightPatternVal / patternTotal) * 100, 1) : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-stone-900 dark:text-stone-50 print:text-stone-900">
            {heading}
          </h1>
          <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
            Generated {formatLocalDateTime(report.generatedAtUtc, timeZone)} · {timeZone}
            {allowedDateFromUtc || allowedDateToUtc ? " · Date-limited share" : ""}
          </p>
        </div>

        <div className="no-print flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() =>
              downloadCsv(
                `dishsense-daily-${periodAFrom}-${periodATo}.csv`,
                exportDailySummaryCsv(periodADays, activeUnitPrefs),
              )
            }
            className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-white px-3.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:bg-[#1E1B18] dark:text-stone-200 dark:hover:bg-stone-800"
          >
            <Download className="h-3.5 w-3.5" />
            Daily CSV
          </button>
          <button
            type="button"
            onClick={() =>
              downloadCsv(
                `dishsense-itemized-${periodAFrom}-${periodATo}.csv`,
                exportItemizedLogsCsv(entries, waterLogs, timeZone, activeUnitPrefs, {
                  fromDay: periodAFrom,
                  toDay: periodATo,
                }),
              )
            }
            className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-white px-3.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:bg-[#1E1B18] dark:text-stone-200 dark:hover:bg-stone-800"
          >
            <Download className="h-3.5 w-3.5" />
            Itemized CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-full bg-teal-700 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500"
          >
            <Printer className="h-3.5 w-3.5" />
            Print / PDF
          </button>
        </div>
      </div>

      <ClinicalReportDisclaimerBanner />

      {/* Date Range, Scope & Unit Controls */}
      <div className="no-print soft-card space-y-4 rounded-3xl border border-stone-200/80 bg-white p-5 dark:border-stone-800 dark:bg-[#1E1B18]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: "today", label: "Today" },
                { id: "7d", label: "Last 7d" },
                { id: "14d", label: "Last 14d" },
                { id: "30d", label: "Last 30d" },
                { id: "all", label: "All logged" },
                { id: "custom", label: "Custom dates" },
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() =>
                  btn.id === "custom" ? setRangePreset("custom") : applyPreset(btn.id)
                }
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  rangePreset === btn.id
                    ? "bg-teal-700 text-white"
                    : "bg-stone-100 text-stone-600 hover:bg-stone-200 dark:bg-stone-800 dark:text-stone-300"
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-xl bg-stone-100 p-1 dark:bg-stone-900">
            <button
              type="button"
              onClick={() => setMetricScope("all")}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
                metricScope === "all"
                  ? "bg-white text-stone-900 shadow-xs dark:bg-[#2A2622] dark:text-stone-50"
                  : "text-stone-500 hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-200"
              }`}
            >
              All Nutrients ({ALL_METRIC_KEYS.length})
            </button>
            <button
              type="button"
              onClick={() => setMetricScope("pinned")}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
                metricScope === "pinned"
                  ? "bg-white text-stone-900 shadow-xs dark:bg-[#2A2622] dark:text-stone-50"
                  : "text-stone-500 hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-200"
              }`}
            >
              Tracked Goals ({pinnedMetrics.length})
            </button>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="min-w-0 space-y-1.5">
            <label className="text-xs font-semibold text-teal-700 dark:text-teal-300">
              Current Period
            </label>
            <div className="flex items-center gap-1.5 sm:gap-2">
              <input
                type="date"
                value={periodAFrom}
                onChange={(e) => {
                  setRangePreset("custom");
                  setPeriodAFrom(e.target.value);
                }}
                className="min-w-0 flex-1 rounded-xl border border-stone-200 bg-[#FAF8F5] px-2.5 py-2 text-xs text-stone-900 sm:px-3 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
              />
              <span className="shrink-0 text-xs text-stone-400">to</span>
              <input
                type="date"
                value={periodATo}
                onChange={(e) => {
                  setRangePreset("custom");
                  setPeriodATo(e.target.value);
                }}
                className="min-w-0 flex-1 rounded-xl border border-stone-200 bg-[#FAF8F5] px-2.5 py-2 text-xs text-stone-900 sm:px-3 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
              />
            </div>
          </div>
          <div className="min-w-0 space-y-1.5">
            <label className="text-xs font-semibold text-stone-500 dark:text-stone-400">
              Comparison Period
            </label>
            <div className="flex items-center gap-1.5 sm:gap-2">
              <input
                type="date"
                value={periodBFrom}
                onChange={(e) => {
                  setRangePreset("custom");
                  setPeriodBFrom(e.target.value);
                }}
                className="min-w-0 flex-1 rounded-xl border border-stone-200 bg-[#FAF8F5] px-2.5 py-2 text-xs text-stone-900 sm:px-3 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
              />
              <span className="shrink-0 text-xs text-stone-400">to</span>
              <input
                type="date"
                value={periodBTo}
                onChange={(e) => {
                  setRangePreset("custom");
                  setPeriodBTo(e.target.value);
                }}
                className="min-w-0 flex-1 rounded-xl border border-stone-200 bg-[#FAF8F5] px-2.5 py-2 text-xs text-stone-900 sm:px-3 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
              />
            </div>
          </div>
        </div>

        {/* Viewer-Local Display Units */}
        <div className="flex flex-wrap items-center gap-4 border-t border-stone-100 pt-3 text-xs dark:border-stone-800">
          <span className="font-medium text-stone-500 dark:text-stone-400">Display units:</span>
          <div className="inline-flex items-center gap-1 rounded-full bg-stone-100 p-0.5 dark:bg-stone-900">
            <button
              type="button"
              onClick={() => setActiveUnitPrefs((prev) => ({ ...prev, waterUnit: "fl_oz" }))}
              className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                activeUnitPrefs.waterUnit === "fl_oz"
                  ? "bg-white text-stone-900 shadow-xs dark:bg-[#2A2622] dark:text-stone-50"
                  : "text-stone-500 hover:text-stone-800 dark:text-stone-400"
              }`}
            >
              Water: fl oz
            </button>
            <button
              type="button"
              onClick={() => setActiveUnitPrefs((prev) => ({ ...prev, waterUnit: "ml" }))}
              className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                activeUnitPrefs.waterUnit === "ml"
                  ? "bg-white text-stone-900 shadow-xs dark:bg-[#2A2622] dark:text-stone-50"
                  : "text-stone-500 hover:text-stone-800 dark:text-stone-400"
              }`}
            >
              Water: mL
            </button>
          </div>
          <div className="inline-flex items-center gap-1 rounded-full bg-stone-100 p-0.5 dark:bg-stone-900">
            <button
              type="button"
              onClick={() =>
                setActiveUnitPrefs((prev) => ({ ...prev, sodiumDisplay: "sodium_mg" }))
              }
              className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                activeUnitPrefs.sodiumDisplay === "sodium_mg"
                  ? "bg-white text-stone-900 shadow-xs dark:bg-[#2A2622] dark:text-stone-50"
                  : "text-stone-500 hover:text-stone-800 dark:text-stone-400"
              }`}
            >
              Sodium (mg)
            </button>
            <button
              type="button"
              onClick={() =>
                setActiveUnitPrefs((prev) => ({ ...prev, sodiumDisplay: "salt_g" }))
              }
              className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                activeUnitPrefs.sodiumDisplay === "salt_g"
                  ? "bg-white text-stone-900 shadow-xs dark:bg-[#2A2622] dark:text-stone-50"
                  : "text-stone-500 hover:text-stone-800 dark:text-stone-400"
              }`}
            >
              Salt (g)
            </button>
          </div>
        </div>
      </div>

      {/* Period Comparison Table */}
      <section className="print-card soft-card min-w-0 rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-6 dark:border-stone-800 dark:bg-[#1E1B18]">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-50 print:text-stone-900">
            Period Comparison ({report.periodALabel} vs {report.periodBLabel})
          </h2>
          <span className="no-print text-[11px] text-stone-400">
            Click any nutrient row to focus the trend chart below
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] text-left text-xs">
            <thead className="border-b border-stone-200 text-stone-500 dark:border-stone-800 dark:text-stone-400">
              <tr>
                <th className="py-2.5 pr-3 font-medium">Nutrient</th>
                <th className="py-2.5 pr-3 font-medium">
                  Current Avg ({report.comparison.periodADayCount}d)
                </th>
                <th className="py-2.5 pr-3 font-medium">Daily Range (Min–Max)</th>
                <th className="py-2.5 pr-3 font-medium">
                  Prior Avg ({report.comparison.periodBDayCount}d)
                </th>
                <th className="py-2.5 pr-3 font-medium">Change</th>
                <th className="py-2.5 pr-3 font-medium">On Target (Current)</th>
                <th className="py-2.5 font-medium">On Target (Prior)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 dark:divide-stone-800/80">
              {visibleMetrics.map((metric) => {
                const s = report.comparison.metrics[metric];
                const rs = rangeStatsByMetric[metric];
                const isPinned = pinnedMetrics.includes(metric);
                const isFocused = focusedMetric === metric;
                return (
                  <tr
                    key={metric}
                    onClick={() => handleSelectMetric(metric)}
                    className={`cursor-pointer transition-colors ${
                      isFocused
                        ? "bg-teal-50/70 dark:bg-teal-950/30"
                        : "hover:bg-[#FAF8F5] dark:hover:bg-[#24201C]"
                    }`}
                  >
                    <td className="py-3 pr-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-stone-800 dark:text-stone-100 print:text-stone-900">
                          {metricDisplayName(metric, activeUnitPrefs)}
                        </span>
                        {isPinned && (
                          <span className="rounded-full bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-teal-700 dark:bg-teal-500/15 dark:text-teal-300">
                            Pinned
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[10px] text-stone-400">
                        {formatGoalSummary(metric, goals[metric], activeUnitPrefs)}
                      </div>
                    </td>
                    <td className="py-3 pr-3 tabular-nums text-stone-900 dark:text-stone-50 print:text-stone-900">
                      {formatMetricValue(metric, s.periodAAvg, activeUnitPrefs)}
                    </td>
                    <td className="py-3 pr-3 tabular-nums text-stone-500 dark:text-stone-400 print:text-stone-700">
                      {rs.min !== null && rs.max !== null
                        ? `${formatMetricValue(metric, rs.min, activeUnitPrefs)} – ${formatMetricValue(metric, rs.max, activeUnitPrefs)}`
                        : "—"}
                    </td>
                    <td className="py-3 pr-3 tabular-nums text-stone-500 dark:text-stone-400 print:text-stone-700">
                      {formatMetricValue(metric, s.periodBAvg, activeUnitPrefs)}
                    </td>
                    <td className="py-3 pr-3 tabular-nums font-medium text-teal-700 dark:text-teal-300 print:text-stone-900">
                      {s.deltaAbsolute >= 0 ? "+" : ""}
                      {formatMetricValue(metric, s.deltaAbsolute, activeUnitPrefs)}
                      {s.deltaPercent !== null
                        ? ` (${s.deltaPercent >= 0 ? "+" : ""}${s.deltaPercent}%)`
                        : ""}
                    </td>
                    <td className="py-3 pr-3 tabular-nums text-stone-700 dark:text-stone-300 print:text-stone-700">
                      {s.periodACompliancePct !== null
                        ? `${s.periodACompliancePct}%${
                            s.periodAEligibleDays !== null
                              ? ` (${s.periodACompliantDays}/${s.periodAEligibleDays} days)`
                              : ""
                          }`
                        : "—"}
                    </td>
                    <td className="py-3 tabular-nums text-stone-500 dark:text-stone-400 print:text-stone-700">
                      {s.periodBCompliancePct !== null
                        ? `${s.periodBCompliancePct}%${
                            s.periodBEligibleDays !== null
                              ? ` (${s.periodBCompliantDays}/${s.periodBEligibleDays} days)`
                              : ""
                          }`
                        : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Interactive Nutrient Explorer Chart */}
      <ReportNutrientExplorer
        periodADays={periodADays}
        focusedMetric={focusedMetric}
        onSelectMetric={handleSelectMetric}
        pinnedMetrics={pinnedMetrics}
        goals={goals}
        unitPrefs={activeUnitPrefs}
        theme={theme}
        periodLabel={report.periodALabel}
      />

      {/* Patterns & Data Quality */}
      {report.insights && (
        <section className="print-card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-50 print:text-stone-900">
              Patterns &amp; Data Quality ({report.periodALabel})
            </h2>
            <label className="no-print inline-flex items-center gap-2 text-xs text-stone-600 dark:text-stone-300">
              <span>Breakdown nutrient:</span>
              <select
                value={patternFoodMetric}
                onChange={(e) => {
                  const next = e.target.value as FoodMetricKey;
                  setPatternFoodMetric(next);
                  setFocusedMetric(next);
                }}
                className="rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-800 dark:border-stone-700 dark:bg-[#1E1B18] dark:text-stone-100"
              >
                {ALL_FOOD_METRIC_KEYS.map((key) => (
                  <option key={key} value={key}>
                    {metricDisplayName(key, activeUnitPrefs)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Weekday vs Weekend */}
            <div className="soft-card min-w-0 rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-5 dark:border-stone-800 dark:bg-[#1E1B18]">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-stone-500 dark:text-stone-400">
                  Weekday vs. Weekend Averages
                </h3>
                <span className="text-[11px] text-stone-400">
                  {report.insights.weekdayVsWeekend.weekdayCount}{" "}
                  {report.insights.weekdayVsWeekend.weekdayCount === 1
                    ? "weekday"
                    : "weekdays"}{" "}
                  · {report.insights.weekdayVsWeekend.weekendCount}{" "}
                  {report.insights.weekdayVsWeekend.weekendCount === 1
                    ? "weekend"
                    : "weekends"}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[380px] text-left text-xs">
                  <thead className="border-b border-stone-100 text-stone-400 dark:border-stone-800">
                    <tr>
                      <th className="py-1.5 pr-2 font-medium">Nutrient</th>
                      <th className="py-1.5 pr-2 font-medium">Weekday</th>
                      <th className="py-1.5 pr-2 font-medium">Weekend</th>
                      <th className="py-1.5 font-medium">Difference</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 dark:divide-stone-800/80">
                    {weekdayWeekendMetrics.map((metric) => {
                      const row = report.insights!.weekdayVsWeekend.metrics[metric];
                      const diff =
                        row.weekdayAvg !== null && row.weekendAvg !== null
                          ? row.weekendAvg - row.weekdayAvg
                          : null;
                      return (
                        <tr key={metric}>
                          <td className="py-2 pr-2 font-medium text-stone-800 dark:text-stone-100 print:text-stone-900">
                            {metricDisplayName(metric, activeUnitPrefs)}
                          </td>
                          <td className="py-2 pr-2 tabular-nums text-stone-600 dark:text-stone-300">
                            {row.weekdayAvg !== null
                              ? formatMetricValue(metric, row.weekdayAvg, activeUnitPrefs)
                              : "—"}
                          </td>
                          <td className="py-2 pr-2 tabular-nums text-stone-600 dark:text-stone-300">
                            {row.weekendAvg !== null
                              ? formatMetricValue(metric, row.weekendAvg, activeUnitPrefs)
                              : "—"}
                          </td>
                          <td className="py-2 tabular-nums text-teal-700 dark:text-teal-300 print:text-stone-700">
                            {diff !== null
                              ? `${diff >= 0 ? "+" : ""}${formatMetricValue(metric, diff, activeUnitPrefs)}`
                              : "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Meal Timing & Late-Night Share (Selectable Nutrient) */}
            <div className="soft-card min-w-0 space-y-4 rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-5 dark:border-stone-800 dark:bg-[#1E1B18]">
              <h3 className="text-xs font-semibold text-stone-500 dark:text-stone-400">
                Meal Timing &amp; Late-Night Share —{" "}
                {metricDisplayName(patternFoodMetric, activeUnitPrefs)}
              </h3>
              <div className="space-y-2.5">
                {mealTimingNutrients.slots.map((slot) => {
                  const val = slot.totals[patternFoodMetric];
                  const pct = patternTotal > 0 ? roundTo((val / patternTotal) * 100, 1) : 0;
                  return (
                    <div key={slot.slot} className="space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium capitalize text-stone-700 dark:text-stone-200 print:text-stone-900">
                          {slot.slot}
                        </span>
                        <span className="tabular-nums text-stone-500 dark:text-stone-400">
                          {formatMetricValue(patternFoodMetric, val, activeUnitPrefs)} ({pct}%) ·{" "}
                          {slot.entryCount} {slot.entryCount === 1 ? "meal" : "meals"}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-stone-100 dark:bg-stone-800">
                        <div
                          className="h-full rounded-full bg-teal-600 dark:bg-teal-500"
                          style={{ width: `${Math.min(100, pct)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#FAF8F5] px-3.5 py-2.5 text-xs dark:bg-[#24201C]">
                <span className="font-medium text-stone-700 dark:text-stone-200 print:text-stone-900">
                  Logged at or after 8:00 PM local
                </span>
                <span className="font-semibold tabular-nums text-stone-900 dark:text-stone-100 print:text-stone-900">
                  {lateNightPatternPct}% (
                  {formatMetricValue(patternFoodMetric, lateNightPatternVal, activeUnitPrefs)})
                </span>
              </div>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Top 10 Foods by Selected Nutrient */}
            <div className="soft-card min-w-0 rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-5 dark:border-stone-800 dark:bg-[#1E1B18]">
              <h3 className="mb-3 text-xs font-semibold text-stone-500 dark:text-stone-400">
                Top 10 Foods by {metricDisplayName(patternFoodMetric, activeUnitPrefs)}
              </h3>
              {rankedFoods.length === 0 ? (
                <p className="text-xs text-stone-400">No completed meals in this range.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[440px] text-left text-xs">
                    <thead className="border-b border-stone-100 text-stone-400 dark:border-stone-800">
                      <tr>
                        <th className="py-1.5 pr-2 font-medium">#</th>
                        <th className="py-1.5 pr-2 font-medium">Food</th>
                        <th className="py-1.5 pr-2 font-medium">Logged</th>
                        <th className="py-1.5 pr-2 font-medium">Avg</th>
                        <th className="py-1.5 pr-2 font-medium">Total</th>
                        <th className="py-1.5 font-medium">
                          {patternFoodMetric === "calories" ? "Protein" : "Calories"}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100 dark:divide-stone-800/80">
                      {rankedFoods.map((food, idx) => (
                        <tr key={food.name}>
                          <td className="py-2 pr-2 tabular-nums text-stone-400">{idx + 1}</td>
                          <td className="py-2 pr-2 font-medium text-stone-800 dark:text-stone-100 print:text-stone-900">
                            {food.name}
                          </td>
                          <td className="py-2 pr-2 tabular-nums text-stone-500 dark:text-stone-400">
                            {food.count}×
                          </td>
                          <td className="py-2 pr-2 tabular-nums text-stone-500 dark:text-stone-400">
                            {formatMetricValue(patternFoodMetric, food.avgValue, activeUnitPrefs)}
                          </td>
                          <td className="py-2 pr-2 tabular-nums font-medium text-stone-800 dark:text-stone-100 print:text-stone-900">
                            {formatMetricValue(
                              patternFoodMetric,
                              food.totalValue,
                              activeUnitPrefs,
                            )}
                          </td>
                          <td className="py-2 tabular-nums text-stone-500 dark:text-stone-400">
                            {patternFoodMetric === "calories"
                              ? `${food.totalProteinG} g`
                              : `${food.totalCalories.toLocaleString()} calories`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Data Coverage & Confidence */}
            <div className="soft-card min-w-0 space-y-3 rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-5 dark:border-stone-800 dark:bg-[#1E1B18]">
              <h3 className="text-xs font-semibold text-stone-500 dark:text-stone-400">
                Data Coverage &amp; Confidence
              </h3>
              <div className="flex items-center justify-between rounded-2xl bg-[#FAF8F5] px-3.5 py-2.5 text-xs dark:bg-[#24201C]">
                <span className="text-stone-600 dark:text-stone-300">Days with meals logged</span>
                <span className="font-semibold tabular-nums text-stone-900 dark:text-stone-100 print:text-stone-900">
                  {report.insights.foodLoggedDays} / {report.insights.totalCalendarDays} days
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center text-xs">
                <div className="min-w-0 rounded-2xl border border-teal-200/70 bg-teal-50/50 p-2.5 sm:p-3 dark:border-teal-500/20 dark:bg-teal-950/20">
                  <div className="text-[11px] font-medium text-teal-700 dark:text-teal-300">
                    High (≥80%)
                  </div>
                  <div className="mt-1 text-base font-bold tabular-nums text-stone-900 dark:text-stone-50 print:text-stone-900">
                    {report.insights.confidenceSummary.high.calorieSharePct}%
                  </div>
                  <div className="text-[10px] text-stone-500 dark:text-stone-400">
                    {report.insights.confidenceSummary.high.count}{" "}
                    {report.insights.confidenceSummary.high.count === 1 ? "item" : "items"}
                  </div>
                </div>
                <div className="min-w-0 rounded-2xl border border-amber-200/70 bg-amber-50/50 p-2.5 sm:p-3 dark:border-amber-500/20 dark:bg-amber-950/20">
                  <div className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                    Medium
                  </div>
                  <div className="mt-1 text-base font-bold tabular-nums text-stone-900 dark:text-stone-50 print:text-stone-900">
                    {report.insights.confidenceSummary.medium.calorieSharePct}%
                  </div>
                  <div className="text-[10px] text-stone-500 dark:text-stone-400">
                    {report.insights.confidenceSummary.medium.count}{" "}
                    {report.insights.confidenceSummary.medium.count === 1 ? "item" : "items"}
                  </div>
                </div>
                <div className="min-w-0 rounded-2xl border border-stone-200 bg-stone-50 p-2.5 sm:p-3 dark:border-stone-700 dark:bg-stone-900">
                  <div className="text-[11px] font-medium text-stone-600 dark:text-stone-300">
                    Low (&lt;50%)
                  </div>
                  <div className="mt-1 text-base font-bold tabular-nums text-stone-900 dark:text-stone-50 print:text-stone-900">
                    {report.insights.confidenceSummary.low.calorieSharePct}%
                  </div>
                  <div className="text-[10px] text-stone-500 dark:text-stone-400">
                    {report.insights.confidenceSummary.low.count}{" "}
                    {report.insights.confidenceSummary.low.count === 1 ? "item" : "items"}
                  </div>
                </div>
              </div>

              {(report.insights.confidenceSummary.lowCoverageWarning ||
                report.insights.confidenceSummary.lowConfidenceWarning) && (
                <div className="rounded-2xl border border-amber-300/80 bg-amber-50 px-3.5 py-2.5 text-[11px] leading-relaxed text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-200">
                  {report.insights.confidenceSummary.lowCoverageWarning && (
                    <p>Data gap: fewer than half of the days in this range have meals logged.</p>
                  )}
                  {report.insights.confidenceSummary.lowConfidenceWarning && (
                    <p>
                      High share of estimates: 25% or more of logged calories are low-confidence
                      estimates — saving package labels to My Foods improves accuracy.
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Granular Daily Totals & Meal-by-Meal Drill-Down */}
      <ReportGranularLog
        periodADays={periodADays}
        entries={entries}
        waterLogs={waterLogs}
        timeZone={timeZone}
        fromDay={periodAFrom}
        toDay={periodATo}
        unitPrefs={activeUnitPrefs}
        focusedMetric={focusedMetric}
        includePhotos={includePhotos}
        isSharedView={isSharedView}
      />
    </div>
  );
}
