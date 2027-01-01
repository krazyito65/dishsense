import {
  assertUtcIso,
  buildCompletedCustomFoodEntry,
  buildCompletedPastFoodEntry,
  computeAuditTimestamps,
  emptyNutrientProfile,
  getViewerTimeZone,
  GOAL_PRESETS,
  nowUtcIso,
  shiftDayKey,
  stripUndefined,
  sumNutrientProfiles,
  todayLocalDayKey,
  type AuditEventType,
  type CustomFood,
  type FoodEntry,
  type MealSlot,
  type PastFoodCandidate,
  type UserProfile,
  type WaterLog,
  type WorkerStatus,
} from "@dishsense/shared";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Crypto from "expo-crypto";
import * as Notifications from "expo-notifications";
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import { deleteObject, getDownloadURL, ref, uploadBytes } from "firebase/storage";
import {
  applyClarificationAnswer,
  buildDisclaimerAcceptancePatch,
  buildQueuedMealPayload,
} from "./entryPayloads";
import { getMobileFirebaseServices, isMobileFirebaseConfigured } from "./firebaseMobile";
import { compressMobileMealPhoto } from "./media";

export const MOBILE_DISCLAIMER_STORAGE_KEY = "dishsense.disclaimer.acceptedVersion";

export interface MobileJournalData {
  profile: UserProfile;
  entries: FoodEntry[];
  waterLogs: WaterLog[];
  customFoods: CustomFood[];
  workerStatus: WorkerStatus;
}

export async function loadMobileJournalData(
  uid: string,
  displayName?: string,
  linkedProviders: string[] = ["google.com"],
): Promise<MobileJournalData> {
  if (!isMobileFirebaseConfigured()) {
    return createSampleMobileJournalData();
  }
  const { db } = getMobileFirebaseServices();
  const userRef = doc(db, "users", uid);
  const userSnap = await getDoc(userRef);
  let profile: UserProfile;
  if (!userSnap.exists()) {
    const preset = GOAL_PRESETS[0]!;
    profile = stripUndefined({
      uid,
      createdAtUtc: nowUtcIso(),
      recordedTimezone: getViewerTimeZone(),
      displayName,
      pinnedMetrics: [...preset.pinnedMetrics],
      goals: { ...preset.goals },
      unitPrefs: { waterUnit: "fl_oz", sodiumDisplay: "sodium_mg" },
      waterQuickAmountsOz: [8, 16, 24],
      linkedProviders,
    });
    await setDoc(userRef, profile);
  } else {
    profile = {
      ...(userSnap.data() as UserProfile),
      uid,
      linkedProviders,
    };
  }

  const [entriesSnap, waterSnap, customFoodsSnap, workerSnap] = await Promise.all([
    getDocs(query(collection(db, "users", uid, "entries"), orderBy("loggedAtUtc", "desc"))),
    getDocs(query(collection(db, "users", uid, "waterLogs"), orderBy("loggedAtUtc", "desc"))),
    getDocs(collection(db, "users", uid, "customFoods")),
    getDoc(doc(db, "users", uid, "system", "worker")),
  ]);

  const entries = entriesSnap.docs.map(
    (d) => ({ id: d.id, ...(d.data() as Omit<FoodEntry, "id">) }),
  );
  const waterLogs = waterSnap.docs.map(
    (d) => ({ id: d.id, ...(d.data() as Omit<WaterLog, "id">) }),
  );
  const customFoods = customFoodsSnap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<CustomFood, "id">) }))
    .sort((a, b) => a.name.localeCompare(b.name));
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

  return { profile, entries, waterLogs, customFoods, workerStatus };
}

export async function saveMobileUserProfile(profile: UserProfile): Promise<void> {
  if (!isMobileFirebaseConfigured()) return;
  const { auth, db } = getMobileFirebaseServices();
  const uid = auth.currentUser?.uid ?? profile.uid;
  if (!uid) throw new Error("Sign in required.");
  await setDoc(doc(db, "users", uid), stripUndefined(profile), { merge: true });
}

