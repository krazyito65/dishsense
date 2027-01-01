import {
  assertUtcIso,
  buildCompletedCustomFoodEntry,
  buildCompletedPastFoodEntry,
  computeAuditTimestamps,
  CURRENT_DISCLAIMER_VERSION,
  DEFAULT_AI_BACKEND_CONFIG,
  diffMealEditForAudit,
  emptyNutrientProfile,
  generateShareToken,
  getViewerTimeZone,
  GOAL_PRESETS,
  hashShareToken,
  normalizeGeminiThinkingLevel,
  nowUtcIso,
  shiftDayKey,
  stripUndefined,
  sumNutrientProfiles,
  todayLocalDayKey,
  upsertGoalHistory,
  type AccountDirectoryEntry,
  type AiBackendConfig,
  type AiBackendMode,
  type AuditEventType,
  type AuditLogEvent,
  type CustomFood,
  type EnrollmentConfig,
  type EnrollmentMode,
  type FoodEntry,
  type FoodItem,
  type GeminiModelId,
  type GeminiThinkingLevel,
  type GoalHistoryEntry,
  type MealSlot,
  type PastFoodCandidate,
  type PreApprovedInvite,
  type ShareLink,
  type UserProfile,
  type UserRole,
  type WaterLog,
  type WorkerStatus,
} from "@dishsense/shared";
import {
  linkWithPopup,
  onAuthStateChanged,
  reauthenticateWithPopup,
  signInWithPopup,
  signOut,
  unlink,
  type User,
} from "firebase/auth";
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import { deleteObject, getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { getProviderDescriptor } from "../auth/AuthProviderRegistry.js";
import { getApiBaseUrl, getFirebaseServices, isFirebaseConfigured } from "./firebase.js";
import { compressMealImage } from "./imageCompression.js";

export type DemoPreviewPersona = "admin" | "member" | "pending" | "disabled";

export interface AppSnapshot {
  mode: "demo" | "firebase";
  user: UserProfile | null;
  account: AccountDirectoryEntry | null;
  enrollment: EnrollmentConfig;
  aiBackend: AiBackendConfig;
  authGateError?: string;
  entries: FoodEntry[];
  waterLogs: WaterLog[];
  shareLinks: ShareLink[];
  customFoods: CustomFood[];
  auditLogs: AuditLogEvent[];
  workerStatus: WorkerStatus;
  demoPersona?: DemoPreviewPersona;
}

export interface BackfillSummary {
  queuedCount: number;
  skippedEditedCount: number;
  accountCount: number;
}

export interface AdminOverviewPayload {
  enrollment: EnrollmentConfig;
  aiBackend?: AiBackendConfig;
  accounts: AccountDirectoryEntry[];
  invites: PreApprovedInvite[];
  bannedCount: number;
  backfill?: BackfillSummary;
}

export type ClientAdminAction =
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

export interface NewMealInput {
  text: string;
  dishes?: string[];
  restaurant?: string;
  mealSlot: MealSlot;
  barcodes: Array<{ code: string; servings: number }>;
  photoFiles?: File[];
  forceProcess?: boolean;
}

export interface SharedPortalPayload {
  label: string;
  includePhotos: boolean;
  allowedDateFromUtc: string | null;
  allowedDateToUtc: string | null;
  generatedAtUtc: string;
  profile: {
    recordedTimezone: string;
    pinnedMetrics: UserProfile["pinnedMetrics"];
    goals: UserProfile["goals"];
    goalHistory?: GoalHistoryEntry[];
    unitPrefs: UserProfile["unitPrefs"];
  };
  entries: FoodEntry[];
  waterLogs: WaterLog[];
}

const DEMO_STORAGE_KEY = "dishsense.demo.state.v2";

interface DemoStore {
  user: UserProfile;
  enrollment: EnrollmentConfig;
  aiBackend?: AiBackendConfig;
  accountDirectory: AccountDirectoryEntry[];
  invites: PreApprovedInvite[];
  bannedKeys: string[];
  demoPersona: DemoPreviewPersona;
  entries: FoodEntry[];
  waterLogs: WaterLog[];
  shareLinks: ShareLink[];
  customFoods?: CustomFood[];
  auditLogs?: AuditLogEvent[];
  rawTokens: Record<string, string>;
  workerStatus: WorkerStatus;
}

function makeSeedDemoStore(): DemoStore {
  const tz = getViewerTimeZone();
  const today = todayLocalDayKey(tz);
  const yesterday = shiftDayKey(today, -1);
  const lastWeek = shiftDayKey(today, -8);

  const isoAt = (dayKey: string, hh: string, mm: string) => `${dayKey}T${hh}:${mm}:00.000Z`;
  const preset = GOAL_PRESETS[0]!;

  const orangeChickenItem: FoodItem = {
    id: "item-oc",
    name: "Orange Chicken",
    restaurant: "Sample Express",
    portionDescription: "1 entree (~160 g)",
    source: "usda",
    sourceRef: "demo-orange-chicken",
    confidence: 0.91,
    nutrients: {
      calories: 490,
      protein_g: 25,
      carbs_g: 51,
      fat_g: 21,
      sodium_mg: 820,
      fiber_g: 2,
      sugar_g: 19,
      net_carbs_g: 49,
      saturated_fat_g: 4.5,
      cholesterol_mg: 105,
    },
  };
  const greensItem: FoodItem = {
    id: "item-sg",
    name: "Super Greens (Half Side)",
    restaurant: "Sample Express",
    portionDescription: "1/2 side",
    source: "usda",
    sourceRef: "demo-greens",
    confidence: 0.88,
    nutrients: {
      calories: 65,
      protein_g: 4.5,
      carbs_g: 7,
      fat_g: 1.5,
      sodium_mg: 185,
      fiber_g: 3,
      sugar_g: 2,
      net_carbs_g: 4,
      saturated_fat_g: 0.2,
      cholesterol_mg: 0,
    },
  };
  const eggsItem: FoodItem = {
    id: "item-eggs",
    name: "Scrambled Eggs with Butter",
    portionDescription: "2 large eggs",
    source: "usda",
    confidence: 0.94,
    nutrients: {
      calories: 210,
      protein_g: 14,
      carbs_g: 1.5,
      fat_g: 16,
      sodium_mg: 260,
      fiber_g: 0,
      sugar_g: 0.5,
      net_carbs_g: 1.5,
      saturated_fat_g: 6,
      cholesterol_mg: 390,
    },
  };
  const shakeItem: FoodItem = {
    id: "item-shake",
    name: "Ready-to-Drink Protein Shake",
    portionDescription: "1 bottle (325 mL)",
    source: "openfoodfacts",
    sourceRef: "001234567890",
    confidence: 0.99,
    nutrients: {
      calories: 160,
      protein_g: 30,
      carbs_g: 5,
      fat_g: 3,
      sodium_mg: 240,
      fiber_g: 2,
      sugar_g: 1,
      net_carbs_g: 3,
      saturated_fat_g: 1,
      cholesterol_mg: 20,
    },
  };
  const soupDraftItem: FoodItem = {
    id: "item-soup",
    name: "Soup (Preliminary Estimate)",
    portionDescription: "1 bowl (~1.5 cups)",
    source: "ollama_estimate",
    confidence: 0.52,
    nutrients: {
      calories: 240,
      protein_g: 10,
      carbs_g: 22,
      fat_g: 11,
      sodium_mg: 890,
      fiber_g: 2,
      sugar_g: 3,
      net_carbs_g: 20,
      saturated_fat_g: 4,
      cholesterol_mg: 25,
    },
  };

  const demoToken = "demo-doctor-preview-token-0123456789abcdef";
  const demoHash = hashShareToken(demoToken);

  return {
    user: {
      uid: "demo-user",
      createdAtUtc: isoAt(lastWeek, "14", "00"),
      recordedTimezone: tz,
      displayName: "Demo Owner",
      pinnedMetrics: [...preset.pinnedMetrics],
      goals: { ...preset.goals },
      unitPrefs: { waterUnit: "fl_oz", sodiumDisplay: "sodium_mg" },
      waterQuickAmountsOz: [8, 16, 24],
      linkedProviders: ["google.com"],
    },
    enrollment: {
      enrollmentMode: "invite_only",
      bootstrappedByUid: "demo-user",
      bootstrappedAtUtc: isoAt(lastWeek, "14", "00"),
      updatedAtUtc: isoAt(lastWeek, "14", "00"),
      updatedByUid: "demo-user",
    },
    aiBackend: {
      ...DEFAULT_AI_BACKEND_CONFIG,
      updatedAtUtc: isoAt(lastWeek, "14", "00"),
      updatedByUid: "demo-user",
    },
    accountDirectory: [
      {
        uid: "demo-user",
        email: "owner@example.invalid",
        displayName: "Demo Owner (You)",
        providers: ["google.com"],
        role: "admin",
        accountStatus: "approved",
        createdAtUtc: isoAt(lastWeek, "14", "00"),
        updatedAtUtc: isoAt(today, "12", "00"),
        approvedAtUtc: isoAt(lastWeek, "14", "00"),
        approvedByUid: "demo-user",
      },
      {
        uid: "demo-pending-1",
        email: "alex.rivera@example.invalid",
        displayName: "Alex Rivera",
        providers: ["google.com"],
        role: "member",
        accountStatus: "pending_approval",
        createdAtUtc: isoAt(today, "15", "20"),
        updatedAtUtc: isoAt(today, "15", "20"),
      },
      {
        uid: "demo-member-2",
        email: "sam.taylor@example.invalid",
        displayName: "Sam Taylor",
        providers: ["google.com", "github.com"],
        role: "member",
        accountStatus: "approved",
        createdAtUtc: isoAt(yesterday, "10", "05"),
        updatedAtUtc: isoAt(yesterday, "10", "15"),
        approvedAtUtc: isoAt(yesterday, "10", "15"),
        approvedByUid: "demo-user",
      },
    ],
    invites: [],
    bannedKeys: [],
    demoPersona: "admin",
    entries: [
      {
        id: "demo-e1",
        loggedAtUtc: isoAt(today, "14", "15"),
        createdAtUtc: isoAt(today, "14", "15"),
        processedAtUtc: isoAt(today, "14", "17"),
        mealSlot: "breakfast",
        status: "completed",
        forceProcess: false,
        rawInput: {
          text: "Two scrambled eggs and a protein shake",
          barcodes: [{ code: "001234567890", servings: 1 }],
          photoPaths: [],
        },
        clarifications: [],
        items: [eggsItem, shakeItem],
        totals: sumNutrientProfiles([eggsItem.nutrients, shakeItem.nutrients]),
        userEdited: false,
      },
      {
        id: "demo-e2",
        loggedAtUtc: isoAt(today, "18", "30"),
        createdAtUtc: isoAt(today, "18", "30"),
        processedAtUtc: isoAt(today, "18", "35"),
        mealSlot: "lunch",
        status: "completed",
        forceProcess: false,
        rawInput: {
          text: "Orange chicken with half super greens",
          restaurant: "Sample Express",
          barcodes: [],
          photoPaths: [],
        },
        clarifications: [],
        items: [orangeChickenItem, greensItem],
        totals: sumNutrientProfiles([orangeChickenItem.nutrients, greensItem.nutrients]),
        notes: "Preserved Orange Chicken as one whole prepared dish (not split into orange + chicken).",
        userEdited: false,
      },
      {
        id: "demo-e3",
        loggedAtUtc: isoAt(today, "22", "10"),
        createdAtUtc: isoAt(today, "22", "10"),
        mealSlot: "dinner",
        status: "needs_clarification",
        forceProcess: false,
        rawInput: { text: "Had a bowl of soup and crackers", barcodes: [], photoPaths: [] },
        clarifications: [
          {
            id: "q1",
            question: "Which type of soup was it? Sodium & carbs vary substantially.",
            options: ["Chicken noodle (canned)", "Tomato basil", "Broccoli cheddar", "Homemade broth"],
          },
        ],
        items: [soupDraftItem],
        totals: soupDraftItem.nutrients,
        userEdited: false,
      },
      {
        id: "demo-e4",
        loggedAtUtc: isoAt(yesterday, "19", "00"),
        createdAtUtc: isoAt(yesterday, "19", "00"),
        processedAtUtc: isoAt(yesterday, "19", "02"),
        mealSlot: "lunch",
        status: "completed",
        forceProcess: false,
        rawInput: { text: "Orange chicken and shake", barcodes: [], photoPaths: [] },
        clarifications: [],
        items: [orangeChickenItem, shakeItem, shakeItem],
        totals: sumNutrientProfiles([orangeChickenItem.nutrients, shakeItem.nutrients, shakeItem.nutrients]),
        userEdited: false,
      },
      {
        id: "demo-e5",
        loggedAtUtc: isoAt(lastWeek, "18", "00"),
        createdAtUtc: isoAt(lastWeek, "18", "00"),
        processedAtUtc: isoAt(lastWeek, "18", "02"),
        mealSlot: "dinner",
        status: "completed",
        forceProcess: false,
        rawInput: { text: "Orange chicken double serving", barcodes: [], photoPaths: [] },
        clarifications: [],
        items: [orangeChickenItem, orangeChickenItem],
        totals: sumNutrientProfiles([orangeChickenItem.nutrients, orangeChickenItem.nutrients]),
        userEdited: false,
      },
    ],
    waterLogs: [
      { id: "w1", loggedAtUtc: isoAt(today, "14", "00"), amountMl: 473.2, source: "quick_add", note: "Morning bottle" },
      { id: "w2", loggedAtUtc: isoAt(today, "17", "20"), amountMl: 709.8, source: "quick_add", note: "Midday tumbler" },
      { id: "w3", loggedAtUtc: isoAt(yesterday, "16", "00"), amountMl: 1892.7, source: "quick_add" },
      { id: "w4", loggedAtUtc: isoAt(lastWeek, "15", "00"), amountMl: 1419.5, source: "quick_add" },
    ],
    shareLinks: [
      {
        id: "demo-share-1",
        label: "Sample Doctor Visit Preview",
        tokenHash: demoHash,
        shareUrl: `/share/${demoToken}`,
        includePhotos: true,
        createdAtUtc: isoAt(yesterday, "12", "00"),
        lastAccessedAtUtc: isoAt(today, "12", "30"),
        accessCount: 2,
      },
    ],
    customFoods: [
      {
        id: "demo-cf-1",
        name: "Ready-to-Drink Protein Shake",
        brand: "House Brand",
        servingDescription: "1 bottle (325 mL)",
        servingGrams: 325,
        barcode: "001234567890",
        nutrients: { ...shakeItem.nutrients },
        note: "Exact label saved from bottle",
        createdAtUtc: isoAt(lastWeek, "14", "00"),
        updatedAtUtc: isoAt(lastWeek, "14", "00"),
      },
    ],
    auditLogs: [
      {
        id: "demo-audit-1",
        entryId: "demo-e2",
        eventType: "ai_processed",
        actor: "worker",
        createdAtUtc: isoAt(today, "18", "35"),
        expiresAtUtc: computeAuditTimestamps(isoAt(today, "18", "35")).expiresAtUtc,
        summary: "AI completed: 2 item(s), 555 kcal (demo)",
        payload: {
          model: "gemma3:12b",
          isReceipt: false,
          dishQueries: ["orange chicken", "super greens"],
          groundedSources: [{ source: "usda", ref: "demo-orange-chicken", name: "Orange Chicken", conflicts: [] }],
        },
      },
    ],
    rawTokens: { [demoHash]: demoToken },
    workerStatus: {
      hostname: "demo-pc",
      platform: "win32",
      model: "gemma3:12b",
      state: "paused_user_active",
      reason: "Demo mode: waiting for PC idle or Process Now",
      idleSeconds: 120,
      lastHeartbeatAtUtc: nowUtcIso(),
    },
  };
}

let memoryDemoStore: DemoStore | null = null;

export function loadDemoStore(): DemoStore {
  if (typeof localStorage === "undefined") {
    if (!memoryDemoStore) {
      memoryDemoStore = makeSeedDemoStore();
    }
    return memoryDemoStore;
  }
  const raw = localStorage.getItem(DEMO_STORAGE_KEY);
  if (!raw) {
    const seeded = makeSeedDemoStore();
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(seeded));
    return seeded;
  }
  try {
    return JSON.parse(raw) as DemoStore;
  } catch {
    const seeded = makeSeedDemoStore();
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(seeded));
    return seeded;
  }
}

