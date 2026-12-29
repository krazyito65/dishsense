import fs from "node:fs";
import path from "node:path";
import {
  emptyNutrientProfile,
  type AccountDirectoryEntry,
  type AiBackendConfig,
  type EnrollmentConfig,
  type FoodEntry,
  type PreApprovedInvite,
} from "@dishsense/shared";
import { describe, expect, it } from "vitest";
import { handleDeleteUserAccount } from "../src/accountDeletion.js";
import {
  emailBanKey,
  handleAdminAction,
  handleBootstrapAccountSession,
  uidBanKey,
} from "../src/adminGovernance.js";
import {
  analyzeEntryInCloud,
  callGeminiGenerateContent,
  postprocessCloudAnalysis,
  stripReceiptPii,
} from "../src/cloudAnalyzer.js";
import { generateShareToken, hashShareToken } from "../src/crypto.js";
import { buildClarificationNotification } from "../src/notifications.js";
import {
  handleGetSharedLogData,
  syncShareLinkToTokenRecord,
  type ShareTokenRecord,
} from "../src/shareApi.js";

function sampleEntry(loggedAtUtc: string, status: FoodEntry["status"] = "completed"): FoodEntry {
  return {
    id: "e-1",
    loggedAtUtc,
    createdAtUtc: loggedAtUtc,
    mealSlot: "lunch",
    status,
    forceProcess: false,
    rawInput: {
      text: "Orange chicken",
      barcodes: [],
      photoPaths: ["users/u1/entries/e-1/meal.jpg"],
    },
    clarifications: [],
    items: [],
    totals: { ...emptyNutrientProfile(), protein_g: 28, carbs_g: 48, sodium_mg: 910 },
    userEdited: false,
  };
}

describe("SHA3-256 Share Token API", () => {
  it("validates active tokens, signs photos when enabled, strips raw paths, and tracks access", async () => {
    const { token, tokenHash } = generateShareToken();
    const store = new Map<string, ShareTokenRecord>([
      [
        tokenHash,
        {
          ownerUid: "u1",
          linkId: "link-1",
          label: "Dr. Review",
          includePhotos: true,
          dateFromUtc: "2026-12-01T00:00:00.000Z",
          dateToUtc: "2026-12-31T23:59:59.000Z",
        },
      ],
    ]);
    let accessCount = 0;

    const deps = {
      getNowUtc: () => "2026-12-19T20:00:00.000Z",
      getShareTokenRecord: async (h: string) => store.get(h) ?? null,
      getOwnerProfile: async () => ({
        recordedTimezone: "America/Chicago",
        pinnedMetrics: ["protein_g", "carbs_g", "sodium_mg", "water_ml"],
        goals: {},
        goalHistory: [
          {
            effectiveFromDay: "2026-12-01",
            goals: { protein_g: { mode: "min_goal" as const, target: 90 } },
            updatedAtUtc: "2026-12-01T12:00:00.000Z",
          },
        ],
        unitPrefs: { waterUnit: "fl_oz" as const, sodiumDisplay: "sodium_mg" as const },
      }),
      getCompletedEntries: async () => [sampleEntry("2026-12-19T18:00:00.000Z")],
      getWaterLogs: async () => [],
      signPhotoReadUrl: async (p: string) => `https://signed.local/${p}?exp=900`,
      recordShareAccess: async () => {
        accessCount += 1;
      },
    };

    const ok = await handleGetSharedLogData(deps, { token });
    expect(ok.status).toBe(200);
    expect(accessCount).toBe(1);
    const returnedProfile = ok.body.profile as { goalHistory?: Array<{ effectiveFromDay: string }> };
    expect(returnedProfile.goalHistory?.[0]?.effectiveFromDay).toBe("2026-12-01");
    const returnedEntries = ok.body.entries as Array<Record<string, unknown>>;
    expect((returnedEntries[0]?.rawInput as { photoPaths: string[] }).photoPaths).toEqual([]);
    expect(returnedEntries[0]?.photoUrls).toEqual(["https://signed.local/users/u1/entries/e-1/meal.jpg?exp=900"]);

    // Revoke and confirm immediate 403
    store.set(tokenHash, { ...store.get(tokenHash)!, revokedAtUtc: "2026-12-19T21:00:00.000Z" });
    const revoked = await handleGetSharedLogData(deps, { token });
    expect(revoked.status).toBe(403);
    expect(revoked.body.error).toBe("TOKEN_REVOKED");

    // Expired token -> 403
    const expired = generateShareToken();
    store.set(hashShareToken(expired.token), {
      ownerUid: "u1",
      linkId: "link-2",
      label: "Expired",
      includePhotos: false,
      expiresAtUtc: "2026-12-18T00:00:00.000Z",
    });
    const expRes = await handleGetSharedLogData(deps, { token: expired.token });
    expect(expRes.status).toBe(403);
    expect(expRes.body.error).toBe("TOKEN_EXPIRED");
  });
});

