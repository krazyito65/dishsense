import {
  ALL_METRIC_KEYS,
  collectDaysWithData,
  evaluateGoalProgress,
  flOzToMl,
  formatLocalTime,
  formatMealHeadline,
  formatShortDay,
  formatSodiumValue,
  formatWaterValue,
  getLocalDayKey,
  getViewerTimeZone,
  METRIC_LABELS,
  resolveGoalsForDay,
  resolveLoggedAtUtcForDay,
  shiftDayKey,
  sodiumMgToSaltGrams,
  todayLocalDayKey,
  type FoodEntry,
  type MetricKey,
} from "@dishsense/shared";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { MobileDayPickerModal } from "../../src/components/MobileDayPickerModal";
import {
  deleteMobileMealEntry,
  deleteMobileWater,
  logMobileWater,
  requeueMobileMealEntry,
  triggerMobileProcessNow,
} from "../../src/lib/mobileClient";
import { useMobileSession } from "../../src/lib/mobileSessionContext";
import { useMobileTheme } from "../../src/lib/mobileThemeContext";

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

function friendlySyncLabel(state: string): string {
  switch (state) {
    case "idle_ready":
      return "PC ready";
    case "processing":
      return "Analyzing meal";
    case "paused_game_active":
      return "Paused while gaming";
    case "paused_user_active":
      return "Syncs when PC is idle";
    default:
      return "PC offline";
  }
}

