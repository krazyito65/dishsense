import type { FoodEntry } from "@dishsense/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import {
  fetchMobileEntryById,
  submitMobileClarification,
} from "../../src/lib/mobileClient";
import { useMobileSession } from "../../src/lib/mobileSessionContext";
import { useMobileTheme } from "../../src/lib/mobileThemeContext";

export default function ClarificationAndEditScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { colors } = useMobileTheme();
  const { entries, isAdmin, refresh } = useMobileSession();
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [entry, setEntry] = useState<FoodEntry | null>(
    () => entries.find((e) => e.id === id) ?? null,
  );

  useEffect(() => {
    const match = entries.find((e) => e.id === id);
    if (match) {
      setEntry(match);
      return;
    }
    if (!id) return;
    let active = true;
    fetchMobileEntryById(id)
      .then((loaded) => {
        if (active && loaded) setEntry(loaded);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [entries, id]);

  const activeQuestion = entry?.clarifications.find((c) => !c.answer) ?? entry?.clarifications[0];

  const sendAnswer = async (answer: string) => {
    if (!entry || !activeQuestion) return;
    setBusy(true);
    try {
      await submitMobileClarification(entry, activeQuestion.id, answer, isAdmin);
      await refresh();
      setStatus(
        isAdmin
          ? `Saved "${answer}" — re-analyzing soon.`
          : `Saved "${answer}" — updating nutrition next idle cycle.`,
      );
      setTimeout(() => router.back(), 400);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Could not save answer.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.canvas }]}
      contentContainerStyle={styles.content}
    >
      {!entry || !activeQuestion ? (
        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.question, { color: colors.textPrimary }]}>
            No pending question found for this meal.
          </Text>
          <Pressable
            style={[styles.submitBtn, { backgroundColor: colors.teal }]}
            onPress={() => router.back()}
          >
            <Text style={styles.submitText}>Go Back</Text>
          </Pressable>
        </View>
      ) : (
        <View
          style={[
            styles.card,
            { backgroundColor: colors.amberSoft, borderColor: colors.amberBorder },
          ]}
        >
          <Text style={[styles.label, { color: colors.amberText }]}>
            Quick question to improve accuracy
          </Text>
          <Text style={[styles.mealRef, { color: colors.textSecondary }]}>
            For your {entry.mealSlot}: &ldquo;{entry.rawInput.text}&rdquo;
          </Text>
          <Text style={[styles.question, { color: colors.textPrimary }]}>
            {activeQuestion.question}
          </Text>
          <View style={styles.chips}>
            {activeQuestion.options.map((opt) => (
              <Pressable
                key={opt}
                disabled={busy}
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
              (!reply.trim() || busy) && { opacity: 0.45 },
            ]}
            disabled={!reply.trim() || busy}
            onPress={() => void sendAnswer(reply.trim())}
          >
            <Text style={styles.submitText}>{busy ? "Saving..." : "Save Answer"}</Text>
          </Pressable>
          {status && <Text style={[styles.status, { color: colors.tealText }]}>{status}</Text>}
        </View>
      )}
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
  mealRef: { fontSize: 12 },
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
