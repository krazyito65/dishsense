import {
  DEFAULT_AI_BACKEND_CONFIG,
  normalizeGeminiThinkingLevel,
  type AccountDirectoryEntry,
  type AiBackendConfig,
  type AiBackendMode,
  type EnrollmentConfig,
  type EnrollmentMode,
  type GeminiModelId,
  type GeminiThinkingLevel,
  type PreApprovedInvite,
  type UserRole,
} from "@dishsense/shared";
import { hashIdentifier } from "./crypto.js";

/**
 * Normalize email for invite matching and ban-list hashing.
 */
export function normalizeEmail(email?: string): string | undefined {
  const clean = email?.trim().toLowerCase();
  return clean ? clean : undefined;
}

export function uidBanKey(uid: string): string {
  return `uid_${hashIdentifier(uid)}`;
}

export function emailBanKey(emailNormalized: string): string {
  return `email_${hashIdentifier(emailNormalized)}`;
}

export interface BootstrapCaller {
  uid: string;
  sign_in_provider?: string;
  email?: string;
  displayName?: string;
  providers: string[];
}

export interface BootstrapTransaction {
  getEnrollmentConfig: () => Promise<EnrollmentConfig | null>;
  setEnrollmentConfig: (config: EnrollmentConfig) => Promise<void>;
  getAccountDirectoryEntry: (uid: string) => Promise<AccountDirectoryEntry | null>;
  setAccountDirectoryEntry: (entry: AccountDirectoryEntry) => Promise<void>;
  countAccounts: () => Promise<number>;
  findActiveInviteByEmail: (emailNormalized: string) => Promise<PreApprovedInvite | null>;
  markInviteRedeemed: (inviteId: string, uid: string, redeemedAtUtc: string) => Promise<void>;
}

export interface BootstrapDeps {
  getNowUtc: () => string;
  isIdentityBanned: (uid: string, emailNormalized?: string) => Promise<boolean>;
  runTransaction: <T>(fn: (tx: BootstrapTransaction) => Promise<T>) => Promise<T>;
  syncCustomClaims: (
    uid: string,
    claims: { role: UserRole; accountStatus: AccountDirectoryEntry["accountStatus"] },
  ) => Promise<void>;
}

export interface GovernanceApiResult {
  status: number;
  body: Record<string, unknown>;
}