export async function acceptMobileDisclaimer(uid: string): Promise<{
  disclaimerAcceptedVersion: string;
  disclaimerAcceptedAtUtc: string;
}> {
  const patch = buildDisclaimerAcceptancePatch();
  await AsyncStorage.setItem(MOBILE_DISCLAIMER_STORAGE_KEY, patch.disclaimerAcceptedVersion);
  if (isMobileFirebaseConfigured()) {
    const { db } = getMobileFirebaseServices();
    await setDoc(doc(db, "users", uid), patch, { merge: true });
  }
  return patch;
}

export async function registerMobilePushToken(uid: string): Promise<void> {
  if (!isMobileFirebaseConfigured()) return;
  try {
    const perm = await Notifications.getPermissionsAsync();
    let finalStatus = perm.status;
    if (finalStatus !== "granted") {
      const req = await Notifications.requestPermissionsAsync();
      finalStatus = req.status;
    }
    if (finalStatus !== "granted") return;
    const tokenRes = await Notifications.getExpoPushTokenAsync();
    const expoPushToken = tokenRes.data;
    if (!expoPushToken) return;
    const { db } = getMobileFirebaseServices();
    await setDoc(
      doc(db, "users", uid, "devices", "android-primary"),
      {
        expoPushToken,
        platform: "android",
        updatedAtUtc: nowUtcIso(),
      },
      { merge: true },
    );
  } catch {
    // Non-fatal when EAS projectId / FCM credentials are not configured yet.
  }
}

async function recordMobileAuditLog(params: {
  eventType: AuditEventType;
  entryId?: string;
  summary: string;
  payload?: Record<string, unknown>;
}): Promise<void> {
  if (!isMobileFirebaseConfigured()) return;
  try {
    const { auth, db } = getMobileFirebaseServices();
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    const id = Crypto.randomUUID();
    const { createdAtUtc, expiresAtUtc, expiresAtDate } = computeAuditTimestamps();
    await setDoc(
      doc(db, "users", uid, "auditLogs", id),
      stripUndefined({
        id,
        entryId: params.entryId,
        eventType: params.eventType,
        actor: "user_mobile",
        createdAtUtc,
        expiresAtUtc,
        expiresAt: expiresAtDate,
        summary: params.summary.slice(0, 290),
        payload: params.payload ?? {},
      }),
    );
  } catch {
    // Audit logging is best-effort and must never interrupt user actions.
  }
}

export async function submitMobileMealEntry(params: {
  text: string;
  dishes?: string[];
  restaurant?: string;
  mealSlot: FoodEntry["mealSlot"];
  barcodes: FoodEntry["rawInput"]["barcodes"];
  photoUris: string[];
  audioUri?: string;
  forceProcess?: boolean;
}): Promise<FoodEntry> {
  const id = Crypto.randomUUID();

  if (!isMobileFirebaseConfigured()) {
    return buildQueuedMealPayload({
      id,
      text: params.text,
      dishes: params.dishes,
      restaurant: params.restaurant,
      mealSlot: params.mealSlot,
      barcodes: params.barcodes,
      photoPaths: params.photoUris,
      audioPath: params.audioUri,
      forceProcess: params.forceProcess,
    });
  }

  const { auth, db, storage } = getMobileFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in required.");

  const photoPaths: string[] = [];
  const photoUrls: string[] = [];
  for (const [index, uri] of params.photoUris.entries()) {
    const compressed = await compressMobileMealPhoto(uri);
    const resp = await fetch(compressed.uri);
    const blob = await resp.blob();
    const path = `users/${uid}/entries/${id}/photo_${index}.jpg`;
    const storageRef = ref(storage, path);
    await uploadBytes(storageRef, blob, { contentType: "image/jpeg" });
    photoPaths.push(path);
    photoUrls.push(await getDownloadURL(storageRef));
  }

  let audioPath: string | undefined;
  if (params.audioUri) {
    const resp = await fetch(params.audioUri);
    const blob = await resp.blob();
    audioPath = `users/${uid}/entries/${id}/voice.m4a`;
    await uploadBytes(ref(storage, audioPath), blob, { contentType: "audio/m4a" });
  }

  const baseEntry = buildQueuedMealPayload({
    id,
    text: params.text,
    dishes: params.dishes,
    restaurant: params.restaurant,
    mealSlot: params.mealSlot,
    barcodes: params.barcodes,
    photoPaths,
    audioPath,
    forceProcess: params.forceProcess,
  });

  const entry: FoodEntry = stripUndefined({
    ...baseEntry,
    ...(photoUrls.length > 0 ? { photoUrls } : {}),
  });

  await setDoc(doc(db, "users", uid, "entries", id), entry);
  await recordMobileAuditLog({
    eventType: "meal_created",
    entryId: id,
    summary: `Logged ${params.mealSlot}${params.text.trim() ? `: ${params.text.trim().slice(0, 60)}` : " (media)"}`,
    payload: {
      mealSlot: params.mealSlot,
      hasText: Boolean(params.text.trim()),
      barcodeCount: params.barcodes.length,
      photoCount: photoPaths.length,
      hasAudio: Boolean(audioPath),
      forceProcess: entry.forceProcess,
    },
  });
  return entry;
}