export function saveDemoStore(store: DemoStore): void {
  if (typeof localStorage !== "undefined") {
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(store));
  } else {
    memoryDemoStore = store;
  }
}

export function clearDemoStore(): void {
  if (typeof localStorage !== "undefined") {
    localStorage.removeItem(DEMO_STORAGE_KEY);
  }
  memoryDemoStore = null;
}

function isDemoStoreAdmin(store: DemoStore): boolean {
  return (store.demoPersona ?? "admin") === "admin";
}

export function setDemoPreviewPersona(persona: DemoPreviewPersona): void {
  const store = loadDemoStore();
  store.demoPersona = persona;
  saveDemoStore(store);
}

export function fetchDemoSharedPayload(
  token: string,
): { status: number; data?: SharedPortalPayload; error?: string } {
  let tokenHash: string;
  try {
    tokenHash = hashShareToken(token);
  } catch {
    return { status: 400, error: "INVALID_TOKEN" };
  }
  const store = loadDemoStore();
  const link = store.shareLinks.find((l) => l.tokenHash === tokenHash);
  if (!link) return { status: 403, error: "TOKEN_NOT_FOUND_OR_REVOKED" };
  if (link.revokedAtUtc) return { status: 403, error: "TOKEN_REVOKED" };
  if (link.expiresAtUtc && link.expiresAtUtc <= nowUtcIso()) {
    return { status: 403, error: "TOKEN_EXPIRED" };
  }

  link.lastAccessedAtUtc = nowUtcIso();
  link.accessCount += 1;
  saveDemoStore(store);

  return {
    status: 200,
    data: {
      label: link.label,
      includePhotos: link.includePhotos,
      allowedDateFromUtc: link.dateFromUtc ?? null,
      allowedDateToUtc: link.dateToUtc ?? null,
      generatedAtUtc: nowUtcIso(),
      profile: {
        recordedTimezone: store.user.recordedTimezone,
        pinnedMetrics: store.user.pinnedMetrics,
        goals: store.user.goals,
        ...(store.user.goalHistory ? { goalHistory: store.user.goalHistory } : {}),
        unitPrefs: store.user.unitPrefs,
      },
      entries: store.entries.filter((e) => e.status === "completed"),
      waterLogs: store.waterLogs,
    },
  };
}