export default function TodayScreen() {
  const router = useRouter();
  const { colors } = useMobileTheme();
  const { profile, isAdmin, entries, waterLogs, workerStatus, refresh } = useMobileSession();
  const tz = getViewerTimeZone();
  const todayKey = todayLocalDayKey(tz);

  const [selectedDay, setSelectedDay] = useState(todayKey);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [lastWater, setLastWater] = useState<{ id: string; oz: number; dayLabel: string } | null>(
    null,
  );

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  const handlePullRefresh = async () => {
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  };

  const dayEntries = useMemo(
    () => entries.filter((e) => getLocalDayKey(e.loggedAtUtc, tz) === selectedDay),
    [entries, tz, selectedDay],
  );

  const dayWaterLogs = useMemo(
    () => waterLogs.filter((w) => getLocalDayKey(w.loggedAtUtc, tz) === selectedDay),
    [waterLogs, tz, selectedDay],
  );

  const resolvedGoals = useMemo(
    () =>
      profile ? resolveGoalsForDay(selectedDay, profile.goals, profile.goalHistory) : {},
    [selectedDay, profile],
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
    () => collectDaysWithData(entries, waterLogs, tz),
    [entries, waterLogs, tz],
  );

  if (!profile) {
    return null;
  }

  const extraMetrics = ALL_METRIC_KEYS.filter(
    (m) => !profile.pinnedMetrics.includes(m) && m !== "water_ml",
  );

  const metricColor = (metric: MetricKey, status: string) => {
    if (status === "over_limit") return { bar: colors.rose, bg: colors.roseSoft, text: colors.roseText };
    if (metric === "water_ml") return { bar: colors.sky, bg: colors.skySoft, text: colors.skyText };
    if (metric === "sodium_mg") return { bar: colors.orange, bg: colors.orangeSoft, text: colors.orangeText };
    if (metric === "carbs_g" || metric === "net_carbs_g") {
      return { bar: colors.amber, bg: colors.amberSoft, text: colors.amberText };
    }
    return { bar: colors.teal, bg: colors.tealSoft, text: colors.tealText };
  };

  const statusPillInfo = (entry: FoodEntry) => {
    if (entry.status === "queued" && entry.forceProcess) {
      return { label: "Priority · Analyzing soon", bg: colors.tealSoft, text: colors.tealText };
    }
    if (entry.status === "queued") {
      return { label: "Saved · Analyzing on your PC", bg: colors.tealSoft, text: colors.tealText };
    }
    if (entry.status === "processing") {
      return { label: "Analyzing on your PC...", bg: colors.skySoft, text: colors.skyText };
    }
    if (entry.status === "needs_clarification") {
      return { label: "Needs a quick detail", bg: colors.amberSoft, text: colors.amberText };
    }
    if (entry.status === "failed") {
      return { label: "Analysis failed", bg: colors.roseSoft, text: colors.roseText };
    }
    return null;
  };

  const handleWater = async (oz: number) => {
    setBusy(true);
    try {
      const loggedAtUtc = resolveLoggedAtUtcForDay(selectedDay, tz);
      const created = await logMobileWater(flOzToMl(oz), loggedAtUtc);
      setLastWater({
        id: created.id,
        oz,
        dayLabel: friendlyDayHeading(selectedDay, todayKey),
      });
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const handleUndoWater = async () => {
    if (!lastWater) return;
    const undo = lastWater;
    setLastWater(null);
    setBusy(true);
    try {
      await deleteMobileWater(undo.id);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteWater = async (waterId: string) => {
    setBusy(true);
    try {
      await deleteMobileWater(waterId);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const handleAnalyzeNow = async (entryId: string) => {
    setBusy(true);
    try {
      await triggerMobileProcessNow(entryId);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const handleRequeue = async (entryId: string) => {
    setBusy(true);
    try {
      await requeueMobileMealEntry(entryId, false);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteMeal = async (entryId: string) => {
    setBusy(true);
    try {
      await deleteMobileMealEntry(entryId);
      setConfirmDeleteId(null);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const syncDotColor =
    workerStatus.state === "idle_ready"
      ? colors.teal
      : workerStatus.state === "processing"
        ? colors.sky
        : workerStatus.state === "paused_game_active" ||
            workerStatus.state === "paused_user_active"
          ? colors.amber
          : colors.textMuted;

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.canvas }]}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={() => void handlePullRefresh()} />
      }
    >
      {/* Header + Day Switcher */}
      <View style={styles.headingRow}>
        <View>
          <Text style={[styles.dayHeading, { color: colors.textPrimary }]}>
            {friendlyDayHeading(selectedDay, todayKey)}
          </Text>
          <Text style={[styles.dateSub, { color: colors.textMuted }]}>
            {formatSubtitleDate(selectedDay)}
          </Text>
        </View>
        <View
          style={[
            styles.syncPill,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View style={[styles.syncDot, { backgroundColor: syncDotColor }]} />
          <Text style={[styles.syncText, { color: colors.textSecondary }]}>
            {friendlySyncLabel(workerStatus.state)}
          </Text>
        </View>
      </View>

      <View style={styles.dayNavRow}>
        <Pressable
          style={[styles.dayNavBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
          onPress={() => setSelectedDay((d) => shiftDayKey(d, -1))}
        >
          <Text style={[styles.dayNavText, { color: colors.textPrimary }]}>‹ Prev</Text>
        </Pressable>
        <Pressable
          accessibilityLabel="Choose date"
          style={[
            styles.dayNavBtn,
            styles.datePickerBtn,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
          onPress={() => setDatePickerOpen(true)}
        >
          <Ionicons name="calendar-outline" size={14} color={colors.teal} />
          <Text style={[styles.dayNavText, { color: colors.textPrimary }]}>
            {formatShortDay(selectedDay)}
          </Text>
        </Pressable>
        <Pressable
          style={[styles.dayNavBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
          onPress={() => setSelectedDay((d) => shiftDayKey(d, 1))}
        >
          <Text style={[styles.dayNavText, { color: colors.textPrimary }]}>Next ›</Text>
        </Pressable>
        {selectedDay !== todayKey && (
          <Pressable
            style={[styles.dayNavBtn, { backgroundColor: colors.tealSoft, borderColor: colors.teal }]}
            onPress={() => setSelectedDay(todayKey)}
          >
            <Text style={[styles.dayNavText, { color: colors.tealText }]}>Jump to Today</Text>
          </Pressable>
        )}
      </View>

      <MobileDayPickerModal
        visible={datePickerOpen}
        selectedDay={selectedDay}
        todayKey={todayKey}
        daysWithData={daysWithData}
        onSelectDay={(d) => {
          setSelectedDay(d);
          setDatePickerOpen(false);
        }}
        onClose={() => setDatePickerOpen(false)}
      />

      {/* Daily Summary Card */}
      <View
        style={[
          styles.surfaceCard,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <View style={styles.cardHeader}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Daily Summary</Text>
            <Text style={[styles.sectionSub, { color: colors.textMuted }]}>
              Your pinned goals and limits at a glance
            </Text>
          </View>
          <Pressable
            style={[styles.logBtn, { backgroundColor: colors.teal }]}
            onPress={() => router.push("/(tabs)/log")}
          >
            <Text style={styles.logBtnText}>+ Log Food</Text>
          </Pressable>
        </View>

        <View style={styles.cardGrid}>
          {profile.pinnedMetrics.map((metric) => {
            const val = dayTotals[metric];
            const rule = resolvedGoals[metric];
            const evalRes = evaluateGoalProgress(metric, val, rule);
            const pct = Math.min(100, Math.round(evalRes.ratio * 100));
            const accent = metricColor(metric, evalRes.status);
            const cardLabel =
              metric === "sodium_mg"
                ? profile.unitPrefs.sodiumDisplay === "salt_g"
                  ? "Salt"
                  : "Sodium"
                : METRIC_LABELS[metric].shortLabel;
            const displayVal =
              metric === "water_ml"
                ? formatWaterValue(val, profile.unitPrefs.waterUnit)
                : metric === "sodium_mg"
                  ? profile.unitPrefs.sodiumDisplay === "salt_g"
                    ? `${sodiumMgToSaltGrams(val).toFixed(2)} g`
                    : `${Math.round(val).toLocaleString()} mg`
                  : metric === "calories"
                    ? `${Math.round(val).toLocaleString()}`
                    : metric === "cholesterol_mg"
                      ? `${Math.round(val).toLocaleString()} mg`
                      : `${Math.round(val * 10) / 10} ${METRIC_LABELS[metric].unit}`;

            return (
              <View
                key={metric}
                style={[
                  styles.metricCard,
                  { backgroundColor: colors.surfaceMuted, borderColor: colors.border },
                ]}
              >
                <Text style={[styles.metricLabel, { color: colors.textMuted }]}>
                  {cardLabel}
                </Text>
                <Text style={[styles.metricValue, { color: colors.textPrimary }]}>
                  {displayVal}
                </Text>
                <View style={[styles.track, { backgroundColor: colors.track }]}>
                  <View style={[styles.fill, { width: `${pct}%`, backgroundColor: accent.bar }]} />
                </View>
                <View style={[styles.stateChip, { backgroundColor: accent.bg }]}>
                  <Text style={[styles.stateChipText, { color: accent.text }]}>
                    {evalRes.label}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>

        {extraMetrics.length > 0 && (
          <View style={[styles.extraWrap, { borderTopColor: colors.border }]}>
            <Text style={[styles.extraHeading, { color: colors.textMuted }]}>
              All tracked nutrients today
            </Text>
            <View style={styles.extraChips}>
              {extraMetrics.map((metric) => {
                const val = dayTotals[metric];
                const pillLabel =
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
                  <View
                    key={metric}
                    style={[
                      styles.extraPill,
                      { backgroundColor: colors.surfaceMuted, borderColor: colors.border },
                    ]}
                  >
                    <Text style={[styles.extraPillLabel, { color: colors.textMuted }]}>
                      {pillLabel}{" "}
                    </Text>
                    <Text style={[styles.extraPillVal, { color: colors.textPrimary }]}>
                      {formatted}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>
        )}
      </View>

      {/* Pending Clarifications */}
      {pendingClarifications.map((entry) => (
        <Pressable
          key={entry.id}
          style={[
            styles.clarifyBanner,
            { backgroundColor: colors.amberSoft, borderColor: colors.amberBorder },
          ]}
          onPress={() => router.push(`/clarify/${encodeURIComponent(entry.id)}`)}
        >
          <Text style={[styles.clarifyTitle, { color: colors.amberText }]}>
            Quick question to improve accuracy
          </Text>
          <Text style={[styles.clarifySub, { color: colors.textSecondary }]}>
            {entry.clarifications[0]?.question}
          </Text>
        </Pressable>
      ))}

      {/* Quick Water Intake */}
      <View
        style={[
          styles.surfaceCard,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
          {selectedDay === todayKey
            ? "Quick Water"
            : `Quick Water · ${friendlyDayHeading(selectedDay, todayKey)}`}
        </Text>
        <View style={styles.row}>
          {profile.waterQuickAmountsOz.map((oz) => (
            <Pressable
              key={oz}
              disabled={busy}
              style={[
                styles.waterBtn,
                { backgroundColor: colors.skySoft, borderColor: colors.sky },
              ]}
              onPress={() => void handleWater(oz)}
            >
              <Text style={[styles.waterBtnText, { color: colors.skyText }]}>+{oz} oz</Text>
            </Pressable>
          ))}
        </View>

        {lastWater && (
          <View
            style={[
              styles.undoRow,
              { backgroundColor: colors.skySoft, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.undoText, { color: colors.skyText }]}>
              {lastWater.dayLabel === "Today"
                ? `Added +${lastWater.oz} fl oz water`
                : `Added +${lastWater.oz} fl oz water (${lastWater.dayLabel})`}
            </Text>
            <Pressable disabled={busy} onPress={() => void handleUndoWater()}>
              <Text style={[styles.undoLink, { color: colors.skyText }]}>Undo</Text>
            </Pressable>
          </View>
        )}

        {dayWaterLogs.length > 0 && (
          <View style={{ gap: 6 }}>
            {dayWaterLogs.map((w) => (
              <View
                key={w.id}
                style={[
                  styles.waterLogRow,
                  { backgroundColor: colors.surfaceMuted, borderColor: colors.border },
                ]}
              >
                <Text style={[styles.waterLogText, { color: colors.textPrimary }]}>
                  {formatWaterValue(w.amountMl, profile.unitPrefs.waterUnit)}
                  <Text style={{ color: colors.textMuted }}>
                    {" "}
                    · {formatLocalTime(w.loggedAtUtc, tz)}
                    {w.source === "ai_extracted" ? " (from meal)" : ""}
                  </Text>
                </Text>
                <Pressable disabled={busy} onPress={() => void handleDeleteWater(w.id)}>
                  <Text style={[styles.removeText, { color: colors.roseText }]}>Remove</Text>
                </Pressable>
              </View>
            ))}
          </View>
        )}
      </View>

      {/* Meals List */}
      <View
        style={[
          styles.surfaceCard,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <View style={styles.cardHeader}>
          <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
            Meals ({dayEntries.length})
          </Text>
        </View>

        {dayEntries.length === 0 ? (
          <Text style={[styles.emptyText, { color: colors.textMuted }]}>
            No meals logged for this day yet.
          </Text>
        ) : (
          dayEntries.map((entry) => {
            const pill = statusPillInfo(entry);
            const canRequeue = entry.status !== "queued" && entry.status !== "processing";
            return (
              <View
                key={entry.id}
                style={[
                  styles.mealCard,
                  { backgroundColor: colors.surfaceMuted, borderColor: colors.border },
                ]}
              >
                <View style={styles.mealTop}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={[styles.mealTitle, { color: colors.textPrimary }]}>
                      {formatMealHeadline(entry)}
                    </Text>
                    <Text style={[styles.mealMeta, { color: colors.textMuted }]}>
                      {entry.mealSlot.toUpperCase()} · {formatLocalTime(entry.loggedAtUtc, tz)}
                      {entry.rawInput.restaurant ? ` · ${entry.rawInput.restaurant}` : ""}
                    </Text>
                  </View>
                </View>

                {pill && (
                  <View style={[styles.stateChip, { backgroundColor: pill.bg }]}>
                    <Text style={[styles.stateChipText, { color: pill.text }]}>{pill.label}</Text>
                  </View>
                )}

                {entry.items.length > 0 && (
                  <View
                    style={[
                      styles.itemsBox,
                      { backgroundColor: colors.surface, borderColor: colors.border },
                    ]}
                  >
                    {entry.items.map((item) => (
                      <View key={item.id} style={styles.itemRow}>
                        <Text style={[styles.itemName, { color: colors.textPrimary }]}>
                          {item.name}
                          <Text style={{ color: colors.textMuted, fontWeight: "400" }}>
                            {" "}
                            · {item.portionDescription}
                          </Text>
                        </Text>
                        <Text style={[styles.itemMacros, { color: colors.textSecondary }]}>
                          {Math.round(item.nutrients.calories)} calories ·{" "}
                          {item.nutrients.protein_g}g protein · {item.nutrients.carbs_g}g carbs ·{" "}
                          {item.nutrients.fat_g}g fat
                          {item.nutrients.sugar_g > 0 ? ` · ${item.nutrients.sugar_g}g sugar` : ""}
                          {item.nutrients.fiber_g > 0 ? ` · ${item.nutrients.fiber_g}g fiber` : ""}
                          {" · "}
                          {formatSodiumValue(
                            item.nutrients.sodium_mg,
                            profile.unitPrefs.sodiumDisplay,
                          )}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}

                <View style={styles.mealActions}>
                  {isAdmin && entry.status === "queued" && !entry.forceProcess && (
                    <Pressable
                      disabled={busy}
                      style={[
                        styles.actionChip,
                        { backgroundColor: colors.tealSoft, borderColor: colors.teal },
                      ]}
                      onPress={() => void handleAnalyzeNow(entry.id)}
                    >
                      <Text style={[styles.actionChipText, { color: colors.tealText }]}>
                        Analyze now
                      </Text>
                    </Pressable>
                  )}
                  {canRequeue && (
                    <Pressable
                      disabled={busy}
                      style={[
                        styles.actionChip,
                        { backgroundColor: colors.surface, borderColor: colors.border },
                      ]}
                      onPress={() => void handleRequeue(entry.id)}
                    >
                      <Text style={[styles.actionChipText, { color: colors.textPrimary }]}>
                        Re-analyze
                      </Text>
                    </Pressable>
                  )}
                  {confirmDeleteId === entry.id ? (
                    <>
                      <Pressable
                        disabled={busy}
                        style={[
                          styles.actionChip,
                          { backgroundColor: colors.rose, borderColor: colors.rose },
                        ]}
                        onPress={() => void handleDeleteMeal(entry.id)}
                      >
                        <Text style={[styles.actionChipText, { color: "#FFFFFF" }]}>Confirm?</Text>
                      </Pressable>
                      <Pressable
                        style={[
                          styles.actionChip,
                          { backgroundColor: colors.surface, borderColor: colors.border },
                        ]}
                        onPress={() => setConfirmDeleteId(null)}
                      >
                        <Text style={[styles.actionChipText, { color: colors.textSecondary }]}>
                          Cancel
                        </Text>
                      </Pressable>
                    </>
                  ) : (
                    <Pressable
                      disabled={busy}
                      style={[
                        styles.actionChip,
                        { backgroundColor: colors.roseSoft, borderColor: colors.roseBorder },
                      ]}
                      onPress={() => setConfirmDeleteId(entry.id)}
                    >
                      <Text style={[styles.actionChipText, { color: colors.roseText }]}>Delete</Text>
                    </Pressable>
                  )}
                </View>
              </View>
            );
          })
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16, gap: 14, paddingBottom: 28 },
  headingRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
    gap: 8,
  },
  dayHeading: { fontSize: 28, fontWeight: "700", letterSpacing: -0.4 },
  dateSub: { fontSize: 13, marginTop: 2 },
  syncPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  syncDot: { width: 7, height: 7, borderRadius: 4 },
  syncText: { fontSize: 11, fontWeight: "500" },
  dayNavRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  dayNavBtn: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  datePickerBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  dayNavText: { fontSize: 12, fontWeight: "600" },
  surfaceCard: {
    borderRadius: 24,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  cardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  sectionTitle: { fontSize: 16, fontWeight: "700" },
  sectionSub: { fontSize: 12, marginTop: 1 },
  logBtn: {
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  logBtnText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  cardGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  metricCard: {
    width: "48%",
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
    gap: 6,
  },
  metricLabel: { fontSize: 11, fontWeight: "600", textTransform: "uppercase" },
  metricValue: { fontSize: 19, fontWeight: "700" },
  track: { height: 7, borderRadius: 999, overflow: "hidden", marginTop: 2 },
  fill: { height: "100%", borderRadius: 999 },
  stateChip: {
    alignSelf: "flex-start",
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    marginTop: 2,
  },
  stateChipText: { fontSize: 10, fontWeight: "700" },
  extraWrap: { borderTopWidth: 1, paddingTop: 10, gap: 6 },
  extraHeading: { fontSize: 11, fontWeight: "600" },
  extraChips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  extraPill: {
    flexDirection: "row",
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  extraPillLabel: { fontSize: 10 },
  extraPillVal: { fontSize: 10, fontWeight: "700" },
  row: { flexDirection: "row", gap: 8 },
  waterBtn: {
    flex: 1,
    borderRadius: 999,
    borderWidth: 1,
    paddingVertical: 11,
    alignItems: "center",
  },
  waterBtnText: { fontWeight: "700", fontSize: 13 },
  undoRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  undoText: { fontSize: 12, fontWeight: "500" },
  undoLink: { fontSize: 12, fontWeight: "700", textDecorationLine: "underline" },
  waterLogRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  waterLogText: { fontSize: 12, fontWeight: "600" },
  removeText: { fontSize: 11, fontWeight: "700" },
  clarifyBanner: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
    gap: 4,
  },
  clarifyTitle: { fontSize: 14, fontWeight: "700" },
  clarifySub: { fontSize: 12, lineHeight: 18 },
  emptyText: { fontSize: 13, textAlign: "center", paddingVertical: 12 },
  mealCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 12,
    gap: 8,
  },
  mealTop: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  mealTitle: { fontSize: 14, fontWeight: "700" },
  mealMeta: { fontSize: 11 },
  itemsBox: { borderRadius: 12, borderWidth: 1, padding: 10, gap: 8 },
  itemRow: { gap: 2 },
  itemName: { fontSize: 12, fontWeight: "600" },
  itemMacros: { fontSize: 11 },
  mealActions: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 2 },
  actionChip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  actionChipText: { fontSize: 11, fontWeight: "700" },
});