export async function handleBootstrapAccountSession(
  deps: BootstrapDeps,
  caller: BootstrapCaller | null,
): Promise<GovernanceApiResult> {
  if (!caller?.uid) {
    return { status: 401, body: { error: "UNAUTHENTICATED" } };
  }
  if (caller.sign_in_provider === "anonymous" || caller.sign_in_provider === "password") {
    return { status: 403, body: { error: "FORBIDDEN_PROVIDER" } };
  }

  const emailNormalized = normalizeEmail(caller.email);
  if (await deps.isIdentityBanned(caller.uid, emailNormalized)) {
    return { status: 403, body: { error: "ACCOUNT_BANNED" } };
  }

  const nowUtc = deps.getNowUtc();

  const txResult = await deps.runTransaction<
    | { kind: "blocked"; status: number; error: string }
    | {
        kind: "ok";
        account: AccountDirectoryEntry;
        enrollment: EnrollmentConfig;
        bootstrappedFirstAdmin: boolean;
      }
  >(async (tx) => {
    const existing = await tx.getAccountDirectoryEntry(caller.uid);
    const currentConfig = await tx.getEnrollmentConfig();

    if (existing) {
      if (existing.accountStatus === "banned") {
        return { kind: "blocked", status: 403, error: "ACCOUNT_BANNED" };
      }
      if (existing.accountStatus === "disabled") {
        return { kind: "blocked", status: 403, error: "ACCOUNT_DISABLED" };
      }
      const updated: AccountDirectoryEntry = {
        ...existing,
        email: emailNormalized ?? existing.email,
        displayName: caller.displayName ?? existing.displayName,
        providers: caller.providers.length > 0 ? caller.providers : existing.providers,
        updatedAtUtc: nowUtc,
      };
      await tx.setAccountDirectoryEntry(updated);
      const effectiveConfig: EnrollmentConfig = currentConfig ?? {
        enrollmentMode: "invite_only",
        updatedAtUtc: nowUtc,
      };
      return {
        kind: "ok",
        account: updated,
        enrollment: effectiveConfig,
        bootstrappedFirstAdmin: false,
      };
    }

    const totalAccounts = await tx.countAccounts();
    const isFirstEverUser = !currentConfig?.bootstrappedByUid && totalAccounts === 0;

    if (isFirstEverUser) {
      const enrollment: EnrollmentConfig = {
        enrollmentMode: "invite_only",
        bootstrappedByUid: caller.uid,
        bootstrappedAtUtc: nowUtc,
        updatedAtUtc: nowUtc,
        updatedByUid: caller.uid,
      };
      const account: AccountDirectoryEntry = {
        uid: caller.uid,
        email: emailNormalized,
        displayName: caller.displayName,
        providers: caller.providers.length > 0 ? caller.providers : ["google.com"],
        role: "admin",
        accountStatus: "approved",
        createdAtUtc: nowUtc,
        updatedAtUtc: nowUtc,
        approvedAtUtc: nowUtc,
        approvedByUid: caller.uid,
      };
      await tx.setEnrollmentConfig(enrollment);
      await tx.setAccountDirectoryEntry(account);
      return {
        kind: "ok",
        account,
        enrollment,
        bootstrappedFirstAdmin: true,
      };
    }

    const enrollment: EnrollmentConfig = currentConfig ?? {
      enrollmentMode: "invite_only",
      updatedAtUtc: nowUtc,
    };

    const invite = emailNormalized ? await tx.findActiveInviteByEmail(emailNormalized) : null;
    let role: UserRole = "member";
    let accountStatus: AccountDirectoryEntry["accountStatus"] = "pending_approval";
    let approvedAtUtc: string | undefined;
    let approvedByUid: string | undefined;

    if (invite) {
      role = invite.assignRole;
      accountStatus = "approved";
      approvedAtUtc = nowUtc;
      approvedByUid = invite.createdByUid;
      await tx.markInviteRedeemed(invite.id, caller.uid, nowUtc);
    } else if (enrollment.enrollmentMode === "open") {
      accountStatus = "approved";
      approvedAtUtc = nowUtc;
      approvedByUid = "open_enrollment";
    }

    const account: AccountDirectoryEntry = {
      uid: caller.uid,
      email: emailNormalized,
      displayName: caller.displayName,
      providers: caller.providers.length > 0 ? caller.providers : ["google.com"],
      role,
      accountStatus,
      createdAtUtc: nowUtc,
      updatedAtUtc: nowUtc,
      ...(approvedAtUtc ? { approvedAtUtc } : {}),
      ...(approvedByUid ? { approvedByUid } : {}),
    };
    await tx.setAccountDirectoryEntry(account);
    return {
      kind: "ok",
      account,
      enrollment,
      bootstrappedFirstAdmin: false,
    };
  });

  if (txResult.kind === "blocked") {
    return { status: txResult.status, body: { error: txResult.error } };
  }

  await deps.syncCustomClaims(txResult.account.uid, {
    role: txResult.account.role,
    accountStatus: txResult.account.accountStatus,
  });

  return {
    status: 200,
    body: {
      account: txResult.account,
      enrollment: txResult.enrollment,
      bootstrappedFirstAdmin: txResult.bootstrappedFirstAdmin,
    },
  };
}

// --- Zero-Knowledge Admin Management (NO read access to /users/{uid}/** content!) ---

export interface BackfillSummary {
  queuedCount: number;
  skippedEditedCount: number;
  accountCount: number;
}

export type AdminActionRequest =
  | { action: "get_overview" }
  | { action: "set_enrollment_mode"; enrollmentMode: EnrollmentMode }
  | {
      action: "set_ai_backend";
      mode: AiBackendMode;
      geminiModel?: GeminiModelId;
      geminiThinkingLevel?: GeminiThinkingLevel;
      enableGoogleSearchGrounding?: boolean;
    }
  | { action: "create_invite"; email: string; assignRole?: UserRole; note?: string }
  | { action: "revoke_invite"; inviteId: string }
  | { action: "backfill_all_entries"; skipUserEdited?: boolean }
  | { action: "set_role"; targetUid: string; role: UserRole }
  | { action: "approve_account"; targetUid: string }
  | { action: "disable_account"; targetUid: string; reason?: string }
  | { action: "ban_account"; targetUid: string; reason?: string; wipeData?: boolean }
  | { action: "unban_account"; targetUid: string }
  | { action: "delete_account"; targetUid: string };

