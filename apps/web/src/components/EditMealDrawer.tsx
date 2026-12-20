import { computeNetCarbs, type FoodEntry, type FoodItem } from "@dishsense/shared";
import { useEffect, useState } from "react";
import { updateEntryManualTotals } from "../lib/dataClient.js";
import { SlideOverDrawer } from "./SlideOverDrawer.js";

interface EditMealDrawerProps {
  entry: FoodEntry | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function EditMealDrawer({ entry, onClose, onSaved }: EditMealDrawerProps) {
  const [items, setItems] = useState<FoodItem[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (entry) {
      setItems(entry.items.map((item) => ({ ...item, nutrients: { ...item.nutrients } })));
    }
  }, [entry]);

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

  return (
    <SlideOverDrawer
      open={Boolean(entry)}
      onClose={onClose}
      title="Edit Meal Details"
      subtitle="Fine-tune any dish name, portion, or nutrition value."
      footer={
        <div className="flex justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-stone-200 bg-white px-4 py-2.5 text-sm font-medium text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || !entry}
            onClick={async () => {
              if (!entry) return;
              setBusy(true);
              try {
                await updateEntryManualTotals(entry.id, items);
                await onSaved();
                onClose();
              } finally {
                setBusy(false);
              }
            }}
            className="rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 dark:bg-teal-600 dark:hover:bg-teal-500"
          >
            {busy ? "Saving..." : "Save Changes"}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {items.map((item, idx) => (
          <div
            key={item.id}
            className="space-y-3 rounded-2xl border border-stone-200 bg-[#FAF8F5] p-4 dark:border-stone-800 dark:bg-stone-900/70"
          >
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
                  { key: "protein_g", label: "Protein (g)" },
                  { key: "carbs_g", label: "Carbs (g)" },
                  { key: "sodium_mg", label: "Sodium (mg)" },
                  { key: "calories", label: "Calories" },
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
            </div>
          </div>
        ))}
      </div>
    </SlideOverDrawer>
  );
}
