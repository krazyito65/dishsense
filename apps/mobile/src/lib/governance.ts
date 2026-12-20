import type {
  AccountDirectoryEntry,
  EnrollmentConfig,
  EnrollmentMode,
  UserRole,
} from "@dishsense/shared";
import { getMobileApiBaseUrl, getMobileFirebaseServices, isMobileFirebaseConfigured } from "./firebaseMobile";
export { canUserAccessLogs, isApprovedAdmin } from "./governanceRules";

export interface MobileAdminOverview {
  enrollment: EnrollmentConfig;
  accounts: AccountDirectoryEntry[];
}

export type MobileAdminAction =
  | { action: "get_overview" }
  | { action: "set_enrollment_mode"; enrollmentMode: EnrollmentMode }
  | { action: "set_role"; targetUid: string; role: UserRole }
  | { action: "approve_account"; targetUid: string }
  | { action: "disable_account"; targetUid: string; reason?: string }
  | { action: "ban_account"; targetUid: string; reason?: string; wipeData?: boolean }
  | { action: "unban_account"; targetUid: string }
  | { action: "delete_account"; targetUid: string };

export async function bootstrapMobileAccount(): Promise<{
  account: AccountDirectoryEntry;
  enrollment: EnrollmentConfig;
} | null> {
  if (!isMobileFirebaseConfigured()) return null;
  const { auth } = getMobileFirebaseServices();
  const user = auth.currentUser;
  if (!user) return null;
  const idToken = await user.getIdToken(true);
  const resp = await fetch(`${getMobileApiBaseUrl()}/api/auth/bootstrap`, {
    method: "POST",
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error ?? `Bootstrap failed (${resp.status}).`);
  }
  await user.getIdToken(true);
  return (await resp.json()) as {
    account: AccountDirectoryEntry;
    enrollment: EnrollmentConfig;
  };
}

export async function sendMobileAdminAction(
  payload: MobileAdminAction,
): Promise<MobileAdminOverview> {
  if (!isMobileFirebaseConfigured()) {
    const now = new Date().toISOString();
    return {
      enrollment: {
        enrollmentMode: payload.action === "set_enrollment_mode" ? payload.enrollmentMode : "invite_only",
        updatedAtUtc: now,
      },
      accounts: [
        {
          uid: "demo-user",
          displayName: "Demo Owner (Admin)",
          providers: ["google.com"],
          role: "admin",
          accountStatus: "approved",
          createdAtUtc: now,
          updatedAtUtc: now,
        },
        {
          uid: "demo-pending-1",
          displayName: "Alex Rivera",
          providers: ["google.com"],
          role: "member",
          accountStatus: payload.action === "approve_account" ? "approved" : "pending_approval",
          createdAtUtc: now,
          updatedAtUtc: now,
        },
      ],
    };
  }
  const { auth } = getMobileFirebaseServices();
  const user = auth.currentUser;
  if (!user) throw new Error("Not signed in.");
  const idToken = await user.getIdToken();
  const resp = await fetch(`${getMobileApiBaseUrl()}/api/admin/action`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error ?? `Admin action failed (${resp.status}).`);
  }
  const body = (await resp.json()) as Partial<MobileAdminOverview>;
  if (!body.accounts) {
    return sendMobileAdminAction({ action: "get_overview" });
  }
  return body as MobileAdminOverview;
}
