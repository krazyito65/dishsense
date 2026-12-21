import { randomUUID } from "node:crypto";
import {
  nowUtcIso,
  stripUndefined,
  type AccountDirectoryEntry,
  type EnrollmentConfig,
  type FoodEntry,
  type PreApprovedInvite,
  type WaterLog,
} from "@dishsense/shared";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore, type DocumentReference, type Query } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { onDocumentUpdated, onDocumentWritten } from "firebase-functions/v2/firestore";
import { onRequest } from "firebase-functions/v2/https";
import { handleDeleteUserAccount } from "./accountDeletion.js";
import {
  emailBanKey,
  handleAdminAction,
  handleBootstrapAccountSession,
  uidBanKey,
  type AdminActionRequest,
} from "./adminGovernance.js";
import { buildClarificationNotification } from "./notifications.js";
import {
  handleGetSharedLogData,
  syncShareLinkToTokenRecord,
  type SharedOwnerProfile,
  type ShareTokenRecord,
} from "./shareApi.js";

initializeApp();
getFirestore().settings({ ignoreUndefinedProperties: true });

const REGION = "us-central1";

async function verifyBearerToken(authHeader: string | undefined) {
  const raw = authHeader ?? "";
  const idToken = raw.startsWith("Bearer ") ? raw.slice(7).trim() : "";
  if (!idToken) return null;
  try {
    return await getAuth().verifyIdToken(idToken, true);
  } catch {
    return null;
  }
}

export const getSharedLogData = onRequest({ region: REGION, cors: true }, async (req, res) => {
  if (req.method !== "GET") {
    res.status(405).json({ error: "METHOD_NOT_ALLOWED" });
    return;
  }

  const parts = req.path.split("/").filter(Boolean);
  const token = parts[parts.length - 1] ?? "";
  const fromUtc = typeof req.query.from === "string" ? req.query.from : undefined;
  const toUtc = typeof req.query.to === "string" ? req.query.to : undefined;

  const db = getFirestore();
  const bucket = getStorage().bucket();

  const result = await handleGetSharedLogData(
    {
      getNowUtc: () => nowUtcIso(),
      async getShareTokenRecord(tokenHash) {
        const snap = await db.collection("shareTokens").doc(tokenHash).get();
        if (!snap.exists) return null;
        return snap.data() as ShareTokenRecord;
      },
      async isOwnerApproved(ownerUid) {
        const snap = await db.collection("accountDirectory").doc(ownerUid).get();
        if (!snap.exists) return false;
        return String(snap.data()?.accountStatus ?? "") === "approved";
      },
      async getOwnerProfile(ownerUid) {
        const snap = await db.collection("users").doc(ownerUid).get();
        if (!snap.exists) return null;
        const data = snap.data() ?? {};
        return {
          recordedTimezone: String(data.recordedTimezone ?? "UTC"),
          pinnedMetrics: (data.pinnedMetrics ?? [
            "protein_g",
            "carbs_g",
            "sodium_mg",
            "water_ml",
          ]) as SharedOwnerProfile["pinnedMetrics"],
          goals: (data.goals ?? {}) as SharedOwnerProfile["goals"],
          ...(Array.isArray(data.goalHistory)
            ? { goalHistory: data.goalHistory as SharedOwnerProfile["goalHistory"] }
            : {}),
          unitPrefs: (data.unitPrefs ?? {
            waterUnit: "fl_oz",
            sodiumDisplay: "sodium_mg",
          }) as SharedOwnerProfile["unitPrefs"],
        };
      },
      async getCompletedEntries(ownerUid, qFrom, qTo) {
        let query = db
          .collection("users")
          .doc(ownerUid)
          .collection("entries")
          .where("status", "==", "completed");
        if (qFrom) query = query.where("loggedAtUtc", ">=", qFrom);
        if (qTo) query = query.where("loggedAtUtc", "<=", qTo);
        const snap = await query.orderBy("loggedAtUtc", "asc").get();
        return snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }) as FoodEntry);
      },
      async getWaterLogs(ownerUid, qFrom, qTo) {
        let query: Query = db.collection("users").doc(ownerUid).collection("waterLogs");
        if (qFrom) query = query.where("loggedAtUtc", ">=", qFrom);
        if (qTo) query = query.where("loggedAtUtc", "<=", qTo);
        const snap = await query.orderBy("loggedAtUtc", "asc").get();
        return snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }) as WaterLog);
      },
      async signPhotoReadUrl(storagePath, expiresInSeconds) {
        const [url] = await bucket.file(storagePath).getSignedUrl({
          action: "read",
          expires: Date.now() + expiresInSeconds * 1000,
        });
        return url;
      },
      async recordShareAccess(ownerUid, linkId, accessedAtUtc) {
        await db
          .collection("users")
          .doc(ownerUid)
          .collection("shareLinks")
          .doc(linkId)
          .set(
            {
              lastAccessedAtUtc: accessedAtUtc,
              accessCount: FieldValue.increment(1),
            },
            { merge: true },
          );
      },
    },
    { token, fromUtc, toUtc },
  );

  res.status(result.status).json(result.body);
});

