import { DISCLAIMER_SECTIONS, GOAL_PRESETS } from "@dishsense/shared";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import {
  MOBILE_OAUTH_PROVIDERS,
  requestMobileAccountDeletion,
} from "../../src/auth/mobileAuth";
import { useMobileTheme } from "../../src/lib/mobileThemeContext";

export default function SettingsScreen() {
  const { mode, colors, setMode } = useMobileTheme();
  const [selectedPreset, setSelectedPreset] = useState(GOAL_PRESETS[0]!.id);
  const [deleteText, setDeleteText] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.canvas }]}
      contentContainerStyle={styles.content}
    >
      {/* Appearance Segmented Toggle */}
      <View
        style={[
          styles.card,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <Text style={[styles.heading, { color: colors.textPrimary }]}>Appearance</Text>
        <View style={[styles.segmented, { backgroundColor: colors.surfaceMuted }]}>
          {(["light", "dark"] as const).map((opt) => {
            const active = mode === opt;
            return (
              <Pressable
                key={opt}
                style={[
                  styles.segBtn,
                  active && { backgroundColor: colors.surface, borderColor: colors.border },
                ]}
                onPress={() => setMode(opt)}
              >
                <Text
                  style={[
                    styles.segText,
                    { color: active ? colors.textPrimary : colors.textMuted },
                  ]}
                >
                  {opt === "light" ? "Light" : "Dark"}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View
        style={[
          styles.card,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <Text style={[styles.heading, { color: colors.textPrimary }]}>Goal Preset</Text>
        {GOAL_PRESETS.map((preset) => {
          const active = selectedPreset === preset.id;
          return (
            <Pressable
              key={preset.id}
              style={[
                styles.rowBtn,
                {
                  borderColor: active ? colors.teal : colors.border,
                  backgroundColor: active ? colors.tealSoft : colors.surfaceMuted,
                },
              ]}
              onPress={() => {
                setSelectedPreset(preset.id);
                setMsg(`Selected ${preset.name}`);
              }}
            >
              <Text
                style={[
                  styles.rowTitle,
                  { color: active ? colors.tealText : colors.textPrimary },
                ]}
              >
                {preset.name}
              </Text>
              <Text style={[styles.rowSub, { color: colors.textSecondary }]}>
                {preset.description}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View
        style={[
          styles.card,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <Text style={[styles.heading, { color: colors.textPrimary }]}>
          Connected Sign-In Accounts
        </Text>
        {MOBILE_OAUTH_PROVIDERS.map((provider) => (
          <View
            key={provider.id}
            style={[styles.oauthRow, { borderBottomColor: colors.border }]}
          >
            <Text style={[styles.rowTitle, { color: colors.textPrimary }]}>
              {provider.label}
            </Text>
            <Text style={[styles.rowSub, { color: colors.textMuted }]}>
              {provider.id === "google.com"
                ? "Primary"
                : provider.enabled
                  ? "Ready to link"
                  : "Disabled in env"}
            </Text>
          </View>
        ))}
      </View>

      <View
        style={[
          styles.card,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <Text style={[styles.heading, { color: colors.textPrimary }]}>
          Medical, Non-HIPAA &amp; Security Notice
        </Text>
        <Text style={[styles.rowSub, { color: colors.textMuted }]}>Licensed under Apache-2.0</Text>
        {DISCLAIMER_SECTIONS.map((sec) => (
          <View key={sec.id} style={{ gap: 2 }}>
            <Text style={[styles.rowTitle, { color: colors.textPrimary }]}>{sec.title}</Text>
            <Text style={[styles.rowSub, { color: colors.textSecondary }]}>{sec.body}</Text>
          </View>
        ))}
      </View>

      <View
        style={[
          styles.card,
          { backgroundColor: colors.roseSoft, borderColor: colors.roseBorder },
        ]}
      >
        <Text style={[styles.heading, { color: colors.roseText }]}>Delete Account</Text>
        <Text style={[styles.rowSub, { color: colors.roseText }]}>
          Permanently wipes all logs, photos, share links, and your auth account.
        </Text>
        <TextInput
          value={deleteText}
          onChangeText={setDeleteText}
          placeholder='Type "DELETE" to confirm'
          placeholderTextColor={colors.textMuted}
          style={[
            styles.input,
            {
              backgroundColor: colors.surface,
              borderColor: colors.roseBorder,
              color: colors.textPrimary,
            },
          ]}
        />
        <Pressable
          style={[
            styles.deleteBtn,
            { backgroundColor: colors.rose },
            deleteText !== "DELETE" && { opacity: 0.4 },
          ]}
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

      {msg && <Text style={[styles.msg, { color: colors.tealText }]}>{msg}</Text>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16, gap: 14, paddingBottom: 28 },
  card: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 16,
    gap: 10,
  },
  heading: { fontSize: 16, fontWeight: "700" },
  segmented: {
    flexDirection: "row",
    borderRadius: 12,
    padding: 3,
    gap: 4,
  },
  segBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: "transparent",
    alignItems: "center",
  },
  segText: { fontSize: 13, fontWeight: "600" },
  rowBtn: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    gap: 2,
  },
  oauthRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowTitle: { fontSize: 13, fontWeight: "600" },
  rowSub: { fontSize: 11, lineHeight: 16 },
  input: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
  },
  deleteBtn: {
    borderRadius: 999,
    paddingVertical: 12,
    alignItems: "center",
  },
  deleteBtnText: { color: "#FFFFFF", fontWeight: "700", fontSize: 13 },
  msg: { fontSize: 12, fontWeight: "600", textAlign: "center" },
});
