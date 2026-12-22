import {
  ACTIVITY_LABELS,
  ALL_METRIC_KEYS,
  computeNetCarbs,
  emptyNutrientProfile,
  feetInchesToCm,
  flOzToMl,
  formatLocalDateTime,
  GOAL_PRESETS,
  lbToKg,
  METRIC_LABELS,
  mlToFlOz,
  suggestTargetsMifflinStJeor,
  todayLocalDayKey,
  type ActivityLevel,
  type AuditLogEvent,
  type BiologicalSex,
  type CustomFood,
  type GoalMode,
  type MetricKey,
  type NutrientProfile,
  type UserProfile,
} from "@dishsense/shared";
import {
  Bookmark,
  Calculator,
  ChevronDown,
  ChevronUp,
  Download,
  Edit3,
  History,
  KeyRound,
  Plus,
  ScrollText,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Unlink,
} from "lucide-react";
import { useMemo, useState } from "react";
import { OAUTH_PROVIDER_REGISTRY } from "../auth/AuthProviderRegistry.js";
import {
  deleteAccountAndWipeData,
  deleteCustomFood,
  linkSecondaryOAuth,
  saveCustomFood,
  saveUserProfile,
  unlinkOAuth,
} from "../lib/dataClient.js";

type SettingsSection = "goals" | "my_foods" | "activity_log" | "accounts" | "danger";

interface SettingsPageProps {
  profile: UserProfile;
  customFoods: CustomFood[];
  auditLogs: AuditLogEvent[];
  mode: "demo" | "firebase";
  onRefresh: () => Promise<void>;
}

interface CustomFoodDraft {
  id?: string;
  createdAtUtc?: string;
  name: string;
  brand: string;
  servingDescription: string;
  servingGrams: string;
  barcode: string;
  note: string;
  nutrients: NutrientProfile;
}

function emptyFoodDraft(): CustomFoodDraft {
  return {
    name: "",
    brand: "",
    servingDescription: "1 serving",
    servingGrams: "",
    barcode: "",
    note: "",
    nutrients: emptyNutrientProfile(),
  };
}