describe("Account Deletion Cascade", () => {
  it("requires fresh re-auth and DELETE confirmation, then purges everything", async () => {
    const state = {
      shareTokens: new Set(["t1", "t2"]),
      userDocs: new Set(["users/u1"]),
      storageFiles: new Set(["users/u1/entries/e1/photo.jpg"]),
      authUsers: new Set(["u1"]),
    };
    const deps = {
      getNowEpochSec: () => 1_000_000,
      deleteShareTokensForUser: async () => {
        const count = state.shareTokens.size;
        state.shareTokens.clear();
        return count;
      },
      recursiveDeleteUserDoc: async (uid: string) => {
        state.userDocs.delete(`users/${uid}`);
      },
      deleteStoragePrefix: async (prefix: string) => {
        for (const f of [...state.storageFiles]) {
          if (f.startsWith(prefix)) state.storageFiles.delete(f);
        }
      },
      revokeAndDeleteAuthUser: async (uid: string) => {
        state.authUsers.delete(uid);
      },
    };

    const stale = await handleDeleteUserAccount(deps, {
      authTokenPayload: { uid: "u1", auth_time: 1_000_000 - 301, sign_in_provider: "google.com" },
      confirmationText: "DELETE",
    });
    expect(stale.status).toBe(401);
    expect(stale.body.error).toBe("REAUTH_REQUIRED");

    const badConfirm = await handleDeleteUserAccount(deps, {
      authTokenPayload: { uid: "u1", auth_time: 1_000_000 - 60, sign_in_provider: "google.com" },
      confirmationText: "yes",
    });
    expect(badConfirm.status).toBe(400);

    const ok = await handleDeleteUserAccount(deps, {
      authTokenPayload: { uid: "u1", auth_time: 1_000_000 - 30, sign_in_provider: "github.com" },
      confirmationText: "DELETE",
    });
    expect(ok.status).toBe(200);
    expect(ok.body.deletedShareTokens).toBe(2);
    expect(state.shareTokens.size).toBe(0);
    expect(state.userDocs.size).toBe(0);
    expect(state.storageFiles.size).toBe(0);
    expect(state.authUsers.size).toBe(0);
  });
});

