import type { AccountDirectoryEntry, EnrollmentMode } from "@dishsense/shared";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import {
  sendMobileAdminAction,
  type MobileAdminAction,
  type MobileAdminOverview,
} from "../../src/lib/governance";
import { useMobileSession } from "../../src/lib/mobileSessionContext";
import { useMobileTheme } from "../../src/lib/mobileThemeContext";

export default function AdminScreen() {
  const { colors } = useMobileTheme();
  const { refresh } = useMobileSession();
  const [overview, setOverview] = useState<MobileAdminOverview | null>(null);
  const [skipUserEdited, setSkipUserEdited] = useState(true);
  const [confirmBackfill, setConfirmBackfill] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const load = async () => {
    try {
      setOverview(await sendMobileAdminAction({ action: "get_overview" }));
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to load admin overview.");
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const act = async (payload: MobileAdminAction, note: string) => {
    try {
      const next = await sendMobileAdminAction(payload);
      setOverview(next);
      setMsg(note);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Action failed.");
    }
  };

  const handleBackfill = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const next = await sendMobileAdminAction({
        action: "backfill_all_entries",
        skipUserEdited,
      });
      setOverview(next);
      setConfirmBackfill(false);
      const summary = next.backfill;
      if (summary) {
        setMsg(
          `Queued ${summary.queuedCount} meals across ${summary.accountCount} accounts (${summary.skippedEditedCount} manually edited skipped).`,
        );
      } else {
        setMsg("Backfill queued for idle-time analysis.");
      }
      await refresh();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Backfill failed.");
    } finally {
      setBusy(false);
    }
  };

  const activeAdminCount =
    overview?.accounts.filter((a) => a.role === "admin" && a.accountStatus === "approved").length ??
    0;

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.canvas }]}
      contentContainerStyle={styles.content}
    >
      <View
        style={[
          styles.privacyCard,
          { backgroundColor: colors.skySoft, borderColor: colors.sky },
        ]}
      >
        <Text style={[styles.privacyTitle, { color: colors.skyText }]}>
          Privacy protection enforced
        </Text>
        <Text style={[styles.sub, { color: colors.textSecondary }]}>
          Admins can approve, disable, ban, or delete accounts, but cannot view any user&apos;s
          meals, water logs, photos, or goals without an explicit Share Link.
        </Text>
      </View>

      {msg && (
        <View style={[styles.msgBox, { backgroundColor: colors.tealSoft }]}>
          <Text style={[styles.msg, { color: colors.tealText }]}>{msg}</Text>
        </View>
      )}

      {overview && (
        <>
          <View
            style={[
              styles.card,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.heading, { color: colors.textPrimary }]}>Sign-Up Access</Text>
            <View style={styles.row}>
              {(["invite_only", "open"] as EnrollmentMode[]).map((mode) => {
                const selected = overview.enrollment.enrollmentMode === mode;
                return (
                  <Pressable
                    key={mode}
                    style={[
                      styles.toggleBtn,
                      {
                        borderColor: selected ? colors.teal : colors.border,
                        backgroundColor: selected ? colors.tealSoft : colors.surfaceMuted,
                      },
                    ]}
                    onPress={() =>
                      void act(
                        { action: "set_enrollment_mode", enrollmentMode: mode },
                        `Enrollment set to ${mode}.`,
                      )
                    }
                  >
                    <Text
                      style={[
                        styles.btnText,
                        { color: selected ? colors.tealText : colors.textPrimary },
                      ]}
                    >
                      {mode === "invite_only" ? "Invite-Only" : "Open Enrollment"}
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
            <Text style={[styles.heading, { color: colors.textPrimary }]}>
              Data Maintenance — Backfill All Meals
            </Text>
            <Text style={[styles.sub, { color: colors.textSecondary }]}>
              Re-queues completed and failed meals across all approved accounts for idle-time PC
              analysis without exposing anyone&apos;s logs.
            </Text>
            <Pressable
              style={[
                styles.toggleBtn,
                {
                  borderColor: skipUserEdited ? colors.teal : colors.border,
                  backgroundColor: skipUserEdited ? colors.tealSoft : colors.surfaceMuted,
                  paddingHorizontal: 12,
                },
              ]}
              onPress={() => setSkipUserEdited((v) => !v)}
            >
              <Text
                style={[
                  styles.btnText,
                  { color: skipUserEdited ? colors.tealText : colors.textPrimary },
                ]}
              >
                {skipUserEdited
                  ? "Skip manually edited meals: ON"
                  : "Skip manually edited meals: OFF"}
              </Text>
            </Pressable>
            <View style={styles.row}>
              {confirmBackfill ? (
                <>
                  <Pressable
                    disabled={busy}
                    style={[styles.approveBtn, { backgroundColor: colors.teal, flex: 1, alignItems: "center" }]}
                    onPress={() => void handleBackfill()}
                  >
                    <Text style={styles.whiteBtnText}>Confirm Backfill</Text>
                  </Pressable>
                  <Pressable
                    disabled={busy}
                    style={[styles.smallBtn, { borderColor: colors.border, backgroundColor: colors.surfaceMuted }]}
                    onPress={() => setConfirmBackfill(false)}
                  >
                    <Text style={[styles.btnText, { color: colors.textPrimary }]}>Cancel</Text>
                  </Pressable>
                </>
              ) : (
                <Pressable
                  disabled={busy}
                  style={[styles.approveBtn, { backgroundColor: colors.teal, flex: 1, alignItems: "center", paddingVertical: 11 }]}
                  onPress={() => setConfirmBackfill(true)}
                >
                  <Text style={styles.whiteBtnText}>Queue Backfill</Text>
                </Pressable>
              )}
            </View>
          </View>

          <View
            style={[
              styles.card,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.heading, { color: colors.textPrimary }]}>
              Accounts ({overview.accounts.length})
            </Text>
            {overview.accounts.map((acc: AccountDirectoryEntry) => {
              const lastAdmin =
                acc.role === "admin" &&
                acc.accountStatus === "approved" &&
                activeAdminCount <= 1;
              const statusBg =
                acc.accountStatus === "approved"
                  ? colors.tealSoft
                  : acc.accountStatus === "pending_approval"
                    ? colors.amberSoft
                    : colors.roseSoft;
              const statusText =
                acc.accountStatus === "approved"
                  ? colors.tealText
                  : acc.accountStatus === "pending_approval"
                    ? colors.amberText
                    : colors.roseText;
              return (
                <View
                  key={acc.uid}
                  style={[
                    styles.accRow,
                    { backgroundColor: colors.surfaceMuted, borderColor: colors.border },
                  ]}
                >
                  <View style={styles.accHeader}>
                    <Text style={[styles.accName, { color: colors.textPrimary }]}>
                      {acc.displayName || acc.email || acc.uid}
                    </Text>
                    <View style={[styles.badge, { backgroundColor: statusBg }]}>
                      <Text style={[styles.badgeText, { color: statusText }]}>
                        {acc.accountStatus.replace("_", " ")}
                      </Text>
                    </View>
                  </View>
                  <Text style={[styles.roleMeta, { color: colors.textMuted }]}>
                    Role: {acc.role.toUpperCase()}
                  </Text>
                  <View style={styles.actionsWrap}>
                    {acc.accountStatus !== "approved" && (
                      <Pressable
                        style={[styles.approveBtn, { backgroundColor: colors.teal }]}
                        onPress={() =>
                          void act(
                            { action: "approve_account", targetUid: acc.uid },
                            `Approved ${acc.displayName || acc.uid}`,
                          )
                        }
                      >
                        <Text style={styles.whiteBtnText}>Approve</Text>
                      </Pressable>
                    )}
                    <Pressable
                      style={[
                        styles.smallBtn,
                        { backgroundColor: colors.surface, borderColor: colors.border },
                        acc.role === "admin" && lastAdmin && { opacity: 0.4 },
                      ]}
                      disabled={acc.role === "admin" && lastAdmin}
                      onPress={() =>
                        void act(
                          {
                            action: "set_role",
                            targetUid: acc.uid,
                            role: acc.role === "admin" ? "member" : "admin",
                          },
                          "Updated role",
                        )
                      }
                    >
                      <Text style={[styles.btnText, { color: colors.textPrimary }]}>
                        {acc.role === "admin" ? "Make Member" : "Make Admin"}
                      </Text>
                    </Pressable>
                    {acc.accountStatus === "approved" && (
                      <Pressable
                        style={[
                          styles.smallBtn,
                          { backgroundColor: colors.surface, borderColor: colors.border },
                          lastAdmin && { opacity: 0.4 },
                        ]}
                        disabled={lastAdmin}
                        onPress={() =>
                          void act(
                            { action: "disable_account", targetUid: acc.uid },
                            "Disabled account",
                          )
                        }
                      >
                        <Text style={[styles.btnText, { color: colors.textPrimary }]}>Disable</Text>
                      </Pressable>
                    )}
                    {acc.accountStatus !== "banned" && (
                      <Pressable
                        style={[
                          styles.smallBtn,
                          { backgroundColor: colors.roseSoft, borderColor: colors.roseBorder },
                          lastAdmin && { opacity: 0.4 },
                        ]}
                        disabled={lastAdmin}
                        onPress={() =>
                          void act(
                            { action: "ban_account", targetUid: acc.uid },
                            "Banned account",
                          )
                        }
                      >
                        <Text style={[styles.btnText, { color: colors.roseText }]}>Ban</Text>
                      </Pressable>
                    )}
                    <Pressable
                      style={[
                        styles.banBtn,
                        { backgroundColor: colors.rose },
                        lastAdmin && overview.accounts.length > 1 && { opacity: 0.4 },
                      ]}
                      disabled={lastAdmin && overview.accounts.length > 1}
                      onPress={() =>
                        void act(
                          { action: "delete_account", targetUid: acc.uid },
                          "Deleted account",
                        )
                      }
                    >
                      <Text style={styles.whiteBtnText}>Delete</Text>
                    </Pressable>
                  </View>
                </View>
              );
            })}
          </View>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16, gap: 14, paddingBottom: 28 },
  privacyCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
    gap: 4,
  },
  privacyTitle: { fontWeight: "700", fontSize: 13 },
  sub: { fontSize: 12, lineHeight: 17 },
  msgBox: { borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  msg: { fontSize: 12, fontWeight: "600", textAlign: "center" },
  card: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  heading: { fontSize: 16, fontWeight: "700" },
  row: { flexDirection: "row", gap: 8 },
  toggleBtn: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 12,
    alignItems: "center",
  },
  accRow: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
    gap: 8,
  },
  accHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  accName: { fontSize: 13, fontWeight: "700", flex: 1 },
  badge: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  badgeText: { fontSize: 10, fontWeight: "700", textTransform: "capitalize" },
  roleMeta: { fontSize: 11 },
  actionsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  approveBtn: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  smallBtn: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 11, paddingVertical: 6 },
  banBtn: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  btnText: { fontSize: 11, fontWeight: "600" },
  whiteBtnText: { color: "#FFFFFF", fontSize: 11, fontWeight: "700" },
});