export async function fetchSharedLogData(token: string): Promise<SharedPortalPayload> {
  if (!isFirebaseConfigured()) {
    const res = fetchDemoSharedPayload(token);
    if (res.status !== 200 || !res.data) {
      throw new Error(res.error ?? "Share link is unavailable or revoked.");
    }
    return res.data;
  }
  const resp = await fetch(`${getApiBaseUrl()}/api/share/${encodeURIComponent(token)}`);
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error ?? `Unable to load shared log (${resp.status}).`);
  }
  return (await resp.json()) as SharedPortalPayload;
}

function defaultProfileForUser(user: User): UserProfile {
  const preset = GOAL_PRESETS[0]!;
  return {
    uid: user.uid,
    createdAtUtc: nowUtcIso(),
    recordedTimezone: getViewerTimeZone(),
    displayName: user.displayName ?? undefined,
    pinnedMetrics: [...preset.pinnedMetrics],
    goals: { ...preset.goals },
    unitPrefs: { waterUnit: "fl_oz", sodiumDisplay: "sodium_mg" },
    waterQuickAmountsOz: [8, 16, 24],
    linkedProviders: user.providerData.map((p) => p.providerId),
  };
}

function executeDemoAdminAction(req: ClientAdminAction): AdminOverviewPayload {
  const store = loadDemoStore();
  const nowUtc = nowUtcIso();
  let backfill: BackfillSummary | undefined;
  const activeAdmins = () =>
    store.accountDirectory.filter((a) => a.role === "admin" && a.accountStatus === "approved").length;

  if (req.action === "set_enrollment_mode") {
    store.enrollment = {
      ...store.enrollment,
      enrollmentMode: req.enrollmentMode,
      updatedAtUtc: nowUtc,
      updatedByUid: "demo-user",
    };
  } else if (req.action === "set_ai_backend") {
    const currentBackend = store.aiBackend ?? {
      ...DEFAULT_AI_BACKEND_CONFIG,
      updatedAtUtc: nowUtc,
    };
    const geminiModel = req.geminiModel ?? currentBackend.geminiModel;
    const requestedLevel = req.geminiThinkingLevel ?? currentBackend.geminiThinkingLevel;
    store.aiBackend = {
      mode: req.mode,
      geminiModel,
      geminiThinkingLevel: normalizeGeminiThinkingLevel(geminiModel, requestedLevel),
      enableGoogleSearchGrounding:
        req.enableGoogleSearchGrounding ?? currentBackend.enableGoogleSearchGrounding,
      updatedAtUtc: nowUtc,
      updatedByUid: "demo-user",
    };
  } else if (req.action === "create_invite") {
    const emailNormalized = req.email.trim().toLowerCase();
    if (!emailNormalized || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNormalized)) {
      throw new Error("Enter a valid email address.");
    }
    store.invites.unshift({
      id: crypto.randomUUID(),
      emailNormalized,
      assignRole: req.assignRole === "admin" ? "admin" : "member",
      note: req.note?.trim() || undefined,
      createdByUid: "demo-user",
      createdAtUtc: nowUtc,
    });
  } else if (req.action === "revoke_invite") {
    store.invites = store.invites.filter((i) => i.id !== req.inviteId);
  } else if (req.action === "backfill_all_entries") {
    const skipUserEdited = req.skipUserEdited !== false;
    let queuedCount = 0;
    let skippedEditedCount = 0;
    for (const entry of store.entries) {
      if (entry.status !== "completed" && entry.status !== "failed") continue;
      if (skipUserEdited && entry.userEdited) {
        skippedEditedCount += 1;
        continue;
      }
      entry.status = "queued";
      entry.forceProcess = false;
      delete entry.errorMessage;
      if (!skipUserEdited) {
        entry.userEdited = false;
      }
      queuedCount += 1;
    }
    const accountCount = store.accountDirectory.filter(
      (a) => a.accountStatus === "approved",
    ).length;
    backfill = { queuedCount, skippedEditedCount, accountCount };
  } else if (req.action !== "get_overview") {
    const idx = store.accountDirectory.findIndex((a) => a.uid === req.targetUid);
    if (idx === -1) throw new Error("Account not found.");
    const target = store.accountDirectory[idx]!;
    const isLastAdmin =
      target.role === "admin" && target.accountStatus === "approved" && activeAdmins() <= 1;

    if (req.action === "set_role") {
      if (req.role === "member" && isLastAdmin) throw new Error("LAST_ADMIN_PROTECTED");
      store.accountDirectory[idx] = { ...target, role: req.role, updatedAtUtc: nowUtc };
    } else if (req.action === "approve_account") {
      store.accountDirectory[idx] = {
        ...target,
        accountStatus: "approved",
        statusReason: undefined,
        approvedAtUtc: nowUtc,
        approvedByUid: "demo-user",
        updatedAtUtc: nowUtc,
      };
    } else if (req.action === "disable_account") {
      if (isLastAdmin) throw new Error("LAST_ADMIN_PROTECTED");
      store.accountDirectory[idx] = {
        ...target,
        accountStatus: "disabled",
        statusReason: req.reason,
        updatedAtUtc: nowUtc,
      };
    } else if (req.action === "ban_account") {
      if (isLastAdmin) throw new Error("LAST_ADMIN_PROTECTED");
      if (!store.bannedKeys.includes(target.uid)) store.bannedKeys.push(target.uid);
      store.accountDirectory[idx] = {
        ...target,
        accountStatus: "banned",
        statusReason: req.reason,
        updatedAtUtc: nowUtc,
      };
    } else if (req.action === "unban_account") {
      store.bannedKeys = store.bannedKeys.filter((k) => k !== target.uid);
      store.accountDirectory[idx] = {
        ...target,
        accountStatus: "disabled",
        statusReason: undefined,
        updatedAtUtc: nowUtc,
      };
    } else if (req.action === "delete_account") {
      if (isLastAdmin && store.accountDirectory.length > 1) throw new Error("LAST_ADMIN_PROTECTED");
      store.accountDirectory.splice(idx, 1);
    }
  }

  saveDemoStore(store);
  // Zero-knowledge guarantee: returns ONLY governance metadata, never meals/water/photos/goals.
  return {
    enrollment: store.enrollment,
    aiBackend: store.aiBackend ?? { ...DEFAULT_AI_BACKEND_CONFIG, updatedAtUtc: nowUtc },
    accounts: [...store.accountDirectory],
    invites: [...store.invites],
    bannedCount: store.bannedKeys.length,
    ...(backfill ? { backfill } : {}),
  };
}

