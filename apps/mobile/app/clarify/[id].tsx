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

const SAMPLE_OPTIONS = [
  "Chicken noodle (canned)",
  "Tomato basil",
  "Broccoli cheddar",
  "Homemade broth",
];

export default function ClarificationAndEditScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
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
      clarifications: [{ id: "q1", question: "Which type of soup was it?", options: SAMPLE_OPTIONS }],
    };
    await submitMobileClarification(entry, "q1", answer, canForceProcess);
    setStatus(`Submitted answer "${answer}" and re-queued for local AI.`);
    setTimeout(() => router.back(), 400);
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.label}>Meal Entry: {id}</Text>
      <Text style={styles.question}>
        Which type of soup was it? Sodium &amp; carbs vary substantially.
      </Text>
      <View style={styles.chips}>
        {SAMPLE_OPTIONS.map((opt) => (
          <Pressable key={opt} style={styles.chip} onPress={() => void sendAnswer(opt)}>
            <Text style={styles.chipText}>{opt}</Text>
          </Pressable>
        ))}
      </View>
      <TextInput
        value={reply}
        onChangeText={setReply}
        placeholder="Or enter a custom answer..."
        placeholderTextColor="#64748b"
        style={styles.input}
      />
      <Pressable
        style={styles.submitBtn}
        disabled={!reply.trim()}
        onPress={() => void sendAnswer(reply.trim())}
      >
        <Text style={styles.submitText}>Send Answer</Text>
      </Pressable>
      {status && <Text style={styles.status}>{status}</Text>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#020617" },
  content: { padding: 16, gap: 14 },
  label: { color: "#94a3b8", fontSize: 12 },
  question: { color: "#f8fafc", fontSize: 18, fontWeight: "700" },
  chips: { gap: 8 },
  chip: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#f59e0b",
    backgroundColor: "rgba(245,158,11,0.12)",
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  chipText: { color: "#fde68a", fontWeight: "600", fontSize: 14 },
  input: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#334155",
    backgroundColor: "#0f172a",
    color: "#ffffff",
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  submitBtn: {
    borderRadius: 12,
    backgroundColor: "#059669",
    paddingVertical: 14,
    alignItems: "center",
  },
  submitText: { color: "#ffffff", fontWeight: "700" },
  status: { color: "#6ee7b7", fontSize: 12 },
});
