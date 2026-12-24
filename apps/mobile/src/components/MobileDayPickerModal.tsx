import {
  buildCalendarMonthGrid,
  formatMonthHeading,
  getMonthKey,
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

const WEEKDAY_HEADERS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function MobileDayPickerModal({
  visible,
  selectedDay,
  todayKey,
  daysWithData,
  onSelectDay,
  onClose,
}: MobileDayPickerModalProps) {
  const { colors } = useMobileTheme();
  const [visibleMonth, setVisibleMonth] = useState(() => getMonthKey(selectedDay));

  useEffect(() => {
    if (visible) {
      setVisibleMonth(getMonthKey(selectedDay));
    }
  }, [visible, selectedDay]);

  const cells = useMemo(() => buildCalendarMonthGrid(visibleMonth), [visibleMonth]);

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
              accessibilityLabel="Previous month"
              style={[styles.iconBtn, { backgroundColor: colors.surfaceMuted }]}
              onPress={() => setVisibleMonth((m) => shiftMonthKey(m, -1))}
            >
              <Ionicons name="chevron-back" size={18} color={colors.textPrimary} />
            </Pressable>
            <Text style={[styles.monthTitle, { color: colors.textPrimary }]}>
              {formatMonthHeading(visibleMonth)}
            </Text>
            <View style={styles.headerRight}>
              <Pressable
                accessibilityLabel="Next month"
                style={[styles.iconBtn, { backgroundColor: colors.surfaceMuted }]}
                onPress={() => setVisibleMonth((m) => shiftMonthKey(m, 1))}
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

          {/* Weekday Headers */}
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

          {/* Day Grid */}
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

          {/* Footer Legend + Today Shortcut */}
          <View style={[styles.footer, { borderTopColor: colors.border }]}>
            <View style={styles.legend}>
              <View style={[styles.dot, { backgroundColor: colors.teal }]} />
              <Text style={[styles.legendText, { color: colors.textMuted }]}>
                Logged data
              </Text>
            </View>
            <Pressable onPress={() => onSelectDay(todayKey)}>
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
    flex: 1,
    textAlign: "center",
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