/**
 * Notice: AdminGovernanceDeps intentionally exposes ZERO methods to read any user's
 * meals, water logs, meal photos, voice transcripts, or nutrition targets.
 */
export interface AdminGovernanceDeps {
  getNowUtc: () => string;
  generateId: () => string;
  getEnrollmentConfig: () => Promise<EnrollmentConfig>;
  setEnrollmentConfig: (config: EnrollmentConfig) => Promise<void>;
  getAiBackendConfig?: () => Promise<AiBackendConfig>;
  setAiBackendConfig?: (config: AiBackendConfig) => Promise<void>;
  getAccountDirectoryEntry: (uid: string) => Promise<AccountDirectoryEntry | null>;
  listAccounts: () => Promise<AccountDirectoryEntry[]>;
  setAccountDirectoryEntry: (entry: AccountDirectoryEntry) => Promise<void>;
  deleteAccountDirectoryEntry: (uid: string) => Promise<void>;
  listInvites: () => Promise<PreApprovedInvite[]>;
  setInvite: (invite: PreApprovedInvite) => Promise<void>;
  deleteInvite: (inviteId: string) => Promise<void>;
  countBans: () => Promise<number>;
  addBanKeys: (keys: string[], meta: { uid: string; bannedAtUtc: string; reason?: string }) => Promise<void>;
  removeBanKeys: (keys: string[]) => Promise<void>;
  syncCustomClaims: (
    uid: string,
    claims: { role: UserRole; accountStatus: AccountDirectoryEntry["accountStatus"] },
  ) => Promise<void>;
  setAuthUserDisabled: (uid: string, disabled: boolean) => Promise<void>;
  revokeRefreshTokens: (uid: string) => Promise<void>;
  // Blind erasure helpers (delete without returning content)
  deleteShareTokensForUser: (uid: string) => Promise<number>;
  recursiveDeleteUserDoc: (uid: string) => Promise<void>;
  deleteStoragePrefix: (prefix: string) => Promise<void>;
  deleteAuthUser: (uid: string) => Promise<void>;
  // Blind backfill helper (re-queues qualifying entries for idle-time processing without returning user content)
  backfillApprovedEntries: (
    approvedUids: string[],
    options: { skipUserEdited: boolean },
  ) => Promise<BackfillSummary>;
}

function countActiveApprovedAdmins(accounts: readonly AccountDirectoryEntry[]): number {
  return accounts.filter((a) => a.role === "admin" && a.accountStatus === "approved").length;
}

