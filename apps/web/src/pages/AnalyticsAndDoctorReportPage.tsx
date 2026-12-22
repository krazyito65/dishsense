import {
  aggregateByLocalDay,
  buildDoctorReportModel,
  exportDailySummaryCsv,
  exportItemizedLogsCsv,
  formatLocalDateTime,
  formatShortDay,
  formatSodiumValue,
  formatWaterValue,
  METRIC_LABELS,
  mlToFlOz,
  shiftDayKey,
  sodiumMgToSaltGrams,
  todayLocalDayKey,
  type FoodEntry,
  type GoalHistoryEntry,
  type GoalsMap,
  type MetricKey,
  type UnitPrefs,
  type WaterLog,
} from "@dishsense/shared";
import { Download, Printer } from "lucide-react";
import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ClinicalReportDisclaimerBanner } from "../components/DisclaimerComponents.js";
import type { ThemeMode } from "../lib/theme.js";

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

function displayMetricAvg(metric: MetricKey, value: number, unitPrefs: UnitPrefs): string {
  if (metric === "water_ml") return formatWaterValue(value, unitPrefs.waterUnit);
  if (metric === "sodium_mg") return formatSodiumValue(value, unitPrefs.sodiumDisplay);
  return `${Math.round(value * 10) / 10} ${METRIC_LABELS[metric].unit}`;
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
}: AnalyticsPageProps) {
  const today = todayLocalDayKey(timeZone);
  const [rangePreset, setRangePreset] = useState<"7d" | "14d" | "custom">("7d");
  const [periodAFrom, setPeriodAFrom] = useState(shiftDayKey(today, -6));
  const [periodATo, setPeriodATo] = useState(today);
  const [periodBFrom, setPeriodBFrom] = useState(shiftDayKey(today, -13));
  const [periodBTo, setPeriodBTo] = useState(shiftDayKey(today, -7));

  const applyPreset = (preset: "7d" | "14d") => {
    setRangePreset(preset);
    const span = preset === "7d" ? 7 : 14;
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
        unitPrefs,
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
      unitPrefs,
      entries,
    ],
  );

  const chartData = useMemo(
    () =>
      periodADays.map((d) => ({
        day: formatShortDay(d.dayKey),
        protein_g: d.totals.protein_g,
        carbs_g: d.totals.carbs_g,
        sodium_display:
          unitPrefs.sodiumDisplay === "salt_g"
            ? sodiumMgToSaltGrams(d.totals.sodium_mg)
            : d.totals.sodium_mg,
        water_display:
          unitPrefs.waterUnit === "fl_oz" ? mlToFlOz(d.totals.water_ml) : d.totals.water_ml,
      })),
    [periodADays, unitPrefs],
  );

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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-stone-900 dark:text-stone-50 print:text-stone-900">
            {heading}
          </h1>
          <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
            Generated {formatLocalDateTime(report.generatedAtUtc, timeZone)}
          </p>
        </div>

        <div className="no-print flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() =>
              downloadCsv(
                `dishsense-daily-${periodAFrom}-${periodATo}.csv`,
                exportDailySummaryCsv(periodADays, unitPrefs),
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
                exportItemizedLogsCsv(entries, waterLogs, timeZone, unitPrefs),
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

      {/* Date Range Comparison Picker */}
      <div className="no-print soft-card space-y-4 rounded-3xl border border-stone-200/80 bg-white p-5 dark:border-stone-800 dark:bg-[#1E1B18]">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => applyPreset("7d")}
            className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              rangePreset === "7d"
                ? "bg-teal-700 text-white"
                : "bg-stone-100 text-stone-600 hover:bg-stone-200 dark:bg-stone-800 dark:text-stone-300"
            }`}
          >
            Last 7d vs Prior 7d
          </button>
          <button
            type="button"
            onClick={() => applyPreset("14d")}
            className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              rangePreset === "14d"
                ? "bg-teal-700 text-white"
                : "bg-stone-100 text-stone-600 hover:bg-stone-200 dark:bg-stone-800 dark:text-stone-300"
            }`}
          >
            Last 14d vs Prior 14d
          </button>
          <button
            type="button"
            onClick={() => setRangePreset("custom")}
            className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              rangePreset === "custom"
                ? "bg-teal-700 text-white"
                : "bg-stone-100 text-stone-600 hover:bg-stone-200 dark:bg-stone-800 dark:text-stone-300"
            }`}
          >
            Custom dates
          </button>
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
      </div>

      {/* Period Comparison Table */}
      <section className="print-card soft-card min-w-0 rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-6 dark:border-stone-800 dark:bg-[#1E1B18]">
        <h2 className="mb-4 text-sm font-semibold text-stone-900 dark:text-stone-50 print:text-stone-900">
          Period Comparison ({report.periodALabel} vs {report.periodBLabel})
        </h2>
        <div className="overflow-x-auto">
        <table className="w-full min-w-[600px] text-left text-xs">
          <thead className="border-b border-stone-200 text-stone-500 dark:border-stone-800 dark:text-stone-400">
            <tr>
              <th className="py-2.5 pr-3 font-medium">Metric</th>
              <th className="py-2.5 pr-3 font-medium">
                Current Avg ({report.comparison.periodADayCount}d)
              </th>
              <th className="py-2.5 pr-3 font-medium">
                Prior Avg ({report.comparison.periodBDayCount}d)
              </th>
              <th className="py-2.5 pr-3 font-medium">Change</th>
              <th className="py-2.5 pr-3 font-medium">On Target (Curr)</th>
              <th className="py-2.5 font-medium">On Target (Prior)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100 dark:divide-stone-800/80">
            {pinnedMetrics.map((metric) => {
              const s = report.comparison.metrics[metric];
              return (
                <tr key={metric}>
                  <td className="py-3 pr-3 font-semibold text-stone-800 dark:text-stone-100 print:text-stone-900">
                    {METRIC_LABELS[metric].label}
                  </td>
                  <td className="py-3 pr-3 tabular-nums text-stone-900 dark:text-stone-50 print:text-stone-900">
                    {displayMetricAvg(metric, s.periodAAvg, unitPrefs)}
                  </td>
                  <td className="py-3 pr-3 tabular-nums text-stone-500 dark:text-stone-400 print:text-stone-700">
                    {displayMetricAvg(metric, s.periodBAvg, unitPrefs)}
                  </td>
                  <td className="py-3 pr-3 tabular-nums font-medium text-teal-700 dark:text-teal-300 print:text-stone-900">
                    {s.deltaAbsolute >= 0 ? "+" : ""}
                    {displayMetricAvg(metric, s.deltaAbsolute, unitPrefs)}
                    {s.deltaPercent !== null
                      ? ` (${s.deltaPercent >= 0 ? "+" : ""}${s.deltaPercent}%)`
                      : ""}
                  </td>
                  <td className="py-3 pr-3 tabular-nums text-stone-700 dark:text-stone-300 print:text-stone-700">
                    {s.periodACompliancePct !== null
                      ? `${s.periodACompliancePct}%${
                          s.periodAEligibleDays !== null
                            ? ` (${s.periodACompliantDays}/${s.periodAEligibleDays}d)`
                            : ""
                        }`
                      : "—"}
                  </td>
                  <td className="py-3 tabular-nums text-stone-500 dark:text-stone-400 print:text-stone-700">
                    {s.periodBCompliancePct !== null
                      ? `${s.periodBCompliancePct}%${
                          s.periodBEligibleDays !== null
                            ? ` (${s.periodBCompliantDays}/${s.periodBEligibleDays}d)`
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

      {/* Theme-Aware Charts */}
      <section className="print-card grid gap-4 lg:grid-cols-2">
        <div className="soft-card min-w-0 rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-5 dark:border-stone-800 dark:bg-[#1E1B18]">
          <h3 className="mb-3 text-xs font-semibold text-stone-500 dark:text-stone-400">
            Daily Protein &amp; Carbs (g)
          </h3>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis dataKey="day" stroke={axisColor} fontSize={11} />
                <YAxis stroke={axisColor} fontSize={11} />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar
                  dataKey="protein_g"
                  name="Protein (g)"
                  fill="#0D9488"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={44}
                  isAnimationActive={false}
                />
                <Bar
                  dataKey="carbs_g"
                  name="Carbs (g)"
                  fill="#D97706"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={44}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="soft-card min-w-0 rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-5 dark:border-stone-800 dark:bg-[#1E1B18]">
          <h3 className="mb-3 text-xs font-semibold text-stone-500 dark:text-stone-400">
            Daily {unitPrefs.sodiumDisplay === "salt_g" ? "Salt (g)" : "Sodium (mg)"} &amp; Water (
            {unitPrefs.waterUnit === "fl_oz" ? "fl oz" : "mL"})
          </h3>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis dataKey="day" stroke={axisColor} fontSize={11} />
                <YAxis yAxisId="sodium" stroke="#EA580C" fontSize={11} />
                <YAxis yAxisId="water" orientation="right" stroke="#0284C7" fontSize={11} />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar
                  yAxisId="sodium"
                  dataKey="sodium_display"
                  name={unitPrefs.sodiumDisplay === "salt_g" ? "Salt (g)" : "Sodium (mg)"}
                  fill="#EA580C"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={44}
                  isAnimationActive={false}
                />
                <Bar
                  yAxisId="water"
                  dataKey="water_display"
                  name={unitPrefs.waterUnit === "fl_oz" ? "Water (fl oz)" : "Water (mL)"}
                  fill="#0284C7"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={44}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Patterns & Data Quality */}
      {report.insights && (
        <section className="print-card space-y-4">
          <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-50 print:text-stone-900">
            Patterns &amp; Data Quality ({report.periodALabel})
          </h2>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Weekday vs Weekend */}
            <div className="soft-card min-w-0 rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-5 dark:border-stone-800 dark:bg-[#1E1B18]">
              <div className="mb-3 flex items-center justify-between">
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
              <table className="w-full text-left text-xs">
                <thead className="border-b border-stone-100 text-stone-400 dark:border-stone-800">
                  <tr>
                    <th className="py-1.5 font-medium">Metric</th>
                    <th className="py-1.5 font-medium">Weekday</th>
                    <th className="py-1.5 font-medium">Weekend</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-stone-800/80">
                  {Array.from(new Set<MetricKey>(["calories", ...pinnedMetrics])).map((metric) => {
                    const row = report.insights!.weekdayVsWeekend.metrics[metric];
                    return (
                      <tr key={metric}>
                        <td className="py-2 font-medium text-stone-800 dark:text-stone-100 print:text-stone-900">
                          {METRIC_LABELS[metric].label}
                        </td>
                        <td className="py-2 tabular-nums text-stone-600 dark:text-stone-300">
                          {row.weekdayAvg !== null
                            ? displayMetricAvg(metric, row.weekdayAvg, unitPrefs)
                            : "—"}
                        </td>
                        <td className="py-2 tabular-nums text-stone-600 dark:text-stone-300">
                          {row.weekendAvg !== null
                            ? displayMetricAvg(metric, row.weekendAvg, unitPrefs)
                            : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Meal Timing & Late-Night Share */}
            <div className="soft-card min-w-0 space-y-4 rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-5 dark:border-stone-800 dark:bg-[#1E1B18]">
              <h3 className="text-xs font-semibold text-stone-500 dark:text-stone-400">
                Meal Timing &amp; Late-Night Share
              </h3>
              <div className="space-y-2.5">
                {report.insights.mealSlotShares.map((slot) => (
                  <div key={slot.slot} className="space-y-1 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-medium capitalize text-stone-700 dark:text-stone-200 print:text-stone-900">
                        {slot.slot}
                      </span>
                      <span className="tabular-nums text-stone-500 dark:text-stone-400">
                        {slot.calories} calories ({slot.calorieSharePct}%) · {slot.entryCount} meal(s)
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-stone-100 dark:bg-stone-800">
                      <div
                        className="h-full rounded-full bg-teal-600 dark:bg-teal-500"
                        style={{ width: `${Math.min(100, slot.calorieSharePct)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between rounded-2xl bg-[#FAF8F5] px-3.5 py-2.5 text-xs dark:bg-[#24201C]">
                <span className="font-medium text-stone-700 dark:text-stone-200 print:text-stone-900">
                  Logged at or after 8:00 PM local
                </span>
                <span className="font-semibold tabular-nums text-stone-900 dark:text-stone-100 print:text-stone-900">
                  {report.insights.lateNight.calorieSharePct}% (
                  {report.insights.lateNight.calories} calories)
                </span>
              </div>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Top 10 Foods */}
            <div className="soft-card min-w-0 rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-5 dark:border-stone-800 dark:bg-[#1E1B18]">
              <h3 className="mb-3 text-xs font-semibold text-stone-500 dark:text-stone-400">
                Top 10 Foods by Calories
              </h3>
              {report.insights.topFoods.length === 0 ? (
                <p className="text-xs text-stone-400">No completed meals in this range.</p>
              ) : (
                <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-stone-100 text-stone-400 dark:border-stone-800">
                    <tr>
                      <th className="py-1.5 pr-2 font-medium">#</th>
                      <th className="py-1.5 pr-2 font-medium">Food</th>
                      <th className="py-1.5 pr-2 font-medium">Logged</th>
                      <th className="py-1.5 pr-2 font-medium">Avg</th>
                      <th className="py-1.5 font-medium">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 dark:divide-stone-800/80">
                    {report.insights.topFoods.map((food, idx) => (
                      <tr key={food.name}>
                        <td className="py-2 pr-2 tabular-nums text-stone-400">{idx + 1}</td>
                        <td className="py-2 pr-2 font-medium text-stone-800 dark:text-stone-100 print:text-stone-900">
                          {food.name}
                        </td>
                        <td className="py-2 pr-2 tabular-nums text-stone-500 dark:text-stone-400">
                          {food.count}×
                        </td>
                        <td className="py-2 pr-2 tabular-nums text-stone-500 dark:text-stone-400">
                          {food.avgCalories} calories
                        </td>
                        <td className="py-2 tabular-nums font-medium text-stone-800 dark:text-stone-100 print:text-stone-900">
                          {food.totalCalories} calories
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
                    {report.insights.confidenceSummary.high.count} item(s)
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
                    {report.insights.confidenceSummary.medium.count} item(s)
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
                    {report.insights.confidenceSummary.low.count} item(s)
                  </div>
                </div>
              </div>

              {(report.insights.confidenceSummary.lowCoverageWarning ||
                report.insights.confidenceSummary.lowConfidenceWarning) && (
                <div className="rounded-2xl border border-amber-300/80 bg-amber-50 px-3.5 py-2.5 text-[11px] leading-relaxed text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-200">
                  {report.insights.confidenceSummary.lowCoverageWarning && (
                    <p>
                      Data gap: fewer than half of the days in this range have meals logged.
                    </p>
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

      {/* Daily Totals Table */}
      <section className="print-card soft-card min-w-0 rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-6 dark:border-stone-800 dark:bg-[#1E1B18]">
        <h2 className="mb-4 text-sm font-semibold text-stone-900 dark:text-stone-50 print:text-stone-900">
          Daily Totals
        </h2>
        <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-xs">
          <thead className="border-b border-stone-200 text-stone-500 dark:border-stone-800 dark:text-stone-400">
            <tr>
              <th className="py-2.5 pr-3 font-medium">Date</th>
              <th className="py-2.5 pr-3 font-medium">Meals</th>
              <th className="py-2.5 pr-3 font-medium">Calories</th>
              <th className="py-2.5 pr-3 font-medium">Protein</th>
              <th className="py-2.5 pr-3 font-medium">Carbs</th>
              <th className="py-2.5 pr-3 font-medium">Sugar</th>
              <th className="py-2.5 pr-3 font-medium">Fiber</th>
              <th className="py-2.5 pr-3 font-medium">Fat</th>
              <th className="py-2.5 pr-3 font-medium">
                {unitPrefs.sodiumDisplay === "salt_g" ? "Salt" : "Sodium"}
              </th>
              <th className="py-2.5 font-medium">Water</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100 dark:divide-stone-800/80">
            {periodADays.map((d) => (
              <tr key={d.dayKey}>
                <td className="py-2.5 pr-3 font-medium text-stone-900 dark:text-stone-100 print:text-stone-900">
                  {d.dayKey}
                </td>
                <td className="py-2.5 pr-3 tabular-nums text-stone-600 dark:text-stone-300">
                  {d.entryCount}
                </td>
                <td className="py-2.5 pr-3 tabular-nums text-stone-600 dark:text-stone-300">
                  {d.totals.calories} calories
                </td>
                <td className="py-2.5 pr-3 tabular-nums font-medium text-teal-700 dark:text-teal-300 print:text-stone-900">
                  {d.totals.protein_g} g
                </td>
                <td className="py-2.5 pr-3 tabular-nums text-stone-600 dark:text-stone-300">
                  {d.totals.carbs_g} g
                </td>
                <td className="py-2.5 pr-3 tabular-nums text-stone-600 dark:text-stone-300">
                  {d.totals.sugar_g} g
                </td>
                <td className="py-2.5 pr-3 tabular-nums text-stone-600 dark:text-stone-300">
                  {d.totals.fiber_g} g
                </td>
                <td className="py-2.5 pr-3 tabular-nums text-stone-600 dark:text-stone-300">
                  {d.totals.fat_g} g
                </td>
                <td className="py-2.5 pr-3 tabular-nums text-stone-600 dark:text-stone-300">
                  {formatSodiumValue(d.totals.sodium_mg, unitPrefs.sodiumDisplay)}
                </td>
                <td className="py-2.5 tabular-nums font-medium text-sky-700 dark:text-sky-300 print:text-stone-900">
                  {formatWaterValue(d.totals.water_ml, unitPrefs.waterUnit)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </section>
    </div>
  );
}