export async function invokeAdminAction(req: ClientAdminAction): Promise<AdminOverviewPayload> {
  if (!isFirebaseConfigured()) {
    return executeDemoAdminAction(req);
  }
  const { auth } = getFirebaseServices();
  const user = auth.currentUser;
  if (!user) throw new Error("Not signed in.");
  const idToken = await user.getIdToken();
  const resp = await fetch(`${getApiBaseUrl()}/api/admin/action`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(req),
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error ?? `Admin action failed (${resp.status}).`);
  }
  const body = (await resp.json()) as Partial<AdminOverviewPayload> & {
    backfill?: BackfillSummary;
  };
  if (req.action !== "get_overview" && !body.accounts) {
    const overview = await invokeAdminAction({ action: "get_overview" });
    return body.backfill ? { ...overview, backfill: body.backfill } : overview;
  }
  return body as AdminOverviewPayload;
}

export async function loadCurrentSnapshot(): Promise<AppSnapshot> {
  if (!isFirebaseConfigured()) {
    const store = loadDemoStore();
    const ownerDir = store.accountDirectory.find((a) => a.uid === "demo-user") ?? {
      uid: "demo-user",
      role: "admin" as const,
      accountStatus: "approved" as const,
      providers: ["google.com"],
      createdAtUtc: store.user.createdAtUtc,
      updatedAtUtc: nowUtcIso(),
    };
    const simulatedAccount: AccountDirectoryEntry =
      store.demoPersona === "member"
        ? { ...ownerDir, role: "member", accountStatus: "approved" }
        : store.demoPersona === "pending"
          ? { ...ownerDir, role: "member", accountStatus: "pending_approval" }
          : store.demoPersona === "disabled"
            ? {
                ...ownerDir,
                role: "member",
                accountStatus: "disabled",
                statusReason: "Demo preview of disabled account gate",
              }
            : ownerDir;

    return {
      mode: "demo",
      user: store.user,
      account: simulatedAccount,
      enrollment: store.enrollment,
      aiBackend: store.aiBackend ?? { ...DEFAULT_AI_BACKEND_CONFIG, updatedAtUtc: nowUtcIso() },
      entries: simulatedAccount.accountStatus === "approved" ? store.entries : [],
      waterLogs: simulatedAccount.accountStatus === "approved" ? store.waterLogs : [],
      shareLinks: simulatedAccount.accountStatus === "approved" ? store.shareLinks : [],
      customFoods:
        simulatedAccount.accountStatus === "approved" ? (store.customFoods ?? []) : [],
      auditLogs:
        simulatedAccount.accountStatus === "approved" ? (store.auditLogs ?? []) : [],
      workerStatus: store.workerStatus,
      demoPersona: store.demoPersona,
    };
  }

  const { auth, db } = getFirebaseServices();
  if (typeof auth.authStateReady === "function") {
    await auth.authStateReady();
  }
  const current = auth.currentUser;
  const fallbackEnrollment: EnrollmentConfig = {
    enrollmentMode: "invite_only",
    updatedAtUtc: nowUtcIso(),
  };
  const fallbackAiBackend: AiBackendConfig = {
    ...DEFAULT_AI_BACKEND_CONFIG,
    updatedAtUtc: nowUtcIso(),
  };

  if (!current) {
    return {
      mode: "firebase",
      user: null,
      account: null,
      enrollment: fallbackEnrollment,
      aiBackend: fallbackAiBackend,
      entries: [],
      waterLogs: [],
      shareLinks: [],
      customFoods: [],
      auditLogs: [],
      workerStatus: {
        hostname: "local-worker",
        platform: "unknown",
        model: "gemma3:12b",
        state: "offline",
        lastHeartbeatAtUtc: nowUtcIso(),
      },
    };
  }

  // Always run atomic first-user bootstrap / enrollment gate check first
  const idToken = await current.getIdToken();
  const unavailableSnapshot: AppSnapshot = {
    mode: "firebase",
    user: null,
    account: null,
    enrollment: fallbackEnrollment,
    aiBackend: fallbackAiBackend,
    authGateError: "BACKEND_UNAVAILABLE",
    entries: [],
    waterLogs: [],
    shareLinks: [],
    customFoods: [],
    auditLogs: [],
    workerStatus: {
      hostname: "local-worker",
      platform: "unknown",
      model: "gemma3:12b",
      state: "offline",
      lastHeartbeatAtUtc: nowUtcIso(),
    },
  };

  let bootResp: Response;
  try {
    bootResp = await fetch(`${getApiBaseUrl()}/api/auth/bootstrap`, {
      method: "POST",
      headers: { Authorization: `Bearer ${idToken}` },
    });
  } catch {
    return unavailableSnapshot;
  }

  if (!bootResp.ok) {
    const err = (await bootResp.json().catch(() => ({}))) as { error?: string };
    const code = err.error;
    const isUnavailableStatus =
      bootResp.status === 404 ||
      bootResp.status === 502 ||
      bootResp.status === 503 ||
      bootResp.status === 504;
    if (
      code !== "ACCOUNT_BANNED" &&
      code !== "ACCOUNT_DISABLED" &&
      (isUnavailableStatus || !code)
    ) {
      return unavailableSnapshot;
    }
    const finalCode = code ?? "ACCESS_BLOCKED";
    const blockedStatus = finalCode === "ACCOUNT_BANNED" ? "banned" : "disabled";
    return {
      mode: "firebase",
      user: null,
      account: {
        uid: current.uid,
        email: current.email ?? undefined,
        displayName: current.displayName ?? undefined,
        providers: current.providerData.map((p) => p.providerId),
        role: "member",
        accountStatus: blockedStatus,
        createdAtUtc: nowUtcIso(),
        updatedAtUtc: nowUtcIso(),
      },
      enrollment: fallbackEnrollment,
      aiBackend: fallbackAiBackend,
      authGateError: finalCode,
      entries: [],
      waterLogs: [],
      shareLinks: [],
      customFoods: [],
      auditLogs: [],
      workerStatus: {
        hostname: "local-worker",
        platform: "unknown",
        model: "gemma3:12b",
        state: "offline",
        lastHeartbeatAtUtc: nowUtcIso(),
      },
    };
  }

  const bootBody = (await bootResp.json()) as {
    account: AccountDirectoryEntry;
    enrollment: EnrollmentConfig;
  };
  if (bootBody.account.accountStatus !== "approved") {
    return {
      mode: "firebase",
      user: null,
      account: bootBody.account,
      enrollment: bootBody.enrollment,
      aiBackend: fallbackAiBackend,
      entries: [],
      waterLogs: [],
      shareLinks: [],
      customFoods: [],
      auditLogs: [],
      workerStatus: {
        hostname: "local-worker",
        platform: "unknown",
        model: "gemma3:12b",
        state: "offline",
        lastHeartbeatAtUtc: nowUtcIso(),
      },
    };
  }

  // Refresh ID token so custom claims set during bootstrap take effect for rules immediately
  await current.getIdToken(true);

  const userRef = doc(db, "users", current.uid);
  const userSnap = await getDoc(userRef);
  let profile: UserProfile;
  if (!userSnap.exists()) {
    profile = defaultProfileForUser(current);
    await setDoc(userRef, stripUndefined(profile));
  } else {
    profile = {
      ...(userSnap.data() as UserProfile),
      uid: current.uid,
      linkedProviders: current.providerData.map((p) => p.providerId),
    };
  }

  const [
    entriesSnap,
    waterSnap,
    sharesSnap,
    customFoodsSnap,
    auditSnap,
    workerSnap,
    aiBackendSnap,
  ] = await Promise.all([
    getDocs(query(collection(db, "users", current.uid, "entries"), orderBy("loggedAtUtc", "desc"))),
    getDocs(query(collection(db, "users", current.uid, "waterLogs"), orderBy("loggedAtUtc", "desc"))),
    getDocs(query(collection(db, "users", current.uid, "shareLinks"), orderBy("createdAtUtc", "desc"))),
    getDocs(collection(db, "users", current.uid, "customFoods")),
    getDocs(
      query(
        collection(db, "users", current.uid, "auditLogs"),
        orderBy("createdAtUtc", "desc"),
        limit(100),
      ),
    ),
    getDoc(doc(db, "users", current.uid, "system", "worker")),
    getDoc(doc(db, "systemConfig", "aiBackend")),
  ]);

  const entries = entriesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FoodEntry, "id">) }));
  const waterLogs = waterSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WaterLog, "id">) }));
  const shareLinks = sharesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ShareLink, "id">) }));
  const customFoods = customFoodsSnap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<CustomFood, "id">) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const auditLogs = auditSnap.docs.map((d) => {
    const raw = d.data() as Record<string, unknown>;
    return {
      id: String(raw.id ?? d.id),
      ...(typeof raw.entryId === "string" ? { entryId: raw.entryId } : {}),
      eventType: raw.eventType as AuditEventType,
      actor: raw.actor as AuditLogEvent["actor"],
      createdAtUtc: String(raw.createdAtUtc ?? ""),
      expiresAtUtc: String(raw.expiresAtUtc ?? ""),
      summary: String(raw.summary ?? ""),
      payload: (raw.payload as Record<string, unknown>) ?? {},
    };
  });
  const workerStatus: WorkerStatus = workerSnap.exists()
    ? (workerSnap.data() as WorkerStatus)
    : {
        hostname: "local-worker",
        platform: "unknown",
        model: "gemma3:12b",
        state: "offline",
        reason: "No worker heartbeat yet",
        lastHeartbeatAtUtc: nowUtcIso(),
      };

  const aiBackend: AiBackendConfig = aiBackendSnap.exists()
    ? { ...fallbackAiBackend, ...(aiBackendSnap.data() as Partial<AiBackendConfig>) }
    : fallbackAiBackend;

  return {
    mode: "firebase",
    user: profile,
    account: bootBody.account,
    enrollment: bootBody.enrollment,
    aiBackend,
    entries,
    waterLogs,
    shareLinks,
    customFoods,
    auditLogs,
    workerStatus,
  };
}