export async function triggerMobileProcessNow(entryId: string): Promise<void> {
  if (!isMobileFirebaseConfigured()) return;
  const { auth, db } = getMobileFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in required.");
  await updateDoc(doc(db, "users", uid, "entries", entryId), {
    status: "queued",
    forceProcess: true,
  });
}

export async function requeueMobileMealEntry(
  entryId: string,
  forceProcess = false,
): Promise<void> {
  if (!isMobileFirebaseConfigured()) return;
  const { auth, db } = getMobileFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in required.");
  await updateDoc(doc(db, "users", uid, "entries", entryId), {
    status: "queued",
    forceProcess: Boolean(forceProcess),
    userEdited: false,
    errorMessage: deleteField(),
  });
  await recordMobileAuditLog({
    eventType: "reanalyze_requested",
    entryId,
    summary: `Re-analyze requested (force=${Boolean(forceProcess)})`,
    payload: { forceProcess: Boolean(forceProcess) },
  });
}

export async function deleteMobileMealEntry(entryId: string): Promise<void> {
  if (!isMobileFirebaseConfigured()) return;
  const { auth, db, storage } = getMobileFirebaseServices();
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
    // Proceed with document deletion even if pre-read fails.
  }
  await deleteDoc(refDoc);
  try {
    await deleteDoc(doc(db, "users", uid, "waterLogs", `ai_${entryId}`));
  } catch {
    // Best-effort cleanup for AI-extracted water log.
  }
  if (photoPaths.length > 0) {
    await Promise.allSettled(photoPaths.map((p) => deleteObject(ref(storage, p))));
  }
  await recordMobileAuditLog({
    eventType: "meal_deleted",
    entryId,
    summary: `Deleted meal${existing ? ` (${existing.mealSlot}, ${Math.round(existing.totals.calories)} kcal)` : ""}`,
    payload: existing
      ? {
          mealSlot: existing.mealSlot,
          status: existing.status,
          itemCount: existing.items.length,
          totals: existing.totals,
        }
      : {},
  });
}

export async function fetchMobileEntryById(entryId: string): Promise<FoodEntry | null> {
  if (!isMobileFirebaseConfigured()) return null;
  const { auth, db } = getMobileFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) return null;
  const snap = await getDoc(doc(db, "users", uid, "entries", entryId));
  if (!snap.exists()) return null;
  return { id: snap.id, ...(snap.data() as Omit<FoodEntry, "id">) };
}

export async function logMobileWater(
  amountMl: number,
  loggedAtUtc?: string,
): Promise<WaterLog> {
  const id = Crypto.randomUUID();
  const log: WaterLog = {
    id,
    loggedAtUtc: loggedAtUtc ? assertUtcIso(loggedAtUtc, "loggedAtUtc") : nowUtcIso(),
    amountMl,
    source: "quick_add",
  };
  if (isMobileFirebaseConfigured()) {
    const { auth, db } = getMobileFirebaseServices();
    const uid = auth.currentUser?.uid;
    if (uid) {
      await setDoc(doc(db, "users", uid, "waterLogs", id), stripUndefined(log));
    }
  }
  return log;
}

export async function deleteMobileWater(waterLogId: string): Promise<void> {
  if (!isMobileFirebaseConfigured()) return;
  const { auth, db } = getMobileFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  await deleteDoc(doc(db, "users", uid, "waterLogs", waterLogId));
}

