import {
  buildCalendarMonthGrid,
  buildDecadeYearGrid,
  collectMonthsWithData,
  collectYearsWithData,
  formatMonthHeading,
  formatShortDay,
  formatShortMonth,
  getMonthKey,
  makeMonthKey,
  shiftMonthKey,
} from "@dishsense/shared";
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

interface DayPickerPopoverProps {
  selectedDay: string;
  todayKey: string;
  daysWithData: ReadonlySet<string>;
  onSelectDay: (dayKey: string) => void;
}

type PickerViewMode = "days" | "months" | "years";

const WEEKDAY_HEADERS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTH_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

export function DayPickerPopover({
  selectedDay,
  todayKey,
  daysWithData,
  onSelectDay,
}: DayPickerPopoverProps) {
  const [open, setOpen] = useState(false);
  const [viewMode, setViewMode] = useState<PickerViewMode>("days");
  const [visibleMonth, setVisibleMonth] = useState(() => getMonthKey(selectedDay));
  const [decadeAnchorYear, setDecadeAnchorYear] = useState(() =>
    Number(selectedDay.slice(0, 4)),
  );
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
        setViewMode("days");
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        setViewMode("days");
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const visibleYear = Number(visibleMonth.slice(0, 4));
  const visibleMonthNum = Number(visibleMonth.slice(5, 7));
  const selectedMonthKey = getMonthKey(selectedDay);
  const selectedYear = Number(selectedDay.slice(0, 4));
  const todayMonthKey = getMonthKey(todayKey);
  const todayYear = Number(todayKey.slice(0, 4));

  const cells = useMemo(() => buildCalendarMonthGrid(visibleMonth), [visibleMonth]);
  const decadeGrid = useMemo(() => buildDecadeYearGrid(decadeAnchorYear), [decadeAnchorYear]);
  const monthsWithData = useMemo(() => collectMonthsWithData(daysWithData), [daysWithData]);
  const yearsWithData = useMemo(() => collectYearsWithData(daysWithData), [daysWithData]);

  const closePopover = () => {
    setOpen(false);
    setViewMode("days");
  };

  const handleToggle = () => {
    if (!open) {
      setVisibleMonth(getMonthKey(selectedDay));
      setDecadeAnchorYear(Number(selectedDay.slice(0, 4)));
      setViewMode("days");
      setOpen(true);
    } else {
      closePopover();
    }
  };

  const handlePick = (dayKey: string) => {
    onSelectDay(dayKey);
    closePopover();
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
            onClick={closePopover}
            className="fixed inset-0 z-40 bg-stone-950/25 sm:hidden"
          />
          <div
            role="dialog"
            aria-label="Calendar date picker"
            className="fixed inset-x-3.5 top-24 z-50 mx-auto max-w-xs rounded-2xl border border-stone-200 bg-white p-3.5 shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-80 sm:max-w-none dark:border-stone-700 dark:bg-[#1E1B18]"
          >
            {/* Header Controls */}
            {viewMode === "days" && (
              <div className="mb-3 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setVisibleMonth((m) => shiftMonthKey(m, -1))}
                  aria-label="Previous month"
                  className="rounded-lg p-1.5 text-stone-600 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("months")}
                  aria-label="Choose month and year"
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-sm font-semibold text-stone-900 transition-colors hover:bg-stone-100 dark:text-stone-50 dark:hover:bg-stone-800"
                >
                  <span>{formatMonthHeading(visibleMonth)}</span>
                  <ChevronDown className="h-3.5 w-3.5 text-stone-500 dark:text-stone-400" />
                </button>
                <button
                  type="button"
                  onClick={() => setVisibleMonth((m) => shiftMonthKey(m, 1))}
                  aria-label="Next month"
                  className="rounded-lg p-1.5 text-stone-600 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}

            {viewMode === "months" && (
              <div className="mb-3 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setVisibleMonth((m) => shiftMonthKey(m, -12))}
                  aria-label="Previous year"
                  className="rounded-lg p-1.5 text-stone-600 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDecadeAnchorYear(visibleYear);
                    setViewMode("years");
                  }}
                  aria-label="Choose year"
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-sm font-semibold tabular-nums text-stone-900 transition-colors hover:bg-stone-100 dark:text-stone-50 dark:hover:bg-stone-800"
                >
                  <span>{visibleYear}</span>
                  <ChevronDown className="h-3.5 w-3.5 text-stone-500 dark:text-stone-400" />
                </button>
                <button
                  type="button"
                  onClick={() => setVisibleMonth((m) => shiftMonthKey(m, 12))}
                  aria-label="Next year"
                  className="rounded-lg p-1.5 text-stone-600 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}

            {viewMode === "years" && (
              <div className="mb-3 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setDecadeAnchorYear((y) => y - 10)}
                  aria-label="Previous decade"
                  className="rounded-lg p-1.5 text-stone-600 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("months")}
                  aria-label="Back to months"
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-sm font-semibold tabular-nums text-stone-900 transition-colors hover:bg-stone-100 dark:text-stone-50 dark:hover:bg-stone-800"
                >
                  <span>
                    {decadeGrid.decadeStart} – {decadeGrid.decadeEnd}
                  </span>
                  <ChevronUp className="h-3.5 w-3.5 text-stone-500 dark:text-stone-400" />
                </button>
                <button
                  type="button"
                  onClick={() => setDecadeAnchorYear((y) => y + 10)}
                  aria-label="Next decade"
                  className="rounded-lg p-1.5 text-stone-600 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Day Grid View */}
            {viewMode === "days" && (
              <>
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
              </>
            )}

            {/* Month Grid View */}
            {viewMode === "months" && (
              <div className="grid grid-cols-3 gap-1.5">
                {MONTH_NUMBERS.map((monthNum) => {
                  const monthKey = makeMonthKey(visibleYear, monthNum);
                  const isSelected = monthKey === selectedMonthKey;
                  const isTodayMonth = monthKey === todayMonthKey;
                  const hasData = monthsWithData.has(monthKey);
                  const label = formatShortMonth(monthNum);

                  const cellClasses = isSelected
                    ? "bg-teal-700 font-semibold text-white shadow-xs dark:bg-teal-600"
                    : isTodayMonth
                      ? "font-semibold text-teal-800 ring-1 ring-teal-600/60 hover:bg-teal-50 dark:text-teal-300 dark:ring-teal-400/60 dark:hover:bg-teal-500/15"
                      : "text-stone-800 hover:bg-stone-100 dark:text-stone-100 dark:hover:bg-stone-800";

                  const dotClasses = hasData
                    ? isSelected
                      ? "bg-white"
                      : "bg-teal-600 dark:bg-teal-400"
                    : "bg-transparent";

                  return (
                    <button
                      key={monthKey}
                      type="button"
                      onClick={() => {
                        setVisibleMonth(monthKey);
                        setViewMode("days");
                      }}
                      aria-label={`${label} ${visibleYear}${hasData ? " (has logged data)" : ""}`}
                      aria-pressed={isSelected}
                      className={`flex h-12 flex-col items-center justify-center gap-1 rounded-xl text-xs transition-colors ${cellClasses}`}
                    >
                      <span className="leading-none">{label}</span>
                      <span className={`h-1.5 w-1.5 rounded-full ${dotClasses}`} />
                    </button>
                  );
                })}
              </div>
            )}

            {/* Year Grid View */}
            {viewMode === "years" && (
              <div className="grid grid-cols-3 gap-1.5">
                {decadeGrid.years.map((cell) => {
                  const isSelected = cell.year === selectedYear;
                  const isTodayYear = cell.year === todayYear;
                  const hasData = yearsWithData.has(cell.year);

                  const cellClasses = isSelected
                    ? "bg-teal-700 font-semibold text-white shadow-xs dark:bg-teal-600"
                    : isTodayYear
                      ? "font-semibold text-teal-800 ring-1 ring-teal-600/60 hover:bg-teal-50 dark:text-teal-300 dark:ring-teal-400/60 dark:hover:bg-teal-500/15"
                      : cell.inDecade
                        ? "text-stone-800 hover:bg-stone-100 dark:text-stone-100 dark:hover:bg-stone-800"
                        : "text-stone-400 hover:bg-stone-100/70 dark:text-stone-600 dark:hover:bg-stone-800/60";

                  const dotClasses = hasData
                    ? isSelected
                      ? "bg-white"
                      : cell.inDecade
                        ? "bg-teal-600 dark:bg-teal-400"
                        : "bg-teal-600/40 dark:bg-teal-400/40"
                    : "bg-transparent";

                  return (
                    <button
                      key={cell.year}
                      type="button"
                      onClick={() => {
                        setVisibleMonth(makeMonthKey(cell.year, visibleMonthNum));
                        setViewMode("months");
                      }}
                      aria-label={`${cell.year}${hasData ? " (has logged data)" : ""}`}
                      aria-pressed={isSelected}
                      className={`flex h-12 flex-col items-center justify-center gap-1 rounded-xl text-xs transition-colors ${cellClasses}`}
                    >
                      <span className="leading-none tabular-nums">{cell.year}</span>
                      <span className={`h-1.5 w-1.5 rounded-full ${dotClasses}`} />
                    </button>
                  );
                })}
              </div>
            )}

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