export function subscribeAuth(cb: () => void): () => void {
  if (!isFirebaseConfigured()) {
    return () => {};
  }
  const { auth } = getFirebaseServices();
  let initialized = false;
  let lastUid: string | null = null;
  return onAuthStateChanged(auth, (user) => {
    const nextUid = user?.uid ?? null;
    if (!initialized) {
      initialized = true;
      lastUid = nextUid;
      return;
    }
    if (nextUid !== lastUid) {
      lastUid = nextUid;
      cb();
    }
  });
}

export async function signInWithOAuth(providerId: string): Promise<void> {
  if (!isFirebaseConfigured()) return;
  const descriptor = getProviderDescriptor(providerId);
  if (!descriptor) throw new Error(`Unsupported provider: ${providerId}`);
  const { auth } = getFirebaseServices();
  await signInWithPopup(auth, descriptor.createProvider());
}

export async function linkSecondaryOAuth(providerId: string): Promise<void> {
  if (!isFirebaseConfigured()) {
    const store = loadDemoStore();
    if (!store.user.linkedProviders.includes(providerId)) {
      store.user.linkedProviders.push(providerId);
      saveDemoStore(store);
    }
    return;
  }
  const descriptor = getProviderDescriptor(providerId);
  if (!descriptor) throw new Error(`Unsupported provider: ${providerId}`);
  const { auth } = getFirebaseServices();
  if (!auth.currentUser) throw new Error("Not signed in");
  await linkWithPopup(auth.currentUser, descriptor.createProvider());
}

export async function unlinkOAuth(providerId: string): Promise<void> {
  if (!isFirebaseConfigured()) {
    const store = loadDemoStore();
    if (store.user.linkedProviders.length > 1) {
      store.user.linkedProviders = store.user.linkedProviders.filter((id) => id !== providerId);
      saveDemoStore(store);
    }
    return;
  }
  const { auth } = getFirebaseServices();
  if (!auth.currentUser) throw new Error("Not signed in");
  await unlink(auth.currentUser, providerId);
}

export async function signOutAccount(): Promise<void> {
  if (!isFirebaseConfigured()) return;
  const { auth } = getFirebaseServices();
  await signOut(auth);
}

async function recordAuditLog(params: {
  eventType: AuditEventType;
  entryId?: string;
  summary: string;
  payload?: Record<string, unknown>;
}): Promise<void> {
  try {
    const id = crypto.randomUUID();
    const { createdAtUtc, expiresAtUtc, expiresAtDate } = computeAuditTimestamps();
    const event: AuditLogEvent = stripUndefined({
      id,
      entryId: params.entryId,
      eventType: params.eventType,
      actor: "user_web",
      createdAtUtc,
      expiresAtUtc,
      summary: params.summary.slice(0, 290),
      payload: params.payload ?? {},
    });

    if (!isFirebaseConfigured()) {
      const store = loadDemoStore();
      store.auditLogs = [event, ...(store.auditLogs ?? [])].slice(0, 250);
      saveDemoStore(store);
      return;
    }

    const { auth, db } = getFirebaseServices();
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    await setDoc(doc(db, "users", uid, "auditLogs", id), {
      ...event,
      expiresAt: expiresAtDate,
    });
  } catch {
    // Audit logging is best-effort and must never block user actions.
  }
}

export async function queueMealEntry(input: NewMealInput): Promise<FoodEntry> {
  const id = crypto.randomUUID();
  const now = nowUtcIso();

  if (!isFirebaseConfigured()) {
    const store = loadDemoStore();
    const entry: FoodEntry = stripUndefined({
      id,
      loggedAtUtc: now,
      createdAtUtc: now,
      mealSlot: input.mealSlot,
      status: "queued",
      forceProcess: Boolean(input.forceProcess) && isDemoStoreAdmin(store),
      rawInput: {
        text: input.text,
        dishes: input.dishes && input.dishes.length > 0 ? input.dishes : undefined,
        restaurant: input.restaurant || undefined,
        barcodes: input.barcodes,
        photoPaths: [],
      },
      clarifications: [],
      items: [],
      totals: emptyNutrientProfile(),
      userEdited: false,
    });
    store.entries.unshift(entry);
    saveDemoStore(store);
    await recordAuditLog({
      eventType: "meal_created",
      entryId: id,
      summary: `Logged ${input.mealSlot}${input.text ? `: ${input.text.slice(0, 60)}` : " (media)"}`,
      payload: {
        mealSlot: input.mealSlot,
        hasText: Boolean(input.text.trim()),
        barcodeCount: input.barcodes.length,
        photoCount: 0,
        forceProcess: entry.forceProcess,
      },
    });
    return entry;
  }

  const { auth, db, storage } = getFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in required.");

  const photoPaths: string[] = [];
  const photoUrls: string[] = [];
  for (const [idx, file] of (input.photoFiles ?? []).entries()) {
    const compressed = await compressMealImage(file);
    const storagePath = `users/${uid}/entries/${id}/photo_${idx}.jpg`;
    const blobRef = ref(storage, storagePath);
    await uploadBytes(blobRef, compressed, { contentType: "image/jpeg" });
    photoPaths.push(storagePath);
    photoUrls.push(await getDownloadURL(blobRef));
  }

  const entry: FoodEntry = stripUndefined({
    id,
    loggedAtUtc: now,
    createdAtUtc: now,
    mealSlot: input.mealSlot,
    status: "queued",
    forceProcess: Boolean(input.forceProcess),
    rawInput: {
      text: input.text,
      dishes: input.dishes && input.dishes.length > 0 ? input.dishes : undefined,
      restaurant: input.restaurant || undefined,
      barcodes: input.barcodes,
      photoPaths,
    },
    clarifications: [],
    items: [],
    totals: emptyNutrientProfile(),
    userEdited: false,
    photoUrls,
  });
  await setDoc(doc(db, "users", uid, "entries", id), entry);
  await recordAuditLog({
    eventType: "meal_created",
    entryId: id,
    summary: `Logged ${input.mealSlot}${input.text ? `: ${input.text.slice(0, 60)}` : " (media)"}`,
    payload: {
      mealSlot: input.mealSlot,
      hasText: Boolean(input.text.trim()),
      barcodeCount: input.barcodes.length,
      photoCount: photoPaths.length,
      forceProcess: entry.forceProcess,
    },
  });
  return entry;
}

export async function addWaterLog(
  amountMl: number,
  note?: string,
  loggedAtUtc?: string,
): Promise<WaterLog> {
  const id = crypto.randomUUID();
  const log: WaterLog = stripUndefined({
    id,
    loggedAtUtc: loggedAtUtc ? assertUtcIso(loggedAtUtc, "loggedAtUtc") : nowUtcIso(),
    amountMl,
    source: "quick_add",
    note: note?.trim() || undefined,
  });
  if (!isFirebaseConfigured()) {
    const store = loadDemoStore();
    store.waterLogs.unshift(log);
    saveDemoStore(store);
    return log;
  }
  const { auth, db } = getFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in required.");
  await setDoc(doc(db, "users", uid, "waterLogs", id), log);
  return log;
}

