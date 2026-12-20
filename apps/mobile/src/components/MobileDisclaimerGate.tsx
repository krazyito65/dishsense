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
import { useMobileTheme } from "../lib/mobileThemeContext";

export const MOBILE_DISCLAIMER_STORAGE_KEY = "dishsense.disclaimer.acceptedVersion";

interface MobileDisclaimerGateProps {
  onAccepted: () => void;
  onAccept?: () => Promise<void>;
}

export function MobileDisclaimerGate({ onAccepted, onAccept }: MobileDisclaimerGateProps) {
  const { colors } = useMobileTheme();
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleAccept = async () => {
    if (!checked) return;
    setBusy(true);
    try {
      if (onAccept) {
        await onAccept();
      } else {
        const patch = buildDisclaimerAcceptancePatch();
        await AsyncStorage.setItem(MOBILE_DISCLAIMER_STORAGE_KEY, patch.disclaimerAcceptedVersion);
        if (isMobileFirebaseConfigured()) {
          const { auth, db } = getMobileFirebaseServices();
          const uid = auth.currentUser?.uid;
          if (uid) {
            await setDoc(doc(db, "users", uid), patch, { merge: true });
          }
        }
      }
      onAccepted();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.canvas }]}
      contentContainerStyle={styles.content}
    >
      <View
        style={[
          styles.shell,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <View style={styles.header}>
          <Text style={[styles.title, { color: colors.textPrimary }]}>Before you get started</Text>
          <Text style={[styles.sub, { color: colors.textMuted }]}>
            Medical, privacy &amp; security notice · Version {CURRENT_DISCLAIMER_VERSION}
          </Text>
        </View>

        {DISCLAIMER_SECTIONS.map((sec) => (
          <View
            key={sec.id}
            style={[
              styles.card,
              { backgroundColor: colors.surfaceMuted, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>{sec.title}</Text>
            <Text style={[styles.cardBody, { color: colors.textSecondary }]}>{sec.body}</Text>
          </View>
        ))}

        <Pressable
          style={[
            styles.checkRow,
            { backgroundColor: colors.amberSoft, borderColor: colors.amberBorder },
          ]}
          onPress={() => setChecked((v) => !v)}
        >
          <View
            style={[
              styles.checkbox,
              {
                borderColor: checked ? colors.teal : colors.textMuted,
                backgroundColor: checked ? colors.teal : colors.surface,
              },
            ]}
          >
            {checked && <Text style={styles.checkmark}>✓</Text>}
          </View>
          <Text style={[styles.checkLabel, { color: colors.amberText }]}>
            {DISCLAIMER_CHECKBOX_LABEL}
          </Text>
        </Pressable>

        <Pressable
          style={[
            styles.acceptBtn,
            { backgroundColor: colors.teal },
            (!checked || busy) && { opacity: 0.45 },
          ]}
          disabled={!checked || busy}
          onPress={() => void handleAccept()}
        >
          <Text style={styles.acceptText}>{busy ? "Saving..." : "Accept & Continue"}</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16, paddingTop: 48, paddingBottom: 32 },
  shell: {
    borderRadius: 24,
    borderWidth: 1,
    padding: 20,
    gap: 12,
  },
  header: { gap: 4, marginBottom: 4 },
  title: { fontSize: 22, fontWeight: "700" },
  sub: { fontSize: 12 },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 4,
  },
  cardTitle: { fontSize: 13, fontWeight: "700" },
  cardBody: { fontSize: 12, lineHeight: 18 },
  checkRow: {
    flexDirection: "row",
    gap: 10,
    alignItems: "flex-start",
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    marginTop: 4,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 2,
  },
  checkmark: { color: "#FFFFFF", fontWeight: "800", fontSize: 13 },
  checkLabel: { flex: 1, fontSize: 12, lineHeight: 18 },
  acceptBtn: {
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 4,
  },
  acceptText: { color: "#FFFFFF", fontWeight: "700", fontSize: 14 },
});
