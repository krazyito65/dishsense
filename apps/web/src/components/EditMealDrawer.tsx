import {
  computeNetCarbs,
  emptyNutrientProfile,
  formatMealHeadline,
  type FoodEntry,
  type FoodItem,
  type MealSlot,
} from "@dishsense/shared";
import { BookmarkPlus, Check, Maximize2, Plus, RotateCcw, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import {
  deleteMealEntry,
  requeueMealEntry,
  saveCustomFood,
  updateEntryManualTotals,
  updateQueuedMealEntry,
} from "../lib/dataClient.js";
import { PhotoLightbox } from "./PhotoLightbox.js";
import { SlideOverDrawer } from "./SlideOverDrawer.js";

interface EditMealDrawerProps {
  entry: FoodEntry | null;
  canForceProcess?: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

const SLOTS: readonly { id: MealSlot; label: string }[] = [
  { id: "breakfast", label: "Breakfast" },
  { id: "lunch", label: "Lunch" },
  { id: "dinner", label: "Dinner" },
  { id: "snack", label: "Snack" },
];

export function EditMealDrawer({
  entry,
  canForceProcess = false,
  onClose,
  onSaved,
}: EditMealDrawerProps) {
  const [mealSlot, setMealSlot] = useState<MealSlot>("lunch");
  const [mealText, setMealText] = useState("");
  const [restaurant, setRestaurant] = useState("");
  const [items, setItems] = useState<FoodItem[]>([]);
  const [savedFoodIds, setSavedFoodIds] = useState<Record<string, boolean>>({});
  const [savingFoodId, setSavingFoodId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (entry) {
      setMealSlot(entry.mealSlot);
      setMealText(entry.rawInput.text);
      setRestaurant(entry.rawInput.restaurant ?? "");
      setItems(entry.items.map((item) => ({ ...item, nutrients: { ...item.nutrients } })));
      setSavedFoodIds({});
      setSavingFoodId(null);
      setConfirmDelete(false);
      setLightboxIndex(null);
      setError(null);
    }
  }, [entry]);

  const hadInitialItems = Boolean(entry && entry.items.length > 0);
  const removedAllInitialItems = hadInitialItems && items.length === 0;

  const updateItem = (idx: number, patch: Partial<FoodItem>) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  };

  const updateNutrient = (idx: number, field: keyof FoodItem["nutrients"], raw: string) => {
    const val = Math.max(0, Number(raw) || 0);
    setItems((prev) =>
      prev.map((it, i) => {
        if (i !== idx) return it;
        const nextNutrients = { ...it.nutrients, [field]: val };
        if (field === "carbs_g" || field === "fiber_g") {
          nextNutrients.net_carbs_g = computeNetCarbs(
            nextNutrients.carbs_g,
            nextNutrients.fiber_g,
          );
        }
        return { ...it, nutrients: nextNutrients };
      }),
    );
  };

  const handleAddManualDish = () => {
    setItems((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        name: "",
        portionDescription: "1 serving",
        source: "manual",
        confidence: 1,
        nutrients: emptyNutrientProfile(),
      },
    ]);
  };

  const handleRemoveItem = (idx: number) => {
    setItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSaveToMyFoods = async (item: FoodItem) => {
    const cleanName = item.name.trim();
    if (!cleanName) {
      setError("Enter a dish name before saving to My Foods.");
      return;
    }
    setSavingFoodId(item.id);
    setError(null);
    try {
      await saveCustomFood({
        name: cleanName,
        brand: item.restaurant?.trim() || restaurant.trim() || undefined,
        servingDescription: item.portionDescription.trim() || "1 serving",
        nutrients: item.nutrients,
        note: "Saved from Edit Meal",
      });
      setSavedFoodIds((prev) => ({ ...prev, [item.id]: true }));
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save custom food.");
    } finally {
      setSavingFoodId(null);
    }
  };

  const handleSave = async () => {
    if (!entry || removedAllInitialItems) return;
    setBusy(true);
    setError(null);
    try {
      if (!hadInitialItems && items.length === 0) {
        await updateQueuedMealEntry(entry.id, {
          text: mealText,
          restaurant: restaurant.trim() || undefined,
          mealSlot,
        });
      } else {
        await updateEntryManualTotals(entry.id, items, {
          text: mealText,
          restaurant: restaurant.trim() || undefined,
          mealSlot,
        });
      }
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save changes.");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!entry) return;
    setBusy(true);
    setError(null);
    try {
      await deleteMealEntry(entry.id);
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete meal.");
    } finally {
      setBusy(false);
    }
  };

  const handleReanalyze = async (forceProcess: boolean) => {
    if (!entry) return;
    setBusy(true);
    setError(null);
    try {
      await requeueMealEntry(entry.id, {
        forceProcess,
        meta: {
          text: mealText,
          restaurant: restaurant.trim() || undefined,
          mealSlot,
        },
      });
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not re-queue meal.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SlideOverDrawer
        open={Boolean(entry)}
        onClose={onClose}
        closeOnEscape={lightboxIndex === null}
        title={hadInitialItems ? "Edit Meal Details" : "Edit Queued Meal"}
      subtitle={
        hadInitialItems
          ? "Update meal details, remove or add dishes, or delete the whole meal."
          : "Edit the meal description, restaurant, or slot before it's analyzed."
      }
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            {confirmDelete ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDelete()}
                  className="rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  Confirm delete
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmDelete(false)}
                  className="rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-medium text-stone-600 hover:bg-stone-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300"
                >
                  Keep
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={busy || !entry}
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-500/30 dark:bg-rose-950/30 dark:text-rose-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete meal
              </button>
            )}
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-stone-200 bg-white px-4 py-2.5 text-sm font-medium text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy || !entry || removedAllInitialItems}
              onClick={() => void handleSave()}
              className="rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 dark:bg-teal-600 dark:hover:bg-teal-500"
            >
              {busy ? "Saving..." : "Save Changes"}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Top Meal Details (Always Editable Before & After Processing) */}
        <div className="min-w-0 space-y-3 rounded-2xl border border-stone-200 bg-[#FAF8F5] p-4 dark:border-stone-800 dark:bg-stone-900/70">
          <div className="grid grid-cols-4 gap-1 rounded-xl bg-white p-1 dark:bg-stone-950">
            {SLOTS.map((slot) => (
              <button
                key={slot.id}
                type="button"
                onClick={() => setMealSlot(slot.id)}
                className={`min-w-0 rounded-lg px-1 py-1.5 text-xs font-medium transition-colors ${
                  mealSlot === slot.id
                    ? "bg-teal-700 text-white"
                    : "text-stone-500 hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-200"
                }`}
              >
                {slot.label}
              </button>
            ))}
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] font-medium text-stone-500">
              Meal description
            </label>
            <textarea
              rows={2}
              value={mealText}
              onChange={(e) => setMealText(e.target.value)}
              placeholder="e.g., Orange chicken and half super greens"
              className="w-full resize-none rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm text-stone-900 placeholder:text-stone-400 focus:border-teal-600 focus:outline-none dark:border-stone-700 dark:bg-stone-950 dark:text-stone-100"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] font-medium text-stone-500">
              Restaurant (optional)
            </label>
            <input
              value={restaurant}
              onChange={(e) => setRestaurant(e.target.value)}
              placeholder="e.g., Panda Express"
              className="w-full rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs text-stone-900 placeholder:text-stone-400 focus:border-teal-600 focus:outline-none dark:border-stone-700 dark:bg-stone-950 dark:text-stone-100"
            />
          </div>

          {entry?.photoUrls && entry.photoUrls.length > 0 && (
            <div className="space-y-1.5">
              <span className="block text-[11px] font-medium text-stone-500">
                Attached photos
              </span>
              <div className="flex max-w-full gap-2 overflow-x-auto pb-1">
                {entry.photoUrls.map((url, idx) => {
                  const headline = formatMealHeadline(entry);
                  const total = entry.photoUrls!.length;
                  return (
                    <button
                      key={`${entry.id}-edit-photo-${idx}`}
                      type="button"
                      onClick={() => setLightboxIndex(idx)}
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
            </div>
          )}

          {!hadInitialItems && items.length === 0 && (
            <p className="rounded-xl bg-teal-50 px-3 py-2 text-[11px] text-teal-800 dark:bg-teal-500/10 dark:text-teal-300">
              {entry?.status === "failed"
                ? "Previous analysis failed — saving will re-queue this meal for your PC."
                : "Waiting for PC analysis — your edits will be used when it runs."}
            </p>
          )}

          {entry && entry.status !== "queued" && entry.status !== "processing" && (
            <div className="flex flex-wrap items-center gap-2 border-t border-stone-200/80 pt-3 dark:border-stone-800">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleReanalyze(false)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:border-teal-500 hover:text-teal-700 disabled:opacity-50 dark:border-stone-700 dark:bg-stone-950 dark:text-stone-200"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Re-analyze (idle queue)
              </button>
              {canForceProcess && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleReanalyze(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 dark:bg-teal-600 dark:hover:bg-teal-500"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Re-analyze now
                </button>
              )}
            </div>
          )}
        </div>

        {/* Parsed Dishes (with Remove & Add Dish) */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-stone-600 dark:text-stone-300">
              {items.length > 0 ? `Dishes (${items.length})` : "Manual dishes (optional)"}
            </span>
            <button
              type="button"
              onClick={handleAddManualDish}
              className="inline-flex items-center gap-1 rounded-full border border-stone-200 bg-white px-3 py-1 text-xs font-medium text-stone-700 hover:border-teal-500 hover:text-teal-700 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
            >
              <Plus className="h-3 w-3" />
              Add dish
            </button>
          </div>

          {removedAllInitialItems && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-200">
              Remove the whole meal using <strong>Delete meal</strong>, or add a dish to save.
            </p>
          )}

          {items.map((item, idx) => (
            <div
              key={item.id}
              className="min-w-0 space-y-3 rounded-2xl border border-stone-200 bg-[#FAF8F5] p-4 dark:border-stone-800 dark:bg-stone-900/70"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-stone-500 dark:text-stone-400">
                  Dish {idx + 1}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={savingFoodId === item.id || savedFoodIds[item.id]}
                    onClick={() => void handleSaveToMyFoods(item)}
                    className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                      savedFoodIds[item.id]
                        ? "bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300"
                        : "text-teal-700 hover:bg-teal-50 dark:text-teal-300 dark:hover:bg-teal-500/15"
                    } disabled:opacity-75`}
                  >
                    {savedFoodIds[item.id] ? (
                      <>
                        <Check className="h-3 w-3" />
                        Saved
                      </>
                    ) : (
                      <>
                        <BookmarkPlus className="h-3 w-3" />
                        {savingFoodId === item.id ? "Saving..." : "Save to My Foods"}
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveItem(idx)}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/15"
                  >
                    <Trash2 className="h-3 w-3" />
                    Remove item
                  </button>
                </div>
              </div>
              <div className="space-y-2">
                <label className="block text-[11px] font-medium text-stone-500">Dish name</label>
                <input
                  value={item.name}
                  onChange={(e) => updateItem(idx, { name: e.target.value })}
                  className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm font-medium text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-stone-100"
                />
              </div>
              <div className="space-y-2">
                <label className="block text-[11px] font-medium text-stone-500">Portion</label>
                <input
                  value={item.portionDescription}
                  onChange={(e) => updateItem(idx, { portionDescription: e.target.value })}
                  className="w-full rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs text-stone-700 dark:border-stone-700 dark:bg-stone-950 dark:text-stone-200"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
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
                  <label key={key} className="space-y-1">
                    <span className="block text-[11px] font-medium text-stone-500">{label}</span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={item.nutrients[key]}
                      onChange={(e) => updateNutrient(idx, key, e.target.value)}
                      className="w-full rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-sm tabular-nums text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-stone-100"
                    />
                  </label>
                ))}
                <div className="flex items-end pb-1.5 text-xs text-stone-500 dark:text-stone-400">
                  Net Carbs:{" "}
                  <span className="ml-1 font-semibold tabular-nums text-stone-800 dark:text-stone-100">
                    {item.nutrients.net_carbs_g} g
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>

        {error && (
          <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
            {error}
          </p>
        )}
      </div>
      </SlideOverDrawer>

      {entry?.photoUrls && entry.photoUrls.length > 0 && lightboxIndex !== null && (
        <PhotoLightbox
          photos={entry.photoUrls}
          index={lightboxIndex}
          title={formatMealHeadline(entry)}
          onChangeIndex={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}
    </>
  );
}