export async function updateWaterLog(
  waterLogId: string,
  amountMl: number,
  note?: string,
): Promise<void> {
  const cleanAmount = Math.max(1, Math.round(amountMl * 10) / 10);
  const cleanNote = note?.trim() || undefined;
  if (!isFirebaseConfigured()) {
    const store = loadDemoStore();
    const target = store.waterLogs.find((w) => w.id === waterLogId);
    if (target) {
      target.amountMl = cleanAmount;
      if (cleanNote) {
        target.note = cleanNote;
      } else {
        delete target.note;
      }
      saveDemoStore(store);
    }
    return;
  }
  const { auth, db } = getFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in required.");
  await updateDoc(doc(db, "users", uid, "waterLogs", waterLogId), {
    amountMl: cleanAmount,
    note: cleanNote ?? deleteField(),
  });
}

export async function deleteWaterLog(waterLogId: string): Promise<void> {
  if (!isFirebaseConfigured()) {
    const store = loadDemoStore();
    store.waterLogs = store.waterLogs.filter((w) => w.id !== waterLogId);
    saveDemoStore(store);
    return;
  }
  const { auth, db } = getFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in required.");
  await deleteDoc(doc(db, "users", uid, "waterLogs", waterLogId));
}

export async function triggerProcessNow(entryId: string): Promise<void> {
  if (!isFirebaseConfigured()) {
    const store = loadDemoStore();
    if (!isDemoStoreAdmin(store)) {
      throw new Error("ADMIN_REQUIRED");
    }
    const target = store.entries.find((e) => e.id === entryId);
    if (target) {
      target.forceProcess = true;
      target.status = "completed";
      target.processedAtUtc = nowUtcIso();
      if (target.items.length === 0) {
        const demoItem: FoodItem = {
          id: crypto.randomUUID(),
          name: target.rawInput.text || "Logged Meal",
          restaurant: target.rawInput.restaurant,
          portionDescription: "1 serving (demo estimate)",
          source: "ollama_estimate",
          confidence: 0.78,
          nutrients: {
            calories: 380,
            protein_g: 28,
            carbs_g: 32,
            fat_g: 14,
            sodium_mg: 620,
            fiber_g: 3,
            sugar_g: 5,
            net_carbs_g: 29,
            saturated_fat_g: 3.5,
            cholesterol_mg: 70,
          },
        };
        target.items = [demoItem];
        target.totals = demoItem.nutrients;
      }
      store.workerStatus = {
        ...store.workerStatus,
        state: "idle_ready",
        reason: "Demo batch finished; VRAM unloaded (0 MiB)",
        lastHeartbeatAtUtc: nowUtcIso(),
      };
      saveDemoStore(store);
    }
    return;
  }
  const { auth, db } = getFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in required.");
  await updateDoc(doc(db, "users", uid, "entries", entryId), {
    status: "queued",
    forceProcess: true,
  });
}

export async function requeueMealEntry(
  entryId: string,
  options?: {
    forceProcess?: boolean;
    meta?: { text?: string; restaurant?: string; mealSlot?: MealSlot };
  },
): Promise<void> {
  const cleanText =
    options?.meta?.text !== undefined ? options.meta.text.trim() : undefined;
  const cleanRestaurant =
    options?.meta?.restaurant !== undefined
      ? options.meta.restaurant.trim() || undefined
      : undefined;

  if (!isFirebaseConfigured()) {
    const store = loadDemoStore();
    const target = store.entries.find((e) => e.id === entryId);
    if (!target) return;
    target.status = "queued";
    target.forceProcess = Boolean(options?.forceProcess) && isDemoStoreAdmin(store);
    target.userEdited = false;
    delete target.errorMessage;
    if (options?.meta?.mealSlot) target.mealSlot = options.meta.mealSlot;
    if (options?.meta && ("text" in options.meta || "restaurant" in options.meta)) {
      target.rawInput = stripUndefined({
        ...target.rawInput,
        ...(options.meta.text !== undefined ? { text: cleanText } : {}),
        ...("restaurant" in options.meta ? { restaurant: cleanRestaurant } : {}),
      });
    }
    saveDemoStore(store);
    await recordAuditLog({
      eventType: "reanalyze_requested",
      entryId,
      summary: `Re-analyze requested (force=${target.forceProcess})`,
      payload: { forceProcess: target.forceProcess, meta: options?.meta ?? null },
    });
    return;
  }

  const { auth, db } = getFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in required.");
  const refDoc = doc(db, "users", uid, "entries", entryId);
  const payload: Record<string, unknown> = {
    status: "queued",
    forceProcess: Boolean(options?.forceProcess),
    userEdited: false,
    errorMessage: deleteField(),
  };
  if (options?.meta?.mealSlot) {
    payload.mealSlot = options.meta.mealSlot;
  }
  if (options?.meta && ("text" in options.meta || "restaurant" in options.meta)) {
    const snap = await getDoc(refDoc);
    if (snap.exists()) {
      const existing = snap.data() as FoodEntry;
      payload.rawInput = stripUndefined({
        ...existing.rawInput,
        ...(options.meta.text !== undefined ? { text: cleanText } : {}),
        ...("restaurant" in options.meta ? { restaurant: cleanRestaurant } : {}),
      });
    }
  }
  await updateDoc(refDoc, payload);
  await recordAuditLog({
    eventType: "reanalyze_requested",
    entryId,
    summary: `Re-analyze requested (force=${Boolean(options?.forceProcess)})`,
    payload: { forceProcess: Boolean(options?.forceProcess), meta: options?.meta ?? null },
  });
}

export async function answerClarification(
  entryId: string,
  questionId: string,
  answer: string,
  options?: { forceProcess?: boolean },
): Promise<void> {
  const answeredAtUtc = nowUtcIso();
  const forceProcess = Boolean(options?.forceProcess);
  if (!isFirebaseConfigured()) {
    const store = loadDemoStore();
    const entry = store.entries.find((e) => e.id === entryId);
    let questionText = "";
    if (entry) {
      questionText = entry.clarifications.find((q) => q.id === questionId)?.question ?? "";
      entry.clarifications = entry.clarifications.map((q) =>
        q.id === questionId ? { ...q, answer, answeredAtUtc } : q,
      );
      entry.status = "completed";
      entry.processedAtUtc = answeredAtUtc;
      entry.notes = `Updated with clarification: "${answer}"`;
      saveDemoStore(store);
      await recordAuditLog({
        eventType: "clarification_answered",
        entryId,
        summary: `Answered clarification: "${answer.slice(0, 80)}"`,
        payload: { questionId, question: questionText, answer, forceProcess },
      });
    }
    return;
  }
  const { auth, db } = getFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in required.");
  const refDoc = doc(db, "users", uid, "entries", entryId);
  const snap = await getDoc(refDoc);
  if (!snap.exists()) return;
  const data = snap.data() as FoodEntry;
  const questionText = (data.clarifications ?? []).find((q) => q.id === questionId)?.question ?? "";
  const updatedClarifications = (data.clarifications ?? []).map((q) =>
    q.id === questionId ? { ...q, answer, answeredAtUtc } : q,
  );
  await updateDoc(
    refDoc,
    stripUndefined({
      clarifications: updatedClarifications,
      status: "queued",
      forceProcess,
    }),
  );
  await recordAuditLog({
    eventType: "clarification_answered",
    entryId,
    summary: `Answered clarification: "${answer.slice(0, 80)}"`,
    payload: { questionId, question: questionText, answer, forceProcess },
  });
}

