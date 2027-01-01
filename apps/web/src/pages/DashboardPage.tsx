import {
  ALL_METRIC_KEYS,
  collectDaysWithData,
  flOzToMl,
  formatLocalTime,
  formatMealHeadline,
  formatSodiumValue,
  formatWaterValue,
  getLocalDayKey,
  METRIC_LABELS,
  resolveGoalsForDay,
  resolveLoggedAtUtcForDay,
  shiftDayKey,
  sodiumMgToSaltGrams,
  todayLocalDayKey,
  type CustomFood,
  type FoodEntry,
  type MealSlot,
  type MetricKey,
  type UserProfile,
  type WaterLog,
} from "@dishsense/shared";
import {
  ChevronLeft,
  ChevronRight,
  Droplets,
  Edit3,
  Maximize2,
  MessageCircleQuestion,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Utensils,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { DayPickerPopover } from "../components/DayPickerPopover.js";
import { EditMealDrawer } from "../components/EditMealDrawer.js";
import { LogFoodDrawer } from "../components/LogFoodDrawer.js";
import { LogWaterDrawer } from "../components/LogWaterDrawer.js";
import { MetricRingCard } from "../components/MetricRingCard.js";
import { PhotoLightbox } from "../components/PhotoLightbox.js";
import {
  addWaterLog,
  answerClarification,
  deleteMealEntry,
  deleteWaterLog,
  requeueMealEntry,
  triggerProcessNow,
} from "../lib/dataClient.js";

interface DashboardPageProps {
  profile: UserProfile;
  isAdmin: boolean;
  isCloudMode?: boolean;
  entries: FoodEntry[];
  waterLogs: WaterLog[];
  customFoods: CustomFood[];
  viewerTimeZone: string;
  selectedDay: string;
  onSelectDay: (dayKey: string) => void;
  onRefresh: () => Promise<void>;
}

const MEAL_GROUPS: readonly { id: MealSlot; title: string; emptyHint: string }[] = [
  { id: "breakfast", title: "Breakfast", emptyHint: "Nothing logged for breakfast yet." },
  { id: "lunch", title: "Lunch", emptyHint: "Nothing logged for lunch yet." },
  { id: "dinner", title: "Dinner", emptyHint: "Nothing logged for dinner yet." },
  { id: "snack", title: "Snacks", emptyHint: "No snacks logged today." },
];

function friendlyDayHeading(dayKey: string, todayKey: string): string {
  if (dayKey === todayKey) return "Today";
  if (dayKey === shiftDayKey(todayKey, -1)) return "Yesterday";
  if (dayKey === shiftDayKey(todayKey, 1)) return "Tomorrow";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!match) return dayKey;
  const anchor = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0),
  );
  return new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC",
    weekday: "long",
    month: "short",
    day: "numeric",
  }).format(anchor);
}

function formatSubtitleDate(dayKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!match) return dayKey;
  const anchor = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0),
  );
  return new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC",
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(anchor);
}

function friendlySourceLabel(source: string): string {
  switch (source) {
    case "custom":
      return "My Food";
    case "openfoodfacts":
      return "Barcode";
    case "usda":
      return "Verified";
    case "manual":
      return "Edited";
    default:
      return "Estimated";
  }
}

