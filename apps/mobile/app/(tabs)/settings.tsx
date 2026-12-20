import { DISCLAIMER_SECTIONS, GOAL_PRESETS } from "@dishsense/shared";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import {
  MOBILE_OAUTH_PROVIDERS,
  requestMobileAccountDeletion,
} from "../../src/auth/mobileAuth";

export default function SettingsScreen() {
  const [selectedPreset, setSelectedPreset] = useState(GOAL_PRESETS[0]!.id);
  const [deleteText, setDeleteText] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <Text style={styles.heading}>Goal Preset</Text>
        {GOAL_PRESETS.map((preset) => (
          <Pressable
            key={preset.id}
            style={[styles.rowBtn, selectedPreset === preset.id && styles.rowBtnActive]}
            onPress={() => {
              setSelectedPreset(preset.id);
              setMsg(`Selected ${preset.name}`);
            }}
          >
            <Text style={styles.rowTitle}>{preset.name}</Text>
            <Text style={styles.rowSub}>{preset.description}</Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.card}>
        <Text style={styles.heading}>Connected Sign-In Accounts</Text>
        {MOBILE_OAUTH_PROVIDERS.map((provider) => (
          <View key={provider.id} style={styles.oauthRow}>
            <Text style={styles.rowTitle}>{provider.label}</Text>
            <Text style={styles.rowSub}>
              {provider.id === "google.com"
                ? "Primary"
                : provider.enabled
                  ? "Ready to link"
                  : "Disabled in env"}
            </Text>
          </View>
        ))}
      </View>

      <View style={styles.card}>
        <Text style={styles.heading}>Medical, Non-HIPAA &amp; Security Notice</Text>
        <Text style={styles.rowSub}>Licensed under Apache-2.0</Text>
        {DISCLAIMER_SECTIONS.map((sec) => (
          <View key={sec.id} style={{ gap: 2 }}>
            <Text style={styles.rowTitle}>{sec.title}</Text>
            <Text style={styles.rowSub}>{sec.body}</Text>
          </View>
        ))}
      </View>

      <View style={[styles.card, styles.dangerCard]}>
        <Text style={styles.dangerTitle}>Danger Zone — Delete Account</Text>
        <Text style={styles.rowSub}>
          Permanently wipes all logs, photos, share links, and your auth account.
        </Text>
        <TextInput
          value={deleteText}
          onChangeText={setDeleteText}
          placeholder='Type "DELETE" to confirm'
          placeholderTextColor="#94a3b8"
          style={styles.input}
        />
        <Pressable
          style={[styles.deleteBtn, deleteText !== "DELETE" && { opacity: 0.4 }]}
          disabled={deleteText !== "DELETE"}
          onPress={async () => {
            try {
              await requestMobileAccountDeletion(deleteText);
              setDeleteText("");
              setMsg("Account deletion completed.");
            } catch (err) {
              setMsg(err instanceof Error ? err.message : "Delete failed");
            }
          }}
        >
          <Text style={styles.deleteBtnText}>Delete Account &amp; Wipe Data</Text>
        </Pressable>
      </View>

      {msg && <Text style={styles.msg}>{msg}</Text>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#020617" },
  content: { padding: 16, gap: 14 },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#1e293b",
    backgroundColor: "#0f172a",
    padding: 14,
    gap: 10,
  },
  dangerCard: { borderColor: "#e11d48", backgroundColor: "rgba(136,19,55,0.2)" },
  heading: { color: "#f8fafc", fontSize: 15, fontWeight: "700" },
  dangerTitle: { color: "#fda4af", fontSize: 15, fontWeight: "700" },
  rowBtn: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#334155",
    padding: 10,
    gap: 2,
  },
  rowBtnActive: { borderColor: "#10b981", backgroundColor: "rgba(16,185,129,0.12)" },
  oauthRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 4 },
  rowTitle: { color: "#ffffff", fontSize: 13, fontWeight: "600" },
  rowSub: { color: "#94a3b8", fontSize: 11 },
  input: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#fb7185",
    backgroundColor: "#020617",
    color: "#ffffff",
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  deleteBtn: {
    borderRadius: 10,
    backgroundColor: "#e11d48",
    paddingVertical: 12,
    alignItems: "center",
  },
  deleteBtnText: { color: "#ffffff", fontWeight: "700", fontSize: 13 },
  msg: { color: "#6ee7b7", fontSize: 12, textAlign: "center" },
});
