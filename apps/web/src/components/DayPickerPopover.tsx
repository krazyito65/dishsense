import {
  buildCalendarMonthGrid,
  formatMonthHeading,
  formatShortDay,
  getMonthKey,
  shiftMonthKey,
} from "@dishsense/shared";
import { Calendar, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

interface DayPickerPopoverProps {
  selectedDay: string;
  todayKey: string;
  daysWithData: ReadonlySet<string>;
  onSelectDay: (dayKey: string) => void;
}

const WEEKDAY_HEADERS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function DayPickerPopover({
  selectedDay,
  todayKey,
  daysWithData,
  onSelectDay,
}: DayPickerPopoverProps) {
  const [open, setOpen] = useState(false);
  const [visibleMonth, setVisibleMonth] = useState(() => getMonthKey(selectedDay));
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const cells = useMemo(() => buildCalendarMonthGrid(visibleMonth), [visibleMonth]);

  const handleToggle = () => {
    if (!open) {
      setVisibleMonth(getMonthKey(selectedDay));
    }
    setOpen((prev) => !prev);
  };

  const handlePick = (dayKey: string) => {
    onSelectDay(dayKey);
    setOpen(false);
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={handleToggle}
        aria-label="Choose date"
        aria-expanded={open}
        aria-haspopup="dialog"
        className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-stone-700 transition-colors hover:bg-stone-100 dark:text-stone-200 dark:hover:bg-stone-800"
      >
        <Calendar className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
        <span className="tabular-nums">{formatShortDay(selectedDay)}</span>
      </button>

      {open && (
        <>
          <div
            aria-hidden="true"
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-40 bg-stone-950/25 sm:hidden"
          />
          <div
            role="dialog"
            aria-label="Calendar date picker"
            className="fixed inset-x-3.5 top-24 z-50 mx-auto max-w-xs rounded-2xl border border-stone-200 bg-white p-3.5 shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-80 sm:max-w-none dark:border-stone-700 dark:bg-[#1E1B18]"
          >
            {/* Month Header */}
            <div className="mb-3 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setVisibleMonth((m) => shiftMonthKey(m, -1))}
                aria-label="Previous month"
                className="rounded-lg p-1.5 text-stone-600 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="text-sm font-semibold text-stone-900 dark:text-stone-50">
                {formatMonthHeading(visibleMonth)}
              </span>
              <button
                type="button"
                onClick={() => setVisibleMonth((m) => shiftMonthKey(m, 1))}
                aria-label="Next month"
                className="rounded-lg p-1.5 text-stone-600 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            {/* Weekday Headers */}
            <div className="mb-1 grid grid-cols-7 text-center">
              {WEEKDAY_HEADERS.map((day) => (
                <span
                  key={day}
                  className="py-1 text-[10px] font-semibold uppercase tracking-wide text-stone-400 dark:text-stone-500"
                >
                  {day}
                </span>
              ))}
            </div>

            {/* Calendar Day Grid */}
            <div className="grid grid-cols-7 gap-0.5">
              {cells.map((cell) => {
                const isSelected = cell.dayKey === selectedDay;
                const isToday = cell.dayKey === todayKey;
                const hasData = daysWithData.has(cell.dayKey);

                const cellClasses = isSelected
                  ? "bg-teal-700 font-semibold text-white shadow-xs dark:bg-teal-600"
                  : isToday
                    ? "font-semibold text-teal-800 ring-1 ring-teal-600/60 hover:bg-teal-50 dark:text-teal-300 dark:ring-teal-400/60 dark:hover:bg-teal-500/15"
                    : cell.inMonth
                      ? "text-stone-800 hover:bg-stone-100 dark:text-stone-100 dark:hover:bg-stone-800"
                      : "text-stone-300 hover:bg-stone-100/70 dark:text-stone-600 dark:hover:bg-stone-800/60";

                const dotClasses = hasData
                  ? isSelected
                    ? "bg-white"
                    : cell.inMonth
                      ? "bg-teal-600 dark:bg-teal-400"
                      : "bg-teal-600/40 dark:bg-teal-400/40"
                  : "bg-transparent";

                return (
                  <button
                    key={cell.dayKey}
                    type="button"
                    onClick={() => handlePick(cell.dayKey)}
                    aria-label={`${cell.dayKey}${hasData ? " (has logged data)" : ""}`}
                    aria-pressed={isSelected}
                    className={`flex h-10 flex-col items-center justify-center gap-0.5 rounded-xl text-xs transition-colors ${cellClasses}`}
                  >
                    <span className="leading-none tabular-nums">{cell.dayOfMonth}</span>
                    <span className={`h-1.5 w-1.5 rounded-full ${dotClasses}`} />
                  </button>
                );
              })}
            </div>

            {/* Footer Legend + Today Shortcut */}
            <div className="mt-3 flex items-center justify-between border-t border-stone-100 pt-2.5 text-[11px] dark:border-stone-800">
              <span className="inline-flex items-center gap-1.5 text-stone-500 dark:text-stone-400">
                <span className="h-1.5 w-1.5 rounded-full bg-teal-600 dark:bg-teal-400" />
                Logged data
              </span>
              <button
                type="button"
                onClick={() => handlePick(todayKey)}
                className="font-semibold text-teal-700 hover:underline dark:text-teal-400"
              >
                Today
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