describe("Clarification Notifications & Security Rules Invariants", () => {
  it("emits push payload only on transition into needs_clarification", () => {
    expect(
      buildClarificationNotification(
        { id: "e1", status: "needs_clarification" },
        { id: "e1", status: "needs_clarification" },
      ),
    ).toBeNull();
    const push = buildClarificationNotification(
      { id: "e1", status: "processing" },
      { id: "e1", status: "needs_clarification", clarifications: [{ question: "What broth?" }] },
    );
    expect(push?.body).toBe("What broth?");
  });

  it("enforces federated OAuth & server-only shareTokens in firestore.rules", () => {
    const rules = fs.readFileSync(path.resolve(__dirname, "../../firestore.rules"), "utf8");
    expect(rules).toContain("sign_in_provider != 'anonymous'");
    expect(rules).toContain("sign_in_provider != 'password'");
    expect(rules).toMatch(/match \/shareTokens\/\{tokenHash\}[\s\S]*allow read, write: if false;/);
    expect(rules).toContain("isUtcIsoString");
  });

  it("syncs owner shareLinks mutations to server-only shareTokens index", () => {
    const { tokenHash } = generateShareToken();
    const upsert = syncShareLinkToTokenRecord("u1", "l1", undefined, {
      tokenHash,
      label: "Doctor Link",
      includePhotos: true,
    });
    expect(upsert.action).toBe("upsert");
    if (upsert.action === "upsert") {
      expect(upsert.tokenHash).toBe(tokenHash);
      expect(upsert.record.ownerUid).toBe("u1");
      expect(upsert.record.includePhotos).toBe(true);
    }
    const del = syncShareLinkToTokenRecord("u1", "l1", { tokenHash }, undefined);
    expect(del).toEqual({ action: "delete", tokenHash });
  });

  it("blocks share link reads when owner account is disabled or banned", async () => {
    const { token, tokenHash } = generateShareToken();
    const res = await handleGetSharedLogData(
      {
        getNowUtc: () => "2026-12-19T22:00:00.000Z",
        getShareTokenRecord: async (h) =>
          h === tokenHash
            ? { ownerUid: "u-disabled", linkId: "l1", label: "Link", includePhotos: false }
            : null,
        isOwnerApproved: async () => false,
        getOwnerProfile: async () => null,
        getCompletedEntries: async () => [],
        getWaterLogs: async () => [],
        signPhotoReadUrl: async () => "",
        recordShareAccess: async () => {},
      },
      { token },
    );
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("OWNER_ACCOUNT_INACTIVE");
  });

  it("enforces strict zero-knowledge admin privacy in firestore.rules and storage.rules", () => {
    const fsRules = fs.readFileSync(path.resolve(__dirname, "../../firestore.rules"), "utf8");
    const stRules = fs.readFileSync(path.resolve(__dirname, "../../storage.rules"), "utf8");

    // Extract the /users/{uid} block and confirm isActiveAdmin() NEVER grants access to another
    // user's private content — it is ONLY used to restrict forceProcess: true on the owner's own entry.
    const usersBlockMatch = /match \/users\/\{uid\} \{[\s\S]*?\n    \}/.exec(fsRules);
    expect(usersBlockMatch).not.toBeNull();
    const usersBlock = usersBlockMatch![0];
    expect(usersBlock).toContain("isApprovedAccount(uid)");
    expect(usersBlock).not.toMatch(/allow\s+(?:read|delete|write|create|update)[^;]*isApprovedAccount\(uid\)\s*\|\|\s*isActiveAdmin/);
    expect(usersBlock).not.toMatch(/allow\s+read\s*:[^;]*isActiveAdmin/);
    expect(usersBlock).not.toMatch(/allow\s+delete\s*:[^;]*isActiveAdmin/);
    expect(usersBlock).toContain("request.resource.data.forceProcess != true");
    expect(usersBlock).toContain("|| isActiveAdmin()");
    expect(usersBlock.match(/isActiveAdmin/g)?.length).toBe(1);

    expect(fsRules).toContain("match /accountDirectory/{targetUid}");
    expect(fsRules).toContain("match /systemConfig/{docId}");
    expect(fsRules).toContain("match /preApprovedInvites/{inviteId}");
    expect(fsRules).toContain("match /bannedIdentities/{banKey}");

    expect(stRules).not.toContain("isActiveAdmin");
    expect(stRules).not.toContain("isAdmin");
    expect(stRules).toContain("isApprovedAccount(uid)");
  });
});

