import { DISCLAIMER_SECTIONS, GOAL_PRESETS } from "@dishsense/shared";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import {
  MOBILE_OAUTH_PROVIDERS,
  requestMobileAccountDeletion,
} from "../../src/auth/mobileAuth";
import { deleteMobileCustomFood, saveMobileUserProfile } from "../../src/lib/mobileClient";
import { useMobileSession } from "../../src/lib/mobileSessionContext";
import { useMobileTheme } from "../../src/lib/mobileThemeContext";

export default function SettingsScreen() {
  const { mode, colors, setMode } = useMobileTheme();
  const { account, profile, customFoods, mode: appMode, refresh, signOut } = useMobileSession();
  const [selectedPreset, setSelectedPreset] = useState(GOAL_PRESETS[0]!.id);
  const [confirmDeleteFoodId, setConfirmDeleteFoodId] = useState<string | null>(null);
  const [deleteText, setDeleteText] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const handleSelectPreset = async (presetId: string) => {
    const preset = GOAL_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setSelectedPreset(preset.id);
    if (!profile) return;
    setBusy(true);
    try {
      await saveMobileUserProfile({
        ...profile,
        pinnedMetrics: [...preset.pinnedMetrics],
        goals: { ...preset.goals },
      });
      await refresh();
      setMsg(`Saved ${preset.name} preset.`);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Could not save preset.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.canvas }]}
      contentContainerStyle={styles.content}
    >
      {/* Account Summary & Sign Out */}
      {account && (
        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.heading, { color: colors.textPrimary }]}>Account</Text>
          <Text style={[styles.rowTitle, { color: colors.textPrimary }]}>
            {account.displayName || account.email || account.uid}
          </Text>
          {account.email && (
            <Text style={[styles.rowSub, { color: colors.textMuted }]}>{account.email}</Text>
          )}
          {appMode === "firebase" && (
            <Pressable
              style={[
                styles.signOutBtn,
                { borderColor: colors.border, backgroundColor: colors.surfaceMuted },
              ]}
              onPress={() => void signOut()}
            >
              <Text style={[styles.signOutText, { color: colors.textPrimary }]}>Sign Out</Text>
            </Pressable>
          )}
        </View>
      )}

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
              disabled={busy}
              style={[
                styles.rowBtn,
                {
                  borderColor: active ? colors.teal : colors.border,
                  backgroundColor: active ? colors.tealSoft : colors.surfaceMuted,
                },
              ]}
              onPress={() => void handleSelectPreset(preset.id)}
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
        <Text style={[styles.heading, { color: colors.textPrimary }]}>My Saved Foods</Text>
        {customFoods.length === 0 ? (
          <Text style={[styles.rowSub, { color: colors.textMuted }]}>
            No saved foods yet. Tap Save on any item in Past Foods under Log Meal (or save an
            edited meal on the web app) to reuse it instantly here.
          </Text>
        ) : (
          customFoods.map((food) => (
            <View
              key={food.id}
              style={[
                styles.savedFoodRow,
                { borderColor: colors.border, backgroundColor: colors.surfaceMuted },
              ]}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.rowTitle, { color: colors.textPrimary }]}>{food.name}</Text>
                <Text style={[styles.rowSub, { color: colors.textMuted }]}>
                  {food.brand ? `${food.brand} · ` : ""}
                  {food.servingDescription}
                </Text>
                <Text style={[styles.rowSub, { color: colors.textSecondary }]}>
                  {Math.round(food.nutrients.calories)} calories · {food.nutrients.protein_g}g protein ·{" "}
                  {Math.round(food.nutrients.sodium_mg).toLocaleString()} mg sodium
                </Text>
              </View>
              {confirmDeleteFoodId === food.id ? (
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Pressable
                    disabled={busy}
                    onPress={async () => {
                      setBusy(true);
                      try {
                        await deleteMobileCustomFood(food.id);
                        setConfirmDeleteFoodId(null);
                        await refresh();
                        setMsg(`Deleted "${food.name}".`);
                      } catch (err) {
                        setMsg(err instanceof Error ? err.message : "Delete failed.");
                      } finally {
                        setBusy(false);
                      }
                    }}
                    style={[styles.savedDelConfirm, { backgroundColor: colors.rose }]}
                  >
                    <Text style={styles.deleteBtnText}>Delete?</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setConfirmDeleteFoodId(null)}
                    style={[styles.savedDelBtn, { borderColor: colors.border }]}
                  >
                    <Text style={[styles.rowSub, { color: colors.textSecondary }]}>Cancel</Text>
                  </Pressable>
                </View>
              ) : (
                <Pressable
                  disabled={busy}
                  onPress={() => setConfirmDeleteFoodId(food.id)}
                  style={[
                    styles.savedDelBtn,
                    { borderColor: colors.roseBorder, backgroundColor: colors.roseSoft },
                  ]}
                >
                  <Text style={[styles.rowSub, { color: colors.roseText, fontWeight: "700" }]}>
                    Delete
                  </Text>
                </Pressable>
              )}
            </View>
          ))
        )}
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
            (deleteText !== "DELETE" || busy) && { opacity: 0.4 },
          ]}
          disabled={deleteText !== "DELETE" || busy}
          onPress={async () => {
            setBusy(true);
            try {
              await requestMobileAccountDeletion(deleteText);
              setDeleteText("");
              setMsg("Account deletion completed.");
              await refresh();
            } catch (err) {
              setMsg(err instanceof Error ? err.message : "Delete failed");
            } finally {
              setBusy(false);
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
  signOutBtn: {
    alignSelf: "flex-start",
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 8,
    marginTop: 2,
  },
  signOutText: { fontSize: 12, fontWeight: "600" },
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
  savedFoodRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 12,
    borderWidth: 1,
    padding: 10,
  },
  savedDelBtn: {
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  savedDelConfirm: {
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  msg: { fontSize: 12, fontWeight: "600", textAlign: "center" },
});