export async function handleAdminAction(
  deps: AdminGovernanceDeps,
  callerUid: string | null,
  req: AdminActionRequest,
): Promise<GovernanceApiResult> {
  if (!callerUid) {
    return { status: 401, body: { error: "UNAUTHENTICATED" } };
  }
  const callerEntry = await deps.getAccountDirectoryEntry(callerUid);
  if (
    !callerEntry ||
    callerEntry.accountStatus !== "approved" ||
    callerEntry.role !== "admin"
  ) {
    return { status: 403, body: { error: "ADMIN_REQUIRED" } };
  }

  const nowUtc = deps.getNowUtc();

const VALID_GEMINI_MODELS = new Set<GeminiModelId>([
  "gemini-helium",
  "gemini-4-neon",
  "gemini-2.5-flash",
]);
const VALID_THINKING_LEVELS = new Set<GeminiThinkingLevel>(["minimal", "low", "medium", "high"]);

function defaultAiBackend(nowUtc: string): AiBackendConfig {
  return { ...DEFAULT_AI_BACKEND_CONFIG, updatedAtUtc: nowUtc };
}

  if (req.action === "get_overview") {
    const [enrollment, aiBackend, accounts, invites, bannedCount] = await Promise.all([
      deps.getEnrollmentConfig(),
      deps.getAiBackendConfig ? deps.getAiBackendConfig() : Promise.resolve(defaultAiBackend(nowUtc)),
      deps.listAccounts(),
      deps.listInvites(),
      deps.countBans(),
    ]);
    return {
      status: 200,
      body: { enrollment, aiBackend, accounts, invites, bannedCount },
    };
  }

  if (req.action === "set_ai_backend") {
    if (req.mode !== "local_worker" && req.mode !== "cloud_gemini") {
      return { status: 400, body: { error: "INVALID_AI_BACKEND_MODE" } };
    }
    const current = deps.getAiBackendConfig
      ? await deps.getAiBackendConfig()
      : defaultAiBackend(nowUtc);
    const geminiModel = req.geminiModel ?? current.geminiModel;
    if (!VALID_GEMINI_MODELS.has(geminiModel)) {
      return { status: 400, body: { error: "INVALID_GEMINI_MODEL" } };
    }
    const requestedLevel = req.geminiThinkingLevel ?? current.geminiThinkingLevel;
    if (!VALID_THINKING_LEVELS.has(requestedLevel)) {
      return { status: 400, body: { error: "INVALID_GEMINI_THINKING_LEVEL" } };
    }
    const geminiThinkingLevel = normalizeGeminiThinkingLevel(geminiModel, requestedLevel);
    const updated: AiBackendConfig = {
      mode: req.mode,
      geminiModel,
      geminiThinkingLevel,
      enableGoogleSearchGrounding:
        req.enableGoogleSearchGrounding ?? current.enableGoogleSearchGrounding,
      updatedAtUtc: nowUtc,
      updatedByUid: callerUid,
    };
    if (deps.setAiBackendConfig) {
      await deps.setAiBackendConfig(updated);
    }
    return { status: 200, body: { aiBackend: updated } };
  }

  if (req.action === "set_enrollment_mode") {
    if (req.enrollmentMode !== "invite_only" && req.enrollmentMode !== "open") {
      return { status: 400, body: { error: "INVALID_ENROLLMENT_MODE" } };
    }
    const current = await deps.getEnrollmentConfig();
    const updated: EnrollmentConfig = {
      ...current,
      enrollmentMode: req.enrollmentMode,
      updatedAtUtc: nowUtc,
      updatedByUid: callerUid,
    };
    await deps.setEnrollmentConfig(updated);
    return { status: 200, body: { enrollment: updated } };
  }

  if (req.action === "create_invite") {
    const emailNormalized = normalizeEmail(req.email);
    if (!emailNormalized || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNormalized)) {
      return { status: 400, body: { error: "INVALID_EMAIL" } };
    }
    const invite: PreApprovedInvite = {
      id: deps.generateId(),
      emailNormalized,
      assignRole: req.assignRole === "admin" ? "admin" : "member",
      note: req.note?.trim().slice(0, 200) || undefined,
      createdByUid: callerUid,
      createdAtUtc: nowUtc,
    };
    await deps.setInvite(invite);
    return { status: 200, body: { invite } };
  }

  if (req.action === "revoke_invite") {
    await deps.deleteInvite(req.inviteId);
    return { status: 200, body: { revoked: true, inviteId: req.inviteId } };
  }

  if (req.action === "backfill_all_entries") {
    const skipUserEdited = req.skipUserEdited !== false;
    const allAccountsForBackfill = await deps.listAccounts();
    const approvedUids = allAccountsForBackfill
      .filter((a) => a.accountStatus === "approved")
      .map((a) => a.uid);
    const backfill = await deps.backfillApprovedEntries(approvedUids, { skipUserEdited });
    return { status: 200, body: { backfill } };
  }

  const target = await deps.getAccountDirectoryEntry(req.targetUid);
  if (!target) {
    return { status: 404, body: { error: "TARGET_ACCOUNT_NOT_FOUND" } };
  }

  const allAccounts = await deps.listAccounts();
  const isTargetLastActiveAdmin =
    target.role === "admin" &&
    target.accountStatus === "approved" &&
    countActiveApprovedAdmins(allAccounts) <= 1;

  if (req.action === "set_role") {
    if (req.role !== "admin" && req.role !== "member") {
      return { status: 400, body: { error: "INVALID_ROLE" } };
    }
    if (req.role === "member" && isTargetLastActiveAdmin) {
      return { status: 400, body: { error: "LAST_ADMIN_PROTECTED" } };
    }
    const updated: AccountDirectoryEntry = {
      ...target,
      role: req.role,
      updatedAtUtc: nowUtc,
    };
    await deps.setAccountDirectoryEntry(updated);
    await deps.syncCustomClaims(target.uid, {
      role: updated.role,
      accountStatus: updated.accountStatus,
    });
    return { status: 200, body: { account: updated } };
  }

  if (req.action === "approve_account") {
    const updated: AccountDirectoryEntry = {
      ...target,
      accountStatus: "approved",
      statusReason: undefined,
      approvedAtUtc: nowUtc,
      approvedByUid: callerUid,
      updatedAtUtc: nowUtc,
    };
    await deps.setAccountDirectoryEntry(updated);
    await deps.setAuthUserDisabled(target.uid, false);
    await deps.syncCustomClaims(target.uid, {
      role: updated.role,
      accountStatus: updated.accountStatus,
    });
    return { status: 200, body: { account: updated } };
  }

  if (req.action === "disable_account") {
    if (isTargetLastActiveAdmin) {
      return { status: 400, body: { error: "LAST_ADMIN_PROTECTED" } };
    }
    const updated: AccountDirectoryEntry = {
      ...target,
      accountStatus: "disabled",
      statusReason: req.reason?.trim().slice(0, 300) || undefined,
      updatedAtUtc: nowUtc,
    };
    await deps.setAccountDirectoryEntry(updated);
    await deps.setAuthUserDisabled(target.uid, true);
    await deps.revokeRefreshTokens(target.uid);
    await deps.syncCustomClaims(target.uid, {
      role: updated.role,
      accountStatus: updated.accountStatus,
    });
    return { status: 200, body: { account: updated } };
  }

  if (req.action === "ban_account") {
    if (isTargetLastActiveAdmin) {
      return { status: 400, body: { error: "LAST_ADMIN_PROTECTED" } };
    }
    const keys = [uidBanKey(target.uid)];
    const normEmail = normalizeEmail(target.email);
    if (normEmail) {
      keys.push(emailBanKey(normEmail));
    }
    const reason = req.reason?.trim().slice(0, 300) || undefined;
    await deps.addBanKeys(keys, { uid: target.uid, bannedAtUtc: nowUtc, reason });
    const updated: AccountDirectoryEntry = {
      ...target,
      accountStatus: "banned",
      statusReason: reason,
      updatedAtUtc: nowUtc,
    };
    await deps.setAccountDirectoryEntry(updated);
    await deps.setAuthUserDisabled(target.uid, true);
    await deps.revokeRefreshTokens(target.uid);
    await deps.syncCustomClaims(target.uid, {
      role: updated.role,
      accountStatus: updated.accountStatus,
    });

    let wipedData = false;
    if (req.wipeData) {
      await deps.deleteShareTokensForUser(target.uid);
      await deps.recursiveDeleteUserDoc(target.uid);
      await deps.deleteStoragePrefix(`users/${target.uid}/`);
      wipedData = true;
    }
    return { status: 200, body: { account: updated, wipedData } };
  }

  if (req.action === "unban_account") {
    const keys = [uidBanKey(target.uid)];
    const normEmail = normalizeEmail(target.email);
    if (normEmail) {
      keys.push(emailBanKey(normEmail));
    }
    await deps.removeBanKeys(keys);
    const updated: AccountDirectoryEntry = {
      ...target,
      accountStatus: "disabled",
      statusReason: undefined,
      updatedAtUtc: nowUtc,
    };
    await deps.setAccountDirectoryEntry(updated);
    await deps.setAuthUserDisabled(target.uid, false);
    await deps.syncCustomClaims(target.uid, {
      role: updated.role,
      accountStatus: updated.accountStatus,
    });
    return { status: 200, body: { account: updated } };
  }

  // delete_account
  if (isTargetLastActiveAdmin && allAccounts.length > 1) {
    return { status: 400, body: { error: "LAST_ADMIN_PROTECTED" } };
  }
  const deletedTokens = await deps.deleteShareTokensForUser(target.uid);
  await deps.recursiveDeleteUserDoc(target.uid);
  await deps.deleteStoragePrefix(`users/${target.uid}/`);
  await deps.deleteAccountDirectoryEntry(target.uid);
  await deps.deleteAuthUser(target.uid);
  return {
    status: 200,
    body: { deleted: true, targetUid: target.uid, deletedShareTokens: deletedTokens },
  };
}