export async function logMobileCustomFoodEntry(params: {
  food: CustomFood;
  mealSlot: MealSlot;
  servings: number;
  loggedAtUtc?: string;
}): Promise<FoodEntry> {
  const entry = buildCompletedCustomFoodEntry({
    id: Crypto.randomUUID(),
    itemId: Crypto.randomUUID(),
    food: params.food,
    mealSlot: params.mealSlot,
    servings: params.servings,
    loggedAtUtc: params.loggedAtUtc ? assertUtcIso(params.loggedAtUtc, "loggedAtUtc") : undefined,
  });
  if (isMobileFirebaseConfigured()) {
    const { auth, db } = getMobileFirebaseServices();
    const uid = auth.currentUser?.uid;
    if (!uid) throw new Error("Sign in required.");
    await setDoc(doc(db, "users", uid, "entries", entry.id), entry);
    await recordMobileAuditLog({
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
  }
  return entry;
}

export async function deleteMobileCustomFood(customFoodId: string): Promise<void> {
  if (!isMobileFirebaseConfigured()) return;
  const { auth, db } = getMobileFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in required.");
  await deleteDoc(doc(db, "users", uid, "customFoods", customFoodId));
}

export async function saveMobileCustomFood(
  input: Omit<CustomFood, "id" | "createdAtUtc" | "updatedAtUtc">,
): Promise<CustomFood> {
  const nowUtc = nowUtcIso();
  const id = Crypto.randomUUID();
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
    createdAtUtc: nowUtc,
    updatedAtUtc: nowUtc,
  });

  if (isMobileFirebaseConfigured()) {
    const { auth, db } = getMobileFirebaseServices();
    const uid = auth.currentUser?.uid;
    if (!uid) throw new Error("Sign in required.");
    await setDoc(doc(db, "users", uid, "customFoods", id), saved);
    await recordMobileAuditLog({
      eventType: "custom_food_saved",
      summary: `Saved custom food: ${saved.name}`,
      payload: { customFoodId: saved.id, name: saved.name, calories: saved.nutrients.calories },
    });
  }
  return saved;
}

