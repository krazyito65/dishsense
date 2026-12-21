import type {
  FoodEntry,
  GoalHistoryEntry,
  GoalsMap,
  MetricKey,
  UnitPrefs,
  WaterLog,
} from "@dishsense/shared";
import { hashShareToken } from "./crypto.js";

export interface ShareTokenRecord {
  ownerUid: string;
  linkId: string;
  label: string;
  includePhotos: boolean;
  dateFromUtc?: string;
  dateToUtc?: string;
  expiresAtUtc?: string;
  revokedAtUtc?: string;
}

export interface SharedOwnerProfile {
  recordedTimezone: string;
  pinnedMetrics: readonly MetricKey[];
  goals: GoalsMap;
  goalHistory?: GoalHistoryEntry[];
  unitPrefs: UnitPrefs;
}

export interface ShareApiDeps {
  getNowUtc: () => string;
  getShareTokenRecord: (tokenHash: string) => Promise<ShareTokenRecord | null>;
  isOwnerApproved?: (ownerUid: string) => Promise<boolean>;
  getOwnerProfile: (ownerUid: string) => Promise<SharedOwnerProfile | null>;
  getCompletedEntries: (ownerUid: string, fromUtc?: string, toUtc?: string) => Promise<FoodEntry[]>;
  getWaterLogs: (ownerUid: string, fromUtc?: string, toUtc?: string) => Promise<WaterLog[]>;
  signPhotoReadUrl: (storagePath: string, expiresInSeconds: number) => Promise<string>;
  recordShareAccess: (ownerUid: string, linkId: string, accessedAtUtc: string) => Promise<void>;
}

export interface ShareApiRequest {
  token: string;
  fromUtc?: string;
  toUtc?: string;
}

export interface ShareApiResult {
  status: number;
  body: Record<string, unknown>;
}

function clampIsoRange(
  requestedFrom: string | undefined,
  requestedTo: string | undefined,
  allowedFrom: string | undefined,
  allowedTo: string | undefined,
): { fromUtc?: string; toUtc?: string } {
  let fromUtc = requestedFrom;
  if (allowedFrom && (!fromUtc || fromUtc < allowedFrom)) {
    fromUtc = allowedFrom;
  }
  let toUtc = requestedTo;
  if (allowedTo && (!toUtc || toUtc > allowedTo)) {
    toUtc = allowedTo;
  }
  return { fromUtc, toUtc };
}

export async function handleGetSharedLogData(
  deps: ShareApiDeps,
  req: ShareApiRequest,
): Promise<ShareApiResult> {
  let tokenHash: string;
  try {
    tokenHash = hashShareToken(req.token);
  } catch {
    return { status: 400, body: { error: "INVALID_TOKEN" } };
  }

  const record = await deps.getShareTokenRecord(tokenHash);
  if (!record) {
    return { status: 403, body: { error: "TOKEN_NOT_FOUND_OR_REVOKED" } };
  }

  const nowUtc = deps.getNowUtc();
  if (record.revokedAtUtc) {
    return { status: 403, body: { error: "TOKEN_REVOKED" } };
  }
  if (record.expiresAtUtc && record.expiresAtUtc <= nowUtc) {
    return { status: 403, body: { error: "TOKEN_EXPIRED" } };
  }
  if (deps.isOwnerApproved && !(await deps.isOwnerApproved(record.ownerUid))) {
    return { status: 403, body: { error: "OWNER_ACCOUNT_INACTIVE" } };
  }

  const profile = await deps.getOwnerProfile(record.ownerUid);
  if (!profile) {
    return { status: 404, body: { error: "OWNER_NOT_FOUND" } };
  }

  const { fromUtc, toUtc } = clampIsoRange(
    req.fromUtc,
    req.toUtc,
    record.dateFromUtc,
    record.dateToUtc,
  );

  const [entries, waterLogs] = await Promise.all([
    deps.getCompletedEntries(record.ownerUid, fromUtc, toUtc),
    deps.getWaterLogs(record.ownerUid, fromUtc, toUtc),
  ]);

  const sanitizedEntries = await Promise.all(
    entries
      .filter((e) => e.status === "completed")
      .map(async (entry) => {
        const photoUrls =
          record.includePhotos && entry.rawInput.photoPaths.length > 0
            ? await Promise.all(
                entry.rawInput.photoPaths.map((p) => deps.signPhotoReadUrl(p, 15 * 60)),
              )
            : [];
        return {
          id: entry.id,
          loggedAtUtc: entry.loggedAtUtc,
          createdAtUtc: entry.createdAtUtc,
          processedAtUtc: entry.processedAtUtc,
          mealSlot: entry.mealSlot,
          status: entry.status,
          forceProcess: false,
          rawInput: {
            text: entry.rawInput.text,
            restaurant: entry.rawInput.restaurant,
            barcodes: entry.rawInput.barcodes,
            photoPaths: [], // Never expose raw Storage paths to guest viewers
          },
          clarifications: [],
          items: entry.items,
          totals: entry.totals,
          userEdited: entry.userEdited,
          photoUrls,
        };
      }),
  );

  await deps.recordShareAccess(record.ownerUid, record.linkId, nowUtc);

  return {
    status: 200,
    body: {
      label: record.label,
      includePhotos: record.includePhotos,
      allowedDateFromUtc: record.dateFromUtc ?? null,
      allowedDateToUtc: record.dateToUtc ?? null,
      generatedAtUtc: nowUtc,
      profile,
      entries: sanitizedEntries,
      waterLogs,
    },
  };
}

export type ShareTokenSyncAction =
  | { action: "upsert"; tokenHash: string; record: ShareTokenRecord }
  | { action: "delete"; tokenHash: string }
  | { action: "noop" };

const TOKEN_HASH_RE = /^[a-f0-9]{64}$/;

/**
 * Pure mapper syncing owner-writable `users/{uid}/shareLinks/{linkId}` documents
 * into the server-only `shareTokens/{tokenHash}` lookup index.
 */
export function syncShareLinkToTokenRecord(
  uid: string,
  linkId: string,
  beforeData: Record<string, unknown> | undefined,
  afterData: Record<string, unknown> | undefined,
): ShareTokenSyncAction {
  if (!afterData) {
    const oldHash = typeof beforeData?.tokenHash === "string" ? beforeData.tokenHash : "";
    if (TOKEN_HASH_RE.test(oldHash)) {
      return { action: "delete", tokenHash: oldHash };
    }
    return { action: "noop" };
  }

  const tokenHash = typeof afterData.tokenHash === "string" ? afterData.tokenHash : "";
  if (!TOKEN_HASH_RE.test(tokenHash)) {
    return { action: "noop" };
  }

  const record: ShareTokenRecord = {
    ownerUid: uid,
    linkId,
    label: String(afterData.label ?? "Shared Log"),
    includePhotos: Boolean(afterData.includePhotos),
    ...(typeof afterData.dateFromUtc === "string" ? { dateFromUtc: afterData.dateFromUtc } : {}),
    ...(typeof afterData.dateToUtc === "string" ? { dateToUtc: afterData.dateToUtc } : {}),
    ...(typeof afterData.expiresAtUtc === "string" ? { expiresAtUtc: afterData.expiresAtUtc } : {}),
    ...(typeof afterData.revokedAtUtc === "string" ? { revokedAtUtc: afterData.revokedAtUtc } : {}),
  };
  return { action: "upsert", tokenHash, record };
}