export function SettingsAndSharesPage({
  profile,
  customFoods,
  auditLogs,
  mode,
  onRefresh,
}: SettingsPageProps) {
  const [section, setSection] = useState<SettingsSection>("goals");
  const [draftProfile, setDraftProfile] = useState<UserProfile>(profile);
  const [effectiveFromDay, setEffectiveFromDay] = useState<string>(() =>
    todayLocalDayKey(profile.recordedTimezone),
  );
  const [goalNote, setGoalNote] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [showCalculator, setShowCalculator] = useState(false);

  // Ephemeral target calculator inputs (never saved or tracked)
  const [calcSex, setCalcSex] = useState<BiologicalSex>("male");
  const [calcAge, setCalcAge] = useState("35");
  const [calcHeightUnit, setCalcHeightUnit] = useState<"imperial" | "metric">("imperial");
  const [calcFeet, setCalcFeet] = useState("5");
  const [calcInches, setCalcInches] = useState("10");
  const [calcCm, setCalcCm] = useState("178");
  const [calcWeightUnit, setCalcWeightUnit] = useState<"lb" | "kg">("lb");
  const [calcWeight, setCalcWeight] = useState("");
  const [calcActivity, setCalcActivity] = useState<ActivityLevel>("light");
  const [calcRateLb, setCalcRateLb] = useState("0");

  // My Foods draft state
  const [editingFood, setEditingFood] = useState<CustomFoodDraft | null>(null);
  const [savingFood, setSavingFood] = useState(false);
  const [deletingFoodId, setDeletingFoodId] = useState<string | null>(null);
  const [auditFilter, setAuditFilter] = useState<"all" | "ai" | "edits" | "meals">("all");
  const [expandedAuditId, setExpandedAuditId] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleting, setDeleting] = useState(false);

  const calcResult = useMemo(() => {
    const rawW = Number(calcWeight);
    const age = Number(calcAge);
    const heightCm =
      calcHeightUnit === "metric"
        ? Number(calcCm)
        : feetInchesToCm(Number(calcFeet) || 0, Number(calcInches) || 0);
    if (!Number.isFinite(rawW) || rawW <= 0 || !Number.isFinite(age) || age <= 0 || heightCm <= 0) {
      return null;
    }
    const weightKg = calcWeightUnit === "lb" ? lbToKg(rawW) : rawW;
    return suggestTargetsMifflinStJeor({
      sex: calcSex,
      ageYears: age,
      heightCm,
      weightKg,
      activity: calcActivity,
      goalRateLbPerWeek: Number(calcRateLb) || 0,
    });
  }, [calcSex, calcAge, calcHeightUnit, calcFeet, calcInches, calcCm, calcWeightUnit, calcWeight, calcActivity, calcRateLb]);

  const togglePin = (metric: MetricKey) => {
    setDraftProfile((prev) => {
      const exists = prev.pinnedMetrics.includes(metric);
      if (exists && prev.pinnedMetrics.length <= 1) return prev;
      return {
        ...prev,
        pinnedMetrics: exists
          ? prev.pinnedMetrics.filter((m) => m !== metric)
          : [...prev.pinnedMetrics, metric],
      };
    });
  };

  const handleSaveProfile = async () => {
    setSaving(true);
    await saveUserProfile(draftProfile, {
      effectiveFromDay,
      goalNote: goalNote.trim() || undefined,
    });
    setGoalNote("");
    await onRefresh();
    setStatusMsg(`Your goals (effective ${effectiveFromDay}) and preferences have been saved.`);
    setSaving(false);
  };

  const handleApplySuggestions = () => {
    if (!calcResult) return;
    setDraftProfile((prev) => ({
      ...prev,
      goals: {
        ...prev.goals,
        calories: { mode: "max_limit", target: calcResult.calories },
        protein_g: { mode: "min_goal", target: calcResult.protein_g },
        fiber_g: { mode: "min_goal", target: calcResult.fiber_g },
        sodium_mg: { mode: "max_limit", target: calcResult.sodium_mg },
      },
    }));
    setStatusMsg("Suggested starting targets applied to your draft — click Save Changes to keep them.");
  };

  const handleSaveCustomFood = async () => {
    if (!editingFood || !editingFood.name.trim()) {
      setStatusMsg("Please enter a food name.");
      return;
    }
    setSavingFood(true);
    setStatusMsg(null);
    try {
      const gramsVal = Number(editingFood.servingGrams);
      await saveCustomFood({
        id: editingFood.id,
        createdAtUtc: editingFood.createdAtUtc,
        name: editingFood.name,
        brand: editingFood.brand || undefined,
        servingDescription: editingFood.servingDescription || "1 serving",
        servingGrams: Number.isFinite(gramsVal) && gramsVal > 0 ? gramsVal : undefined,
        barcode: editingFood.barcode || undefined,
        note: editingFood.note || undefined,
        nutrients: editingFood.nutrients,
      });
      setEditingFood(null);
      await onRefresh();
      setStatusMsg("Saved to My Foods. Your worker will use these exact label numbers first.");
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Could not save custom food.");
    } finally {
      setSavingFood(false);
    }
  };

  const handleDeleteCustomFood = async (id: string) => {
    setDeletingFoodId(id);
    try {
      await deleteCustomFood(id);
      await onRefresh();
      setStatusMsg("Removed food from My Foods.");
    } finally {
      setDeletingFoodId(null);
    }
  };

  const handleDeleteAccount = async () => {
    setDeleting(true);
    setStatusMsg(null);
    try {
      await deleteAccountAndWipeData(deleteConfirmText);
      setDeleteConfirmText("");
      await onRefresh();
      setStatusMsg(
        mode === "demo"
          ? "Preview data reset cleanly."
          : "Your account and all associated data have been permanently deleted.",
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Could not delete account.");
    } finally {
      setDeleting(false);
    }
  };

  const sortedHistory = [...(profile.goalHistory ?? [])].sort((a, b) =>
    b.effectiveFromDay.localeCompare(a.effectiveFromDay),
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-stone-900 dark:text-stone-50">
          Settings
        </h1>
        <p className="mt-1 text-sm text-stone-500 dark:text-stone-400">
          Customize your daily targets, saved custom foods, connected logins, and account settings.
        </p>
      </div>

      {/* Internal Section Tabs */}
      <div className="flex w-full flex-wrap gap-1 rounded-2xl border border-stone-200 bg-white p-1 shadow-xs sm:inline-flex sm:w-auto dark:border-stone-800 dark:bg-[#1E1B18]">
        {(
          [
            { id: "goals", label: "Nutrition Goals", icon: SlidersHorizontal },
            { id: "my_foods", label: `My Foods (${customFoods.length})`, icon: Bookmark },
            { id: "activity_log", label: "Activity Log", icon: ScrollText },
            { id: "accounts", label: "Sign-In Accounts", icon: KeyRound },
            { id: "danger", label: "Account & Data", icon: ShieldAlert },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setSection(id);
              setStatusMsg(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-all sm:px-4 sm:py-2 ${
              section === id
                ? "bg-teal-700 text-white shadow-xs dark:bg-teal-600"
                : "text-stone-600 hover:bg-stone-100 hover:text-stone-900 dark:text-stone-300 dark:hover:bg-stone-800"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {statusMsg && (
        <div className="rounded-2xl border border-teal-200 bg-teal-50 px-4 py-3 text-xs font-medium text-teal-800 dark:border-teal-500/30 dark:bg-teal-950/30 dark:text-teal-200">
          {statusMsg}
        </div>
      )}

      {section === "goals" && (
        <section className="soft-card min-w-0 space-y-6 rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-6 dark:border-stone-800 dark:bg-[#1E1B18]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-stone-900 dark:text-stone-50">
                Daily Targets &amp; Units
              </h2>
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Choose a quick preset or customize which rings appear on your Today page.
              </p>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveProfile()}
              className="rounded-full bg-teal-700 px-5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-teal-800 disabled:opacity-50 dark:bg-teal-600 dark:hover:bg-teal-500"
            >
              {saving ? "Saving..." : "Save Changes"}
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 rounded-2xl border border-stone-200 bg-[#FAF8F5] px-4 py-3 text-xs dark:border-stone-800 dark:bg-[#24201C]">
              <span className="font-medium text-stone-700 dark:text-stone-200">
                Effective from date
              </span>
              <input
                type="date"
                value={effectiveFromDay}
                onChange={(e) => setEffectiveFromDay(e.target.value)}
                className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
              />
              <span className="text-[11px] text-stone-500 dark:text-stone-400">
                Earlier reports keep the targets active on those dates.
              </span>
            </label>
            <label className="flex flex-col gap-1 rounded-2xl border border-stone-200 bg-[#FAF8F5] px-4 py-3 text-xs dark:border-stone-800 dark:bg-[#24201C]">
              <span className="font-medium text-stone-700 dark:text-stone-200">
                Change note (optional)
              </span>
              <input
                type="text"
                maxLength={200}
                value={goalNote}
                onChange={(e) => setGoalNote(e.target.value)}
                placeholder="e.g., Lower sodium target after checkup"
                className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-stone-900 placeholder:text-stone-400 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
              />
            </label>
          </div>

          {/* Collapsible Ephemeral Target Calculator */}
          <div className="rounded-2xl border border-stone-200 bg-[#FAF8F5] dark:border-stone-800 dark:bg-[#24201C]">
            <button
              type="button"
              onClick={() => setShowCalculator((v) => !v)}
              className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-semibold text-stone-800 dark:text-stone-100"
            >
              <span className="inline-flex items-center gap-2">
                <Calculator className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                Target Calculator (Mifflin-St Jeor)
              </span>
              {showCalculator ? (
                <ChevronUp className="h-4 w-4 text-stone-400" />
              ) : (
                <ChevronDown className="h-4 w-4 text-stone-400" />
              )}
            </button>

            {showCalculator && (
              <div className="space-y-4 border-t border-stone-200/80 px-4 py-4 text-xs dark:border-stone-800">
                <p className="text-[11px] leading-relaxed text-stone-500 dark:text-stone-400">
                  Used only on this screen to compute starting suggestions —{" "}
                  <strong>your weight, age, and height are not saved or tracked</strong>.
                </p>
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="space-y-1">
                    <span className="font-medium text-stone-600 dark:text-stone-300">Sex</span>
                    <select
                      value={calcSex}
                      onChange={(e) => setCalcSex(e.target.value as BiologicalSex)}
                      className="w-full rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
                    >
                      <option value="male">Male</option>
                      <option value="female">Female</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-stone-600 dark:text-stone-300">Age</span>
                    <input
                      type="number"
                      min="1"
                      value={calcAge}
                      onChange={(e) => setCalcAge(e.target.value)}
                      className="w-full rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-stone-600 dark:text-stone-300">
                      Current weight (not saved)
                    </span>
                    <div className="flex gap-1.5">
                      <input
                        type="number"
                        min="1"
                        step="any"
                        value={calcWeight}
                        onChange={(e) => setCalcWeight(e.target.value)}
                        placeholder={calcWeightUnit === "lb" ? "e.g., 180" : "e.g., 82"}
                        className="w-full rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
                      />
                      <select
                        value={calcWeightUnit}
                        onChange={(e) => setCalcWeightUnit(e.target.value as "lb" | "kg")}
                        className="rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
                      >
                        <option value="lb">lb</option>
                        <option value="kg">kg</option>
                      </select>
                    </div>
                  </label>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-stone-600 dark:text-stone-300">Height</span>
                      <button
                        type="button"
                        onClick={() =>
                          setCalcHeightUnit((u) => (u === "imperial" ? "metric" : "imperial"))
                        }
                        className="text-[11px] font-medium text-teal-700 dark:text-teal-300"
                      >
                        {calcHeightUnit === "imperial" ? "Use cm" : "Use ft/in"}
                      </button>
                    </div>
                    {calcHeightUnit === "imperial" ? (
                      <div className="flex gap-1.5">
                        <input
                          type="number"
                          min="0"
                          value={calcFeet}
                          onChange={(e) => setCalcFeet(e.target.value)}
                          placeholder="ft"
                          className="w-full rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
                        />
                        <input
                          type="number"
                          min="0"
                          max="11"
                          value={calcInches}
                          onChange={(e) => setCalcInches(e.target.value)}
                          placeholder="in"
                          className="w-full rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
                        />
                      </div>
                    ) : (
                      <input
                        type="number"
                        min="1"
                        value={calcCm}
                        onChange={(e) => setCalcCm(e.target.value)}
                        placeholder="cm"
                        className="w-full rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
                      />
                    )}
                  </div>

                  <label className="space-y-1">
                    <span className="font-medium text-stone-600 dark:text-stone-300">Activity</span>
                    <select
                      value={calcActivity}
                      onChange={(e) => setCalcActivity(e.target.value as ActivityLevel)}
                      className="w-full rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
                    >
                      {(Object.keys(ACTIVITY_LABELS) as ActivityLevel[]).map((level) => (
                        <option key={level} value={level}>
                          {ACTIVITY_LABELS[level]}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="font-medium text-stone-600 dark:text-stone-300">
                      Weekly pace (lb/wk)
                    </span>
                    <select
                      value={calcRateLb}
                      onChange={(e) => setCalcRateLb(e.target.value)}
                      className="w-full rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
                    >
                      <option value="-2">-2.0 lb/wk (aggressive loss)</option>
                      <option value="-1.5">-1.5 lb/wk</option>
                      <option value="-1">-1.0 lb/wk (moderate loss)</option>
                      <option value="-0.5">-0.5 lb/wk (gentle loss)</option>
                      <option value="0">0 lb/wk (maintain)</option>
                      <option value="0.5">+0.5 lb/wk (gentle gain)</option>
                    </select>
                  </label>
                </div>

                {calcResult && (
                  <div className="space-y-3 rounded-xl border border-stone-200 bg-white p-3.5 dark:border-stone-700 dark:bg-stone-950">
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
                      <div>
                        <div className="text-[10px] text-stone-400">Resting burn (BMR)</div>
                        <div className="font-semibold tabular-nums text-stone-800 dark:text-stone-100">
                          {calcResult.bmr} calories
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-stone-400">Daily burn (TDEE)</div>
                        <div className="font-semibold tabular-nums text-stone-800 dark:text-stone-100">
                          {calcResult.tdee} calories
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-stone-400">Calories</div>
                        <div className="font-semibold tabular-nums text-teal-700 dark:text-teal-300">
                          {calcResult.calories} calories
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-stone-400">Protein</div>
                        <div className="font-semibold tabular-nums text-teal-700 dark:text-teal-300">
                          {calcResult.protein_g} g
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-stone-400">Fiber</div>
                        <div className="font-semibold tabular-nums text-stone-800 dark:text-stone-100">
                          {calcResult.fiber_g} g
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-stone-400">Sodium</div>
                        <div className="font-semibold tabular-nums text-stone-800 dark:text-stone-100">
                          {calcResult.sodium_mg} mg
                        </div>
                      </div>
                    </div>

                    {calcResult.belowClinicalFloor && calcResult.cautionMessage && (
                      <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/30 dark:text-amber-200">
                        {calcResult.cautionMessage}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-stone-500 dark:text-stone-400">
                        {calcResult.estimateNote}
                      </span>
                      <button
                        type="button"
                        onClick={handleApplySuggestions}
                        className="rounded-full bg-teal-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 dark:bg-teal-600"
                      >
                        Apply Suggestions to Draft
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            {GOAL_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() =>
                  setDraftProfile((prev) => ({
                    ...prev,
                    pinnedMetrics: [...preset.pinnedMetrics],
                    goals: { ...preset.goals },
                  }))
                }
                className="rounded-2xl border border-stone-200 bg-[#FAF8F5] p-3.5 text-left transition-colors hover:border-teal-500 hover:bg-teal-50/40 dark:border-stone-700 dark:bg-[#24201C] dark:hover:border-teal-500/50"
              >
                <div className="text-xs font-semibold text-stone-900 dark:text-stone-100">
                  {preset.name}
                </div>
                <p className="mt-1 text-[11px] leading-snug text-stone-500 dark:text-stone-400">
                  {preset.description}
                </p>
              </button>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-stone-200 bg-[#FAF8F5] px-4 py-3 text-xs dark:border-stone-800 dark:bg-[#24201C]">
              <span className="font-medium text-stone-700 dark:text-stone-200">Water unit</span>
              <select
                value={draftProfile.unitPrefs.waterUnit}
                onChange={(e) =>
                  setDraftProfile((prev) => ({
                    ...prev,
                    unitPrefs: {
                      ...prev.unitPrefs,
                      waterUnit: e.target.value as "fl_oz" | "ml",
                    },
                  }))
                }
                className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
              >
                <option value="fl_oz">Fluid Ounces (fl oz)</option>
                <option value="ml">Milliliters (mL)</option>
              </select>
            </label>
            <label className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-stone-200 bg-[#FAF8F5] px-4 py-3 text-xs dark:border-stone-800 dark:bg-[#24201C]">
              <span className="font-medium text-stone-700 dark:text-stone-200">
                Salt / sodium display
              </span>
              <select
                value={draftProfile.unitPrefs.sodiumDisplay}
                onChange={(e) =>
                  setDraftProfile((prev) => ({
                    ...prev,
                    unitPrefs: {
                      ...prev.unitPrefs,
                      sodiumDisplay: e.target.value as "sodium_mg" | "salt_g",
                    },
                  }))
                }
                className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
              >
                <option value="sodium_mg">Sodium (mg)</option>
                <option value="salt_g">Salt equivalent (g)</option>
              </select>
            </label>
          </div>

          <div className="divide-y divide-stone-100 rounded-2xl border border-stone-200/80 dark:divide-stone-800 dark:border-stone-800">
            {ALL_METRIC_KEYS.map((metric) => {
              const rule = draftProfile.goals[metric] ?? { mode: "track_only" as GoalMode };
              const pinned = draftProfile.pinnedMetrics.includes(metric);
              return (
                <div
                  key={metric}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
                >
                  <label className="flex cursor-pointer items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={pinned}
                      onChange={() => togglePin(metric)}
                      className="h-4 w-4 accent-teal-700"
                    />
                    <span className="font-medium text-stone-800 dark:text-stone-100">
                      {METRIC_LABELS[metric].label}
                    </span>
                    {metric !== "calories" && (
                      <span className="text-stone-400">
                        (
                        {metric === "water_ml" && draftProfile.unitPrefs.waterUnit === "fl_oz"
                          ? "fl oz"
                          : METRIC_LABELS[metric].unit}
                        )
                      </span>
                    )}
                  </label>
                  <div className="flex items-center gap-2">
                    <select
                      value={rule.mode}
                      onChange={(e) =>
                        setDraftProfile((prev) => ({
                          ...prev,
                          goals: {
                            ...prev.goals,
                            [metric]: { ...rule, mode: e.target.value as GoalMode },
                          },
                        }))
                      }
                      className="rounded-lg border border-stone-200 bg-[#FAF8F5] px-2.5 py-1.5 text-stone-800 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
                    >
                      <option value="min_goal">Daily goal (≥)</option>
                      <option value="max_limit">Daily limit (≤)</option>
                      <option value="range">Target range</option>
                      <option value="track_only">Just track</option>
                    </select>
                    {rule.mode !== "track_only" && rule.mode !== "range" && (
                      <input
                        type="number"
                        value={
                          metric === "water_ml" && draftProfile.unitPrefs.waterUnit === "fl_oz"
                            ? Math.round(mlToFlOz(rule.target ?? 0))
                            : (rule.target ?? 0)
                        }
                        onChange={(e) => {
                          const rawVal = Number(e.target.value) || 0;
                          const nextTarget =
                            metric === "water_ml" && draftProfile.unitPrefs.waterUnit === "fl_oz"
                              ? Math.round(flOzToMl(rawVal))
                              : rawVal;
                          setDraftProfile((prev) => ({
                            ...prev,
                            goals: {
                              ...prev.goals,
                              [metric]: { ...rule, target: nextTarget },
                            },
                          }));
                        }}
                        className="w-24 rounded-lg border border-stone-200 bg-[#FAF8F5] px-2.5 py-1.5 tabular-nums text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {sortedHistory.length > 0 && (
            <div className="rounded-2xl border border-stone-200 bg-[#FAF8F5] dark:border-stone-800 dark:bg-[#24201C]">
              <button
                type="button"
                onClick={() => setShowHistory((v) => !v)}
                className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-semibold text-stone-700 dark:text-stone-200"
              >
                <span className="inline-flex items-center gap-2">
                  <History className="h-3.5 w-3.5 text-stone-500" />
                  Goal History ({sortedHistory.length})
                </span>
                {showHistory ? (
                  <ChevronUp className="h-4 w-4 text-stone-400" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-stone-400" />
                )}
              </button>
              {showHistory && (
                <div className="divide-y divide-stone-200/80 border-t border-stone-200/80 px-4 py-2 text-xs dark:divide-stone-800 dark:border-stone-800">
                  {sortedHistory.map((h) => (
                    <div
                      key={h.effectiveFromDay}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                    >
                      <div>
                        <span className="font-semibold text-stone-900 dark:text-stone-100">
                          From {h.effectiveFromDay}
                        </span>
                        {h.note && (
                          <span className="ml-2 text-[11px] text-stone-500 dark:text-stone-400">
                            · {h.note}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] tabular-nums text-stone-600 dark:text-stone-300">
                        {[
                          h.goals.calories?.target
                            ? `${h.goals.calories.target} calories`
                            : null,
                          h.goals.protein_g?.target
                            ? `${h.goals.protein_g.target}g protein`
                            : null,
                          h.goals.carbs_g?.target
                            ? `${h.goals.carbs_g.target}g carbs`
                            : null,
                          h.goals.sodium_mg?.target
                            ? `${h.goals.sodium_mg.target} mg sodium`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {section === "my_foods" && (
        <section className="soft-card min-w-0 space-y-5 rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-6 dark:border-stone-800 dark:bg-[#1E1B18]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-stone-900 dark:text-stone-50">
                My Foods
              </h2>
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Saved label numbers always take priority over USDA, Open Food Facts, and AI estimates.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setEditingFood(emptyFoodDraft())}
              className="inline-flex items-center gap-1.5 rounded-full bg-teal-700 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-teal-800 dark:bg-teal-600"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Custom Food
            </button>
          </div>

          {editingFood && (
            <div className="space-y-4 rounded-2xl border border-teal-200 bg-[#FAF8F5] p-4 dark:border-teal-500/30 dark:bg-[#24201C]">
              <div className="text-xs font-semibold text-stone-900 dark:text-stone-100">
                {editingFood.id ? "Edit Custom Food" : "New Custom Food"}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-stone-600 dark:text-stone-300">Name *</span>
                  <input
                    value={editingFood.name}
                    onChange={(e) =>
                      setEditingFood((prev) => (prev ? { ...prev, name: e.target.value } : prev))
                    }
                    placeholder="e.g., Ready-to-Drink Protein Shake"
                    className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-stone-600 dark:text-stone-300">
                    Brand / Restaurant (optional)
                  </span>
                  <input
                    value={editingFood.brand}
                    onChange={(e) =>
                      setEditingFood((prev) => (prev ? { ...prev, brand: e.target.value } : prev))
                    }
                    className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-stone-600 dark:text-stone-300">
                    Serving description
                  </span>
                  <input
                    value={editingFood.servingDescription}
                    onChange={(e) =>
                      setEditingFood((prev) =>
                        prev ? { ...prev, servingDescription: e.target.value } : prev,
                      )
                    }
                    placeholder="e.g., 1 bottle (325 mL)"
                    className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1 text-xs">
                    <span className="font-medium text-stone-600 dark:text-stone-300">
                      Serving g (opt)
                    </span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={editingFood.servingGrams}
                      onChange={(e) =>
                        setEditingFood((prev) =>
                          prev ? { ...prev, servingGrams: e.target.value } : prev,
                        )
                      }
                      className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="font-medium text-stone-600 dark:text-stone-300">
                      Barcode (opt)
                    </span>
                    <input
                      value={editingFood.barcode}
                      onChange={(e) =>
                        setEditingFood((prev) =>
                          prev ? { ...prev, barcode: e.target.value } : prev,
                        )
                      }
                      className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
                    />
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                {(
                  [
                    { key: "calories", label: "Calories" },
                    { key: "protein_g", label: "Protein (g)" },
                    { key: "carbs_g", label: "Carbs (g)" },
                    { key: "sugar_g", label: "Sugar (g)" },
                    { key: "fiber_g", label: "Fiber (g)" },
                    { key: "fat_g", label: "Fat (g)" },
                    { key: "saturated_fat_g", label: "Saturated Fat (g)" },
                    { key: "sodium_mg", label: "Sodium (mg)" },
                    { key: "cholesterol_mg", label: "Cholesterol (mg)" },
                  ] as const
                ).map(({ key, label }) => (
                  <label key={key} className="space-y-1 text-xs">
                    <span className="block text-[11px] font-medium text-stone-500">{label}</span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={editingFood.nutrients[key]}
                      onChange={(e) => {
                        const val = Math.max(0, Number(e.target.value) || 0);
                        setEditingFood((prev) => {
                          if (!prev) return prev;
                          const nextN = { ...prev.nutrients, [key]: val };
                          if (key === "carbs_g" || key === "fiber_g") {
                            nextN.net_carbs_g = computeNetCarbs(nextN.carbs_g, nextN.fiber_g);
                          }
                          return { ...prev, nutrients: nextN };
                        });
                      }}
                      className="w-full rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 tabular-nums text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
                    />
                  </label>
                ))}
                <div className="flex items-end pb-1.5 text-xs text-stone-500 dark:text-stone-400">
                  Net Carbs:{" "}
                  <span className="ml-1 font-semibold tabular-nums text-stone-800 dark:text-stone-100">
                    {editingFood.nutrients.net_carbs_g} g
                  </span>
                </div>
              </div>

              <label className="block space-y-1 text-xs">
                <span className="font-medium text-stone-600 dark:text-stone-300">
                  Note (optional)
                </span>
                <input
                  value={editingFood.note}
                  onChange={(e) =>
                    setEditingFood((prev) => (prev ? { ...prev, note: e.target.value } : prev))
                  }
                  className="w-full rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
                />
              </label>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingFood(null)}
                  className="rounded-xl border border-stone-200 bg-white px-4 py-2 text-xs font-medium text-stone-700 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={savingFood}
                  onClick={() => void handleSaveCustomFood()}
                  className="rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 dark:bg-teal-600"
                >
                  {savingFood ? "Saving..." : "Save Food"}
                </button>
              </div>
            </div>
          )}

          {customFoods.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-stone-200 px-4 py-8 text-center text-xs text-stone-500 dark:border-stone-800 dark:text-stone-400">
              No saved custom foods yet. Click <strong>Add Custom Food</strong> above or{" "}
              <strong>Save to My Foods</strong> inside Edit Meal.
            </p>
          ) : (
            <div className="divide-y divide-stone-100 rounded-2xl border border-stone-200/80 dark:divide-stone-800 dark:border-stone-800">
              {customFoods.map((food) => (
                <div
                  key={food.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                >
                  <div>
                    <div className="font-semibold text-stone-900 dark:text-stone-100">
                      {food.name}
                      {food.brand ? (
                        <span className="ml-1.5 font-normal text-stone-500 dark:text-stone-400">
                          · {food.brand}
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-0.5 text-[11px] tabular-nums text-stone-500 dark:text-stone-400">
                      {food.servingDescription} · {food.nutrients.calories} calories ·{" "}
                      {food.nutrients.protein_g}g protein · {food.nutrients.carbs_g}g carbs ·{" "}
                      {food.nutrients.fat_g}g fat · {food.nutrients.sodium_mg} mg sodium
                      {food.barcode ? ` · UPC ${food.barcode}` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setEditingFood({
                          id: food.id,
                          createdAtUtc: food.createdAtUtc,
                          name: food.name,
                          brand: food.brand ?? "",
                          servingDescription: food.servingDescription,
                          servingGrams: food.servingGrams ? String(food.servingGrams) : "",
                          barcode: food.barcode ?? "",
                          note: food.note ?? "",
                          nutrients: { ...food.nutrients },
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
                    >
                      <Edit3 className="h-3 w-3" />
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={deletingFoodId === food.id}
                      onClick={() => void handleDeleteCustomFood(food.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-500/30 dark:bg-rose-950/30 dark:text-rose-300"
                    >
                      <Trash2 className="h-3 w-3" />
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {section === "activity_log" && (
        <section className="soft-card min-w-0 space-y-4 rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-6 dark:border-stone-800 dark:bg-[#1E1B18]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-stone-900 dark:text-stone-50">
                Activity Log (90-Day Rolling)
              </h2>
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Owner-only history of meals, AI runs, and edits for debugging accuracy. Entries
                expire automatically after 90 days.
              </p>
            </div>
            <button
              type="button"
              disabled={auditLogs.length === 0}
              onClick={() => {
                const blob = new Blob([JSON.stringify(auditLogs, null, 2)], {
                  type: "application/json",
                });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = `dishsense-activity-log-${todayLocalDayKey(profile.recordedTimezone)}.json`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-white px-3.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-40 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
            >
              <Download className="h-3.5 w-3.5" />
              Download JSON
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: "all", label: "All" },
                { id: "ai", label: "AI Runs" },
                { id: "edits", label: "Edits" },
                { id: "meals", label: "Meals" },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setAuditFilter(f.id)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                  auditFilter === f.id
                    ? "bg-teal-700 text-white"
                    : "bg-stone-100 text-stone-600 hover:bg-stone-200 dark:bg-stone-800 dark:text-stone-300"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {(() => {
            const filtered = auditLogs.filter((ev) => {
              if (auditFilter === "ai") {
                return ev.eventType === "ai_processed" || ev.eventType === "ai_failed";
              }
              if (auditFilter === "edits") {
                return (
                  ev.eventType === "user_edited" ||
                  ev.eventType === "clarification_answered" ||
                  ev.eventType === "custom_food_saved"
                );
              }
              if (auditFilter === "meals") {
                return (
                  ev.eventType === "meal_created" ||
                  ev.eventType === "meal_deleted" ||
                  ev.eventType === "reanalyze_requested"
                );
              }
              return true;
            });

            if (filtered.length === 0) {
              return (
                <p className="rounded-2xl border border-dashed border-stone-200 px-4 py-8 text-center text-xs text-stone-500 dark:border-stone-800 dark:text-stone-400">
                  No activity events match this filter yet.
                </p>
              );
            }

            return (
              <div className="divide-y divide-stone-100 rounded-2xl border border-stone-200/80 dark:divide-stone-800 dark:border-stone-800">
                {filtered.map((ev) => {
                  const open = expandedAuditId === ev.id;
                  return (
                    <div key={ev.id} className="px-4 py-3 text-xs">
                      <button
                        type="button"
                        onClick={() => setExpandedAuditId(open ? null : ev.id)}
                        className="flex w-full items-start justify-between gap-3 text-left"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-semibold text-stone-700 dark:bg-stone-800 dark:text-stone-200">
                              {ev.eventType}
                            </span>
                            <span className="text-[10px] text-stone-400">{ev.actor}</span>
                            {ev.entryId && (
                              <span className="font-mono text-[10px] text-stone-400">
                                #{ev.entryId.slice(0, 8)}
                              </span>
                            )}
                          </div>
                          <div className="font-medium text-stone-800 dark:text-stone-100">
                            {ev.summary}
                          </div>
                          <div className="text-[11px] text-stone-400">
                            {ev.createdAtUtc
                              ? formatLocalDateTime(ev.createdAtUtc, profile.recordedTimezone)
                              : ""}
                          </div>
                        </div>
                        {open ? (
                          <ChevronUp className="mt-1 h-4 w-4 shrink-0 text-stone-400" />
                        ) : (
                          <ChevronDown className="mt-1 h-4 w-4 shrink-0 text-stone-400" />
                        )}
                      </button>
                      {open && (
                        <pre className="mt-2.5 max-h-64 max-w-full overflow-auto rounded-xl bg-stone-950 p-3 font-mono text-[10px] leading-relaxed text-stone-100">
                          {JSON.stringify(ev.payload, null, 2)}
                        </pre>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </section>
      )}

      {section === "accounts" && (
        <section className="soft-card min-w-0 space-y-4 rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-6 dark:border-stone-800 dark:bg-[#1E1B18]">
          <div>
            <h2 className="text-base font-semibold text-stone-900 dark:text-stone-50">
              Connected Sign-In Methods
            </h2>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Link more than one sign-in provider to access the same food journal from anywhere.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {OAUTH_PROVIDER_REGISTRY.map((provider) => {
              const connected = profile.linkedProviders.includes(provider.id);
              return (
                <div
                  key={provider.id}
                  className="flex items-center justify-between rounded-2xl border border-stone-200 bg-[#FAF8F5] p-4 text-xs dark:border-stone-800 dark:bg-[#24201C]"
                >
                  <div>
                    <div className="font-semibold text-stone-900 dark:text-stone-100">
                      {provider.label}
                    </div>
                    <div className="mt-0.5 text-[11px] text-stone-500 dark:text-stone-400">
                      {connected
                        ? "Connected"
                        : provider.enabled
                          ? "Available to connect"
                          : "Not enabled on this server"}
                    </div>
                  </div>
                  {connected ? (
                    <button
                      type="button"
                      disabled={profile.linkedProviders.length <= 1}
                      onClick={async () => {
                        await unlinkOAuth(provider.id);
                        await onRefresh();
                      }}
                      className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-stone-700 disabled:opacity-40 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300"
                    >
                      <Unlink className="h-3 w-3" />
                      Remove
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!provider.enabled && mode === "firebase"}
                      onClick={async () => {
                        await linkSecondaryOAuth(provider.id);
                        await onRefresh();
                      }}
                      className="rounded-xl bg-teal-700 px-3 py-1.5 font-semibold text-white disabled:opacity-40 dark:bg-teal-600"
                    >
                      Connect
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {section === "danger" && (
        <section className="min-w-0 space-y-4 rounded-3xl border border-rose-200 bg-rose-50/70 p-4 sm:p-6 dark:border-rose-500/30 dark:bg-rose-950/20">
          <div className="flex items-center gap-2 text-rose-700 dark:text-rose-300">
            <ShieldAlert className="h-5 w-5" />
            <h2 className="text-base font-semibold">Delete Account</h2>
          </div>
          <p className="text-xs leading-relaxed text-stone-700 dark:text-stone-300">
            Permanently removes your account, signs you out, revokes every active Doctor Share
            Link, and deletes all saved meals, custom foods, water logs, photos, and settings. This
            cannot be undone.
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="text"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder='Type "DELETE" to confirm'
              className="w-full rounded-xl border border-rose-300 bg-white px-3.5 py-2 text-xs text-stone-900 placeholder:text-stone-400 sm:w-56 dark:border-rose-500/40 dark:bg-stone-950 dark:text-white"
            />
            <button
              type="button"
              disabled={deleting || deleteConfirmText !== "DELETE"}
              onClick={() => void handleDeleteAccount()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {deleting ? "Deleting..." : "Delete Account Permanently"}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