export async function updateQueuedMealEntry(
  entryId: string,
  patch: { text: string; restaurant?: string; mealSlot: MealSlot },
): Promise<void> {
  const cleanText = patch.text.trim();
  const cleanRestaurant = patch.restaurant?.trim() || undefined;
  if (!isFirebaseConfigured()) {
    const store = loadDemoStore();
    const entry = store.entries.find((e) => e.id === entryId);
    if (entry) {
      const diffRes = diffMealEditForAudit(entry, {
        mealSlot: patch.mealSlot,
        text: cleanText,
        restaurant: cleanRestaurant,
        items: entry.items,
        totals: entry.totals,
      });
      entry.mealSlot = patch.mealSlot;
      entry.rawInput = stripUndefined({
        ...entry.rawInput,
        text: cleanText,
        restaurant: cleanRestaurant,
      });
      if (entry.status === "failed") {
        entry.status = "queued";
        delete entry.errorMessage;
      }
      saveDemoStore(store);
      await recordAuditLog({
        eventType: "user_edited",
        entryId,
        summary: diffRes.summary,
        payload: diffRes.diff,
      });
    }
    return;
  }
  const { auth, db } = getFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in required.");
  const refDoc = doc(db, "users", uid, "entries", entryId);
  const snap = await getDoc(refDoc);
  if (!snap.exists()) return;
  const existing = snap.data() as FoodEntry;
  const diffRes = diffMealEditForAudit(existing, {
    mealSlot: patch.mealSlot,
    text: cleanText,
    restaurant: cleanRestaurant,
    items: existing.items,
    totals: existing.totals,
  });
  const nextRawInput = stripUndefined({
    ...existing.rawInput,
    text: cleanText,
    restaurant: cleanRestaurant,
  });
  const payload: Record<string, unknown> = {
    mealSlot: patch.mealSlot,
    rawInput: nextRawInput,
  };
  if (existing.status === "failed") {
    payload.status = "queued";
    payload.errorMessage = deleteField();
  }
  await updateDoc(refDoc, payload);
  await recordAuditLog({
    eventType: "user_edited",
    entryId,
    summary: diffRes.summary,
    payload: diffRes.diff,
  });
}

export async function updateEntryManualTotals(
  entryId: string,
  items: FoodItem[],
  meta?: { text?: string; restaurant?: string; mealSlot?: MealSlot },
): Promise<void> {
  const totals = sumNutrientProfiles(items.map((i) => i.nutrients));
  const cleanText = meta?.text !== undefined ? meta.text.trim() : undefined;
  const cleanRestaurant = meta?.restaurant !== undefined ? meta.restaurant.trim() || undefined : undefined;
  if (!isFirebaseConfigured()) {
    const store = loadDemoStore();
    const entry = store.entries.find((e) => e.id === entryId);
    if (entry) {
      const diffRes = diffMealEditForAudit(entry, {
        mealSlot: meta?.mealSlot,
        text: meta && "text" in meta ? cleanText : undefined,
        restaurant: meta && "restaurant" in meta ? cleanRestaurant : undefined,
        items,
        totals,
      });
      entry.items = items;
      entry.totals = totals;
      entry.userEdited = true;
      entry.status = "completed";
      if (meta?.mealSlot) entry.mealSlot = meta.mealSlot;
      if (meta && ("text" in meta || "restaurant" in meta)) {
        entry.rawInput = stripUndefined({
          ...entry.rawInput,
          ...(meta.text !== undefined ? { text: cleanText } : {}),
          ...("restaurant" in meta ? { restaurant: cleanRestaurant } : {}),
        });
      }
      saveDemoStore(store);
      await recordAuditLog({
        eventType: "user_edited",
        entryId,
        summary: diffRes.summary,
        payload: diffRes.diff,
      });
    }
    return;
  }
  const { auth, db } = getFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in required.");
  const refDoc = doc(db, "users", uid, "entries", entryId);
  const snap = await getDoc(refDoc);
  const existing = snap.exists() ? (snap.data() as FoodEntry) : undefined;
  const updatePayload: Record<string, unknown> = stripUndefined({
    items,
    totals,
    userEdited: true,
    status: "completed",
    ...(meta?.mealSlot ? { mealSlot: meta.mealSlot } : {}),
  });
  if (existing && meta && ("text" in meta || "restaurant" in meta)) {
    updatePayload.rawInput = stripUndefined({
      ...existing.rawInput,
      ...(meta.text !== undefined ? { text: cleanText } : {}),
      ...("restaurant" in meta ? { restaurant: cleanRestaurant } : {}),
    });
  }
  await updateDoc(refDoc, updatePayload);
  if (existing) {
    const diffRes = diffMealEditForAudit(existing, {
      mealSlot: meta?.mealSlot,
      text: meta && "text" in meta ? cleanText : undefined,
      restaurant: meta && "restaurant" in meta ? cleanRestaurant : undefined,
      items,
      totals,
    });
    await recordAuditLog({
      eventType: "user_edited",
      entryId,
      summary: diffRes.summary,
      payload: diffRes.diff,
    });
  }
}

export async function deleteMealEntry(entryId: string): Promise<void> {
  if (!isFirebaseConfigured()) {
    const store = loadDemoStore();
    const removed = store.entries.find((e) => e.id === entryId);
    store.entries = store.entries.filter((e) => e.id !== entryId);
    store.waterLogs = store.waterLogs.filter(
      (w) => !(w.entryId === entryId && w.source === "ai_extracted"),
    );
    saveDemoStore(store);
    await recordAuditLog({
      eventType: "meal_deleted",
      entryId,
      summary: `Deleted meal${removed ? ` (${removed.mealSlot}, ${Math.round(removed.totals.calories)} kcal)` : ""}`,
      payload: removed ? { mealSlot: removed.mealSlot, status: removed.status, itemCount: removed.items.length, totals: removed.totals } : {},
    });
    return;
  }
  const { auth, db, storage } = getFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in required.");
  const refDoc = doc(db, "users", uid, "entries", entryId);
  let photoPaths: string[] = [];
  let existing: FoodEntry | undefined;
  try {
    const snap = await getDoc(refDoc);
    if (snap.exists()) {
      existing = snap.data() as FoodEntry;
      photoPaths = existing.rawInput?.photoPaths ?? [];
    }
  } catch {
    // Proceed with document deletion even if pre-read fails
  }
  await deleteDoc(refDoc);
  try {
    await deleteDoc(doc(db, "users", uid, "waterLogs", `ai_${entryId}`));
  } catch {
    // Best-effort cleanup for AI-extracted water log
  }
  if (photoPaths.length > 0) {
    await Promise.allSettled(photoPaths.map((p) => deleteObject(ref(storage, p))));
  }
  await recordAuditLog({
    eventType: "meal_deleted",
    entryId,
    summary: `Deleted meal${existing ? ` (${existing.mealSlot}, ${Math.round(existing.totals.calories)} kcal)` : ""}`,
    payload: existing ? { mealSlot: existing.mealSlot, status: existing.status, itemCount: existing.items.length, totals: existing.totals } : {},
  });
}

export async function saveUserProfile(
  profile: UserProfile,
  options?: { effectiveFromDay?: string; goalNote?: string },
): Promise<void> {
  const nowUtc = nowUtcIso();
  const effectiveFromDay =
    options?.effectiveFromDay ?? todayLocalDayKey(profile.recordedTimezone || getViewerTimeZone());

  if (!isFirebaseConfigured()) {
    const store = loadDemoStore();
    const profileCreatedDay = store.user.createdAtUtc.slice(0, 10);
    const nextHistory = upsertGoalHistory({
      existingHistory: profile.goalHistory ?? store.user.goalHistory,
      previousGoals: store.user.goals,
      profileCreatedDay,
      effectiveFromDay,
      nextGoals: profile.goals,
      nowUtc,
      note: options?.goalNote,
    });
    store.user = stripUndefined({ ...profile, goalHistory: nextHistory });
    saveDemoStore(store);
    return;
  }
  const { auth, db } = getFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in required.");
  const userRef = doc(db, "users", uid);
  const existingSnap = await getDoc(userRef);
  const existingData = existingSnap.exists() ? (existingSnap.data() as UserProfile) : undefined;
  const profileCreatedDay = existingData?.createdAtUtc?.slice(0, 10);
  const nextHistory = upsertGoalHistory({
    existingHistory: profile.goalHistory ?? existingData?.goalHistory,
    previousGoals: existingData?.goals,
    profileCreatedDay,
    effectiveFromDay,
    nextGoals: profile.goals,
    nowUtc,
    note: options?.goalNote,
  });
  await setDoc(userRef, stripUndefined({ ...profile, goalHistory: nextHistory }), { merge: true });
}

