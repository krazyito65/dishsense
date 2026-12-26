import {
  flOzToMl,
  formatLocalTime,
  formatShortDay,
  formatWaterValue,
  mlToFlOz,
  resolveLoggedAtUtcForDay,
  shiftDayKey,
  type UnitPrefs,
  type WaterLog,
} from "@dishsense/shared";
import { Check, Droplets, Edit3, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import { addWaterLog, deleteWaterLog, updateWaterLog } from "../lib/dataClient.js";
import { SlideOverDrawer } from "./SlideOverDrawer.js";

interface LogWaterDrawerProps {
  open: boolean;
  onClose: () => void;
  totalWaterMl: number;
  goalWaterMl: number;
  quickAmountsOz: number[];
  unitPrefs: UnitPrefs;
  todayWaterLogs: WaterLog[];
  selectedDay: string;
  todayKey: string;
  viewerTimeZone: string;
  onSaved: () => Promise<void>;
}

function ozLabel(oz: number): string {
  if (oz === 8) return "Glass";
  if (oz === 16) return "Bottle";
  if (oz === 24) return "Tumbler";
  return "Quick add";
}

export function LogWaterDrawer({
  open,
  onClose,
  totalWaterMl,
  goalWaterMl,
  quickAmountsOz,
  unitPrefs,
  todayWaterLogs,
  selectedDay,
  todayKey,
  viewerTimeZone,
  onSaved,
}: LogWaterDrawerProps) {
  const [customValue, setCustomValue] = useState(unitPrefs.waterUnit === "ml" ? "250" : "12");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editAmount, setEditAmount] = useState("");
  const [editNote, setEditNote] = useState("");

  const isToday = selectedDay === todayKey;
  const dayLabel = isToday
    ? "Today"
    : selectedDay === shiftDayKey(todayKey, -1)
      ? "Yesterday"
      : formatShortDay(selectedDay);

  const pct = goalWaterMl > 0 ? Math.min(100, Math.round((totalWaterMl / goalWaterMl) * 100)) : 0;

  const logAmount = async (amountMl: number, logNote?: string) => {
    setBusy(true);
    try {
      const loggedAtUtc = resolveLoggedAtUtcForDay(selectedDay, viewerTimeZone);
      await addWaterLog(amountMl, logNote, loggedAtUtc);
      setNote("");
      await onSaved();
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (log: WaterLog) => {
    setEditingId(log.id);
    setEditAmount(
      unitPrefs.waterUnit === "ml"
        ? String(Math.round(log.amountMl))
        : String(Math.round(mlToFlOz(log.amountMl) * 10) / 10),
    );
    setEditNote(log.note ?? "");
  };

  const saveEdit = async (waterLogId: string) => {
    const raw = Math.max(1, Number(editAmount) || 1);
    const ml = unitPrefs.waterUnit === "ml" ? raw : flOzToMl(raw);
    setBusy(true);
    try {
      await updateWaterLog(waterLogId, ml, editNote.trim() || undefined);
      setEditingId(null);
      await onSaved();
    } finally {
      setBusy(false);
    }
  };

  const removeLog = async (waterLogId: string) => {
    setBusy(true);
    try {
      await deleteWaterLog(waterLogId);
      if (editingId === waterLogId) setEditingId(null);
      await onSaved();
    } finally {
      setBusy(false);
    }
  };

  return (
    <SlideOverDrawer
      open={open}
      onClose={onClose}
      title="Log Water"
      subtitle={
        isToday
          ? "Tap a quick size or enter a custom amount."
          : `Logging water for ${dayLabel}. Tap a quick size or enter a custom amount.`
      }
    >
      <div className="space-y-6">
        {/* Hydration Progress Card */}
        <div className="rounded-2xl border border-sky-200/80 bg-sky-50/70 p-5 dark:border-sky-500/25 dark:bg-sky-950/25">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sky-800 dark:text-sky-300">
              <Droplets className="h-5 w-5" />
              <span className="text-sm font-semibold">
                {isToday ? "Today's Hydration" : `Hydration · ${dayLabel}`}
              </span>
            </div>
            <span className="text-xs font-semibold tabular-nums text-sky-700 dark:text-sky-300">
              {pct}%
            </span>
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums text-stone-900 dark:text-white">
            {formatWaterValue(totalWaterMl, unitPrefs.waterUnit)}
            {goalWaterMl > 0 && (
              <span className="ml-2 text-xs font-normal text-stone-500 dark:text-stone-400">
                of {formatWaterValue(goalWaterMl, unitPrefs.waterUnit)}
              </span>
            )}
          </div>
          <div className="mt-3 h-3 w-full overflow-hidden rounded-full bg-white/90 dark:bg-stone-900">
            <div
              className="h-full rounded-full bg-sky-500 transition-all duration-500 ease-out"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>

        {/* One-tap Preset Grid */}
        <div className="grid grid-cols-3 gap-2.5">
          {quickAmountsOz.map((oz) => (
            <button
              key={oz}
              type="button"
              disabled={busy}
              onClick={() => void logAmount(flOzToMl(oz), ozLabel(oz))}
              className="flex flex-col items-center rounded-2xl border border-stone-200 bg-white px-2 py-4 transition-all hover:border-sky-400 hover:bg-sky-50/60 active:scale-[0.98] disabled:opacity-50 dark:border-stone-700 dark:bg-stone-900 dark:hover:border-sky-500/60 dark:hover:bg-sky-500/10"
            >
              <span className="text-lg font-bold tabular-nums text-sky-700 dark:text-sky-300">
                +{unitPrefs.waterUnit === "ml" ? `${Math.round(flOzToMl(oz))}` : oz}
              </span>
              <span className="text-[11px] font-medium text-stone-600 dark:text-stone-300">
                {unitPrefs.waterUnit === "ml" ? "mL" : "fl oz"}
              </span>
              <span className="mt-1 text-[10px] text-stone-400">{ozLabel(oz)}</span>
            </button>
          ))}
        </div>

        {/* Custom Entry */}
        <div className="space-y-2.5 rounded-2xl border border-stone-200 bg-[#FAF8F5] p-4 dark:border-stone-800 dark:bg-stone-900/60">
          <div className="text-xs font-medium text-stone-600 dark:text-stone-300">Custom amount</div>
          <div className="flex gap-2">
            <input
              type="number"
              min="1"
              step="1"
              value={customValue}
              onChange={(e) => setCustomValue(e.target.value)}
              className="w-24 rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm tabular-nums text-stone-900 focus:border-sky-500 focus:outline-none dark:border-stone-700 dark:bg-stone-950 dark:text-white"
            />
            <span className="flex items-center text-xs font-medium text-stone-500 dark:text-stone-400">
              {unitPrefs.waterUnit === "ml" ? "mL" : "fl oz"}
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                const raw = Math.max(1, Number(customValue) || 8);
                const ml = unitPrefs.waterUnit === "ml" ? raw : flOzToMl(raw);
                void logAmount(ml, note.trim() || undefined);
              }}
              className="ml-auto inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Add
            </button>
          </div>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Optional note (e.g., Herbal tea, with lunch)"
            className="w-full rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs text-stone-800 placeholder:text-stone-400 dark:border-stone-700 dark:bg-stone-950 dark:text-stone-200"
          />
        </div>

        {/* Selected Day's Water History */}
        <div className="space-y-2">
          <div className="text-xs font-semibold text-stone-500 dark:text-stone-400">
            {isToday
              ? `Logged Today (${todayWaterLogs.length})`
              : `Logged ${dayLabel} (${todayWaterLogs.length})`}
          </div>
          {todayWaterLogs.length === 0 ? (
            <p className="text-xs text-stone-400">
              {isToday ? "Nothing logged yet today." : `Nothing logged for ${dayLabel}.`}
            </p>
          ) : (
            <div className="divide-y divide-stone-100 rounded-2xl border border-stone-200/80 bg-white dark:divide-stone-800 dark:border-stone-800 dark:bg-stone-900">
              {todayWaterLogs.map((log) => (
                <div key={log.id} className="px-3.5 py-2.5 text-xs">
                  {editingId === log.id ? (
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min="1"
                          step="any"
                          value={editAmount}
                          onChange={(e) => setEditAmount(e.target.value)}
                          aria-label="Edit water amount"
                          className="w-20 rounded-lg border border-stone-200 bg-[#FAF8F5] px-2.5 py-1 text-xs tabular-nums text-stone-900 focus:border-sky-500 focus:outline-none dark:border-stone-700 dark:bg-stone-950 dark:text-white"
                        />
                        <span className="text-[11px] text-stone-500">
                          {unitPrefs.waterUnit === "ml" ? "mL" : "fl oz"}
                        </span>
                        <div className="ml-auto flex items-center gap-1">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void saveEdit(log.id)}
                            aria-label="Save water log"
                            className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
                          >
                            <Check className="h-3 w-3" />
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            aria-label="Cancel water edit"
                            className="rounded-lg border border-stone-200 p-1 text-stone-500 hover:bg-stone-100 dark:border-stone-700 dark:hover:bg-stone-800"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                      <input
                        type="text"
                        value={editNote}
                        onChange={(e) => setEditNote(e.target.value)}
                        placeholder="Optional note"
                        className="w-full rounded-lg border border-stone-200 bg-[#FAF8F5] px-2.5 py-1 text-xs text-stone-800 placeholder:text-stone-400 dark:border-stone-700 dark:bg-stone-950 dark:text-stone-200"
                      />
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="font-semibold text-stone-800 dark:text-stone-100">
                          {formatWaterValue(log.amountMl, unitPrefs.waterUnit)}
                        </span>
                        <span className="ml-2 text-stone-400">
                          (
                          {unitPrefs.waterUnit === "fl_oz"
                            ? `${Math.round(log.amountMl)} mL`
                            : `${mlToFlOz(log.amountMl)} fl oz`}
                          )
                        </span>
                        {log.note && <span className="ml-2 text-stone-500">· {log.note}</span>}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <span className="mr-1 text-[11px] text-stone-400">
                          {formatLocalTime(log.loggedAtUtc, viewerTimeZone)}
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => startEdit(log)}
                          aria-label="Edit water log"
                          className="rounded-lg p-1 text-stone-400 hover:bg-stone-100 hover:text-sky-700 disabled:opacity-40 dark:hover:bg-stone-800 dark:hover:text-sky-300"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void removeLog(log.id)}
                          aria-label="Delete water log"
                          className="rounded-lg p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40 dark:hover:bg-rose-500/15 dark:hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </SlideOverDrawer>
  );
}
