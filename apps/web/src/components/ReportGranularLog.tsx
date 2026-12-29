import {
  ALL_FOOD_METRIC_KEYS,
  computeMetricRangeStats,
  formatLocalDateTime,
  formatLocalTime,
  formatMealHeadline,
  formatSodiumValue,
  formatWaterValue,
  getLocalDayKey,
  sumNutrientProfiles,
  type DailySummary,
  type FoodEntry,
  type FoodItem,
  type FoodMetricKey,
  type MealSlot,
  type MetricKey,
  type UnitPrefs,
  type WaterLog,
} from "@dishsense/shared";
import {
  ChevronDown,
  ChevronRight,
  Droplets,
  Search,
} from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { PhotoLightbox } from "./PhotoLightbox.js";
import { metricDisplayName } from "./ReportNutrientExplorer.js";

export type SourceFilter = "all" | "high" | "medium" | "low" | "edited";
export type MealLogSort = "newest" | "oldest" | "metric_desc";
export type CategoryFilter = "all" | MealSlot | "water_only";

export function formatFoodSourceLabel(source: FoodItem["source"]): string {
  switch (source) {
    case "custom":
      return "My Foods";
    case "openfoodfacts":
      return "Label / Barcode";
    case "usda":
      return "USDA Database";
    case "ollama_estimate":
    case "gemini_estimate":
      return "AI Estimate";
    case "manual":
      return "Manual Entry";
  }
}

function formatWaterSourceLabel(source: WaterLog["source"]): string {
  switch (source) {
    case "quick_add":
      return "Quick add";
    case "ai_extracted":
      return "From meal";
    case "manual":
      return "Manual entry";
  }
}

function entryAverageConfidence(entry: FoodEntry): number | null {
  if (entry.items.length === 0) return null;
  const total = entry.items.reduce((acc, item) => acc + item.confidence, 0);
  return total / entry.items.length;
}

export function filterReportEntries(params: {
  entries: readonly FoodEntry[];
  timeZone: string;
  fromDay: string;
  toDay: string;
  slotFilter: "all" | MealSlot;
  sourceFilter: SourceFilter;
  searchQuery: string;
}): FoodEntry[] {
  const needle = params.searchQuery.trim().toLowerCase();

  return params.entries.filter((entry) => {
    if (entry.status !== "completed") return false;
    const dayKey = getLocalDayKey(entry.loggedAtUtc, params.timeZone);
    if (dayKey < params.fromDay || dayKey > params.toDay) return false;
    if (params.slotFilter !== "all" && entry.mealSlot !== params.slotFilter) return false;

    if (params.sourceFilter === "edited" && !entry.userEdited) return false;
    if (
      params.sourceFilter === "high" ||
      params.sourceFilter === "medium" ||
      params.sourceFilter === "low"
    ) {
      const avg = entryAverageConfidence(entry);
      if (avg === null) return false;
      if (params.sourceFilter === "high" && avg < 0.8) return false;
      if (params.sourceFilter === "medium" && (avg < 0.5 || avg >= 0.8)) return false;
      if (params.sourceFilter === "low" && avg >= 0.5) return false;
    }

    if (needle) {
      const haystack: string[] = [
        formatMealHeadline(entry),
        entry.rawInput.text,
        entry.rawInput.restaurant ?? "",
        ...entry.items.map((item) => item.name),
        ...entry.items.map((item) => item.restaurant ?? ""),
      ];
      if (!haystack.some((part) => part.toLowerCase().includes(needle))) {
        return false;
      }
    }

    return true;
  });
}

export function sortReportEntries(
  entries: readonly FoodEntry[],
  sortBy: MealLogSort,
  metric: FoodMetricKey,
): FoodEntry[] {
  const copy = [...entries];
  copy.sort((a, b) => {
    if (sortBy === "oldest") {
      return a.loggedAtUtc.localeCompare(b.loggedAtUtc);
    }
    if (sortBy === "metric_desc") {
      const diff = b.totals[metric] - a.totals[metric];
      if (diff !== 0) return diff;
    }
    return b.loggedAtUtc.localeCompare(a.loggedAtUtc);
  });
  return copy;
}

interface ReportGranularLogProps {
  periodADays: readonly DailySummary[];
  entries: readonly FoodEntry[];
  waterLogs: readonly WaterLog[];
  timeZone: string;
  fromDay: string;
  toDay: string;
  unitPrefs: UnitPrefs;
  focusedMetric: MetricKey;
  includePhotos?: boolean;
  isSharedView?: boolean;
}

