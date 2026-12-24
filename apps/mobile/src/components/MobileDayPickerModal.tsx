import {
  buildCalendarMonthGrid,
  buildDecadeYearGrid,
  collectMonthsWithData,
  collectYearsWithData,
  formatMonthHeading,
  formatShortMonth,
  getMonthKey,
  makeMonthKey,
  shiftMonthKey,
} from "@dishsense/shared";
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useMemo, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useMobileTheme } from "../lib/mobileThemeContext";

interface MobileDayPickerModalProps {
  visible: boolean;
  selectedDay: string;
  todayKey: string;
  daysWithData: ReadonlySet<string>;
  onSelectDay: (dayKey: string) => void;
  onClose: () => void;
}

type PickerViewMode = "days" | "months" | "years";

const WEEKDAY_HEADERS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTH_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

export function MobileDayPickerModal({
  visible,
  selectedDay,
  todayKey,
  daysWithData,
  onSelectDay,
  onClose,
}: MobileDayPickerModalProps) {
  const { colors } = useMobileTheme();
  const [viewMode, setViewMode] = useState<PickerViewMode>("days");
  const [visibleMonth, setVisibleMonth] = useState(() => getMonthKey(selectedDay));
  const [decadeAnchorYear, setDecadeAnchorYear] = useState(() =>
    Number(selectedDay.slice(0, 4)),
  );

  useEffect(() => {
    if (visible) {
      setVisibleMonth(getMonthKey(selectedDay));
      setDecadeAnchorYear(Number(selectedDay.slice(0, 4)));
      setViewMode("days");
    }
  }, [visible, selectedDay]);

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

  const handlePrev = () => {
    if (viewMode === "days") {
      setVisibleMonth((m) => shiftMonthKey(m, -1));
    } else if (viewMode === "months") {
      setVisibleMonth((m) => shiftMonthKey(m, -12));
    } else {
      setDecadeAnchorYear((y) => y - 10);
    }
  };

  const handleNext = () => {
    if (viewMode === "days") {
      setVisibleMonth((m) => shiftMonthKey(m, 1));
    } else if (viewMode === "months") {
      setVisibleMonth((m) => shiftMonthKey(m, 12));
    } else {
      setDecadeAnchorYear((y) => y + 10);
    }
  };

  const handleHeaderPress = () => {
    if (viewMode === "days") {
      setViewMode("months");
    } else if (viewMode === "months") {
      setDecadeAnchorYear(visibleYear);
      setViewMode("years");
    } else {
      setViewMode("months");
    }
  };

  const headerTitle =
    viewMode === "days"
      ? formatMonthHeading(visibleMonth)
      : viewMode === "months"
        ? `${visibleYear}`
        : `${decadeGrid.decadeStart} – ${decadeGrid.decadeEnd}`;

  const headerAccessibilityLabel =
    viewMode === "days"
      ? "Choose month and year"
      : viewMode === "months"
        ? "Choose year"
        : "Back to months";

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
          onPress={() => {}}
        >
          {/* Header */}
          <View style={styles.headerRow}>
            <Pressable
              accessibilityLabel={
                viewMode === "days"
                  ? "Previous month"
                  : viewMode === "months"
                    ? "Previous year"
                    : "Previous decade"
              }
              style={[styles.iconBtn, { backgroundColor: colors.surfaceMuted }]}
              onPress={handlePrev}
            >
              <Ionicons name="chevron-back" size={18} color={colors.textPrimary} />
            </Pressable>
            <Pressable
              accessibilityLabel={headerAccessibilityLabel}
              style={[styles.headerTitleBtn, { backgroundColor: colors.surfaceMuted }]}
              onPress={handleHeaderPress}
            >
              <Text style={[styles.monthTitle, { color: colors.textPrimary }]}>
                {headerTitle}
              </Text>
              <Ionicons
                name={viewMode === "years" ? "chevron-up" : "chevron-down"}
                size={14}
                color={colors.textSecondary}
              />
            </Pressable>
            <View style={styles.headerRight}>
              <Pressable
                accessibilityLabel={
                  viewMode === "days"
                    ? "Next month"
                    : viewMode === "months"
                      ? "Next year"
                      : "Next decade"
                }
                style={[styles.iconBtn, { backgroundColor: colors.surfaceMuted }]}
                onPress={handleNext}
              >
                <Ionicons name="chevron-forward" size={18} color={colors.textPrimary} />
              </Pressable>
              <Pressable
                accessibilityLabel="Close calendar"
                style={[styles.iconBtn, { backgroundColor: colors.surfaceMuted }]}
                onPress={onClose}
              >
                <Ionicons name="close" size={18} color={colors.textSecondary} />
              </Pressable>
            </View>
          </View>

          {/* Day Grid View */}
          {viewMode === "days" && (
            <>
              <View style={styles.weekRow}>
                {WEEKDAY_HEADERS.map((day) => (
                  <Text
                    key={day}
                    style={[styles.weekLabel, { color: colors.textMuted }]}
                  >
                    {day}
                  </Text>
                ))}
              </View>

              <View style={styles.grid}>
                {cells.map((cell) => {
                  const isSelected = cell.dayKey === selectedDay;
                  const isToday = cell.dayKey === todayKey;
                  const hasData = daysWithData.has(cell.dayKey);

                  return (
                    <Pressable
                      key={cell.dayKey}
                      accessibilityLabel={`${cell.dayKey}${hasData ? " (has logged data)" : ""}`}
                      style={[
                        styles.cell,
                        isSelected
                          ? { backgroundColor: colors.teal }
                          : isToday
                            ? {
                                borderWidth: 1,
                                borderColor: colors.teal,
                                backgroundColor: colors.tealSoft,
                              }
                            : undefined,
                      ]}
                      onPress={() => onSelectDay(cell.dayKey)}
                    >
                      <Text
                        style={[
                          styles.dayText,
                          {
                            color: isSelected
                              ? "#FFFFFF"
                              : isToday
                                ? colors.tealText
                                : cell.inMonth
                                  ? colors.textPrimary
                                  : colors.textMuted,
                            fontWeight: isSelected || isToday ? "700" : "500",
                            opacity: !isSelected && !cell.inMonth ? 0.45 : 1,
                          },
                        ]}
                      >
                        {cell.dayOfMonth}
                      </Text>
                      <View
                        style={[
                          styles.dot,
                          hasData
                            ? {
                                backgroundColor: isSelected ? "#FFFFFF" : colors.teal,
                                opacity: !isSelected && !cell.inMonth ? 0.45 : 1,
                              }
                            : styles.dotHidden,
                        ]}
                      />
                    </Pressable>
                  );
                })}
              </View>
            </>
          )}

          {/* Month Grid View */}
          {viewMode === "months" && (
            <View style={styles.grid}>
              {MONTH_NUMBERS.map((monthNum) => {
                const monthKey = makeMonthKey(visibleYear, monthNum);
                const isSelected = monthKey === selectedMonthKey;
                const isTodayMonth = monthKey === todayMonthKey;
                const hasData = monthsWithData.has(monthKey);
                const label = formatShortMonth(monthNum);

                return (
                  <View key={monthKey} style={styles.thirdCellWrap}>
                    <Pressable
                      accessibilityLabel={`${label} ${visibleYear}${hasData ? " (has logged data)" : ""}`}
                      style={[
                        styles.thirdCell,
                        isSelected
                          ? { backgroundColor: colors.teal }
                          : isTodayMonth
                            ? {
                                borderWidth: 1,
                                borderColor: colors.teal,
                                backgroundColor: colors.tealSoft,
                              }
                            : undefined,
                      ]}
                      onPress={() => {
                        setVisibleMonth(monthKey);
                        setViewMode("days");
                      }}
                    >
                      <Text
                        style={[
                          styles.dayText,
                          {
                            color: isSelected
                              ? "#FFFFFF"
                              : isTodayMonth
                                ? colors.tealText
                                : colors.textPrimary,
                            fontWeight: isSelected || isTodayMonth ? "700" : "500",
                          },
                        ]}
                      >
                        {label}
                      </Text>
                      <View
                        style={[
                          styles.dot,
                          hasData
                            ? { backgroundColor: isSelected ? "#FFFFFF" : colors.teal }
                            : styles.dotHidden,
                        ]}
                      />
                    </Pressable>
                  </View>
                );
              })}
            </View>
          )}

          {/* Year Grid View */}
          {viewMode === "years" && (
            <View style={styles.grid}>
              {decadeGrid.years.map((cell) => {
                const isSelected = cell.year === selectedYear;
                const isTodayYear = cell.year === todayYear;
                const hasData = yearsWithData.has(cell.year);

                return (
                  <View key={cell.year} style={styles.thirdCellWrap}>
                    <Pressable
                      accessibilityLabel={`${cell.year}${hasData ? " (has logged data)" : ""}`}
                      style={[
                        styles.thirdCell,
                        isSelected
                          ? { backgroundColor: colors.teal }
                          : isTodayYear
                            ? {
                                borderWidth: 1,
                                borderColor: colors.teal,
                                backgroundColor: colors.tealSoft,
                              }
                            : undefined,
                      ]}
                      onPress={() => {
                        setVisibleMonth(makeMonthKey(cell.year, visibleMonthNum));
                        setViewMode("months");
                      }}
                    >
                      <Text
                        style={[
                          styles.dayText,
                          {
                            color: isSelected
                              ? "#FFFFFF"
                              : isTodayYear
                                ? colors.tealText
                                : cell.inDecade
                                  ? colors.textPrimary
                                  : colors.textMuted,
                            fontWeight: isSelected || isTodayYear ? "700" : "500",
                            opacity: !isSelected && !cell.inDecade ? 0.45 : 1,
                          },
                        ]}
                      >
                        {cell.year}
                      </Text>
                      <View
                        style={[
                          styles.dot,
                          hasData
                            ? {
                                backgroundColor: isSelected ? "#FFFFFF" : colors.teal,
                                opacity: !isSelected && !cell.inDecade ? 0.45 : 1,
                              }
                            : styles.dotHidden,
                        ]}
                      />
                    </Pressable>
                  </View>
                );
              })}
            </View>
          )}

          {/* Footer Legend + Today Shortcut */}
          <View style={[styles.footer, { borderTopColor: colors.border }]}>
            <View style={styles.legend}>
              <View style={[styles.dot, { backgroundColor: colors.teal }]} />
              <Text style={[styles.legendText, { color: colors.textMuted }]}>
                Logged data
              </Text>
            </View>
            <Pressable
              onPress={() => {
                setViewMode("days");
                onSelectDay(todayKey);
              }}
            >
              <Text style={[styles.todayBtn, { color: colors.tealText }]}>Today</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(20, 18, 16, 0.45)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  card: {
    width: "100%",
    maxWidth: 360,
    borderRadius: 24,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  headerTitleBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    borderRadius: 10,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  headerRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  monthTitle: {
    fontSize: 15,
    fontWeight: "700",
  },
  weekRow: {
    flexDirection: "row",
  },
  weekLabel: {
    width: "14.285%",
    textAlign: "center",
    fontSize: 10,
    fontWeight: "700",
    textTransform: "uppercase",
    paddingVertical: 4,
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
  },
  cell: {
    width: "14.285%",
    height: 42,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
  thirdCellWrap: {
    width: "33.333%",
    padding: 3,
  },
  thirdCell: {
    height: 48,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  dayText: {
    fontSize: 13,
    lineHeight: 16,
  },
  dot: {
    width: 5,
    height: 5,
    borderRadius: 999,
  },
  dotHidden: {
    backgroundColor: "transparent",
  },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderTopWidth: 1,
    paddingTop: 10,
  },
  legend: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  legendText: {
    fontSize: 12,
    fontWeight: "500",
  },
  todayBtn: {
    fontSize: 13,
    fontWeight: "700",
  },
});
