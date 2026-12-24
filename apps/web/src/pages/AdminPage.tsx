import {
  formatLocalDateTime,
  type AccountDirectoryEntry,
  type EnrollmentMode,
  type UserRole,
} from "@dishsense/shared";
import {
  Ban,
  CheckCircle2,
  Lock,
  RefreshCw,
  Shield,
  ShieldCheck,
  Trash2,
  Unlock,
  UserPlus,
  UserX,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  invokeAdminAction,
  type AdminOverviewPayload,
  type ClientAdminAction,
} from "../lib/dataClient.js";

interface AdminPageProps {
  currentUid: string;
  viewerTimeZone: string;
  onRefresh?: () => Promise<void>;
}

function statusPillClass(status: AccountDirectoryEntry["accountStatus"]): string {
  switch (status) {
    case "approved":
      return "bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/30";
    case "pending_approval":
      return "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30";
    case "disabled":
      return "bg-stone-100 text-stone-600 border-stone-200 dark:bg-stone-800 dark:text-stone-300 dark:border-stone-700";
    case "banned":
      return "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30";
  }
}

export function AdminPage({ currentUid, viewerTimeZone, onRefresh }: AdminPageProps) {
  const [overview, setOverview] = useState<AdminOverviewPayload | null>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<UserRole>("member");
  const [inviteNote, setInviteNote] = useState("");
  const [wipeOnBan, setWipeOnBan] = useState(false);
  const [skipUserEdited, setSkipUserEdited] = useState(true);
  const [confirmBackfill, setConfirmBackfill] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      const next = await invokeAdminAction({ action: "get_overview" });
      setOverview(next);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load admin overview.");
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const runAction = async (action: ClientAdminAction, successText: string) => {
    setBusy(true);
    setMsg(null);
    setError(null);
    try {
      const next = await invokeAdminAction(action);
      setOverview(next);
      setMsg(successText);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleBackfill = async () => {
    setBusy(true);
    setMsg(null);
    setError(null);
    try {
      const next = await invokeAdminAction({
        action: "backfill_all_entries",
        skipUserEdited,
      });
      setOverview(next);
      setConfirmBackfill(false);
      const summary = next.backfill;
      if (summary) {
        const mealWord = summary.queuedCount === 1 ? "meal" : "meals";
        const accountWord = summary.accountCount === 1 ? "account" : "accounts";
        setMsg(
          `Queued ${summary.queuedCount} ${mealWord} across ${summary.accountCount} ${accountWord} for idle-time analysis (${summary.skippedEditedCount} manually edited skipped).`,
        );
      } else {
        setMsg("Backfill queued for idle-time analysis.");
      }
      if (onRefresh) await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Backfill failed.");
    } finally {
      setBusy(false);
    }
  };

  if (!overview) {
    return (
      <div className="py-12 text-center text-sm text-stone-500 dark:text-stone-400">
        {error ? <span className="text-rose-600">{error}</span> : "Loading admin settings..."}
      </div>
    );
  }

  const activeAdminCount = overview.accounts.filter(
    (a) => a.role === "admin" && a.accountStatus === "approved",
  ).length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-stone-900 dark:text-stone-50">
          Admin
        </h1>
        <p className="mt-1 text-sm text-stone-500 dark:text-stone-400">
          Manage who can sign up and moderate accounts without accessing anyone&apos;s private logs.
        </p>
      </div>

      {/* In-App Admin Access Boundary Callout */}
      <section className="flex items-start gap-3 rounded-2xl border border-sky-200 bg-sky-50/70 p-4 dark:border-sky-500/30 dark:bg-sky-950/20">
        <Lock className="mt-0.5 h-5 w-5 shrink-0 text-sky-700 dark:text-sky-400" />
        <div className="text-xs text-sky-950 dark:text-sky-100">
          <p className="font-semibold">In-app access boundary enforced</p>
          <p className="mt-0.5 text-sky-900/80 dark:text-stone-300">
            In-app admins can approve, disable, ban, or delete accounts, but{" "}
            <strong>cannot view any user&apos;s meals, water logs, photos, or goals</strong>{" "}
            through the app or Admin API unless that person shares a read-only link. (DishSense is
            not end-to-end encrypted; Firebase project owners and backend operators still have
            infrastructure access for operations and debugging.)
          </p>
        </div>
      </section>

      {msg && (
        <div className="rounded-2xl border border-teal-200 bg-teal-50 px-4 py-2.5 text-xs font-medium text-teal-800 dark:border-teal-500/30 dark:bg-teal-950/30 dark:text-teal-200">
          {msg}
        </div>
      )}
      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/30 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Enrollment Mode */}
      <section className="soft-card min-w-0 space-y-4 rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-6 dark:border-stone-800 dark:bg-[#1E1B18]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-teal-700 dark:text-teal-400" />
            <h2 className="text-base font-semibold text-stone-900 dark:text-stone-50">
              Sign-Up Access
            </h2>
          </div>
          <span className="text-[11px] text-stone-400">
            Updated {formatLocalDateTime(overview.enrollment.updatedAtUtc, viewerTimeZone)}
          </span>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          {(
            [
              {
                mode: "invite_only" as EnrollmentMode,
                title: "Invite-Only",
                desc: "New accounts wait for approval unless pre-invited below.",
              },
              {
                mode: "open" as EnrollmentMode,
                title: "Open Enrollment",
                desc: "Anyone with a non-banned OAuth account can sign up immediately.",
              },
            ] as const
          ).map((opt) => {
            const selected = overview.enrollment.enrollmentMode === opt.mode;
            return (
              <button
                key={opt.mode}
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction(
                    { action: "set_enrollment_mode", enrollmentMode: opt.mode },
                    `Sign-up access changed to ${opt.title}.`,
                  )
                }
                className={`rounded-2xl border p-4 text-left transition-colors ${
                  selected
                    ? "border-teal-600 bg-teal-50/70 dark:border-teal-500 dark:bg-teal-500/15"
                    : "border-stone-200 bg-[#FAF8F5] hover:border-stone-300 dark:border-stone-700 dark:bg-[#24201C]"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-stone-900 dark:text-stone-50">
                    {opt.title}
                  </span>
                  {selected && (
                    <span className="rounded-full bg-teal-700 px-2 py-0.5 text-[10px] font-semibold text-white dark:bg-teal-500 dark:text-stone-950">
                      Active
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">{opt.desc}</p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Pre-Approve Invite */}
      <section className="soft-card min-w-0 space-y-4 rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-6 dark:border-stone-800 dark:bg-[#1E1B18]">
        <div className="flex items-center gap-2">
          <UserPlus className="h-4 w-4 text-teal-700 dark:text-teal-400" />
          <h2 className="text-base font-semibold text-stone-900 dark:text-stone-50">
            Pre-Approve Email
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="email"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            placeholder="person@example.com"
            className="w-full min-w-0 rounded-xl border border-stone-200 bg-[#FAF8F5] px-3.5 py-2 text-sm text-stone-900 placeholder:text-stone-400 sm:w-auto sm:min-w-[220px] sm:flex-1 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
          />
          <select
            value={inviteRole}
            onChange={(e) => setInviteRole(e.target.value as UserRole)}
            className="rounded-xl border border-stone-200 bg-[#FAF8F5] px-3 py-2 text-sm text-stone-800 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
          >
            <option value="member">Member</option>
            <option value="admin">Admin</option>
          </select>
          <input
            type="text"
            value={inviteNote}
            onChange={(e) => setInviteNote(e.target.value)}
            placeholder="Note (optional)"
            className="w-full min-w-0 rounded-xl border border-stone-200 bg-[#FAF8F5] px-3.5 py-2 text-sm text-stone-900 placeholder:text-stone-400 sm:w-44 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
          />
          <button
            type="button"
            disabled={busy || !inviteEmail.trim()}
            onClick={() => {
              const email = inviteEmail.trim();
              void runAction(
                { action: "create_invite", email, assignRole: inviteRole, note: inviteNote },
                `Pre-approved ${email}.`,
              ).then(() => {
                setInviteEmail("");
                setInviteNote("");
              });
            }}
            className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-40"
          >
            Add
          </button>
        </div>

        {overview.invites.length > 0 && (
          <div className="space-y-2">
            {overview.invites.map((inv) => (
              <div
                key={inv.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200 bg-[#FAF8F5] px-3.5 py-2.5 text-xs dark:border-stone-800 dark:bg-[#24201C]"
              >
                <div>
                  <span className="font-semibold text-stone-900 dark:text-stone-100">
                    {inv.emailNormalized}
                  </span>
                  <span className="ml-2 rounded-full bg-stone-200/80 px-2 py-0.5 text-[10px] font-semibold uppercase text-stone-700 dark:bg-stone-800 dark:text-stone-300">
                    {inv.assignRole}
                  </span>
                  {inv.note && <span className="ml-2 text-stone-500">— {inv.note}</span>}
                </div>
                {!inv.redeemedAtUtc && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(
                        { action: "revoke_invite", inviteId: inv.id },
                        "Invite removed.",
                      )
                    }
                    className="rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50 dark:border-rose-500/40 dark:bg-stone-900 dark:text-rose-300"
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Data Maintenance — Zero-Knowledge Backfill */}
      <section className="soft-card min-w-0 space-y-4 rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-6 dark:border-stone-800 dark:bg-[#1E1B18]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <RefreshCw className="h-4 w-4 text-teal-700 dark:text-teal-400" />
              <h2 className="text-base font-semibold text-stone-900 dark:text-stone-50">
                Data Maintenance — Backfill All Meals
              </h2>
            </div>
            <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
              Re-queues completed and failed meals across all approved accounts for idle-time PC
              analysis without exposing anyone&apos;s logs.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200/80 bg-[#FAF8F5] p-4 dark:border-stone-800 dark:bg-[#24201C]">
          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-stone-700 dark:text-stone-200">
            <input
              type="checkbox"
              checked={skipUserEdited}
              onChange={(e) => setSkipUserEdited(e.target.checked)}
              className="accent-teal-700"
            />
            Skip manually edited meals
          </label>

          {confirmBackfill ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleBackfill()}
                className="rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                Confirm Backfill
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmBackfill(false)}
                className="rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-medium text-stone-600 hover:bg-stone-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmBackfill(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 dark:bg-teal-600 dark:hover:bg-teal-500"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Queue Backfill
            </button>
          )}
        </div>
      </section>

      {/* Account Directory */}
      <section className="soft-card min-w-0 space-y-4 rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-6 dark:border-stone-800 dark:bg-[#1E1B18]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-teal-700 dark:text-teal-400" />
            <h2 className="text-base font-semibold text-stone-900 dark:text-stone-50">
              Accounts ({overview.accounts.length})
            </h2>
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-xs text-stone-600 dark:text-stone-300">
            <input
              type="checkbox"
              checked={wipeOnBan}
              onChange={(e) => setWipeOnBan(e.target.checked)}
              className="accent-rose-600"
            />
            Wipe user data when banning
          </label>
        </div>

        <div className="space-y-3">
          {overview.accounts.map((acc) => {
            const isSelf = acc.uid === currentUid;
            const isLastActiveAdmin =
              acc.role === "admin" && acc.accountStatus === "approved" && activeAdminCount <= 1;

            return (
              <div
                key={acc.uid}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200/80 bg-[#FAF8F5] p-4 text-xs dark:border-stone-800 dark:bg-[#24201C]"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-stone-900 dark:text-stone-50">
                      {acc.displayName || acc.email || acc.uid}
                    </span>
                    {isSelf && (
                      <span className="rounded-full bg-stone-200/70 px-2 py-0.5 text-[10px] font-medium text-stone-700 dark:bg-stone-800 dark:text-stone-300">
                        You
                      </span>
                    )}
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold capitalize ${statusPillClass(
                        acc.accountStatus,
                      )}`}
                    >
                      {acc.accountStatus.replace(/_/g, " ")}
                    </span>
                    <span className="rounded-full bg-stone-200/60 px-2 py-0.5 text-[10px] font-semibold uppercase text-stone-700 dark:bg-stone-800 dark:text-stone-300">
                      {acc.role}
                    </span>
                  </div>
                  <p className="break-all text-[11px] text-stone-500 dark:text-stone-400">
                    {acc.email ?? "No email"} · Joined{" "}
                    {formatLocalDateTime(acc.createdAtUtc, viewerTimeZone)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(acc.accountStatus === "pending_approval" || acc.accountStatus === "disabled") && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          { action: "approve_account", targetUid: acc.uid },
                          `Approved ${acc.displayName || acc.uid}.`,
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-xl bg-teal-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-teal-800"
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      Approve
                    </button>
                  )}

                  {acc.accountStatus !== "banned" && (
                    <button
                      type="button"
                      disabled={busy || (acc.role === "admin" && isLastActiveAdmin)}
                      onClick={() =>
                        void runAction(
                          {
                            action: "set_role",
                            targetUid: acc.uid,
                            role: acc.role === "admin" ? "member" : "admin",
                          },
                          `Updated role for ${acc.displayName || acc.uid}.`,
                        )
                      }
                      className="rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-[11px] font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-40 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
                    >
                      {acc.role === "admin" ? "Remove Admin" : "Make Admin"}
                    </button>
                  )}

                  {acc.accountStatus === "approved" && (
                    <button
                      type="button"
                      disabled={busy || isLastActiveAdmin}
                      onClick={() =>
                        void runAction(
                          {
                            action: "disable_account",
                            targetUid: acc.uid,
                            reason: "Disabled by admin",
                          },
                          `Disabled ${acc.displayName || acc.uid}.`,
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-[11px] font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-40 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
                    >
                      <UserX className="h-3 w-3" />
                      Disable
                    </button>
                  )}

                  {acc.accountStatus === "banned" ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          { action: "unban_account", targetUid: acc.uid },
                          `Unbanned ${acc.displayName || acc.uid}.`,
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-[11px] font-medium text-amber-900"
                    >
                      <Unlock className="h-3 w-3" />
                      Unban
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy || isLastActiveAdmin}
                      onClick={() =>
                        void runAction(
                          {
                            action: "ban_account",
                            targetUid: acc.uid,
                            reason: "Banned by admin",
                            wipeData: wipeOnBan,
                          },
                          `Banned ${acc.displayName || acc.uid}.`,
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-300"
                    >
                      <Ban className="h-3 w-3" />
                      Ban
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={busy || (isLastActiveAdmin && overview.accounts.length > 1)}
                    onClick={() => {
                      if (
                        typeof window !== "undefined" &&
                        !window.confirm(
                          `Permanently delete ${acc.displayName || acc.uid} and wipe all their data?`,
                        )
                      ) {
                        return;
                      }
                      void runAction(
                        { action: "delete_account", targetUid: acc.uid },
                        `Deleted ${acc.displayName || acc.uid}.`,
                      );
                    }}
                    className="inline-flex items-center gap-1 rounded-xl bg-rose-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:opacity-40"
                  >
                    <Trash2 className="h-3 w-3" />
                    Delete
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