export const bootstrapAccountSession = onRequest({ region: REGION, cors: true }, async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).json({ error: "METHOD_NOT_ALLOWED" });
    return;
  }
  const decoded = await verifyBearerToken(req.headers.authorization);
  if (!decoded) {
    res.status(401).json({ error: "UNAUTHENTICATED" });
    return;
  }

  const auth = getAuth();
  const db = getFirestore();
  const userRecord = await auth.getUser(decoded.uid);
  const providers = userRecord.providerData.map((p) => p.providerId);

  const result = await handleBootstrapAccountSession(
    {
      getNowUtc: () => nowUtcIso(),
      async isIdentityBanned(uid, emailNormalized) {
        const keys = [uidBanKey(uid)];
        if (emailNormalized) keys.push(emailBanKey(emailNormalized));
        const snaps = await Promise.all(keys.map((k) => db.collection("bannedIdentities").doc(k).get()));
        return snaps.some((s) => s.exists);
      },
      async runTransaction(fn) {
        return db.runTransaction(async (fsTx) => {
          const enrollmentRef = db.collection("systemConfig").doc("enrollment");
          const dirCollection = db.collection("accountDirectory");
          const invitesCollection = db.collection("preApprovedInvites");
          return fn({
            async getEnrollmentConfig() {
              const s = await fsTx.get(enrollmentRef);
              return s.exists ? (s.data() as EnrollmentConfig) : null;
            },
            async setEnrollmentConfig(cfg) {
              fsTx.set(enrollmentRef, stripUndefined(cfg));
            },
            async getAccountDirectoryEntry(uid) {
              const s = await fsTx.get(dirCollection.doc(uid));
              return s.exists ? (s.data() as AccountDirectoryEntry) : null;
            },
            async setAccountDirectoryEntry(entry) {
              fsTx.set(dirCollection.doc(entry.uid), stripUndefined(entry));
            },
            async countAccounts() {
              const snap = await fsTx.get(dirCollection.limit(1));
              return snap.size;
            },
            async findActiveInviteByEmail(emailNormalized) {
              const q = invitesCollection
                .where("emailNormalized", "==", emailNormalized)
                .limit(10);
              const snap = await fsTx.get(q);
              const open = snap.docs
                .map((d) => ({ id: d.id, ...(d.data() as Omit<PreApprovedInvite, "id">) }))
                .find((inv) => !inv.redeemedAtUtc);
              return open ?? null;
            },
            async markInviteRedeemed(inviteId, uid, redeemedAtUtc) {
              fsTx.set(
                invitesCollection.doc(inviteId),
                { redeemedByUid: uid, redeemedAtUtc },
                { merge: true },
              );
            },
          });
        });
      },
      async syncCustomClaims(uid, claims) {
        await auth.setCustomUserClaims(uid, claims);
      },
    },
    {
      uid: decoded.uid,
      sign_in_provider: decoded.firebase?.sign_in_provider,
      email: userRecord.email ?? decoded.email,
      displayName: userRecord.displayName ?? undefined,
      providers,
    },
  );

  res.status(result.status).json(result.body);
});

