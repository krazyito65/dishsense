import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { isMobileFirebaseConfigured } from "../../src/lib/firebaseMobile";
import { bootstrapMobileAccount } from "../../src/lib/governance";
import { canForceProcessMeal } from "../../src/lib/governanceRules";
import {
  makeEmptyPreviewEntry,
  submitMobileClarification,
} from "../../src/lib/mobileClient";
import { useMobileTheme } from "../../src/lib/mobileThemeContext";

const SAMPLE_OPTIONS = [
  "Chicken noodle (canned)",
  "Tomato basil",
  "Broccoli cheddar",
  "Homemade broth",
];

export default function ClarificationAndEditScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { colors } = useMobileTheme();
  const [reply, setReply] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [canForceProcess, setCanForceProcess] = useState(false);

  useEffect(() => {
    if (!isMobileFirebaseConfigured()) return;
    let active = true;
    bootstrapMobileAccount()
      .then((res) => {
        if (active) setCanForceProcess(canForceProcessMeal(res?.account));
      })
      .catch(() => {
        if (active) setCanForceProcess(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const sendAnswer = async (answer: string) => {
    const entry = {
      ...makeEmptyPreviewEntry(),
      id: id ?? "demo-e3",
      clarifications: [
        { id: "q1", question: "Which type of soup was it?", options: SAMPLE_OPTIONS },
      ],
    };
    await submitMobileClarification(entry, "q1", answer, canForceProcess);
    setStatus(`Saved "${answer}" — updating nutrition next idle cycle.`);
    setTimeout(() => router.back(), 400);
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.canvas }]}
      contentContainerStyle={styles.content}
    >
      <View
        style={[
          styles.card,
          { backgroundColor: colors.amberSoft, borderColor: colors.amberBorder },
        ]}
      >
        <Text style={[styles.label, { color: colors.amberText }]}>
          Quick question to improve accuracy
        </Text>
        <Text style={[styles.question, { color: colors.textPrimary }]}>
          Which type of soup was it? Sodium &amp; carbs vary substantially.
        </Text>
        <View style={styles.chips}>
          {SAMPLE_OPTIONS.map((opt) => (
            <Pressable
              key={opt}
              style={[
                styles.chip,
                { backgroundColor: colors.surface, borderColor: colors.amberBorder },
              ]}
              onPress={() => void sendAnswer(opt)}
            >
              <Text style={[styles.chipText, { color: colors.amberText }]}>{opt}</Text>
            </Pressable>
          ))}
        </View>
        <TextInput
          value={reply}
          onChangeText={setReply}
          placeholder="Or type a short answer..."
          placeholderTextColor={colors.textMuted}
          style={[
            styles.input,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              color: colors.textPrimary,
            },
          ]}
        />
        <Pressable
          style={[
            styles.submitBtn,
            { backgroundColor: colors.teal },
            !reply.trim() && { opacity: 0.45 },
          ]}
          disabled={!reply.trim()}
          onPress={() => void sendAnswer(reply.trim())}
        >
          <Text style={styles.submitText}>Save Answer</Text>
        </Pressable>
        {status && <Text style={[styles.status, { color: colors.tealText }]}>{status}</Text>}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16 },
  card: {
    borderRadius: 24,
    borderWidth: 1,
    padding: 18,
    gap: 14,
  },
  label: { fontSize: 12, fontWeight: "700" },
  question: { fontSize: 18, fontWeight: "700", lineHeight: 24 },
  chips: { gap: 8 },
  chip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingVertical: 11,
    paddingHorizontal: 16,
  },
  chipText: { fontWeight: "600", fontSize: 14 },
  input: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
  },
  submitBtn: {
    borderRadius: 999,
    paddingVertical: 14,
    alignItems: "center",
  },
  submitText: { color: "#FFFFFF", fontWeight: "700", fontSize: 14 },
  status: { fontSize: 12, fontWeight: "600" },
});
