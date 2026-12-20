import {
  evaluateGoalProgress,
  flOzToMl,
  formatSodiumValue,
  formatWaterValue,
  getViewerTimeZone,
  METRIC_LABELS,
  todayLocalDayKey,
  type MetricKey,
} from "@dishsense/shared";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import {
  createSampleMobileProfile,
  deleteMobileWater,
  logMobileWater,
} from "../../src/lib/mobileClient";
import { useMobileTheme } from "../../src/lib/mobileThemeContext";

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

export default function TodayScreen() {
  const router = useRouter();
  const { colors } = useMobileTheme();
  const profile = createSampleMobileProfile();
  const tz = getViewerTimeZone();
  const today = todayLocalDayKey(tz);

  const [waterMl, setWaterMl] = useState(946.4);
  const [lastWater, setLastWater] = useState<{ id: string; oz: number; amountMl: number } | null>(
    null,
  );
  const [syncLabel] = useState("Syncs when PC is idle");

  const sampleTotals: Record<MetricKey, number> = {
    calories: 925,
    protein_g: 73.5,
    carbs_g: 64.5,
    fat_g: 41.5,
    sodium_mg: 1505,
    fiber_g: 7,
    sugar_g: 22.5,
    net_carbs_g: 57.5,
    saturated_fat_g: 11.7,
    cholesterol_mg: 515,
    water_ml: waterMl,
  };

  const metricColor = (metric: MetricKey, status: string) => {
    if (status === "over_limit") return { bar: colors.rose, bg: colors.roseSoft, text: colors.roseText };
    if (metric === "water_ml") return { bar: colors.sky, bg: colors.skySoft, text: colors.skyText };
    if (metric === "sodium_mg") return { bar: colors.orange, bg: colors.orangeSoft, text: colors.orangeText };
    if (metric === "carbs_g" || metric === "net_carbs_g") {
      return { bar: colors.amber, bg: colors.amberSoft, text: colors.amberText };
    }
    return { bar: colors.teal, bg: colors.tealSoft, text: colors.tealText };
  };

  const handleWater = async (oz: number) => {
    const added = flOzToMl(oz);
    const created = await logMobileWater(added);
    setWaterMl((prev) => prev + added);
    setLastWater({ id: created.id, oz, amountMl: added });
  };

  const handleUndoWater = async () => {
    if (!lastWater) return;
    const undo = lastWater;
    setLastWater(null);
    setWaterMl((prev) => Math.max(0, prev - undo.amountMl));
    await deleteMobileWater(undo.id);
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.canvas }]}
      contentContainerStyle={styles.content}
    >
      <View style={styles.headingRow}>
        <View>
          <Text style={[styles.dayHeading, { color: colors.textPrimary }]}>Today</Text>
          <Text style={[styles.dateSub, { color: colors.textMuted }]}>
            {formatSubtitleDate(today)}
          </Text>
        </View>
        <View
          style={[
            styles.syncPill,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View style={[styles.syncDot, { backgroundColor: colors.amber }]} />
          <Text style={[styles.syncText, { color: colors.textSecondary }]}>{syncLabel}</Text>
        </View>
      </View>

      {/* Daily Summary Card */}
      <View
        style={[
          styles.surfaceCard,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <View style={styles.cardHeader}>
          <View>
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
            const val = sampleTotals[metric];
            const rule = profile.goals[metric];
            const evalRes = evaluateGoalProgress(metric, val, rule);
            const pct = Math.min(100, Math.round(evalRes.ratio * 100));
            const accent = metricColor(metric, evalRes.status);
            const displayVal =
              metric === "water_ml"
                ? formatWaterValue(val, profile.unitPrefs.waterUnit)
                : metric === "sodium_mg"
                  ? formatSodiumValue(val, profile.unitPrefs.sodiumDisplay)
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
                  {METRIC_LABELS[metric].shortLabel}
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
      </View>

      {/* Quick Water Intake */}
      <View
        style={[
          styles.surfaceCard,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Quick Water</Text>
        <View style={styles.row}>
          {profile.waterQuickAmountsOz.map((oz) => (
            <Pressable
              key={oz}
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
              Added +{lastWater.oz} fl oz water
            </Text>
            <Pressable onPress={() => void handleUndoWater()}>
              <Text style={[styles.undoLink, { color: colors.skyText }]}>Undo</Text>
            </Pressable>
          </View>
        )}
      </View>

      {/* Clarifying Question Banner */}
      <Pressable
        style={[
          styles.clarifyBanner,
          { backgroundColor: colors.amberSoft, borderColor: colors.amberBorder },
        ]}
        onPress={() => router.push("/clarify/demo-e3")}
      >
        <Text style={[styles.clarifyTitle, { color: colors.amberText }]}>
          Quick question to improve accuracy
        </Text>
        <Text style={[styles.clarifySub, { color: colors.textSecondary }]}>
          Tap to answer: What kind of soup was in your dinner log?
        </Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16, gap: 16, paddingBottom: 28 },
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
  surfaceCard: {
    borderRadius: 24,
    borderWidth: 1,
    padding: 16,
    gap: 14,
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
  clarifyBanner: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
    gap: 4,
  },
  clarifyTitle: { fontSize: 14, fontWeight: "700" },
  clarifySub: { fontSize: 12, lineHeight: 18 },
});