export const adminManageAccounts = onRequest({ region: REGION, cors: true }, async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).json({ error: "METHOD_NOT_ALLOWED" });
    return;
  }
  const decoded = await verifyBearerToken(req.headers.authorization);
  if (!decoded) {
    res.status(401).json({ error: "UNAUTHENTICATED" });
    return;
  }

  const db = getFirestore();
  const auth = getAuth();
  const bucket = getStorage().bucket();
  const payload = (req.body ?? {}) as AdminActionRequest;

  const result = await handleAdminAction(
    {
      getNowUtc: () => nowUtcIso(),
      generateId: () => randomUUID(),
      async getEnrollmentConfig() {
        const snap = await db.collection("systemConfig").doc("enrollment").get();
        if (snap.exists) return snap.data() as EnrollmentConfig;
        return { enrollmentMode: "invite_only", updatedAtUtc: nowUtcIso() };
      },
      async setEnrollmentConfig(cfg) {
        await db.collection("systemConfig").doc("enrollment").set(stripUndefined(cfg));
      },
      async getAccountDirectoryEntry(uid) {
        const snap = await db.collection("accountDirectory").doc(uid).get();
        return snap.exists ? (snap.data() as AccountDirectoryEntry) : null;
      },
      async listAccounts() {
        const snap = await db.collection("accountDirectory").orderBy("createdAtUtc", "desc").get();
        return snap.docs.map((d) => d.data() as AccountDirectoryEntry);
      },
      async setAccountDirectoryEntry(entry) {
        await db.collection("accountDirectory").doc(entry.uid).set(stripUndefined(entry));
      },
      async deleteAccountDirectoryEntry(uid) {
        await db.collection("accountDirectory").doc(uid).delete();
      },
      async listInvites() {
        const snap = await db.collection("preApprovedInvites").orderBy("createdAtUtc", "desc").get();
        return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PreApprovedInvite, "id">) }));
      },
      async setInvite(invite) {
        await db.collection("preApprovedInvites").doc(invite.id).set(stripUndefined(invite));
      },
      async deleteInvite(inviteId) {
        await db.collection("preApprovedInvites").doc(inviteId).delete();
      },
      async countBans() {
        const snap = await db.collection("bannedIdentities").count().get();
        return snap.data().count;
      },
      async addBanKeys(keys, meta) {
        const batch = db.batch();
        for (const k of keys) {
          batch.set(db.collection("bannedIdentities").doc(k), meta);
        }
        await batch.commit();
      },
      async removeBanKeys(keys) {
        const batch = db.batch();
        for (const k of keys) {
          batch.delete(db.collection("bannedIdentities").doc(k));
        }
        await batch.commit();
      },
      async syncCustomClaims(uid, claims) {
        await auth.setCustomUserClaims(uid, claims);
      },
      async setAuthUserDisabled(uid, disabled) {
        await auth.updateUser(uid, { disabled });
      },
      async revokeRefreshTokens(uid) {
        await auth.revokeRefreshTokens(uid);
      },
      async deleteShareTokensForUser(uid) {
        const snap = await db.collection("shareTokens").where("ownerUid", "==", uid).get();
        if (snap.empty) return 0;
        const batch = db.batch();
        for (const doc of snap.docs) {
          batch.delete(doc.ref);
        }
        await batch.commit();
        return snap.size;
      },
      async recursiveDeleteUserDoc(uid) {
        await db.recursiveDelete(db.collection("users").doc(uid));
      },
      async deleteStoragePrefix(prefix) {
        await bucket.deleteFiles({ prefix, force: true });
      },
      async deleteAuthUser(uid) {
        await auth.revokeRefreshTokens(uid);
        await auth.deleteUser(uid);
      },
      async backfillApprovedEntries(approvedUids, { skipUserEdited }) {
        const refsToQueue: DocumentReference[] = [];
        let skippedEditedCount = 0;

        for (const uid of approvedUids) {
          const snap = await db
            .collection("users")
            .doc(uid)
            .collection("entries")
            .where("status", "in", ["completed", "failed"])
            .get();

          for (const entryDoc of snap.docs) {
            if (skipUserEdited && Boolean(entryDoc.data().userEdited)) {
              skippedEditedCount += 1;
              continue;
            }
            refsToQueue.push(entryDoc.ref);
          }
        }

        const chunkSize = 400;
        for (let i = 0; i < refsToQueue.length; i += chunkSize) {
          const batch = db.batch();
          for (const refDoc of refsToQueue.slice(i, i + chunkSize)) {
            batch.update(refDoc, {
              status: "queued",
              forceProcess: false,
              errorMessage: FieldValue.delete(),
              ...(!skipUserEdited ? { userEdited: false } : {}),
            });
          }
          await batch.commit();
        }

        return {
          queuedCount: refsToQueue.length,
          skippedEditedCount,
          accountCount: approvedUids.length,
        };
      },
    },
    decoded.uid,
    payload,
  );

  res.status(result.status).json(result.body);
});