describe("First-User Admin Bootstrap & Admin Governance", () => {
  function createInMemoryGovernance() {
    let enrollment: EnrollmentConfig | null = null;
    let aiBackend: AiBackendConfig = {
      mode: "local_worker",
      geminiModel: "gemini-helium",
      geminiThinkingLevel: "low",
      enableGoogleSearchGrounding: true,
      updatedAtUtc: "2026-12-19T22:00:00.000Z",
    };
    const accounts = new Map<string, AccountDirectoryEntry>();
    const invites = new Map<string, PreApprovedInvite>();
    const bans = new Set<string>();
    const authDisabled = new Map<string, boolean>();
    const authUsers = new Set<string>();
    const userContent = new Set<string>();
    const storagePrefixesWiped: string[] = [];
    const backfillCalls: Array<{ approvedUids: string[]; skipUserEdited: boolean }> = [];
    let inviteSeq = 0;

    const bootstrapDeps = {
      getNowUtc: () => "2026-12-19T22:00:00.000Z",
      isIdentityBanned: async (uid: string, email?: string) =>
        bans.has(uidBanKey(uid)) || (email ? bans.has(emailBanKey(email)) : false),
      runTransaction: async <T,>(
        fn: (tx: Parameters<Parameters<typeof handleBootstrapAccountSession>[0]["runTransaction"]>[0]) => Promise<T>,
      ) =>
        fn({
          getEnrollmentConfig: async () => enrollment,
          setEnrollmentConfig: async (cfg) => {
            enrollment = cfg;
          },
          getAccountDirectoryEntry: async (uid) => accounts.get(uid) ?? null,
          setAccountDirectoryEntry: async (entry) => {
            accounts.set(entry.uid, entry);
            authUsers.add(entry.uid);
          },
          countAccounts: async () => accounts.size,
          findActiveInviteByEmail: async (emailNormalized) =>
            [...invites.values()].find(
              (inv) => inv.emailNormalized === emailNormalized && !inv.redeemedAtUtc,
            ) ?? null,
          markInviteRedeemed: async (inviteId, uid, redeemedAtUtc) => {
            const existing = invites.get(inviteId);
            if (existing) invites.set(inviteId, { ...existing, redeemedByUid: uid, redeemedAtUtc });
          },
        }),
      syncCustomClaims: async () => {},
    };

    const adminDeps = {
      getNowUtc: () => "2026-12-19T22:05:00.000Z",
      generateId: () => `inv-${++inviteSeq}`,
      getEnrollmentConfig: async () =>
        enrollment ?? { enrollmentMode: "invite_only" as const, updatedAtUtc: "2026-12-19T22:00:00.000Z" },
      setEnrollmentConfig: async (cfg: EnrollmentConfig) => {
        enrollment = cfg;
      },
      getAiBackendConfig: async () => aiBackend,
      setAiBackendConfig: async (cfg: AiBackendConfig) => {
        aiBackend = cfg;
      },
      getAccountDirectoryEntry: async (uid: string) => accounts.get(uid) ?? null,
      listAccounts: async () => [...accounts.values()],
      setAccountDirectoryEntry: async (entry: AccountDirectoryEntry) => {
        accounts.set(entry.uid, entry);
      },
      deleteAccountDirectoryEntry: async (uid: string) => {
        accounts.delete(uid);
      },
      listInvites: async () => [...invites.values()],
      setInvite: async (inv: PreApprovedInvite) => {
        invites.set(inv.id, inv);
      },
      deleteInvite: async (id: string) => {
        invites.delete(id);
      },
      countBans: async () => bans.size,
      addBanKeys: async (keys: string[]) => {
        for (const k of keys) bans.add(k);
      },
      removeBanKeys: async (keys: string[]) => {
        for (const k of keys) bans.delete(k);
      },
      syncCustomClaims: async () => {},
      setAuthUserDisabled: async (uid: string, disabled: boolean) => {
        authDisabled.set(uid, disabled);
      },
      revokeRefreshTokens: async () => {},
      deleteShareTokensForUser: async () => 1,
      recursiveDeleteUserDoc: async (uid: string) => {
        userContent.delete(uid);
      },
      deleteStoragePrefix: async (prefix: string) => {
        storagePrefixesWiped.push(prefix);
      },
      deleteAuthUser: async (uid: string) => {
        authUsers.delete(uid);
      },
      backfillApprovedEntries: async (
        approvedUids: string[],
        options: { skipUserEdited: boolean },
      ) => {
        backfillCalls.push({ approvedUids, skipUserEdited: options.skipUserEdited });
        return {
          queuedCount: approvedUids.length * 2,
          skippedEditedCount: options.skipUserEdited ? approvedUids.length : 0,
          accountCount: approvedUids.length,
        };
      },
    };

    return {
      bootstrapDeps,
      adminDeps,
      accounts,
      bans,
      authDisabled,
      authUsers,
      userContent,
      storagePrefixesWiped,
      backfillCalls,
    };
  }

  it("bootstraps first user as admin in invite_only mode, gates subsequent users, supports invites & open mode", async () => {
    const env = createInMemoryGovernance();

    // First user -> auto admin + approved, enrollment starts invite_only
    const first = await handleBootstrapAccountSession(env.bootstrapDeps, {
      uid: "owner-1",
      sign_in_provider: "google.com",
      email: "owner@example.invalid",
      providers: ["google.com"],
    });
    expect(first.status).toBe(200);
    expect(first.body.bootstrappedFirstAdmin).toBe(true);
    expect((first.body.account as AccountDirectoryEntry).role).toBe("admin");
    expect((first.body.account as AccountDirectoryEntry).accountStatus).toBe("approved");
    expect((first.body.enrollment as EnrollmentConfig).enrollmentMode).toBe("invite_only");

    // Second user in invite_only -> pending_approval
    const second = await handleBootstrapAccountSession(env.bootstrapDeps, {
      uid: "guest-2",
      sign_in_provider: "google.com",
      email: "guest@example.invalid",
      providers: ["google.com"],
    });
    expect((second.body.account as AccountDirectoryEntry).role).toBe("member");
    expect((second.body.account as AccountDirectoryEntry).accountStatus).toBe("pending_approval");

    // Pending user cannot invoke admin endpoints
    const denied = await handleAdminAction(env.adminDeps, "guest-2", { action: "get_overview" });
    expect(denied.status).toBe(403);

    // Pre-approved invite auto-approves with assigned admin role even in invite_only mode
    const inv = await handleAdminAction(env.adminDeps, "owner-1", {
      action: "create_invite",
      email: "CoAdmin@Example.Invalid",
      assignRole: "admin",
    });
    expect(inv.status).toBe(200);
    const invitedLogin = await handleBootstrapAccountSession(env.bootstrapDeps, {
      uid: "coadmin-3",
      sign_in_provider: "github.com",
      email: "coadmin@example.invalid",
      providers: ["github.com"],
    });
    expect((invitedLogin.body.account as AccountDirectoryEntry).role).toBe("admin");
    expect((invitedLogin.body.account as AccountDirectoryEntry).accountStatus).toBe("approved");

    // Switch to open enrollment -> new user auto-approved as member
    const toggle = await handleAdminAction(env.adminDeps, "owner-1", {
      action: "set_enrollment_mode",
      enrollmentMode: "open",
    });
    expect((toggle.body.enrollment as EnrollmentConfig).enrollmentMode).toBe("open");
    const openUser = await handleBootstrapAccountSession(env.bootstrapDeps, {
      uid: "open-4",
      sign_in_provider: "google.com",
      email: "open@example.invalid",
      providers: ["google.com"],
    });
    expect((openUser.body.account as AccountDirectoryEntry).accountStatus).toBe("approved");
  });

  it("protects last admin and enforces disable, ban (blocking re-signup even in open mode), unban, and delete", async () => {
    const env = createInMemoryGovernance();
    await handleBootstrapAccountSession(env.bootstrapDeps, {
      uid: "owner-1",
      sign_in_provider: "google.com",
      email: "owner@example.invalid",
      providers: ["google.com"],
    });
    await handleAdminAction(env.adminDeps, "owner-1", {
      action: "set_enrollment_mode",
      enrollmentMode: "open",
    });
    await handleBootstrapAccountSession(env.bootstrapDeps, {
      uid: "user-2",
      sign_in_provider: "google.com",
      email: "trouble@example.invalid",
      providers: ["google.com"],
    });
    env.userContent.add("user-2");

    // Last admin protection
    expect(
      (await handleAdminAction(env.adminDeps, "owner-1", { action: "set_role", targetUid: "owner-1", role: "member" })).status,
    ).toBe(400);
    expect(
      (await handleAdminAction(env.adminDeps, "owner-1", { action: "disable_account", targetUid: "owner-1" })).status,
    ).toBe(400);
    expect(
      (await handleAdminAction(env.adminDeps, "owner-1", { action: "ban_account", targetUid: "owner-1" })).status,
    ).toBe(400);
    expect(
      (await handleAdminAction(env.adminDeps, "owner-1", { action: "delete_account", targetUid: "owner-1" })).status,
    ).toBe(400);

    // Disable reversible
    const disabled = await handleAdminAction(env.adminDeps, "owner-1", {
      action: "disable_account",
      targetUid: "user-2",
      reason: "Temp pause",
    });
    expect(disabled.status).toBe(200);
    expect(env.authDisabled.get("user-2")).toBe(true);
    expect(env.userContent.has("user-2")).toBe(true);

    const reenabled = await handleAdminAction(env.adminDeps, "owner-1", {
      action: "approve_account",
      targetUid: "user-2",
    });
    expect(reenabled.status).toBe(200);
    expect(env.authDisabled.get("user-2")).toBe(false);

    // Ban blocks re-signup even with a brand new UID using same email in open mode
    const banned = await handleAdminAction(env.adminDeps, "owner-1", {
      action: "ban_account",
      targetUid: "user-2",
      reason: "Policy violation",
      wipeData: true,
    });
    expect(banned.status).toBe(200);
    expect(banned.body.wipedData).toBe(true);
    expect(env.userContent.has("user-2")).toBe(false);
    expect(env.storagePrefixesWiped).toContain("users/user-2/");

    const blockedRetry = await handleBootstrapAccountSession(env.bootstrapDeps, {
      uid: "user-2-alt",
      sign_in_provider: "github.com",
      email: "TROUBLE@example.invalid",
      providers: ["github.com"],
    });
    expect(blockedRetry.status).toBe(403);
    expect(blockedRetry.body.error).toBe("ACCOUNT_BANNED");

    // Unban & delete
    const unbanned = await handleAdminAction(env.adminDeps, "owner-1", {
      action: "unban_account",
      targetUid: "user-2",
    });
    expect((unbanned.body.account as AccountDirectoryEntry).accountStatus).toBe("disabled");
    expect(env.bans.size).toBe(0);

    const deleted = await handleAdminAction(env.adminDeps, "owner-1", {
      action: "delete_account",
      targetUid: "user-2",
    });
    expect(deleted.status).toBe(200);
    expect(env.accounts.has("user-2")).toBe(false);
    expect(env.authUsers.has("user-2")).toBe(false);
  });

  it("supports admin-only zero-knowledge backfill across approved accounts only", async () => {
    const env = createInMemoryGovernance();
    await handleBootstrapAccountSession(env.bootstrapDeps, {
      uid: "owner-1",
      sign_in_provider: "google.com",
      email: "owner@example.invalid",
      providers: ["google.com"],
    });
    await handleBootstrapAccountSession(env.bootstrapDeps, {
      uid: "pending-2",
      sign_in_provider: "google.com",
      email: "pending@example.invalid",
      providers: ["google.com"],
    });
    await handleAdminAction(env.adminDeps, "owner-1", {
      action: "create_invite",
      email: "member@example.invalid",
      assignRole: "member",
    });
    await handleBootstrapAccountSession(env.bootstrapDeps, {
      uid: "member-3",
      sign_in_provider: "google.com",
      email: "member@example.invalid",
      providers: ["google.com"],
    });
    await handleAdminAction(env.adminDeps, "owner-1", {
      action: "create_invite",
      email: "disabled@example.invalid",
      assignRole: "member",
    });
    await handleBootstrapAccountSession(env.bootstrapDeps, {
      uid: "disabled-4",
      sign_in_provider: "google.com",
      email: "disabled@example.invalid",
      providers: ["google.com"],
    });
    await handleAdminAction(env.adminDeps, "owner-1", {
      action: "disable_account",
      targetUid: "disabled-4",
    });

    // Non-admin rejected
    const forbidden = await handleAdminAction(env.adminDeps, "member-3", {
      action: "backfill_all_entries",
    });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error).toBe("ADMIN_REQUIRED");

    // Default skipUserEdited: true, approved accounts only, aggregate counts only
    const defaultRun = await handleAdminAction(env.adminDeps, "owner-1", {
      action: "backfill_all_entries",
    });
    expect(defaultRun.status).toBe(200);
    expect(Object.keys(defaultRun.body)).toEqual(["backfill"]);
    expect(defaultRun.body.backfill).toEqual({
      queuedCount: 4,
      skippedEditedCount: 2,
      accountCount: 2,
    });
    expect(env.backfillCalls[0]?.approvedUids.sort()).toEqual(["member-3", "owner-1"]);
    expect(env.backfillCalls[0]?.skipUserEdited).toBe(true);

    // Explicit skipUserEdited: false
    const includeEdited = await handleAdminAction(env.adminDeps, "owner-1", {
      action: "backfill_all_entries",
      skipUserEdited: false,
    });
    expect(includeEdited.status).toBe(200);
    expect(includeEdited.body.backfill).toEqual({
      queuedCount: 4,
      skippedEditedCount: 0,
      accountCount: 2,
    });
    expect(env.backfillCalls[1]?.skipUserEdited).toBe(false);
  });

  it("allows admins to toggle local_worker <-> cloud_gemini and normalizes Neon minimal thinking", async () => {
    const env = createInMemoryGovernance();
    await handleBootstrapAccountSession(env.bootstrapDeps, {
      uid: "owner-1",
      sign_in_provider: "google.com",
      email: "owner@example.invalid",
      providers: ["google.com"],
    });
    await handleAdminAction(env.adminDeps, "owner-1", {
      action: "create_invite",
      email: "member@example.invalid",
      assignRole: "member",
    });
    await handleBootstrapAccountSession(env.bootstrapDeps, {
      uid: "member-2",
      sign_in_provider: "google.com",
      email: "member@example.invalid",
      providers: ["google.com"],
    });

    const denied = await handleAdminAction(env.adminDeps, "member-2", {
      action: "set_ai_backend",
      mode: "cloud_gemini",
      geminiModel: "gemini-helium",
    });
    expect(denied.status).toBe(403);

    const switched = await handleAdminAction(env.adminDeps, "owner-1", {
      action: "set_ai_backend",
      mode: "cloud_gemini",
      geminiModel: "gemini-4-neon",
      geminiThinkingLevel: "minimal",
      enableGoogleSearchGrounding: true,
    });
    expect(switched.status).toBe(200);
    expect(switched.body.aiBackend).toMatchObject({
      mode: "cloud_gemini",
      geminiModel: "gemini-4-neon",
      geminiThinkingLevel: "low",
      enableGoogleSearchGrounding: true,
    });

    const overview = await handleAdminAction(env.adminDeps, "owner-1", { action: "get_overview" });
    expect((overview.body.aiBackend as AiBackendConfig).mode).toBe("cloud_gemini");

    const backToLocal = await handleAdminAction(env.adminDeps, "owner-1", {
      action: "set_ai_backend",
      mode: "local_worker",
    });
    expect(backToLocal.status).toBe(200);
    expect((backToLocal.body.aiBackend as AiBackendConfig).mode).toBe("local_worker");
  });
});

