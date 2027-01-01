import {
  derivePastFoods,
  MAX_DISHES_PER_ENTRY,
  MAX_PHOTOS_PER_ENTRY,
  normalizeMealDishes,
  resolveLoggedAtUtcForDay,
  type CustomFood,
  type FoodEntry,
  type MealSlot,
  type PastFoodCandidate,
} from "@dishsense/shared";
import {
  Barcode,
  Bookmark,
  BookmarkPlus,
  Camera,
  ChevronDown,
  ChevronUp,
  History,
  Maximize2,
  Mic,
  Minus,
  Plus,
  Search,
  Store,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import {
  deleteCustomFood,
  logCustomFoodEntry,
  logPastFoodEntry,
  queueMealEntry,
  saveCustomFood,
} from "../lib/dataClient.js";
import { PhotoLightbox } from "./PhotoLightbox.js";
import { SlideOverDrawer } from "./SlideOverDrawer.js";

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface LogFoodDrawerProps {
  open: boolean;
  initialSlot: MealSlot;
  canForceProcess?: boolean;
  isCloudMode?: boolean;
  customFoods?: CustomFood[];
  entries?: FoodEntry[];
  selectedDay?: string;
  todayKey?: string;
  viewerTimeZone?: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

const SLOTS: readonly { id: MealSlot; label: string }[] = [
  { id: "breakfast", label: "Breakfast" },
  { id: "lunch", label: "Lunch" },
  { id: "dinner", label: "Dinner" },
  { id: "snack", label: "Snack" },
];

export function LogFoodDrawer({
  open,
  initialSlot,
  canForceProcess = false,
  isCloudMode = false,
  customFoods = [],
  entries = [],
  selectedDay,
  todayKey,
  viewerTimeZone,
  onClose,
  onSaved,
}: LogFoodDrawerProps) {
  const [mealSlot, setMealSlot] = useState<MealSlot>(initialSlot);
  const [dishes, setDishes] = useState<string[]>([""]);
  const [activeDishIndex, setActiveDishIndex] = useState(0);
  const [restaurant, setRestaurant] = useState("");
  const [barcodeInput, setBarcodeInput] = useState("");
  const [photoFiles, setPhotoFiles] = useState<File[]>([]);
  const [photoPreviewUrls, setPhotoPreviewUrls] = useState<string[]>([]);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [showBarcode, setShowBarcode] = useState(false);
  const [analyzeNow, setAnalyzeNow] = useState(false);
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedFoodsOpen, setSavedFoodsOpen] = useState(false);
  const [pastFoodsOpen, setPastFoodsOpen] = useState(false);
  const [savedSearch, setSavedSearch] = useState("");
  const [pastSearch, setPastSearch] = useState("");
  const [savedServings, setSavedServings] = useState<Record<string, number>>({});
  const [pastServings, setPastServings] = useState<Record<string, number>>({});
  const [confirmDeleteFoodId, setConfirmDeleteFoodId] = useState<string | null>(null);

  const pastFoods = useMemo(() => derivePastFoods(entries, customFoods), [entries, customFoods]);

  const filteredSavedFoods = savedSearch.trim()
    ? customFoods.filter((f) =>
        `${f.name} ${f.brand ?? ""} ${f.servingDescription}`
          .toLowerCase()
          .includes(savedSearch.trim().toLowerCase()),
      )
    : customFoods;

  const filteredPastFoods = pastSearch.trim()
    ? pastFoods.filter((f) =>
        `${f.name} ${f.restaurant ?? ""} ${f.portionDescription}`
          .toLowerCase()
          .includes(pastSearch.trim().toLowerCase()),
      )
    : pastFoods;

  const adjustSavedServings = (id: string, delta: number) => {
    setSavedServings((prev) => {
      const current = prev[id] ?? 1;
      const next = Math.min(10, Math.max(0.5, Math.round((current + delta) * 2) / 2));
      return { ...prev, [id]: next };
    });
  };

  const adjustPastServings = (key: string, delta: number) => {
    setPastServings((prev) => {
      const current = prev[key] ?? 1;
      const next = Math.min(10, Math.max(0.5, Math.round((current + delta) * 2) / 2));
      return { ...prev, [key]: next };
    });
  };

  const handleQuickLogSavedFood = async (food: CustomFood) => {
    setBusy(true);
    setError(null);
    try {
      const servings = savedServings[food.id] ?? 1;
      const loggedAtUtc =
        selectedDay && viewerTimeZone
          ? resolveLoggedAtUtcForDay(selectedDay, viewerTimeZone)
          : undefined;
      await logCustomFoodEntry({ food, mealSlot, servings, loggedAtUtc });
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not log saved food.");
    } finally {
      setBusy(false);
    }
  };

  const handleQuickLogPastFood = async (pastFood: PastFoodCandidate) => {
    setBusy(true);
    setError(null);
    try {
      const servings = pastServings[pastFood.key] ?? 1;
      const loggedAtUtc =
        selectedDay && viewerTimeZone
          ? resolveLoggedAtUtcForDay(selectedDay, viewerTimeZone)
          : undefined;
      await logPastFoodEntry({ pastFood, mealSlot, servings, loggedAtUtc });
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not log past food.");
    } finally {
      setBusy(false);
    }
  };

  const handleSavePastFood = async (pastFood: PastFoodCandidate) => {
    setBusy(true);
    setError(null);
    try {
      await saveCustomFood({
        name: pastFood.name,
        brand: pastFood.restaurant,
        servingDescription: pastFood.portionDescription,
        nutrients: pastFood.nutrients,
      });
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save food.");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSavedFood = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      await deleteCustomFood(id);
      setConfirmDeleteFoodId(null);
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete saved food.");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const urls = photoFiles.map((file) => URL.createObjectURL(file));
    setPhotoPreviewUrls(urls);
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [photoFiles]);

  useEffect(() => {
    if (open) {
      setMealSlot(initialSlot);
      setError(null);
      setSavedFoodsOpen(false);
      setPastFoodsOpen(false);
      setSavedSearch("");
      setPastSearch("");
      setConfirmDeleteFoodId(null);
      if (!canForceProcess) {
        setAnalyzeNow(false);
      }
    } else {
      setLightboxIndex(null);
    }
  }, [open, initialSlot, canForceProcess]);

  const handlePhotoChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    const next = [...photoFiles, ...Array.from(e.target.files)].slice(0, MAX_PHOTOS_PER_ENTRY);
    setPhotoFiles(next);
    e.target.value = "";
  };

  const handleDictate = () => {
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) {
      setError("Voice dictation isn't available in this browser. You can type or use the mobile app.");
      return;
    }
    const recognition = new Ctor();
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.lang = "en-US";
    recognition.onresult = (event) => {
      const text = event.results[0]?.[0]?.transcript ?? "";
      if (text) {
        setDishes((prev) => {
          const targetIdx = Math.min(activeDishIndex, Math.max(0, prev.length - 1));
          return prev.map((curr, idx) =>
            idx === targetIdx ? (curr ? `${curr} ${text}` : text) : curr,
          );
        });
      }
    };
    recognition.onend = () => setListening(false);
    setError(null);
    setListening(true);
    recognition.start();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const { text, dishes: structuredDishes } = normalizeMealDishes(dishes);
    if (!text && !barcodeInput.trim() && photoFiles.length === 0) {
      setError("Add a dish description, photo, or barcode to save this meal.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const barcodes = barcodeInput
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean)
        .map((code) => ({ code, servings: 1 }));
      await queueMealEntry({
        text,
        dishes: structuredDishes,
        restaurant: restaurant.trim() || undefined,
        mealSlot,
        barcodes,
        photoFiles,
        forceProcess: canForceProcess && analyzeNow,
      });
      setDishes([""]);
      setActiveDishIndex(0);
      setRestaurant("");
      setBarcodeInput("");
      setPhotoFiles([]);
      setLightboxIndex(null);
      setShowBarcode(false);
      setAnalyzeNow(false);
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save meal.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SlideOverDrawer
        open={open}
        onClose={onClose}
        closeOnEscape={lightboxIndex === null}
        title="Log a Meal"
      subtitle="Describe whole dishes naturally — we'll keep things like orange chicken together."
      footer={
        <div className="flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-stone-200 bg-white px-4 py-2.5 text-sm font-medium text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200 dark:hover:bg-stone-800"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="log-food-form"
            disabled={busy}
            className="rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-teal-800 disabled:opacity-50 dark:bg-teal-600 dark:hover:bg-teal-500"
          >
            {busy ? "Saving..." : "Save Meal"}
          </button>
        </div>
      }
    >
      <form id="log-food-form" onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
        {/* Meal Slot Pills */}
        <div>
          <label className="mb-2 block text-xs font-medium text-stone-500 dark:text-stone-400">
            Meal
          </label>
          <div className="grid grid-cols-4 gap-1.5 rounded-2xl bg-stone-100 p-1 dark:bg-stone-900">
            {SLOTS.map((slot) => (
              <button
                key={slot.id}
                type="button"
                onClick={() => setMealSlot(slot.id)}
                className={`min-w-0 rounded-xl px-1 py-2 text-xs font-semibold transition-all ${
                  mealSlot === slot.id
                    ? "bg-white text-stone-900 shadow-sm dark:bg-[#2A2622] dark:text-stone-50"
                    : "text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100"
                }`}
              >
                {slot.label}
              </button>
            ))}
          </div>
        </div>

        {/* My Saved Foods Quick-Add & Delete (collapsed by default) */}
        {customFoods.length > 0 && (
          <div className="rounded-2xl border border-teal-200/80 bg-teal-50/40 dark:border-teal-500/25 dark:bg-teal-950/20">
            <button
              type="button"
              onClick={() => setSavedFoodsOpen((prev) => !prev)}
              aria-expanded={savedFoodsOpen}
              className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left"
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-teal-900 dark:text-teal-200">
                <Bookmark className="h-3.5 w-3.5" />
                My Saved Foods ({customFoods.length})
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-teal-800/70 dark:text-teal-300/70">
                <span>
                  {selectedDay && todayKey && selectedDay !== todayKey
                    ? `Instant · No AI · ${selectedDay}`
                    : "Instant · No AI"}
                </span>
                {savedFoodsOpen ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </div>
            </button>

            {savedFoodsOpen && (
              <div className="space-y-2.5 border-t border-teal-200/60 px-3.5 pb-3.5 pt-2.5 dark:border-teal-500/20">
                {customFoods.length > 4 && (
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
                    <input
                      type="text"
                      value={savedSearch}
                      onChange={(e) => setSavedSearch(e.target.value)}
                      placeholder="Filter saved foods..."
                      className="w-full rounded-xl border border-stone-200 bg-white py-1.5 pl-8 pr-3 text-xs text-stone-900 placeholder:text-stone-400 focus:border-teal-600 focus:outline-none dark:border-stone-700 dark:bg-stone-950 dark:text-stone-100"
                    />
                  </div>
                )}

                <div className="max-h-56 space-y-2 overflow-y-auto pr-0.5">
                  {filteredSavedFoods.length === 0 ? (
                    <p className="py-1 text-xs text-stone-500 dark:text-stone-400">
                      No saved foods match &ldquo;{savedSearch}&rdquo;.
                    </p>
                  ) : (
                    filteredSavedFoods.map((food) => {
                      const servings = savedServings[food.id] ?? 1;
                      const cal = Math.round(food.nutrients.calories * servings);
                      const protein = Math.round(food.nutrients.protein_g * servings * 10) / 10;
                      const carbs = Math.round(food.nutrients.carbs_g * servings * 10) / 10;
                      const sodium = Math.round(food.nutrients.sodium_mg * servings);
                      return (
                        <div
                          key={food.id}
                          className="space-y-2 rounded-xl border border-stone-200/90 bg-white p-2.5 dark:border-stone-800 dark:bg-stone-900"
                        >
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-stone-900 dark:text-stone-100">
                              {food.name}
                            </div>
                            <div className="text-[11px] text-stone-500 dark:text-stone-400">
                              {food.brand ? `${food.brand} · ` : ""}
                              {food.servingDescription}
                            </div>
                            <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 tabular-nums text-[11px] text-stone-600 dark:text-stone-300">
                              <span className="font-medium text-stone-800 dark:text-stone-100">
                                {cal} calories
                              </span>
                              <span className="text-teal-700 dark:text-teal-300">
                                {protein}g protein
                              </span>
                              <span>{carbs}g carbs</span>
                              <span>{sodium.toLocaleString()} mg sodium</span>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-[#FAF8F5] p-0.5 dark:border-stone-700 dark:bg-stone-950">
                              <button
                                type="button"
                                disabled={busy || servings <= 0.5}
                                onClick={() => adjustSavedServings(food.id, -0.5)}
                                aria-label={`Decrease servings for ${food.name}`}
                                className="rounded-md p-1 text-stone-600 hover:bg-white disabled:opacity-40 dark:text-stone-300 dark:hover:bg-stone-800"
                              >
                                <Minus className="h-3 w-3" />
                              </button>
                              <span className="min-w-[2.5rem] text-center text-[11px] font-semibold tabular-nums text-stone-800 dark:text-stone-100">
                                {servings}×
                              </span>
                              <button
                                type="button"
                                disabled={busy || servings >= 10}
                                onClick={() => adjustSavedServings(food.id, 0.5)}
                                aria-label={`Increase servings for ${food.name}`}
                                className="rounded-md p-1 text-stone-600 hover:bg-white disabled:opacity-40 dark:text-stone-300 dark:hover:bg-stone-800"
                              >
                                <Plus className="h-3 w-3" />
                              </button>
                            </div>

                            <div className="flex items-center gap-1.5">
                              {confirmDeleteFoodId === food.id ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleDeleteSavedFood(food.id)}
                                    className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                                  >
                                    Delete?
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteFoodId(null)}
                                    className="rounded-lg border border-stone-200 px-2 py-1 text-[11px] text-stone-600 hover:bg-stone-100 dark:border-stone-700 dark:text-stone-300 dark:hover:bg-stone-800"
                                  >
                                    Cancel
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => setConfirmDeleteFoodId(food.id)}
                                    aria-label={`Delete ${food.name} from My Saved Foods`}
                                    className="rounded-lg p-1.5 text-stone-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40 dark:hover:bg-rose-500/15 dark:hover:text-rose-400"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleQuickLogSavedFood(food)}
                                    className="rounded-lg bg-teal-700 px-3 py-1 text-[11px] font-semibold text-white hover:bg-teal-800 disabled:opacity-50 dark:bg-teal-600 dark:hover:bg-teal-500"
                                  >
                                    Log
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Past Foods Quick-Save & Instant Log (collapsed by default; excludes saved foods) */}
        {pastFoods.length > 0 && (
          <div className="rounded-2xl border border-stone-200/90 bg-stone-50/70 dark:border-stone-800 dark:bg-stone-900/50">
            <button
              type="button"
              onClick={() => setPastFoodsOpen((prev) => !prev)}
              aria-expanded={pastFoodsOpen}
              className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left"
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-800 dark:text-stone-200">
                <History className="h-3.5 w-3.5 text-stone-500 dark:text-stone-400" />
                Past Foods ({pastFoods.length})
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-stone-500 dark:text-stone-400">
                <span>
                  {selectedDay && todayKey && selectedDay !== todayKey
                    ? `Instant · No AI · ${selectedDay}`
                    : "Instant · No AI"}
                </span>
                {pastFoodsOpen ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </div>
            </button>

            {pastFoodsOpen && (
              <div className="space-y-2.5 border-t border-stone-200/70 px-3.5 pb-3.5 pt-2.5 dark:border-stone-800">
                {pastFoods.length > 4 && (
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
                    <input
                      type="text"
                      value={pastSearch}
                      onChange={(e) => setPastSearch(e.target.value)}
                      placeholder="Filter past foods..."
                      className="w-full rounded-xl border border-stone-200 bg-white py-1.5 pl-8 pr-3 text-xs text-stone-900 placeholder:text-stone-400 focus:border-teal-600 focus:outline-none dark:border-stone-700 dark:bg-stone-950 dark:text-stone-100"
                    />
                  </div>
                )}

                <div className="max-h-60 space-y-2 overflow-y-auto pr-0.5">
                  {filteredPastFoods.length === 0 ? (
                    <p className="py-1 text-xs text-stone-500 dark:text-stone-400">
                      No past foods match &ldquo;{pastSearch}&rdquo;.
                    </p>
                  ) : (
                    filteredPastFoods.map((food) => {
                      const servings = pastServings[food.key] ?? 1;
                      const cal = Math.round(food.nutrients.calories * servings);
                      const protein = Math.round(food.nutrients.protein_g * servings * 10) / 10;
                      const carbs = Math.round(food.nutrients.carbs_g * servings * 10) / 10;
                      const sodium = Math.round(food.nutrients.sodium_mg * servings);
                      return (
                        <div
                          key={food.key}
                          className="space-y-2 rounded-xl border border-stone-200/90 bg-white p-2.5 dark:border-stone-800 dark:bg-stone-900"
                        >
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-stone-900 dark:text-stone-100">
                              {food.name}
                            </div>
                            <div className="text-[11px] text-stone-500 dark:text-stone-400">
                              {food.restaurant ? `${food.restaurant} · ` : ""}
                              {food.portionDescription}
                              {food.timesLogged > 1 ? ` · Logged ${food.timesLogged}×` : ""}
                            </div>
                            <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 tabular-nums text-[11px] text-stone-600 dark:text-stone-300">
                              <span className="font-medium text-stone-800 dark:text-stone-100">
                                {cal} calories
                              </span>
                              <span className="text-teal-700 dark:text-teal-300">
                                {protein}g protein
                              </span>
                              <span>{carbs}g carbs</span>
                              <span>{sodium.toLocaleString()} mg sodium</span>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-[#FAF8F5] p-0.5 dark:border-stone-700 dark:bg-stone-950">
                              <button
                                type="button"
                                disabled={busy || servings <= 0.5}
                                onClick={() => adjustPastServings(food.key, -0.5)}
                                aria-label={`Decrease servings for ${food.name}`}
                                className="rounded-md p-1 text-stone-600 hover:bg-white disabled:opacity-40 dark:text-stone-300 dark:hover:bg-stone-800"
                              >
                                <Minus className="h-3 w-3" />
                              </button>
                              <span className="min-w-[2.5rem] text-center text-[11px] font-semibold tabular-nums text-stone-800 dark:text-stone-100">
                                {servings}×
                              </span>
                              <button
                                type="button"
                                disabled={busy || servings >= 10}
                                onClick={() => adjustPastServings(food.key, 0.5)}
                                aria-label={`Increase servings for ${food.name}`}
                                className="rounded-md p-1 text-stone-600 hover:bg-white disabled:opacity-40 dark:text-stone-300 dark:hover:bg-stone-800"
                              >
                                <Plus className="h-3 w-3" />
                              </button>
                            </div>

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleSavePastFood(food)}
                                className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50/70 px-2.5 py-1 text-[11px] font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-50 dark:border-teal-500/30 dark:bg-teal-950/30 dark:text-teal-200 dark:hover:bg-teal-900/40"
                              >
                                <BookmarkPlus className="h-3 w-3" />
                                Save
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleQuickLogPastFood(food)}
                                className="rounded-lg bg-teal-700 px-3 py-1 text-[11px] font-semibold text-white hover:bg-teal-800 disabled:opacity-50 dark:bg-teal-600 dark:hover:bg-teal-500"
                              >
                                Log
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Always-Visible Restaurant / Brand Input */}
        <div>
          <label
            htmlFor="meal-restaurant"
            className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-stone-500 dark:text-stone-400"
          >
            <Store className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
            Restaurant or brand (optional)
          </label>
          <input
            id="meal-restaurant"
            type="text"
            value={restaurant}
            onChange={(e) => setRestaurant(e.target.value)}
            placeholder="e.g., Thai in Town, Chipotle, Tyson"
            className="w-full rounded-xl border border-stone-200 bg-[#FAF8F5] px-3.5 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 focus:border-teal-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/15 dark:border-stone-700 dark:bg-stone-950 dark:text-stone-100 dark:placeholder:text-stone-500 dark:focus:bg-stone-900"
          />
        </div>

        {/* Repeatable Dish Inputs */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <label
              htmlFor="meal-dish-0"
              className="text-xs font-medium text-stone-500 dark:text-stone-400"
            >
              {dishes.length > 1 ? "Dishes" : "What did you eat?"}
            </label>
            <button
              type="button"
              onClick={handleDictate}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                listening
                  ? "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300"
                  : "bg-teal-50 text-teal-700 hover:bg-teal-100 dark:bg-teal-500/15 dark:text-teal-300"
              }`}
            >
              <Mic className="h-3.5 w-3.5" />
              {listening ? "Listening..." : "Speak"}
            </button>
          </div>

          <div className="space-y-2.5">
            {dishes.map((dish, idx) => (
              <div key={idx} className="space-y-1">
                {dishes.length > 1 && (
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[11px] font-semibold text-stone-500 dark:text-stone-400">
                      Dish {idx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setDishes((prev) => prev.filter((_, i) => i !== idx));
                        setActiveDishIndex((prev) => {
                          if (prev === idx) return Math.max(0, idx - 1);
                          return prev > idx ? prev - 1 : prev;
                        });
                      }}
                      aria-label={`Remove dish ${idx + 1}`}
                      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/15"
                    >
                      <X className="h-3 w-3" />
                      Remove
                    </button>
                  </div>
                )}
                <textarea
                  id={`meal-dish-${idx}`}
                  rows={idx === 0 ? 3 : 2}
                  autoFocus={idx === 0 && open}
                  value={dish}
                  onFocus={() => setActiveDishIndex(idx)}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setDishes((prev) => prev.map((curr, i) => (i === idx ? nextVal : curr)));
                  }}
                  placeholder={
                    idx === 0
                      ? 'Dish 1 — e.g., "Chicken yellow curry with rice" (or paste a receipt)'
                      : 'Next dish — e.g., "Mango sticky rice", side, or drink'
                  }
                  className="w-full resize-none rounded-2xl border border-stone-200 bg-[#FAF8F5] px-4 py-3 text-sm leading-relaxed text-stone-900 placeholder:text-stone-400 focus:border-teal-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/15 dark:border-stone-700 dark:bg-stone-950 dark:text-stone-100 dark:placeholder:text-stone-500 dark:focus:bg-stone-900"
                />
              </div>
            ))}
          </div>

          {dishes.length < MAX_DISHES_PER_ENTRY && (
            <button
              type="button"
              onClick={() => {
                const nextIndex = dishes.length;
                setDishes((prev) => [...prev, ""]);
                setActiveDishIndex(nextIndex);
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-teal-600/50 bg-teal-50/50 px-3.5 py-1.5 text-xs font-semibold text-teal-800 transition-colors hover:border-teal-600 hover:bg-teal-50 dark:border-teal-500/40 dark:bg-teal-500/10 dark:text-teal-300 dark:hover:bg-teal-500/20"
            >
              <Plus className="h-3.5 w-3.5" />
              Add another dish
            </button>
          )}
        </div>

        {/* Optional Attachment Pills (tucked away cleanly until needed) */}
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-stone-200 bg-white px-3.5 py-1.5 text-xs font-medium text-stone-700 transition-colors hover:border-teal-600/40 hover:bg-teal-50/50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200 dark:hover:bg-stone-800">
              <Camera className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
              {photoFiles.length > 0
                ? `Add photo (${photoFiles.length}/${MAX_PHOTOS_PER_ENTRY})`
                : "Photo"}
              <input
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={handlePhotoChange}
              />
            </label>

            <button
              type="button"
              onClick={() => setShowBarcode((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                showBarcode || barcodeInput
                  ? "border-teal-600/40 bg-teal-50 text-teal-800 dark:border-teal-500/40 dark:bg-teal-500/15 dark:text-teal-200"
                  : "border-stone-200 bg-white text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
              }`}
            >
              <Barcode className="h-3.5 w-3.5" />
              Barcode
            </button>
          </div>

          {showBarcode && (
            <input
              type="text"
              value={barcodeInput}
              onChange={(e) => setBarcodeInput(e.target.value)}
              placeholder="Enter barcode number(s), separated by commas"
              className="w-full rounded-xl border border-stone-200 bg-[#FAF8F5] px-3.5 py-2 text-sm text-stone-900 placeholder:text-stone-400 focus:border-teal-600 focus:outline-none dark:border-stone-700 dark:bg-stone-950 dark:text-stone-100"
            />
          )}

          {photoFiles.length > 0 && (
            <div className="flex max-w-full flex-wrap gap-2.5 pt-1">
              {photoFiles.map((file, idx) => {
                const previewUrl = photoPreviewUrls[idx];
                return (
                  <div key={`${file.name}-${idx}`} className="relative h-16 w-16 shrink-0">
                    {previewUrl ? (
                      <button
                        type="button"
                        onClick={() => setLightboxIndex(idx)}
                        aria-label={`Preview photo ${idx + 1} of ${photoFiles.length}: ${file.name}`}
                        className="group relative h-full w-full cursor-zoom-in overflow-hidden rounded-xl border border-stone-200 focus:outline-none focus:ring-2 focus:ring-teal-600/60 dark:border-stone-700"
                      >
                        <img
                          src={previewUrl}
                          alt={file.name}
                          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                        />
                        <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-stone-950/0 transition-colors group-hover:bg-stone-950/30">
                          <Maximize2 className="h-4 w-4 text-white opacity-0 drop-shadow transition-opacity group-hover:opacity-100" />
                        </span>
                      </button>
                    ) : (
                      <div className="flex h-full w-full items-center justify-center rounded-xl border border-stone-200 bg-[#FAF8F5] text-[10px] text-stone-500 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-400">
                        Photo {idx + 1}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setPhotoFiles((prev) => prev.filter((_, i) => i !== idx));
                        setLightboxIndex((prev) => {
                          if (prev === null) return null;
                          if (photoFiles.length <= 1) return null;
                          if (prev === idx) return Math.max(0, idx - 1);
                          return prev > idx ? prev - 1 : prev;
                        });
                      }}
                      aria-label={`Remove photo ${idx + 1}`}
                      className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-white bg-stone-900 text-white shadow-sm transition-colors hover:bg-rose-600 dark:border-stone-900"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Immediate Analysis Toggle (Admin Only, Local Worker Mode) */}
        {isCloudMode ? (
          <p className="rounded-2xl border border-teal-200/80 bg-teal-50/50 px-4 py-2.5 text-[11px] text-teal-900 dark:border-teal-500/30 dark:bg-teal-950/20 dark:text-teal-200">
            Meals are analyzed automatically in the cloud via Gemini.
          </p>
        ) : canForceProcess ? (
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-stone-200/80 bg-[#FAF8F5] px-4 py-3 dark:border-stone-800 dark:bg-stone-900/70">
            <div className="flex items-start gap-2.5">
              <Zap className="mt-0.5 h-4 w-4 text-teal-700 dark:text-teal-400" />
              <div>
                <div className="text-xs font-semibold text-stone-800 dark:text-stone-100">
                  Analyze right away
                </div>
                <div className="text-[11px] text-stone-500 dark:text-stone-400">
                  Otherwise your PC calculates nutrition next time it&apos;s idle.
                </div>
              </div>
            </div>
            <input
              type="checkbox"
              checked={analyzeNow}
              onChange={(e) => setAnalyzeNow(e.target.checked)}
              className="h-4 w-4 accent-teal-700"
            />
          </label>
        ) : (
          <p className="rounded-2xl border border-stone-200/80 bg-[#FAF8F5] px-4 py-2.5 text-[11px] text-stone-500 dark:border-stone-800 dark:bg-stone-900/70 dark:text-stone-400">
            Your meal will be analyzed automatically next time the PC is idle.
          </p>
        )}

        {error && (
          <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
            {error}
          </p>
        )}
      </form>
      </SlideOverDrawer>

      {lightboxIndex !== null && photoPreviewUrls.length > 0 && (
        <PhotoLightbox
          photos={photoPreviewUrls}
          index={lightboxIndex}
          title={photoFiles[lightboxIndex]?.name || "Draft meal photo"}
          onChangeIndex={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}
    </>
  );
}
