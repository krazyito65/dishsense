import {
  evaluateGoalProgress,
  flOzToMl,
  formatSodiumValue,
  formatWaterValue,
  getViewerTimeZone,
  METRIC_LABELS,
  todayLocalDayKey,
} from "@dishsense/shared";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { createSampleMobileProfile, logMobileWater } from "../../src/lib/mobileClient";

export default function TodayScreen() {
  const router = useRouter();
  const profile = createSampleMobileProfile();
  const tz = getViewerTimeZone();
  const today = todayLocalDayKey(tz);

  const [waterMl, setWaterMl] = useState(946.4);
  const [statusNote, setStatusNote] = useState("Worker idle-guarded (gemma3:12b)");

  const sampleTotals = {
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

  const handleWater = async (oz: number) => {
    const added = flOzToMl(oz);
    await logMobileWater(added);
    setWaterMl((prev) => prev + added);
    setStatusNote(`Added +${oz} fl oz water (stored UTC)`);
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.dayHeading}>{today}</Text>
      <Text style={styles.tzSub}>Local Timezone: {tz}</Text>
      <View style={styles.badge}>
        <Text style={styles.badgeText}>{statusNote}</Text>
      </View>

      <View style={styles.cardGrid}>
        {profile.pinnedMetrics.map((metric) => {
          const val = sampleTotals[metric];
          const rule = profile.goals[metric];
          const evalRes = evaluateGoalProgress(metric, val, rule);
          const pct = Math.min(100, Math.round(evalRes.ratio * 100));
          const displayVal =
            metric === "water_ml"
              ? formatWaterValue(val, profile.unitPrefs.waterUnit)
              : metric === "sodium_mg"
                ? formatSodiumValue(val, profile.unitPrefs.sodiumDisplay)
                : `${Math.round(val * 10) / 10} ${METRIC_LABELS[metric].unit}`;

          return (
            <View key={metric} style={styles.metricCard}>
              <Text style={styles.metricLabel}>{METRIC_LABELS[metric].shortLabel}</Text>
              <Text style={styles.metricValue}>{displayVal}</Text>
              <Text style={styles.metricState}>{evalRes.label}</Text>
              <View style={styles.track}>
                <View
                  style={[
                    styles.fill,
                    {
                      width: `${pct}%`,
                      backgroundColor:
                        evalRes.status === "over_limit"
                          ? "#f43f5e"
                          : evalRes.status === "near_limit"
                            ? "#f59e0b"
                            : "#10b981",
                    },
                  ]}
                />
              </View>
            </View>
          );
        })}
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Quick Water Intake</Text>
        <View style={styles.row}>
          {profile.waterQuickAmountsOz.map((oz) => (
            <Pressable key={oz} style={styles.waterBtn} onPress={() => void handleWater(oz)}>
              <Text style={styles.waterBtnText}>+{oz} oz</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <Pressable
        style={styles.clarifyBanner}
        onPress={() => router.push("/clarify/demo-e3")}
      >
        <Text style={styles.clarifyTitle}>1 Clarifying Question Pending</Text>
        <Text style={styles.clarifySub}>
          Tap to answer: What kind of soup was in your dinner log?
        </Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#020617" },
  content: { padding: 16, gap: 14 },
  dayHeading: { color: "#f8fafc", fontSize: 22, fontWeight: "700" },
  tzSub: { color: "#94a3b8", fontSize: 12 },
  badge: {
    alignSelf: "flex-start",
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#334155",
    backgroundColor: "#0f172a",
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  badgeText: { color: "#cbd5e1", fontSize: 12 },
  cardGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  metricCard: {
    width: "48%",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#1e293b",
    backgroundColor: "#0f172a",
    padding: 14,
    gap: 4,
  },
  metricLabel: { color: "#94a3b8", fontSize: 11, textTransform: "uppercase" },
  metricValue: { color: "#ffffff", fontSize: 18, fontWeight: "700" },
  metricState: { color: "#cbd5e1", fontSize: 11 },
  track: { height: 6, borderRadius: 4, backgroundColor: "#1e293b", marginTop: 6, overflow: "hidden" },
  fill: { height: "100%", borderRadius: 4 },
  section: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#1e293b",
    backgroundColor: "#0f172a",
    padding: 14,
    gap: 10,
  },
  sectionTitle: { color: "#f8fafc", fontSize: 14, fontWeight: "600" },
  row: { flexDirection: "row", gap: 8 },
  waterBtn: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#0ea5e9",
    backgroundColor: "rgba(14,165,233,0.12)",
    paddingVertical: 12,
    alignItems: "center",
  },
  waterBtnText: { color: "#7dd3fc", fontWeight: "700", fontSize: 13 },
  clarifyBanner: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#f59e0b",
    backgroundColor: "rgba(245,158,11,0.1)",
    padding: 14,
    gap: 4,
  },
  clarifyTitle: { color: "#fcd34d", fontSize: 13, fontWeight: "700" },
  clarifySub: { color: "#fef3c7", fontSize: 12 },
});
