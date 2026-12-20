import {
  CURRENT_DISCLAIMER_VERSION,
  DISCLAIMER_CHECKBOX_LABEL,
  DISCLAIMER_SECTIONS,
} from "@dishsense/shared";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { doc, setDoc } from "firebase/firestore";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { buildDisclaimerAcceptancePatch } from "../lib/entryPayloads";
import { getMobileFirebaseServices, isMobileFirebaseConfigured } from "../lib/firebaseMobile";

export const MOBILE_DISCLAIMER_STORAGE_KEY = "dishsense.disclaimer.acceptedVersion";

interface MobileDisclaimerGateProps {
  onAccepted: () => void;
}

export function MobileDisclaimerGate({ onAccepted }: MobileDisclaimerGateProps) {
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleAccept = async () => {
    if (!checked) return;
    setBusy(true);
    try {
      const patch = buildDisclaimerAcceptancePatch();
      await AsyncStorage.setItem(MOBILE_DISCLAIMER_STORAGE_KEY, patch.disclaimerAcceptedVersion);
      if (isMobileFirebaseConfigured()) {
        const { auth, db } = getMobileFirebaseServices();
        const uid = auth.currentUser?.uid;
        if (uid) {
          await setDoc(doc(db, "users", uid), patch, { merge: true });
        }
      }
      onAccepted();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Medical, Non-HIPAA &amp; Security Notice</Text>
      <Text style={styles.sub}>
        Version {CURRENT_DISCLAIMER_VERSION} · Licensed under Apache-2.0
      </Text>

      {DISCLAIMER_SECTIONS.map((sec) => (
        <View key={sec.id} style={styles.card}>
          <Text style={styles.cardTitle}>{sec.title}</Text>
          <Text style={styles.cardBody}>{sec.body}</Text>
        </View>
      ))}

      <Pressable style={styles.checkRow} onPress={() => setChecked((v) => !v)}>
        <View style={[styles.checkbox, checked && styles.checkboxActive]}>
          {checked && <Text style={styles.checkmark}>✓</Text>}
        </View>
        <Text style={styles.checkLabel}>{DISCLAIMER_CHECKBOX_LABEL}</Text>
      </Pressable>

      <Pressable
        style={[styles.acceptBtn, (!checked || busy) && { opacity: 0.4 }]}
        disabled={!checked || busy}
        onPress={() => void handleAccept()}
      >
        <Text style={styles.acceptText}>{busy ? "Saving..." : "Accept & Continue"}</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#020617" },
  content: { padding: 20, paddingTop: 52, gap: 12 },
  title: { color: "#f8fafc", fontSize: 20, fontWeight: "700" },
  sub: { color: "#94a3b8", fontSize: 12 },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#1e293b",
    backgroundColor: "#0f172a",
    padding: 12,
    gap: 4,
  },
  cardTitle: { color: "#fde68a", fontSize: 13, fontWeight: "700" },
  cardBody: { color: "#cbd5e1", fontSize: 12, lineHeight: 18 },
  checkRow: {
    flexDirection: "row",
    gap: 10,
    alignItems: "flex-start",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#f59e0b",
    backgroundColor: "rgba(245,158,11,0.1)",
    padding: 12,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    alignItems: "center",
    justifyContent: "center",
    marginTop: 2,
  },
  checkboxActive: { backgroundColor: "#10b981", borderColor: "#10b981" },
  checkmark: { color: "#020617", fontWeight: "800", fontSize: 14 },
  checkLabel: { flex: 1, color: "#fef3c7", fontSize: 12, lineHeight: 17 },
  acceptBtn: {
    borderRadius: 12,
    backgroundColor: "#059669",
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 4,
  },
  acceptText: { color: "#ffffff", fontWeight: "700", fontSize: 14 },
});