interface MealDetailCardProps {
  entry: FoodEntry;
  timeZone: string;
  unitPrefs: UnitPrefs;
  showDate?: boolean;
  includePhotos: boolean;
  onOpenPhoto: (photos: readonly string[], index: number, title: string) => void;
}

function MealDetailCard({
  entry,
  timeZone,
  unitPrefs,
  showDate = false,
  includePhotos,
  onOpenPhoto,
}: MealDetailCardProps) {
  const headline = formatMealHeadline(entry);
  const photoUrls = includePhotos && entry.photoUrls ? entry.photoUrls : [];
  const restaurantLabel =
    entry.rawInput.restaurant?.trim() ||
    entry.items.find((i) => i.restaurant?.trim())?.restaurant?.trim();
  const sodiumLabel = unitPrefs.sodiumDisplay === "salt_g" ? "Salt" : "Sodium";

  return (
    <div className="space-y-3 rounded-2xl border border-stone-200/80 bg-white p-3.5 sm:p-4 dark:border-stone-800 dark:bg-[#1E1B18]">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="rounded-full bg-teal-50 px-2 py-0.5 font-semibold capitalize text-teal-800 dark:bg-teal-500/15 dark:text-teal-300">
              {entry.mealSlot}
            </span>
            <span className="text-stone-500 dark:text-stone-400">
              {showDate
                ? formatLocalDateTime(entry.loggedAtUtc, timeZone)
                : formatLocalTime(entry.loggedAtUtc, timeZone)}
            </span>
            {restaurantLabel && (
              <span className="rounded-full bg-stone-100 px-2 py-0.5 font-medium text-stone-600 dark:bg-stone-800 dark:text-stone-300">
                {restaurantLabel}
              </span>
            )}
            {entry.userEdited && (
              <span className="rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                Edited
              </span>
            )}
          </div>
          <div className="text-sm font-semibold text-stone-900 dark:text-stone-50 print:text-stone-900">
            {headline}
          </div>
        </div>

        <div className="text-left text-xs tabular-nums sm:text-right">
          <div className="font-bold text-stone-900 dark:text-stone-50 print:text-stone-900">
            {Math.round(entry.totals.calories).toLocaleString()} calories
          </div>
          <div className="text-[11px] text-stone-500 dark:text-stone-400">
            {entry.totals.protein_g} g protein · {entry.totals.carbs_g} g carbs ·{" "}
            {entry.totals.fat_g} g fat
          </div>
        </div>
      </div>

      {/* Meal Nutrient Totals Strip (All 10 Food Nutrients) */}
      <div className="flex flex-wrap gap-1.5 text-[11px] tabular-nums">
        <span className="rounded-lg bg-[#FAF8F5] px-2 py-1 text-stone-700 dark:bg-[#24201C] dark:text-stone-200">
          Net Carbs: <strong>{entry.totals.net_carbs_g} g</strong>
        </span>
        <span className="rounded-lg bg-[#FAF8F5] px-2 py-1 text-stone-700 dark:bg-[#24201C] dark:text-stone-200">
          Fiber: <strong>{entry.totals.fiber_g} g</strong>
        </span>
        <span className="rounded-lg bg-[#FAF8F5] px-2 py-1 text-stone-700 dark:bg-[#24201C] dark:text-stone-200">
          Sugar: <strong>{entry.totals.sugar_g} g</strong>
        </span>
        <span className="rounded-lg bg-[#FAF8F5] px-2 py-1 text-stone-700 dark:bg-[#24201C] dark:text-stone-200">
          Saturated Fat: <strong>{entry.totals.saturated_fat_g} g</strong>
        </span>
        <span className="rounded-lg bg-[#FAF8F5] px-2 py-1 text-stone-700 dark:bg-[#24201C] dark:text-stone-200">
          Cholesterol: <strong>{Math.round(entry.totals.cholesterol_mg)} mg</strong>
        </span>
        <span className="rounded-lg bg-[#FAF8F5] px-2 py-1 text-stone-700 dark:bg-[#24201C] dark:text-stone-200">
          {sodiumLabel}:{" "}
          <strong>{formatSodiumValue(entry.totals.sodium_mg, unitPrefs.sodiumDisplay)}</strong>
        </span>
      </div>

      {/* Attached Photos (when shared link enables photos) */}
      {photoUrls.length > 0 && (
        <div className="no-print flex flex-wrap gap-2">
          {photoUrls.map((url, idx) => (
            <button
              key={`${entry.id}-photo-${idx}`}
              type="button"
              onClick={() => onOpenPhoto(photoUrls, idx, headline)}
              aria-label={`Open photo ${idx + 1} for ${headline}`}
              className="h-16 w-16 overflow-hidden rounded-xl border border-stone-200 transition-transform hover:scale-[1.03] dark:border-stone-700"
            >
              <img
                src={url}
                alt={`${headline} photo ${idx + 1}`}
                className="h-full w-full object-cover"
              />
            </button>
          ))}
        </div>
      )}

      {/* Itemized Food Breakdown */}
      {entry.items.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-stone-100 dark:border-stone-800">
          <table className="w-full min-w-[820px] text-left text-[11px]">
            <thead className="bg-[#FAF8F5] text-stone-500 dark:bg-[#24201C] dark:text-stone-400">
              <tr>
                <th className="px-2.5 py-2 font-medium">Dish / Food</th>
                <th className="px-2 py-2 font-medium">Portion</th>
                <th className="px-2 py-2 font-medium">Source</th>
                <th className="px-2 py-2 font-medium">Confidence</th>
                <th className="px-2 py-2 font-medium">Calories</th>
                <th className="px-2 py-2 font-medium">Protein</th>
                <th className="px-2 py-2 font-medium">Carbs</th>
                <th className="px-2 py-2 font-medium">Net Carbs</th>
                <th className="px-2 py-2 font-medium">Fiber</th>
                <th className="px-2 py-2 font-medium">Sugar</th>
                <th className="px-2 py-2 font-medium">Fat</th>
                <th className="px-2 py-2 font-medium">Saturated Fat</th>
                <th className="px-2 py-2 font-medium">Cholesterol</th>
                <th className="px-2.5 py-2 font-medium">{sodiumLabel}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 dark:divide-stone-800/80">
              {entry.items.map((item) => (
                <tr key={item.id}>
                  <td className="px-2.5 py-2 font-medium text-stone-800 dark:text-stone-100 print:text-stone-900">
                    {item.name}
                    {item.restaurant ? (
                      <span className="ml-1 text-[10px] font-normal text-stone-400">
                        ({item.restaurant})
                      </span>
                    ) : null}
                  </td>
                  <td className="px-2 py-2 text-stone-500 dark:text-stone-400">
                    {item.portionDescription}
                  </td>
                  <td className="px-2 py-2 text-stone-500 dark:text-stone-400">
                    {formatFoodSourceLabel(item.source)}
                  </td>
                  <td className="px-2 py-2 tabular-nums text-stone-500 dark:text-stone-400">
                    {Math.round(item.confidence * 100)}%
                  </td>
                  <td className="px-2 py-2 tabular-nums text-stone-800 dark:text-stone-100">
                    {Math.round(item.nutrients.calories)} calories
                  </td>
                  <td className="px-2 py-2 tabular-nums font-medium text-teal-700 dark:text-teal-300">
                    {item.nutrients.protein_g} g
                  </td>
                  <td className="px-2 py-2 tabular-nums text-stone-600 dark:text-stone-300">
                    {item.nutrients.carbs_g} g
                  </td>
                  <td className="px-2 py-2 tabular-nums text-stone-600 dark:text-stone-300">
                    {item.nutrients.net_carbs_g} g
                  </td>
                  <td className="px-2 py-2 tabular-nums text-stone-600 dark:text-stone-300">
                    {item.nutrients.fiber_g} g
                  </td>
                  <td className="px-2 py-2 tabular-nums text-stone-600 dark:text-stone-300">
                    {item.nutrients.sugar_g} g
                  </td>
                  <td className="px-2 py-2 tabular-nums text-stone-600 dark:text-stone-300">
                    {item.nutrients.fat_g} g
                  </td>
                  <td className="px-2 py-2 tabular-nums text-stone-600 dark:text-stone-300">
                    {item.nutrients.saturated_fat_g} g
                  </td>
                  <td className="px-2 py-2 tabular-nums text-stone-600 dark:text-stone-300">
                    {Math.round(item.nutrients.cholesterol_mg)} mg
                  </td>
                  <td className="px-2.5 py-2 tabular-nums text-stone-600 dark:text-stone-300">
                    {formatSodiumValue(item.nutrients.sodium_mg, unitPrefs.sodiumDisplay)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function ReportGranularLog({
  periodADays,
  entries,
  waterLogs,
  timeZone,
  fromDay,
  toDay,
  unitPrefs,
  focusedMetric,
  includePhotos = true,
  isSharedView = false,
}: ReportGranularLogProps) {
  const [subView, setSubView] = useState<"by_day" | "by_meal">("by_day");
  const [expandedDays, setExpandedDays] = useState<Set<string>>(() => new Set());
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [sortBy, setSortBy] = useState<MealLogSort>("newest");
  const [lightbox, setLightbox] = useState<{
    photos: readonly string[];
    index: number;
    title: string;
  } | null>(null);

  const sortMetric: FoodMetricKey =
    focusedMetric === "water_ml" ? "calories" : focusedMetric;

  const sodiumHeader = unitPrefs.sodiumDisplay === "salt_g" ? "Salt" : "Sodium";

  const entriesByDay = useMemo(() => {
    const map = new Map<string, FoodEntry[]>();
    for (const entry of entries) {
      if (entry.status !== "completed") continue;
      const dayKey = getLocalDayKey(entry.loggedAtUtc, timeZone);
      if (dayKey < fromDay || dayKey > toDay) continue;
      const list = map.get(dayKey) ?? [];
      list.push(entry);
      map.set(dayKey, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.loggedAtUtc.localeCompare(b.loggedAtUtc));
    }
    return map;
  }, [entries, timeZone, fromDay, toDay]);

  const waterByDay = useMemo(() => {
    const map = new Map<string, WaterLog[]>();
    for (const log of waterLogs) {
      const dayKey = getLocalDayKey(log.loggedAtUtc, timeZone);
      if (dayKey < fromDay || dayKey > toDay) continue;
      const list = map.get(dayKey) ?? [];
      list.push(log);
      map.set(dayKey, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.loggedAtUtc.localeCompare(b.loggedAtUtc));
    }
    return map;
  }, [waterLogs, timeZone, fromDay, toDay]);

  const dailyAverages = useMemo(
    () => ({
      calories: computeMetricRangeStats(periodADays, "calories").avg,
      protein_g: computeMetricRangeStats(periodADays, "protein_g").avg,
      carbs_g: computeMetricRangeStats(periodADays, "carbs_g").avg,
      net_carbs_g: computeMetricRangeStats(periodADays, "net_carbs_g").avg,
      fiber_g: computeMetricRangeStats(periodADays, "fiber_g").avg,
      sugar_g: computeMetricRangeStats(periodADays, "sugar_g").avg,
      fat_g: computeMetricRangeStats(periodADays, "fat_g").avg,
      saturated_fat_g: computeMetricRangeStats(periodADays, "saturated_fat_g").avg,
      cholesterol_mg: computeMetricRangeStats(periodADays, "cholesterol_mg").avg,
      sodium_mg: computeMetricRangeStats(periodADays, "sodium_mg").avg,
      water_ml: computeMetricRangeStats(periodADays, "water_ml").avg,
    }),
    [periodADays],
  );

  const filteredMeals = useMemo(() => {
    if (categoryFilter === "water_only") return [];
    const slotFilter = categoryFilter === "all" ? "all" : categoryFilter;
    const matched = filterReportEntries({
      entries,
      timeZone,
      fromDay,
      toDay,
      slotFilter,
      sourceFilter,
      searchQuery,
    });
    return sortReportEntries(matched, sortBy, sortMetric);
  }, [entries, timeZone, fromDay, toDay, categoryFilter, sourceFilter, searchQuery, sortBy, sortMetric]);

  const filteredWaterLogs = useMemo(() => {
    if (categoryFilter !== "all" && categoryFilter !== "water_only") return [];
    const needle = searchQuery.trim().toLowerCase();
    return waterLogs
      .filter((log) => {
        const dayKey = getLocalDayKey(log.loggedAtUtc, timeZone);
        if (dayKey < fromDay || dayKey > toDay) return false;
        if (!needle) return true;
        return `water ${log.note ?? ""} ${formatWaterSourceLabel(log.source)}`
          .toLowerCase()
          .includes(needle);
      })
      .sort((a, b) =>
        sortBy === "oldest"
          ? a.loggedAtUtc.localeCompare(b.loggedAtUtc)
          : b.loggedAtUtc.localeCompare(a.loggedAtUtc),
      );
  }, [waterLogs, timeZone, fromDay, toDay, categoryFilter, searchQuery, sortBy]);

  const filteredMealTotals = useMemo(
    () => sumNutrientProfiles(filteredMeals.map((e) => e.totals)),
    [filteredMeals],
  );

  const filteredWaterTotalMl = useMemo(
    () => filteredWaterLogs.reduce((acc, l) => acc + l.amountMl, 0),
    [filteredWaterLogs],
  );

  const toggleDay = (dayKey: string) => {
    setExpandedDays((prev) => {
      const next = new Set(prev);
      if (next.has(dayKey)) {
        next.delete(dayKey);
      } else {
        next.add(dayKey);
      }
      return next;
    });
  };

  const expandAll = () => {
    setExpandedDays(new Set(periodADays.map((d) => d.dayKey)));
  };

  const collapseAll = () => {
    setExpandedDays(new Set());
  };

  return (
    <section className="print-card soft-card min-w-0 space-y-4 rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-6 dark:border-stone-800 dark:bg-[#1E1B18]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-50 print:text-stone-900">
            Daily &amp; Meal-by-Meal Breakdown
          </h2>
          <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
            {isSharedView
              ? "Click any day to inspect every meal, food item, water log, and enabled photo."
              : "Switch between daily totals with inline expansion or a searchable meal log."}
          </p>
        </div>

        <div className="no-print flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-stone-100 p-1 dark:bg-stone-900">
            <button
              type="button"
              onClick={() => setSubView("by_day")}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
                subView === "by_day"
                  ? "bg-white text-stone-900 shadow-xs dark:bg-[#2A2622] dark:text-stone-50"
                  : "text-stone-500 hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-200"
              }`}
            >
              By Day (Expandable)
            </button>
            <button
              type="button"
              onClick={() => setSubView("by_meal")}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
                subView === "by_meal"
                  ? "bg-white text-stone-900 shadow-xs dark:bg-[#2A2622] dark:text-stone-50"
                  : "text-stone-500 hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-200"
              }`}
            >
              Meal-by-Meal Explorer
            </button>
          </div>

          {subView === "by_day" && periodADays.length > 0 && (
            <div className="flex items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={expandAll}
                className="rounded-full border border-stone-200 bg-white px-3 py-1 font-medium text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
              >
                Expand all
              </button>
              <button
                type="button"
                onClick={collapseAll}
                className="rounded-full border border-stone-200 bg-white px-3 py-1 font-medium text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
              >
                Collapse all
              </button>
            </div>
          )}
        </div>
      </div>

      {subView === "by_day" && (
        <div className="overflow-x-auto">
          {periodADays.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-stone-200 py-10 text-center text-xs text-stone-400 dark:border-stone-800">
              No days with logged meals or water in this date range.
            </div>
          ) : (
            <table className="w-full min-w-[1040px] text-left text-xs">
              <thead className="border-b border-stone-200 text-stone-500 dark:border-stone-800 dark:text-stone-400">
                <tr>
                  <th className="sticky left-0 z-10 bg-white py-2.5 pr-3 font-medium dark:bg-[#1E1B18]">
                    Date
                  </th>
                  <th className="py-2.5 pr-3 font-medium">Meals</th>
                  <th className="py-2.5 pr-3 font-medium">Calories</th>
                  <th className="py-2.5 pr-3 font-medium">Protein</th>
                  <th className="py-2.5 pr-3 font-medium">Total Carbs</th>
                  <th className="py-2.5 pr-3 font-medium">Net Carbs</th>
                  <th className="py-2.5 pr-3 font-medium">Fiber</th>
                  <th className="py-2.5 pr-3 font-medium">Sugar</th>
                  <th className="py-2.5 pr-3 font-medium">Total Fat</th>
                  <th className="py-2.5 pr-3 font-medium">Saturated Fat</th>
                  <th className="py-2.5 pr-3 font-medium">Cholesterol</th>
                  <th className="py-2.5 pr-3 font-medium">{sodiumHeader}</th>
                  <th className="py-2.5 font-medium">Water</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-stone-800/80">
                {periodADays.map((d) => {
                  const isExpanded = expandedDays.has(d.dayKey);
                  const dayMeals = entriesByDay.get(d.dayKey) ?? [];
                  const dayWater = waterByDay.get(d.dayKey) ?? [];

                  return (
                    <Fragment key={d.dayKey}>
                      <tr
                        onClick={() => toggleDay(d.dayKey)}
                        className="cursor-pointer transition-colors hover:bg-[#FAF8F5] dark:hover:bg-[#24201C]"
                      >
                        <td className="sticky left-0 z-10 bg-white py-2.5 pr-3 font-medium text-stone-900 dark:bg-[#1E1B18] dark:text-stone-100 print:text-stone-900">
                          <span className="inline-flex items-center gap-1.5">
                            {isExpanded ? (
                              <ChevronDown className="no-print h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
                            ) : (
                              <ChevronRight className="no-print h-3.5 w-3.5 text-stone-400" />
                            )}
                            <span className="tabular-nums">{d.dayKey}</span>
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums text-stone-600 dark:text-stone-300">
                          {d.entryCount}
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums text-stone-700 dark:text-stone-200">
                          {d.totals.calories.toLocaleString()} calories
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums font-medium text-teal-700 dark:text-teal-300 print:text-stone-900">
                          {d.totals.protein_g} g
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums text-stone-600 dark:text-stone-300">
                          {d.totals.carbs_g} g
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums text-stone-600 dark:text-stone-300">
                          {d.totals.net_carbs_g} g
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums text-stone-600 dark:text-stone-300">
                          {d.totals.fiber_g} g
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums text-stone-600 dark:text-stone-300">
                          {d.totals.sugar_g} g
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums text-stone-600 dark:text-stone-300">
                          {d.totals.fat_g} g
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums text-stone-600 dark:text-stone-300">
                          {d.totals.saturated_fat_g} g
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums text-stone-600 dark:text-stone-300">
                          {Math.round(d.totals.cholesterol_mg)} mg
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums text-stone-600 dark:text-stone-300">
                          {formatSodiumValue(d.totals.sodium_mg, unitPrefs.sodiumDisplay)}
                        </td>
                        <td className="py-2.5 tabular-nums font-medium text-sky-700 dark:text-sky-300 print:text-stone-900">
                          {formatWaterValue(d.totals.water_ml, unitPrefs.waterUnit)}
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-[#FAF8F5] dark:bg-[#171411]">
                          <td colSpan={13} className="space-y-3 p-4">
                            {dayMeals.length === 0 && dayWater.length === 0 ? (
                              <p className="text-xs text-stone-400">
                                No detailed items recorded for {d.dayKey}.
                              </p>
                            ) : (
                              <>
                                {dayMeals.map((entry) => (
                                  <MealDetailCard
                                    key={entry.id}
                                    entry={entry}
                                    timeZone={timeZone}
                                    unitPrefs={unitPrefs}
                                    includePhotos={includePhotos}
                                    onOpenPhoto={(photos, index, title) =>
                                      setLightbox({ photos, index, title })
                                    }
                                  />
                                ))}

                                {dayWater.length > 0 && (
                                  <div className="space-y-1.5 rounded-2xl border border-sky-200/70 bg-sky-50/40 p-3.5 dark:border-sky-500/20 dark:bg-sky-950/20">
                                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-sky-800 dark:text-sky-300">
                                      <Droplets className="h-3.5 w-3.5" />
                                      <span>Water Logs ({dayWater.length})</span>
                                    </div>
                                    <div className="divide-y divide-sky-100 dark:divide-sky-900/40">
                                      {dayWater.map((log) => (
                                        <div
                                          key={log.id}
                                          className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-xs"
                                        >
                                          <div className="flex flex-wrap items-center gap-2 text-stone-700 dark:text-stone-200">
                                            <span className="tabular-nums text-stone-500 dark:text-stone-400">
                                              {formatLocalTime(log.loggedAtUtc, timeZone)}
                                            </span>
                                            <span className="font-semibold text-sky-800 dark:text-sky-300">
                                              {formatWaterValue(log.amountMl, unitPrefs.waterUnit)}
                                            </span>
                                            <span className="text-[11px] text-stone-500 dark:text-stone-400">
                                              {formatWaterSourceLabel(log.source)}
                                            </span>
                                            {log.note && (
                                              <span className="text-[11px] text-stone-600 dark:text-stone-300">
                                                · {log.note}
                                              </span>
                                            )}
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
              <tfoot className="border-t-2 border-stone-200 bg-[#FAF8F5] font-semibold dark:border-stone-700 dark:bg-[#24201C]">
                <tr>
                  <td className="sticky left-0 z-10 bg-[#FAF8F5] py-2.5 pr-3 text-stone-900 dark:bg-[#24201C] dark:text-stone-100">
                    Daily Average
                  </td>
                  <td className="py-2.5 pr-3 text-stone-400">—</td>
                  <td className="py-2.5 pr-3 tabular-nums text-stone-900 dark:text-stone-100">
                    {dailyAverages.calories.toLocaleString()} calories
                  </td>
                  <td className="py-2.5 pr-3 tabular-nums text-teal-700 dark:text-teal-300">
                    {dailyAverages.protein_g} g
                  </td>
                  <td className="py-2.5 pr-3 tabular-nums text-stone-700 dark:text-stone-200">
                    {dailyAverages.carbs_g} g
                  </td>
                  <td className="py-2.5 pr-3 tabular-nums text-stone-700 dark:text-stone-200">
                    {dailyAverages.net_carbs_g} g
                  </td>
                  <td className="py-2.5 pr-3 tabular-nums text-stone-700 dark:text-stone-200">
                    {dailyAverages.fiber_g} g
                  </td>
                  <td className="py-2.5 pr-3 tabular-nums text-stone-700 dark:text-stone-200">
                    {dailyAverages.sugar_g} g
                  </td>
                  <td className="py-2.5 pr-3 tabular-nums text-stone-700 dark:text-stone-200">
                    {dailyAverages.fat_g} g
                  </td>
                  <td className="py-2.5 pr-3 tabular-nums text-stone-700 dark:text-stone-200">
                    {dailyAverages.saturated_fat_g} g
                  </td>
                  <td className="py-2.5 pr-3 tabular-nums text-stone-700 dark:text-stone-200">
                    {Math.round(dailyAverages.cholesterol_mg)} mg
                  </td>
                  <td className="py-2.5 pr-3 tabular-nums text-stone-700 dark:text-stone-200">
                    {formatSodiumValue(dailyAverages.sodium_mg, unitPrefs.sodiumDisplay)}
                  </td>
                  <td className="py-2.5 tabular-nums text-sky-700 dark:text-sky-300">
                    {formatWaterValue(dailyAverages.water_ml, unitPrefs.waterUnit)}
                  </td>
                </tr>
              </tfoot>
            </table>
          )}
        </div>
      )}

      {subView === "by_meal" && (
        <div className="space-y-4">
          {/* Filter Bar */}
          <div className="no-print space-y-3 rounded-2xl border border-stone-200/70 bg-[#FAF8F5] p-3.5 dark:border-stone-800 dark:bg-[#24201C]">
            <div className="flex flex-wrap gap-2">
              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search dishes, restaurants, or notes..."
                  className="w-full rounded-xl border border-stone-200 bg-white py-2 pl-8 pr-3 text-xs text-stone-900 placeholder:text-stone-400 focus:border-teal-600 focus:outline-none dark:border-stone-700 dark:bg-stone-950 dark:text-stone-100"
                />
              </div>

              <select
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value as SourceFilter)}
                className="rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs text-stone-800 dark:border-stone-700 dark:bg-stone-950 dark:text-stone-100"
              >
                <option value="all">All sources</option>
                <option value="high">High confidence (≥80%)</option>
                <option value="medium">Medium confidence</option>
                <option value="low">Low confidence (&lt;50%)</option>
                <option value="edited">Manually edited</option>
              </select>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as MealLogSort)}
                className="rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs text-stone-800 dark:border-stone-700 dark:bg-stone-950 dark:text-stone-100"
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="metric_desc">
                  Highest {metricDisplayName(sortMetric, unitPrefs)}
                </option>
              </select>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: "all", label: "All" },
                  { id: "breakfast", label: "Breakfast" },
                  { id: "lunch", label: "Lunch" },
                  { id: "dinner", label: "Dinner" },
                  { id: "snack", label: "Snack" },
                  { id: "water_only", label: "Water Only" },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setCategoryFilter(pill.id)}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                    categoryFilter === pill.id
                      ? "bg-teal-700 text-white dark:bg-teal-600"
                      : "bg-white text-stone-600 hover:bg-stone-200/70 dark:bg-stone-900 dark:text-stone-300 dark:hover:bg-stone-800"
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
          </div>

          {/* Filtered Summary Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-stone-200/70 bg-stone-50/70 px-4 py-2.5 text-xs dark:border-stone-800 dark:bg-[#171411]">
            <span className="font-semibold text-stone-800 dark:text-stone-100">
              {categoryFilter === "water_only"
                ? `Showing ${filteredWaterLogs.length} water ${filteredWaterLogs.length === 1 ? "log" : "logs"}`
                : `Showing ${filteredMeals.length} ${filteredMeals.length === 1 ? "meal" : "meals"}`}
              {categoryFilter === "all" && filteredWaterLogs.length > 0
                ? ` · ${filteredWaterLogs.length} water ${filteredWaterLogs.length === 1 ? "log" : "logs"}`
                : ""}
            </span>

            {categoryFilter === "water_only" ? (
              <span className="tabular-nums font-semibold text-sky-700 dark:text-sky-300">
                Total: {formatWaterValue(filteredWaterTotalMl, unitPrefs.waterUnit)}
              </span>
            ) : (
              <span className="tabular-nums text-stone-600 dark:text-stone-300">
                {ALL_FOOD_METRIC_KEYS.slice(0, 4).map((m, idx) => (
                  <span key={m}>
                    {idx > 0 ? " · " : ""}
                    {metricDisplayName(m, unitPrefs)}:{" "}
                    <strong>
                      {m === "calories"
                        ? `${Math.round(filteredMealTotals.calories).toLocaleString()} calories`
                        : `${filteredMealTotals[m]} g`}
                    </strong>
                  </span>
                ))}
                {" · "}
                {sodiumHeader}:{" "}
                <strong>
                  {formatSodiumValue(filteredMealTotals.sodium_mg, unitPrefs.sodiumDisplay)}
                </strong>
              </span>
            )}
          </div>

          {/* Results List */}
          {filteredMeals.length === 0 && filteredWaterLogs.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-stone-200 py-10 text-center text-xs text-stone-400 dark:border-stone-800">
              No matching entries in this date range.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredMeals.map((entry) => (
                <MealDetailCard
                  key={entry.id}
                  entry={entry}
                  timeZone={timeZone}
                  unitPrefs={unitPrefs}
                  showDate
                  includePhotos={includePhotos}
                  onOpenPhoto={(photos, index, title) =>
                    setLightbox({ photos, index, title })
                  }
                />
              ))}

              {filteredWaterLogs.length > 0 && (
                <div className="space-y-1.5 rounded-2xl border border-sky-200/70 bg-sky-50/40 p-3.5 dark:border-sky-500/20 dark:bg-sky-950/20">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-800 dark:text-sky-300">
                    <Droplets className="h-3.5 w-3.5" />
                    <span>Water Logs ({filteredWaterLogs.length})</span>
                  </div>
                  <div className="divide-y divide-sky-100 dark:divide-sky-900/40">
                    {filteredWaterLogs.map((log) => (
                      <div
                        key={log.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
                      >
                        <div className="flex flex-wrap items-center gap-2 text-stone-700 dark:text-stone-200">
                          <span className="tabular-nums text-stone-500 dark:text-stone-400">
                            {formatLocalDateTime(log.loggedAtUtc, timeZone)}
                          </span>
                          <span className="font-semibold text-sky-800 dark:text-sky-300">
                            {formatWaterValue(log.amountMl, unitPrefs.waterUnit)}
                          </span>
                          <span className="text-[11px] text-stone-500 dark:text-stone-400">
                            {formatWaterSourceLabel(log.source)}
                          </span>
                          {log.note && (
                            <span className="text-[11px] text-stone-600 dark:text-stone-300">
                              · {log.note}
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {lightbox && (
        <PhotoLightbox
          photos={lightbox.photos}
          index={lightbox.index}
          title={lightbox.title}
          onChangeIndex={(nextIndex) =>
            setLightbox((prev) => (prev ? { ...prev, index: nextIndex } : null))
          }
          onClose={() => setLightbox(null)}
        />
      )}
    </section>
  );
}