describe("Blaze Cloud Gemini Analyzer", () => {
  it("strips receipt PII while preserving culinary 'street tacos'", () => {
    const cleaned = stripReceiptPii(
      "Taco Shop\n123 Main St\n(555) 123-4567\n2x street tacos $6.50\nTotal $7.00",
    );
    expect(cleaned).not.toContain("123 Main St");
    expect(cleaned).not.toContain("555");
    expect(cleaned).not.toContain("$6.50");
    expect(cleaned.toLowerCase()).toContain("street tacos");
  });

  it("scales half-pizza and weight-only piece counts deterministically and clamps beer sodium", () => {
    const pizzaCand = {
      source: "openfoodfacts" as const,
      sourceRef: "0071921003395",
      name: "DiGiorno Pizza",
      servingDescription: "0.2 pizza",
      servingGrams: 130,
      nutrientsPerServing: {
        calories: 330,
        protein_g: 15,
        carbs_g: 32,
        fat_g: 16,
        sodium_mg: 750,
        fiber_g: 1,
        sugar_g: 5,
        net_carbs_g: 31,
        saturated_fat_g: 7,
        cholesterol_mg: 30,
      },
    };
    const nuggetCand = {
      source: "openfoodfacts" as const,
      sourceRef: "0023700014108",
      name: "Chicken Nuggets",
      servingDescription: "90 g",
      servingGrams: 90,
      per100g: {
        calories: 233.3,
        protein_g: 13.3,
        carbs_g: 14.4,
        fat_g: 13.3,
        sodium_mg: 477.8,
        fiber_g: 0,
        sugar_g: 0,
        net_carbs_g: 14.4,
        saturated_fat_g: 2.8,
        cholesterol_mg: 44.4,
      },
      nutrientsPerServing: {
        calories: 210,
        protein_g: 12,
        carbs_g: 13,
        fat_g: 12,
        sodium_mg: 430,
        fiber_g: 0,
        sugar_g: 0,
        net_carbs_g: 13,
        saturated_fat_g: 2.5,
        cholesterol_mg: 40,
      },
    };

    const processed = postprocessCloudAnalysis(
      {
        items: [
          {
            name: "DiGiorno Pizza",
            restaurant: null,
            portion_description: "half pizza",
            source: "openfoodfacts",
            source_ref: "0071921003395",
            serving_multiplier: 0.5, // intentionally wrong LLM multiplier
            grams_per_unit: null,
            confidence: 0.95,
            nutrients: { ...emptyNutrientProfile(), calories: 165 },
          },
          {
            name: "Chicken Nuggets",
            restaurant: null,
            portion_description: "15 nuggets",
            source: "openfoodfacts",
            source_ref: "0023700014108",
            serving_multiplier: 15,
            grams_per_unit: null,
            confidence: 0.9,
            nutrients: { ...emptyNutrientProfile(), calories: 3150 },
          },
          {
            name: "Pint of Blue Moon",
            restaurant: null,
            portion_description: "16 fl oz",
            source: "ollama_estimate",
            source_ref: null,
            serving_multiplier: null,
            grams_per_unit: null,
            confidence: 0.8,
            nutrients: {
              ...emptyNutrientProfile(),
              calories: 230,
              protein_g: 2,
              carbs_g: 17,
              sodium_mg: 450,
            },
          },
        ],
        needs_clarification: false,
        clarifications: [],
        extracted_water_ml: null,
        notes: null,
      },
      {
        groundedCandidates: [pizzaCand, nuggetCand],
        scannedBarcodes: [],
      },
    );

    expect(processed.items[0]?.nutrients.calories).toBe(825);
    expect(processed.items[1]?.nutrients.calories).toBeCloseTo(629.9, 0);
    // Alcohol keeps 7 kcal/g calories while beer sodium >100mg clamps to 20mg
    expect(processed.items[2]?.source).toBe("gemini_estimate");
    expect(processed.items[2]?.nutrients.calories).toBe(230);
    expect(processed.items[2]?.nutrients.sodium_mg).toBe(20);
  });

  it("sends x-goog-api-key header, thinkingConfig, and falls back cleanly if googleSearch returns 400", async () => {
    const capturedRequests: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      capturedRequests.push({
        url: String(input),
        headers: new Headers(init?.headers),
        body,
      });
      if (capturedRequests.length === 1 && "tools" in body) {
        return new Response("Tools unsupported with schema", { status: 400 });
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      items: [
                        {
                          name: "Yellow Curry with Rice",
                          restaurant: "Thai Spot",
                          portion_description: "1 entree",
                          source: "gemini_estimate",
                          source_ref: null,
                          serving_multiplier: null,
                          grams_per_unit: null,
                          confidence: 0.85,
                          nutrients: {
                            calories: 780,
                            protein_g: 32,
                            carbs_g: 88,
                            fat_g: 32,
                            sodium_mg: 1180,
                            fiber_g: 4,
                            sugar_g: 10,
                            net_carbs_g: 84,
                            saturated_fat_g: 18,
                            cholesterol_mg: 85,
                          },
                        },
                      ],
                      needs_clarification: false,
                      clarifications: [],
                      extracted_water_ml: null,
                      notes: null,
                    }),
                  },
                ],
              },
            },
          ],
          usageMetadata: {
            promptTokenCount: 2000,
            candidatesTokenCount: 400,
            thoughtsTokenCount: 200,
            cachedContentTokenCount: 0,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const res = await callGeminiGenerateContent({
      apiKey: "test-gemini-key",
      model: "gemini-4-neon",
      thinkingLevel: "minimal",
      prompt: "Yellow curry",
      enableGoogleSearch: true,
      fetchFn: mockFetch,
    });

    expect(capturedRequests).toHaveLength(2);
    expect(capturedRequests[0]?.headers.get("x-goog-api-key")).toBe("test-gemini-key");
    expect(capturedRequests[0]?.url).not.toContain("test-gemini-key");
    expect(
      (capturedRequests[0]?.body.generationConfig as { thinkingConfig?: { thinkingLevel?: string } })
        .thinkingConfig?.thinkingLevel,
    ).toBe("LOW");
    expect(capturedRequests[0]?.body.tools).toEqual([{ googleSearch: {} }]);
    expect(capturedRequests[1]?.body.tools).toBeUndefined();
    expect(res.usedGoogleSearch).toBe(false);
    // (2000 * 3 + 600 * 15) / 1e6 = 0.015
    expect(res.estimatedCostUsd).toBe(0.015);

    const flashRes = await analyzeEntryInCloud(
      {
        rawInput: { text: "Yellow curry", restaurant: "Thai Spot", barcodes: [] },
      },
      {
        apiKey: "test-gemini-key",
        config: {
          geminiModel: "gemini-2.5-flash",
          geminiThinkingLevel: "low",
          enableGoogleSearchGrounding: false,
        },
        customFoods: [],
        fetchFn: mockFetch,
      },
    );
    expect(flashRes.updatePayload.status).toBe("completed");
    expect(
      (
        capturedRequests[2]?.body.generationConfig as {
          thinkingConfig?: { thinkingBudget?: number };
        }
      ).thinkingConfig?.thinkingBudget,
    ).toBe(1024);
  });
});