export async function saveCustomFood(
  input: Omit<CustomFood, "id" | "createdAtUtc" | "updatedAtUtc"> & {
    id?: string;
    createdAtUtc?: string;
  },
): Promise<CustomFood> {
  const nowUtc = nowUtcIso();
  const id = input.id ?? crypto.randomUUID();
  const saved: CustomFood = stripUndefined({
    id,
    name: input.name.trim(),
    brand: input.brand?.trim() || undefined,
    servingDescription: input.servingDescription.trim() || "1 serving",
    servingGrams:
      input.servingGrams && input.servingGrams > 0 ? input.servingGrams : undefined,
    barcode: input.barcode?.trim() || undefined,
    nutrients: { ...input.nutrients },
    note: input.note?.trim() || undefined,
    createdAtUtc: input.createdAtUtc ?? nowUtc,
    updatedAtUtc: nowUtc,
  });

  if (!isFirebaseConfigured()) {
    const store = loadDemoStore();
    const list = [...(store.customFoods ?? [])];
    const idx = list.findIndex((f) => f.id === id);
    if (idx >= 0) {
      list[idx] = saved;
    } else {
      list.push(saved);
    }
    list.sort((a, b) => a.name.localeCompare(b.name));
    store.customFoods = list;
    saveDemoStore(store);
    await recordAuditLog({
      eventType: "custom_food_saved",
      summary: `Saved custom food: ${saved.name}`,
      payload: { customFoodId: saved.id, name: saved.name, calories: saved.nutrients.calories },
    });
    return saved;
  }

  const { auth, db } = getFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in required.");
  await setDoc(doc(db, "users", uid, "customFoods", id), saved);
  await recordAuditLog({
    eventType: "custom_food_saved",
    summary: `Saved custom food: ${saved.name}`,
    payload: { customFoodId: saved.id, name: saved.name, calories: saved.nutrients.calories },
  });
  return saved;
}

export async function deleteCustomFood(customFoodId: string): Promise<void> {
  if (!isFirebaseConfigured()) {
    const store = loadDemoStore();
    store.customFoods = (store.customFoods ?? []).filter((f) => f.id !== customFoodId);
    saveDemoStore(store);
    return;
  }
  const { auth, db } = getFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in required.");
  await deleteDoc(doc(db, "users", uid, "customFoods", customFoodId));
}

export async function logCustomFoodEntry(params: {
  food: CustomFood;
  mealSlot: MealSlot;
  servings: number;
  loggedAtUtc?: string;
}): Promise<FoodEntry> {
  const entry = buildCompletedCustomFoodEntry({
    id: crypto.randomUUID(),
    itemId: crypto.randomUUID(),
    food: params.food,
    mealSlot: params.mealSlot,
    servings: params.servings,
    loggedAtUtc: params.loggedAtUtc ? assertUtcIso(params.loggedAtUtc, "loggedAtUtc") : undefined,
  });

  if (!isFirebaseConfigured()) {
    const store = loadDemoStore();
    store.entries.unshift(entry);
    saveDemoStore(store);
    await recordAuditLog({
      eventType: "meal_created",
      entryId: entry.id,
      summary: `Quick-logged ${params.servings}× ${params.food.name} (${params.mealSlot})`,
      payload: {
        mealSlot: params.mealSlot,
        customFoodId: params.food.id,
        servings: params.servings,
        calories: entry.totals.calories,
      },
    });
    return entry;
  }

  const { auth, db } = getFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in required.");
  await setDoc(doc(db, "users", uid, "entries", entry.id), entry);
  await recordAuditLog({
    eventType: "meal_created",
    entryId: entry.id,
    summary: `Quick-logged ${params.servings}× ${params.food.name} (${params.mealSlot})`,
    payload: {
      mealSlot: params.mealSlot,
      customFoodId: params.food.id,
      servings: params.servings,
      calories: entry.totals.calories,
    },
  });
  return entry;
}

export async function logPastFoodEntry(params: {
  pastFood: PastFoodCandidate;
  mealSlot: MealSlot;
  servings: number;
  loggedAtUtc?: string;
}): Promise<FoodEntry> {
  const entry = buildCompletedPastFoodEntry({
    id: crypto.randomUUID(),
    itemId: crypto.randomUUID(),
    pastFood: params.pastFood,
    mealSlot: params.mealSlot,
    servings: params.servings,
    loggedAtUtc: params.loggedAtUtc ? assertUtcIso(params.loggedAtUtc, "loggedAtUtc") : undefined,
  });

  if (!isFirebaseConfigured()) {
    const store = loadDemoStore();
    store.entries.unshift(entry);
    saveDemoStore(store);
    await recordAuditLog({
      eventType: "meal_created",
      entryId: entry.id,
      summary: `Quick-logged ${params.servings}× ${params.pastFood.name} from Past Foods (${params.mealSlot})`,
      payload: {
        mealSlot: params.mealSlot,
        pastFoodKey: params.pastFood.key,
        servings: params.servings,
        calories: entry.totals.calories,
      },
    });
    return entry;
  }

  const { auth, db } = getFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in required.");
  await setDoc(doc(db, "users", uid, "entries", entry.id), entry);
  await recordAuditLog({
    eventType: "meal_created",
    entryId: entry.id,
    summary: `Quick-logged ${params.servings}× ${params.pastFood.name} from Past Foods (${params.mealSlot})`,
    payload: {
      mealSlot: params.mealSlot,
      pastFoodKey: params.pastFood.key,
      servings: params.servings,
      calories: entry.totals.calories,
    },
  });
  return entry;
}

export async function acceptCurrentDisclaimer(): Promise<{
  disclaimerAcceptedVersion: string;
  disclaimerAcceptedAtUtc: string;
}> {
  const patch = {
    disclaimerAcceptedVersion: CURRENT_DISCLAIMER_VERSION,
    disclaimerAcceptedAtUtc: nowUtcIso(),
  };
  if (!isFirebaseConfigured()) {
    const store = loadDemoStore();
    store.user = { ...store.user, ...patch };
    saveDemoStore(store);
    return patch;
  }
  const { auth, db } = getFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in required.");
  await setDoc(doc(db, "users", uid), patch, { merge: true });
  return patch;
}

export async function createShareLink(params: {
  label: string;
  includePhotos: boolean;
  dateFromUtc?: string;
  dateToUtc?: string;
  expiresAtUtc?: string;
}): Promise<{ link: ShareLink; rawUrl: string }> {
  const { token, tokenHash } = generateShareToken();
  const id = crypto.randomUUID();
  const origin = typeof window !== "undefined" ? window.location.origin : "https://dishsense.app";
  const rawUrl = `${origin}/share/${token}`;
  const link: ShareLink = {
    id,
    label: params.label.trim() || "Shared Log",
    tokenHash,
    shareUrl: rawUrl,
    includePhotos: params.includePhotos,
    dateFromUtc: params.dateFromUtc,
    dateToUtc: params.dateToUtc,
    expiresAtUtc: params.expiresAtUtc,
    createdAtUtc: nowUtcIso(),
    accessCount: 0,
  };

  if (!isFirebaseConfigured()) {
    const store = loadDemoStore();
    store.shareLinks.unshift(link);
    store.rawTokens[tokenHash] = token;
    saveDemoStore(store);
    return { link, rawUrl };
  }

  const { auth, db } = getFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in required.");
  await setDoc(doc(db, "users", uid, "shareLinks", id), stripUndefined(link));
  return { link, rawUrl };
}

export async function revokeShareLink(linkId: string): Promise<void> {
  const revokedAtUtc = nowUtcIso();
  if (!isFirebaseConfigured()) {
    const store = loadDemoStore();
    const link = store.shareLinks.find((l) => l.id === linkId);
    if (link) {
      link.revokedAtUtc = revokedAtUtc;
      saveDemoStore(store);
    }
    return;
  }
  const { auth, db } = getFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in required.");
  await updateDoc(doc(db, "users", uid, "shareLinks", linkId), { revokedAtUtc });
}

export async function deleteShareLink(linkId: string): Promise<void> {
  if (!isFirebaseConfigured()) {
    const store = loadDemoStore();
    store.shareLinks = store.shareLinks.filter((l) => l.id !== linkId);
    saveDemoStore(store);
    return;
  }
  const { auth, db } = getFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in required.");
  await deleteDoc(doc(db, "users", uid, "shareLinks", linkId));
}

export async function deleteAccountAndWipeData(confirmationText: string): Promise<void> {
  if (confirmationText !== "DELETE") {
    throw new Error('Please type "DELETE" exactly to confirm permanent account deletion.');
  }
  if (!isFirebaseConfigured()) {
    clearDemoStore();
    return;
  }
  const { auth } = getFirebaseServices();
  const user = auth.currentUser;
  if (!user) throw new Error("Not signed in.");

  const primaryProviderId = user.providerData[0]?.providerId ?? "google.com";
  const descriptor = getProviderDescriptor(primaryProviderId);
  if (descriptor) {
    await reauthenticateWithPopup(user, descriptor.createProvider());
  }
  const idToken = await user.getIdToken(true);
  const resp = await fetch(`${getApiBaseUrl()}/api/account/delete`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ confirmationText }),
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error ?? `Account deletion failed (${resp.status}).`);
  }
  await signOut(auth);
  if (typeof localStorage !== "undefined") {
    localStorage.clear();
  }
}