export function DashboardPage({
  profile,
  isAdmin,
  isCloudMode = false,
  entries,
  waterLogs,
  customFoods,
  viewerTimeZone,
  selectedDay,
  onSelectDay,
  onRefresh,
}: DashboardPageProps) {
  const todayKey = todayLocalDayKey(viewerTimeZone);
  const [foodDrawerOpen, setFoodDrawerOpen] = useState(false);
  const [foodDrawerSlot, setFoodDrawerSlot] = useState<MealSlot>("lunch");
  const [waterDrawerOpen, setWaterDrawerOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<FoodEntry | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{
    photos: string[];
    index: number;
    title: string;
  } | null>(null);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [quickToast, setQuickToast] = useState<{ message: string; waterLogId: string } | null>(
    null,
  );
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dayEntries = useMemo(
    () => entries.filter((e) => getLocalDayKey(e.loggedAtUtc, viewerTimeZone) === selectedDay),
    [entries, viewerTimeZone, selectedDay],
  );

  const dayWaterLogs = useMemo(
    () => waterLogs.filter((w) => getLocalDayKey(w.loggedAtUtc, viewerTimeZone) === selectedDay),
    [waterLogs, viewerTimeZone, selectedDay],
  );

  const dayTotals = useMemo(() => {
    const totals: Record<MetricKey, number> = {
      calories: 0,
      protein_g: 0,
      carbs_g: 0,
      fat_g: 0,
      sodium_mg: 0,
      fiber_g: 0,
      sugar_g: 0,
      net_carbs_g: 0,
      saturated_fat_g: 0,
      cholesterol_mg: 0,
      water_ml: 0,
    };
    for (const entry of dayEntries) {
      if (entry.status !== "completed") continue;
      totals.calories += entry.totals.calories;
      totals.protein_g += entry.totals.protein_g;
      totals.carbs_g += entry.totals.carbs_g;
      totals.fat_g += entry.totals.fat_g;
      totals.sodium_mg += entry.totals.sodium_mg;
      totals.fiber_g += entry.totals.fiber_g;
      totals.sugar_g += entry.totals.sugar_g;
      totals.net_carbs_g += entry.totals.net_carbs_g;
      totals.saturated_fat_g += entry.totals.saturated_fat_g;
      totals.cholesterol_mg += entry.totals.cholesterol_mg;
    }
    for (const log of dayWaterLogs) {
      totals.water_ml += log.amountMl;
    }
    return totals;
  }, [dayEntries, dayWaterLogs]);

  const pendingClarifications = useMemo(
    () => entries.filter((e) => e.status === "needs_clarification" && e.clarifications.length > 0),
    [entries],
  );

  const daysWithData = useMemo(
    () => collectDaysWithData(entries, waterLogs, viewerTimeZone),
    [entries, waterLogs, viewerTimeZone],
  );

  const resolvedGoals = useMemo(
    () => resolveGoalsForDay(selectedDay, profile.goals, profile.goalHistory),
    [selectedDay, profile.goals, profile.goalHistory],
  );
  const waterGoalMl = resolvedGoals.water_ml?.target ?? resolvedGoals.water_ml?.min ?? 1893;

  const openLogForSlot = (slot: MealSlot) => {
    setFoodDrawerSlot(slot);
    setFoodDrawerOpen(true);
  };

  const handleQuickBottle = async () => {
    setBusy(true);
    try {
      const loggedAtUtc = resolveLoggedAtUtcForDay(selectedDay, viewerTimeZone);
      const created = await addWaterLog(flOzToMl(16), "Quick bottle", loggedAtUtc);
      await onRefresh();
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      setQuickToast({
        message:
          selectedDay === todayKey
            ? "Added 16 fl oz water"
            : `Added 16 fl oz water for ${friendlyDayHeading(selectedDay, todayKey)}`,
        waterLogId: created.id,
      });
      toastTimerRef.current = setTimeout(() => setQuickToast(null), 5000);
    } finally {
      setBusy(false);
    }
  };

  const handleUndoQuickBottle = async () => {
    if (!quickToast) return;
    const idToUndo = quickToast.waterLogId;
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setQuickToast(null);
    setBusy(true);
    try {
      await deleteWaterLog(idToUndo);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const gridColsClass =
    profile.pinnedMetrics.length <= 2
      ? "sm:grid-cols-2"
      : profile.pinnedMetrics.length === 3
        ? "sm:grid-cols-3"
        : profile.pinnedMetrics.length === 4
          ? "grid-cols-2 lg:grid-cols-4"
          : profile.pinnedMetrics.length === 5
            ? "grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5"
            : "grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6";

  return (
    <div className="space-y-6">
      {/* Calm Header & Friendly Date Navigation */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-stone-900 dark:text-stone-50">
            {friendlyDayHeading(selectedDay, todayKey)}
          </h1>
          <p className="mt-0.5 text-sm text-stone-500 dark:text-stone-400">
            {formatSubtitleDate(selectedDay)}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {selectedDay !== todayKey && (
            <button
              type="button"
              onClick={() => onSelectDay(todayKey)}
              className="rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:bg-[#1E1B18] dark:text-stone-200 dark:hover:bg-stone-800"
            >
              Jump to Today
            </button>
          )}
          <div className="flex items-center gap-0.5 rounded-xl border border-stone-200 bg-white p-0.5 shadow-xs dark:border-stone-800 dark:bg-[#1E1B18]">
            <button
              type="button"
              onClick={() => onSelectDay(shiftDayKey(selectedDay, -1))}
              aria-label="Previous day"
              className="rounded-lg p-2 text-stone-600 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <DayPickerPopover
              selectedDay={selectedDay}
              todayKey={todayKey}
              daysWithData={daysWithData}
              onSelectDay={onSelectDay}
            />
            <button
              type="button"
              onClick={() => onSelectDay(shiftDayKey(selectedDay, 1))}
              aria-label="Next day"
              className="rounded-lg p-2 text-stone-600 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Hero Rings Card + Prominent Drawer Triggers */}
      <section className="soft-card rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-6 dark:border-stone-800 dark:bg-[#1E1B18]">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 sm:mb-5">
          <div>
            <h2 className="text-base font-semibold text-stone-900 dark:text-stone-50">
              Daily Summary
            </h2>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Your pinned goals and limits at a glance
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleQuickBottle()}
              className="rounded-full border border-sky-200 bg-sky-50/70 px-3 py-1.5 text-xs font-semibold text-sky-700 transition-colors hover:bg-sky-100 sm:px-3.5 sm:py-2 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300 dark:hover:bg-sky-500/20"
            >
              +16 oz
            </button>
            <button
              type="button"
              onClick={() => setWaterDrawerOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-white px-3 py-1.5 text-xs font-semibold text-sky-700 shadow-xs transition-all hover:border-sky-400 hover:bg-sky-50 sm:px-4 sm:py-2 sm:text-sm dark:border-sky-500/40 dark:bg-[#24201C] dark:text-sky-300 dark:hover:bg-sky-500/15"
            >
              <Droplets className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              Water
            </button>
            <button
              type="button"
              onClick={() => openLogForSlot("lunch")}
              className="inline-flex items-center gap-1.5 rounded-full bg-teal-700 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition-all hover:bg-teal-800 active:scale-[0.99] sm:px-5 sm:py-2 sm:text-sm dark:bg-teal-600 dark:hover:bg-teal-500"
            >
              <Plus className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              Log Food
            </button>
          </div>
        </div>

        <div className={`grid gap-2.5 sm:gap-3.5 ${gridColsClass}`}>
          {profile.pinnedMetrics.map((metric) => (
            <MetricRingCard
              key={metric}
              metric={metric}
              actual={dayTotals[metric]}
              rule={resolvedGoals[metric]}
              unitPrefs={profile.unitPrefs}
            />
          ))}
        </div>

        {/* All Tracked Nutrients Summary Strip (non-pinned metrics) */}
        {(() => {
          const extraMetrics = ALL_METRIC_KEYS.filter(
            (m) => !profile.pinnedMetrics.includes(m) && m !== "water_ml",
          );
          if (extraMetrics.length === 0) return null;
          return (
            <div className="mt-4 border-t border-stone-100 pt-3.5 dark:border-stone-800/80">
              <div className="mb-2 text-[11px] font-medium text-stone-400">
                All tracked nutrients today
              </div>
              <div className="flex flex-wrap gap-2">
                {extraMetrics.map((metric) => {
                  const val = dayTotals[metric];
                  const chipLabel =
                    metric === "sodium_mg"
                      ? profile.unitPrefs.sodiumDisplay === "salt_g"
                        ? "Salt"
                        : "Sodium"
                      : METRIC_LABELS[metric].shortLabel;
                  const formatted =
                    metric === "calories"
                      ? Math.round(val).toLocaleString()
                      : metric === "sodium_mg"
                        ? profile.unitPrefs.sodiumDisplay === "salt_g"
                          ? `${sodiumMgToSaltGrams(val).toFixed(2)} g`
                          : `${Math.round(val).toLocaleString()} mg`
                        : metric === "cholesterol_mg"
                          ? `${Math.round(val).toLocaleString()} mg`
                          : `${Math.round(val * 10) / 10} ${METRIC_LABELS[metric].unit}`;
                  return (
                    <span
                      key={metric}
                      className="inline-flex items-center gap-1.5 rounded-full border border-stone-200/80 bg-[#FAF8F5] px-2.5 py-1 text-[11px] text-stone-600 dark:border-stone-800 dark:bg-[#24201C] dark:text-stone-300"
                    >
                      <span className="text-stone-400">{chipLabel}</span>
                      <span className="font-semibold tabular-nums text-stone-800 dark:text-stone-100">
                        {formatted}
                      </span>
                    </span>
                  );
                })}
              </div>
            </div>
          );
        })()}

        {quickToast && (
          <div className="mt-4 inline-flex items-center gap-2 rounded-full bg-sky-50 px-3.5 py-1.5 text-xs font-medium text-sky-700 dark:bg-sky-500/15 dark:text-sky-300">
            <Droplets className="h-3.5 w-3.5" />
            <span>{quickToast.message}</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleUndoQuickBottle()}
              className="ml-1 font-semibold underline hover:text-sky-900 dark:hover:text-sky-100"
            >
              Undo
            </button>
          </div>
        )}
      </section>

      {/* Conversational Clarifying Question Prompt */}
      {pendingClarifications.length > 0 && (
        <section className="rounded-3xl border border-amber-200 bg-amber-50/80 p-5 dark:border-amber-500/30 dark:bg-amber-950/20">
          <div className="mb-3 flex items-center gap-2 text-amber-800 dark:text-amber-300">
            <MessageCircleQuestion className="h-5 w-5" />
            <h2 className="text-sm font-semibold">Quick question to improve accuracy</h2>
          </div>

          <div className="space-y-3">
            {pendingClarifications.map((entry) =>
              entry.clarifications.map((q) => (
                <div
                  key={`${entry.id}-${q.id}`}
                  className="rounded-2xl border border-amber-200/80 bg-white p-4 dark:border-amber-500/20 dark:bg-[#1E1B18]"
                >
                  <div className="text-xs text-stone-500 dark:text-stone-400">
                    For your <span className="capitalize font-medium">{entry.mealSlot}</span>:{" "}
                    <span className="text-stone-700 dark:text-stone-200">
                      &ldquo;{entry.rawInput.text}&rdquo;
                    </span>
                  </div>
                  <p className="mt-1 text-sm font-semibold text-stone-900 dark:text-stone-50">
                    {q.question}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {q.options.map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          await answerClarification(entry.id, q.id, opt, {
                            forceProcess: isAdmin,
                          });
                          await onRefresh();
                          setBusy(false);
                        }}
                        className="rounded-full border border-amber-300 bg-amber-50 px-3.5 py-1.5 text-xs font-medium text-amber-900 transition-colors hover:bg-amber-100 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200 dark:hover:bg-amber-500/20"
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                  <div className="mt-3 flex gap-2">
                    <input
                      type="text"
                      placeholder="Or type a short answer..."
                      value={replyDrafts[q.id] ?? ""}
                      onChange={(e) => setReplyDrafts((d) => ({ ...d, [q.id]: e.target.value }))}
                      className="min-w-0 flex-1 rounded-xl border border-stone-200 bg-[#FAF8F5] px-3.5 py-2 text-xs text-stone-900 placeholder:text-stone-400 focus:border-teal-600 focus:outline-none dark:border-stone-700 dark:bg-stone-950 dark:text-stone-100"
                    />
                    <button
                      type="button"
                      disabled={busy || !(replyDrafts[q.id] ?? "").trim()}
                      onClick={async () => {
                        const ans = (replyDrafts[q.id] ?? "").trim();
                        if (!ans) return;
                        setBusy(true);
                        await answerClarification(entry.id, q.id, ans, {
                          forceProcess: isAdmin,
                        });
                        setReplyDrafts((d) => ({ ...d, [q.id]: "" }));
                        await onRefresh();
                        setBusy(false);
                      }}
                      className="rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-40"
                    >
                      Save
                    </button>
                  </div>
                </div>
              )),
            )}
          </div>
        </section>
      )}

      {/* Grouped Meal Journal */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-stone-900 dark:text-stone-50">
            Meal Journal
          </h2>
          <span className="text-xs text-stone-500 dark:text-stone-400">
            {dayEntries.length} {dayEntries.length === 1 ? "entry" : "entries"}
          </span>
        </div>

        <div className="grid items-start gap-4 md:grid-cols-2 2xl:grid-cols-4">
          {MEAL_GROUPS.map((group) => {
            const slotEntries = dayEntries.filter((e) => e.mealSlot === group.id);
            const completedInSlot = slotEntries.filter((e) => e.status === "completed");
            const slotProtein = Math.round(
              completedInSlot.reduce((sum, e) => sum + e.totals.protein_g, 0) * 10,
            ) / 10;
            const slotCarbs = Math.round(
              completedInSlot.reduce((sum, e) => sum + e.totals.carbs_g, 0) * 10,
            ) / 10;
            const slotSodium = Math.round(
              completedInSlot.reduce((sum, e) => sum + e.totals.sodium_mg, 0),
            );

            return (
              <div
                key={group.id}
                className="soft-card flex min-w-0 flex-col rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-5 dark:border-stone-800 dark:bg-[#1E1B18]"
              >
                <div className="flex items-center justify-between gap-2 pb-3">
                  <div>
                    <h3 className="text-sm font-semibold text-stone-900 dark:text-stone-50">
                      {group.title}
                    </h3>
                    {completedInSlot.length > 0 && (
                      <p className="mt-0.5 text-[11px] text-stone-500 dark:text-stone-400">
                        {slotProtein}g protein · {slotCarbs}g carbs ·{" "}
                        {formatSodiumValue(slotSodium, profile.unitPrefs.sodiumDisplay)}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => openLogForSlot(group.id)}
                    className="inline-flex items-center gap-1 rounded-full border border-stone-200 bg-[#FAF8F5] px-3 py-1 text-xs font-medium text-stone-700 transition-colors hover:border-teal-600/40 hover:bg-teal-50 hover:text-teal-800 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200 dark:hover:bg-stone-800"
                  >
                    <Plus className="h-3 w-3" />
                    Add
                  </button>
                </div>

                {slotEntries.length === 0 ? (
                  <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-stone-200 bg-[#FAF8F5]/60 px-4 py-7 text-center dark:border-stone-800 dark:bg-[#181512]/60">
                    <Utensils className="h-4 w-4 text-stone-400" />
                    <p className="mt-2 text-xs text-stone-400">{group.emptyHint}</p>
                  </div>
                ) : (
                  <div className="min-w-0 space-y-3">
                    {slotEntries.map((entry) => (
                      <div
                        key={entry.id}
                        className="min-w-0 rounded-2xl border border-stone-200/70 bg-[#FAF8F5] p-3 sm:p-3.5 dark:border-stone-800 dark:bg-[#24201C]"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="line-clamp-2 break-words text-sm font-semibold text-stone-900 sm:line-clamp-1 dark:text-stone-50">
                              {formatMealHeadline(entry)}
                            </p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-stone-500 dark:text-stone-400">
                              <span>{formatLocalTime(entry.loggedAtUtc, viewerTimeZone)}</span>
                              {entry.rawInput.restaurant && (
                                <span>· {entry.rawInput.restaurant}</span>
                              )}
                              {entry.status === "queued" && entry.forceProcess && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-medium text-teal-700 dark:bg-teal-500/15 dark:text-teal-300">
                                  <Sparkles className="h-2.5 w-2.5" />
                                  Priority · Analyzing soon
                                </span>
                              )}
                              {entry.status === "queued" && !entry.forceProcess && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-medium text-teal-700 dark:bg-teal-500/15 dark:text-teal-300">
                                  <Sparkles className="h-2.5 w-2.5" />
                                  {isCloudMode
                                    ? "Saved · Analyzing in cloud"
                                    : "Saved · Analyzing on your PC"}
                                </span>
                              )}
                              {entry.status === "processing" && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-medium text-sky-700 dark:bg-sky-500/15 dark:text-sky-300">
                                  <Sparkles className="h-2.5 w-2.5 animate-pulse" />
                                  {isCloudMode
                                    ? "Analyzing in cloud..."
                                    : "Analyzing on your PC..."}
                                </span>
                              )}
                              {entry.status === "needs_clarification" && (
                                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                                  Needs a quick detail
                                </span>
                              )}
                              {entry.status === "failed" && (
                                <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-medium text-rose-700 dark:bg-rose-500/20 dark:text-rose-300">
                                  Analysis failed
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            {isAdmin && !isCloudMode && entry.status === "queued" && !entry.forceProcess && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await triggerProcessNow(entry.id);
                                  await onRefresh();
                                }}
                                className="mr-1 text-[11px] font-semibold text-teal-700 hover:underline dark:text-teal-400"
                              >
                                Analyze now
                              </button>
                            )}
                            {entry.status !== "queued" && entry.status !== "processing" && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={async () => {
                                  setBusy(true);
                                  try {
                                    await requeueMealEntry(entry.id, { forceProcess: false });
                                    await onRefresh();
                                  } finally {
                                    setBusy(false);
                                  }
                                }}
                                className="rounded-lg p-1.5 text-stone-400 hover:bg-teal-50 hover:text-teal-700 disabled:opacity-50 dark:hover:bg-teal-500/15 dark:hover:text-teal-300"
                                title={isCloudMode ? "Re-analyze meal" : "Re-analyze in idle queue"}
                                aria-label="Re-analyze meal"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setEditingEntry(entry)}
                              className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-200/70 hover:text-stone-700 dark:hover:bg-stone-800 dark:hover:text-stone-200"
                              aria-label="Edit meal"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            {confirmDeleteId === entry.id ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={async () => {
                                    setBusy(true);
                                    try {
                                      await deleteMealEntry(entry.id);
                                      setConfirmDeleteId(null);
                                      await onRefresh();
                                    } finally {
                                      setBusy(false);
                                    }
                                  }}
                                  className="rounded-full bg-rose-600 px-2.5 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                                >
                                  Delete?
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="rounded-full px-1.5 py-0.5 text-[10px] text-stone-500 hover:bg-stone-200/70 dark:text-stone-400 dark:hover:bg-stone-800"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(entry.id)}
                                className="rounded-lg p-1.5 text-stone-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15 dark:hover:text-rose-400"
                                aria-label="Delete meal"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {entry.photoUrls && entry.photoUrls.length > 0 && (
                          <div className="mt-2.5 flex max-w-full gap-2 overflow-x-auto pb-1">
                            {entry.photoUrls.map((url, idx) => {
                              const headline = formatMealHeadline(entry);
                              const total = entry.photoUrls!.length;
                              return (
                                <button
                                  key={`${entry.id}-photo-${idx}`}
                                  type="button"
                                  onClick={() =>
                                    setLightbox({
                                      photos: entry.photoUrls!,
                                      index: idx,
                                      title: headline,
                                    })
                                  }
                                  aria-label={`Expand photo ${idx + 1} of ${total} for ${headline}`}
                                  className="group relative h-16 w-16 shrink-0 cursor-zoom-in overflow-hidden rounded-xl border border-stone-200 focus:outline-none focus:ring-2 focus:ring-teal-600/60 dark:border-stone-700"
                                >
                                  <img
                                    src={url}
                                    alt={`Meal photo ${idx + 1}`}
                                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                                  />
                                  <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-stone-950/0 transition-colors group-hover:bg-stone-950/30">
                                    <Maximize2 className="h-4 w-4 text-white opacity-0 drop-shadow transition-opacity group-hover:opacity-100" />
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {entry.items.length === 0 &&
                          entry.status === "completed" &&
                          entry.extractedWaterMl !== undefined &&
                          entry.extractedWaterMl > 0 && (
                            <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-xl border border-sky-200/70 bg-sky-50/70 px-3 py-1.5 text-xs font-medium text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300">
                              <Droplets className="h-3.5 w-3.5" />
                              Logged{" "}
                              {formatWaterValue(
                                entry.extractedWaterMl,
                                profile.unitPrefs.waterUnit,
                              )}{" "}
                              water
                            </div>
                          )}

                        {entry.items.length > 0 && (
                          <div className="mt-2.5 min-w-0 divide-y divide-stone-200/70 rounded-xl bg-white px-3 py-1 dark:divide-stone-800 dark:bg-[#1E1B18]">
                            {entry.items.map((item) => (
                              <div
                                key={item.id}
                                className="flex min-w-0 flex-col gap-1.5 py-2.5 text-xs"
                              >
                                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                                  <span className="font-medium text-stone-800 dark:text-stone-100">
                                    {item.name}
                                  </span>
                                  <span className="inline-flex shrink-0 rounded-full bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium text-stone-500 dark:bg-stone-800 dark:text-stone-400">
                                    {friendlySourceLabel(item.source)}
                                  </span>
                                </div>
                                {item.portionDescription && (
                                  <p className="text-[11px] leading-snug text-stone-500 dark:text-stone-400">
                                    {item.portionDescription}
                                  </p>
                                )}
                                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 tabular-nums text-[11px] text-stone-600 dark:text-stone-300">
                                  <span className="font-medium text-stone-800 dark:text-stone-100">
                                    {Math.round(item.nutrients.calories)} calories
                                  </span>
                                  <span className="font-medium text-teal-700 dark:text-teal-300">
                                    {item.nutrients.protein_g}g protein
                                  </span>
                                  <span>{item.nutrients.carbs_g}g carbs</span>
                                  <span>{item.nutrients.fat_g}g fat</span>
                                  {item.nutrients.sugar_g > 0 && (
                                    <span className="text-amber-700 dark:text-amber-300">
                                      {item.nutrients.sugar_g}g sugar
                                    </span>
                                  )}
                                  {item.nutrients.fiber_g > 0 && (
                                    <span>{item.nutrients.fiber_g}g fiber</span>
                                  )}
                                  <span>
                                    {formatSodiumValue(
                                      item.nutrients.sodium_mg,
                                      profile.unitPrefs.sodiumDisplay,
                                    )}
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Focused Slide-Over Drawers */}
      <LogFoodDrawer
        open={foodDrawerOpen}
        initialSlot={foodDrawerSlot}
        canForceProcess={isAdmin}
        isCloudMode={isCloudMode}
        customFoods={customFoods}
        entries={entries}
        selectedDay={selectedDay}
        todayKey={todayKey}
        viewerTimeZone={viewerTimeZone}
        onClose={() => setFoodDrawerOpen(false)}
        onSaved={onRefresh}
      />

      <LogWaterDrawer
        open={waterDrawerOpen}
        onClose={() => setWaterDrawerOpen(false)}
        totalWaterMl={dayTotals.water_ml}
        goalWaterMl={waterGoalMl}
        quickAmountsOz={profile.waterQuickAmountsOz}
        unitPrefs={profile.unitPrefs}
        todayWaterLogs={dayWaterLogs}
        selectedDay={selectedDay}
        todayKey={todayKey}
        viewerTimeZone={viewerTimeZone}
        onSaved={onRefresh}
      />

      <EditMealDrawer
        entry={editingEntry}
        canForceProcess={isAdmin}
        onClose={() => setEditingEntry(null)}
        onSaved={onRefresh}
      />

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
    </div>
  );
}