export async function logMobilePastFoodEntry(params: {
  pastFood: PastFoodCandidate;
  mealSlot: MealSlot;
  servings: number;
  loggedAtUtc?: string;
}): Promise<FoodEntry> {
  const entry = buildCompletedPastFoodEntry({
    id: Crypto.randomUUID(),
    itemId: Crypto.randomUUID(),
    pastFood: params.pastFood,
    mealSlot: params.mealSlot,
    servings: params.servings,
    loggedAtUtc: params.loggedAtUtc ? assertUtcIso(params.loggedAtUtc, "loggedAtUtc") : undefined,
  });
  if (isMobileFirebaseConfigured()) {
    const { auth, db } = getMobileFirebaseServices();
    const uid = auth.currentUser?.uid;
    if (!uid) throw new Error("Sign in required.");
    await setDoc(doc(db, "users", uid, "entries", entry.id), entry);
    await recordMobileAuditLog({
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
  }
  return entry;
}

export async function submitMobileClarification(
  entry: FoodEntry,
  questionId: string,
  answer: string,
  forceProcess = false,
): Promise<void> {
  const update = applyClarificationAnswer(
    entry.clarifications,
    questionId,
    answer,
    undefined,
    forceProcess,
  );
  if (isMobileFirebaseConfigured()) {
    const { auth, db } = getMobileFirebaseServices();
    const uid = auth.currentUser?.uid;
    if (uid) {
      await updateDoc(doc(db, "users", uid, "entries", entry.id), stripUndefined(update));
      const questionText = entry.clarifications.find((q) => q.id === questionId)?.question ?? "";
      await recordMobileAuditLog({
        eventType: "clarification_answered",
        entryId: entry.id,
        summary: `Answered clarification: "${answer.slice(0, 80)}"`,
        payload: { questionId, question: questionText, answer, forceProcess },
      });
    }
  }
}

export function createSampleMobileProfile(): UserProfile {
  const preset = GOAL_PRESETS[0]!;
  return {
    uid: "mobile-preview",
    createdAtUtc: nowUtcIso(),
    recordedTimezone: getViewerTimeZone(),
    displayName: "Demo Owner",
    pinnedMetrics: [...preset.pinnedMetrics],
    goals: { ...preset.goals },
    unitPrefs: { waterUnit: "fl_oz", sodiumDisplay: "sodium_mg" },
    waterQuickAmountsOz: [8, 16, 24],
    linkedProviders: ["google.com"],
  };
}

export function createSampleMobileJournalData(): MobileJournalData {
  const tz = getViewerTimeZone();
  const today = todayLocalDayKey(tz);
  const yesterday = shiftDayKey(today, -1);
  const isoAt = (dayKey: string, hh: string, mm: string) => `${dayKey}T${hh}:${mm}:00.000Z`;
  const oc = {
    id: "item-oc",
    name: "Orange Chicken",
    restaurant: "Sample Express",
    portionDescription: "1 entree (~160 g)",
    source: "usda" as const,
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
  const soup = {
    id: "item-soup",
    name: "Soup (Preliminary Estimate)",
    portionDescription: "1 bowl",
    source: "ollama_estimate" as const,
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
  return {
    profile: createSampleMobileProfile(),
    entries: [
      {
        id: "demo-e2",
        loggedAtUtc: isoAt(today, "18", "30"),
        createdAtUtc: isoAt(today, "18", "30"),
        processedAtUtc: isoAt(today, "18", "35"),
        mealSlot: "lunch",
        status: "completed",
        forceProcess: false,
        rawInput: {
          text: "Orange chicken",
          restaurant: "Sample Express",
          barcodes: [],
          photoPaths: [],
        },
        clarifications: [],
        items: [oc],
        totals: sumNutrientProfiles([oc.nutrients]),
        userEdited: false,
      },
      {
        id: "demo-e3",
        loggedAtUtc: isoAt(today, "22", "10"),
        createdAtUtc: isoAt(today, "22", "10"),
        mealSlot: "dinner",
        status: "needs_clarification",
        forceProcess: false,
        rawInput: { text: "Had a bowl of soup", barcodes: [], photoPaths: [] },
        clarifications: [
          {
            id: "q1",
            question: "Which type of soup was it? Sodium & carbs vary substantially.",
            options: [
              "Chicken noodle (canned)",
              "Tomato basil",
              "Broccoli cheddar",
              "Homemade broth",
            ],
          },
        ],
        items: [soup],
        totals: soup.nutrients,
        userEdited: false,
      },
      {
        id: "demo-y1",
        loggedAtUtc: isoAt(yesterday, "19", "00"),
        createdAtUtc: isoAt(yesterday, "19", "00"),
        processedAtUtc: isoAt(yesterday, "19", "02"),
        mealSlot: "dinner",
        status: "completed",
        forceProcess: false,
        rawInput: { text: "Orange chicken", barcodes: [], photoPaths: [] },
        clarifications: [],
        items: [oc],
        totals: oc.nutrients,
        userEdited: false,
      },
    ],
    waterLogs: [
      { id: "w1", loggedAtUtc: isoAt(today, "14", "00"), amountMl: 473.2, source: "quick_add" },
      { id: "w2", loggedAtUtc: isoAt(today, "17", "20"), amountMl: 473.2, source: "quick_add" },
    ],
    customFoods: [
      {
        id: "demo-cf-1",
        name: "My Protein Shake",
        brand: "Homemade",
        servingDescription: "1 shaker bottle",
        nutrients: {
          calories: 160,
          protein_g: 30,
          carbs_g: 4,
          fat_g: 2.5,
          sodium_mg: 230,
          fiber_g: 1,
          sugar_g: 2,
          net_carbs_g: 3,
          saturated_fat_g: 1.5,
          cholesterol_mg: 25,
        },
        createdAtUtc: isoAt(yesterday, "12", "00"),
        updatedAtUtc: isoAt(yesterday, "12", "00"),
      },
    ],
    workerStatus: {
      hostname: "demo-pc",
      platform: "win32",
      model: "gemma3:12b",
      state: "paused_user_active",
      reason: "Demo mode: waiting for PC idle",
      idleSeconds: 120,
      lastHeartbeatAtUtc: nowUtcIso(),
    },
  };
}

export function makeEmptyPreviewEntry(): FoodEntry {
  const ts = nowUtcIso();
  return {
    id: "preview",
    loggedAtUtc: ts,
    createdAtUtc: ts,
    mealSlot: "lunch",
    status: "completed",
    forceProcess: false,
    rawInput: { text: "", barcodes: [], photoPaths: [] },
    clarifications: [],
    items: [],
    totals: emptyNutrientProfile(),
    userEdited: false,
  };
}