export const deleteUserAccount = onRequest({ region: REGION, cors: true }, async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).json({ error: "METHOD_NOT_ALLOWED" });
    return;
  }

  const decoded = await verifyBearerToken(req.headers.authorization);
  if (!decoded) {
    res.status(401).json({ error: "UNAUTHENTICATED" });
    return;
  }

  const auth = getAuth();
  const db = getFirestore();
  const bucket = getStorage().bucket();
  const confirmationText =
    typeof req.body?.confirmationText === "string" ? req.body.confirmationText : undefined;

  const result = await handleDeleteUserAccount(
    {
      getNowEpochSec: () => Math.floor(Date.now() / 1000),
      async deleteShareTokensForUser(uid) {
        const snap = await db.collection("shareTokens").where("ownerUid", "==", uid).get();
        if (snap.empty) return 0;
        const batch = db.batch();
        for (const doc of snap.docs) {
          batch.delete(doc.ref);
        }
        await batch.commit();
        return snap.size;
      },
      async recursiveDeleteUserDoc(uid) {
        await db.recursiveDelete(db.collection("users").doc(uid));
      },
      async deleteStoragePrefix(prefix) {
        await bucket.deleteFiles({ prefix, force: true });
      },
      async deleteDirectoryEntry(uid) {
        await db.collection("accountDirectory").doc(uid).delete();
      },
      async resetEnrollmentIfEmpty() {
        const remaining = await db.collection("accountDirectory").limit(1).get();
        if (remaining.empty) {
          await db.collection("systemConfig").doc("enrollment").delete();
        }
      },
      async revokeAndDeleteAuthUser(uid) {
        await auth.revokeRefreshTokens(uid);
        await auth.deleteUser(uid);
      },
    },
    {
      authTokenPayload: {
        uid: decoded.uid,
        auth_time: decoded.auth_time,
        sign_in_provider: decoded.firebase?.sign_in_provider,
      },
      confirmationText,
    },
  );

  res.status(result.status).json(result.body);
});

export const onEntryUpdated = onDocumentUpdated(
  { region: REGION, document: "users/{uid}/entries/{entryId}" },
  async (event) => {
    const beforeData = event.data?.before.data();
    const afterData = event.data?.after.data();
    const payload = buildClarificationNotification(
      beforeData
        ? { id: event.params.entryId, status: String(beforeData.status ?? "") }
        : undefined,
      afterData
        ? {
            id: event.params.entryId,
            status: String(afterData.status ?? ""),
            clarifications: Array.isArray(afterData.clarifications)
              ? (afterData.clarifications as Array<{ question?: string }>)
              : undefined,
          }
        : undefined,
    );
    if (!payload) return;

    const db = getFirestore();
    const deviceSnap = await db
      .collection("users")
      .doc(event.params.uid)
      .collection("devices")
      .get();
    const expoTokens = deviceSnap.docs
      .map((d) => d.data().expoPushToken)
      .filter((t): t is string => typeof t === "string" && t.startsWith("ExponentPushToken"));

    if (expoTokens.length === 0) return;

    await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        expoTokens.map((to) => ({
          to,
          title: payload.title,
          body: payload.body,
          data: payload.data,
        })),
      ),
    });
  },
);

export const onShareLinkWritten = onDocumentWritten(
  { region: REGION, document: "users/{uid}/shareLinks/{linkId}" },
  async (event) => {
    const action = syncShareLinkToTokenRecord(
      event.params.uid,
      event.params.linkId,
      event.data?.before.data(),
      event.data?.after.data(),
    );
    const db = getFirestore();
    if (action.action === "upsert") {
      await db.collection("shareTokens").doc(action.tokenHash).set(stripUndefined(action.record));
    } else if (action.action === "delete") {
      await db.collection("shareTokens").doc(action.tokenHash).delete();
    }
  },
);
