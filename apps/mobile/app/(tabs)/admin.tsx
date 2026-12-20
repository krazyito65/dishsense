import type { AccountDirectoryEntry, EnrollmentMode } from "@dishsense/shared";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import {
  sendMobileAdminAction,
  type MobileAdminAction,
  type MobileAdminOverview,
} from "../../src/lib/governance";

export default function AdminScreen() {
  const [overview, setOverview] = useState<MobileAdminOverview | null>(null);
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

  const activeAdminCount =
    overview?.accounts.filter((a) => a.role === "admin" && a.accountStatus === "approved").length ??
    0;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.privacyCard}>
        <Text style={styles.privacyTitle}>Strict Zero-Knowledge Privacy</Text>
        <Text style={styles.sub}>
          Admins manage enrollment, roles, and account moderation only. Admins cannot view any
          user&apos;s meals, water logs, photos, or nutrition goals without an explicit Share Link.
        </Text>
      </View>

      {msg && <Text style={styles.msg}>{msg}</Text>}

      {overview && (
        <>
          <View style={styles.card}>
            <Text style={styles.heading}>Enrollment Mode</Text>
            <View style={styles.row}>
              {(["invite_only", "open"] as EnrollmentMode[]).map((mode) => {
                const selected = overview.enrollment.enrollmentMode === mode;
                return (
                  <Pressable
                    key={mode}
                    style={[styles.toggleBtn, selected && styles.toggleBtnActive]}
                    onPress={() =>
                      void act(
                        { action: "set_enrollment_mode", enrollmentMode: mode },
                        `Enrollment set to ${mode}.`,
                      )
                    }
                  >
                    <Text style={styles.btnText}>
                      {mode === "invite_only" ? "Invite-Only" : "Open"}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.card}>
            <Text style={styles.heading}>Accounts ({overview.accounts.length})</Text>
            {overview.accounts.map((acc: AccountDirectoryEntry) => {
              const lastAdmin =
                acc.role === "admin" &&
                acc.accountStatus === "approved" &&
                activeAdminCount <= 1;
              return (
                <View key={acc.uid} style={styles.accRow}>
                  <Text style={styles.accName}>
                    {acc.displayName || acc.email || acc.uid} ({acc.role} · {acc.accountStatus})
                  </Text>
                  <View style={styles.actionsWrap}>
                    {acc.accountStatus !== "approved" && (
                      <Pressable
                        style={styles.approveBtn}
                        onPress={() =>
                          void act(
                            { action: "approve_account", targetUid: acc.uid },
                            `Approved ${acc.displayName || acc.uid}`,
                          )
                        }
                      >
                        <Text style={styles.btnText}>Approve</Text>
                      </Pressable>
                    )}
                    <Pressable
                      style={[styles.smallBtn, acc.role === "admin" && lastAdmin && { opacity: 0.4 }]}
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
                      <Text style={styles.btnText}>
                        {acc.role === "admin" ? "Make Member" : "Make Admin"}
                      </Text>
                    </Pressable>
                    {acc.accountStatus === "approved" && (
                      <Pressable
                        style={[styles.smallBtn, lastAdmin && { opacity: 0.4 }]}
                        disabled={lastAdmin}
                        onPress={() =>
                          void act(
                            { action: "disable_account", targetUid: acc.uid },
                            "Disabled account",
                          )
                        }
                      >
                        <Text style={styles.btnText}>Disable</Text>
                      </Pressable>
                    )}
                    {acc.accountStatus !== "banned" && (
                      <Pressable
                        style={[styles.banBtn, lastAdmin && { opacity: 0.4 }]}
                        disabled={lastAdmin}
                        onPress={() =>
                          void act(
                            { action: "ban_account", targetUid: acc.uid },
                            "Banned account",
                          )
                        }
                      >
                        <Text style={styles.btnText}>Ban</Text>
                      </Pressable>
                    )}
                    <Pressable
                      style={[
                        styles.banBtn,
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
                      <Text style={styles.btnText}>Delete</Text>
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
  container: { flex: 1, backgroundColor: "#020617" },
  content: { padding: 16, gap: 12 },
  privacyCard: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#0284c7",
    backgroundColor: "rgba(12,74,110,0.25)",
    padding: 12,
    gap: 4,
  },
  privacyTitle: { color: "#e0f2fe", fontWeight: "700", fontSize: 13 },
  sub: { color: "#cbd5e1", fontSize: 11 },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#1e293b",
    backgroundColor: "#0f172a",
    padding: 14,
    gap: 10,
  },
  heading: { color: "#f8fafc", fontSize: 15, fontWeight: "700" },
  row: { flexDirection: "row", gap: 8 },
  toggleBtn: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#334155",
    paddingVertical: 10,
    alignItems: "center",
  },
  toggleBtnActive: { borderColor: "#10b981", backgroundColor: "rgba(16,185,129,0.2)" },
  accRow: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#1e293b",
    backgroundColor: "#020617",
    padding: 10,
    gap: 8,
  },
  accName: { color: "#f8fafc", fontSize: 12, fontWeight: "600" },
  actionsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  approveBtn: { backgroundColor: "#059669", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  smallBtn: { borderWidth: 1, borderColor: "#475569", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  banBtn: { backgroundColor: "#be123c", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  btnText: { color: "#ffffff", fontSize: 11, fontWeight: "600" },
  msg: { color: "#6ee7b7", fontSize: 12, textAlign: "center" },
});
