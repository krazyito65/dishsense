import {
  emptyNutrientProfile,
  GOAL_PRESETS,
  nowUtcIso,
  stripUndefined,
  type FoodEntry,
  type UserProfile,
  type WaterLog,
} from "@dishsense/shared";
import * as Crypto from "expo-crypto";
import { deleteDoc, doc, setDoc, updateDoc } from "firebase/firestore";
import { ref, uploadBytes } from "firebase/storage";
import {
  applyClarificationAnswer,
  buildQueuedMealPayload,
} from "./entryPayloads";
import { getMobileFirebaseServices, isMobileFirebaseConfigured } from "./firebaseMobile";
import { compressMobileMealPhoto } from "./media";

export async function submitMobileMealEntry(params: {
  text: string;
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
  for (const [index, uri] of params.photoUris.entries()) {
    const compressed = await compressMobileMealPhoto(uri);
    const resp = await fetch(compressed.uri);
    const blob = await resp.blob();
    const path = `users/${uid}/entries/${id}/photo_${index}.jpg`;
    await uploadBytes(ref(storage, path), blob, { contentType: "image/jpeg" });
    photoPaths.push(path);
  }

  let audioPath: string | undefined;
  if (params.audioUri) {
    const resp = await fetch(params.audioUri);
    const blob = await resp.blob();
    audioPath = `users/${uid}/entries/${id}/voice.m4a`;
    await uploadBytes(ref(storage, audioPath), blob, { contentType: "audio/m4a" });
  }

  const entry = buildQueuedMealPayload({
    id,
    text: params.text,
    restaurant: params.restaurant,
    mealSlot: params.mealSlot,
    barcodes: params.barcodes,
    photoPaths,
    audioPath,
    forceProcess: params.forceProcess,
  });

  await setDoc(doc(db, "users", uid, "entries", id), stripUndefined(entry));
  return entry;
}

export async function logMobileWater(amountMl: number): Promise<WaterLog> {
  const id = Crypto.randomUUID();
  const log: WaterLog = {
    id,
    loggedAtUtc: nowUtcIso(),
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
    }
  }
}

export function createSampleMobileProfile(): UserProfile {
  const preset = GOAL_PRESETS[0]!;
  return {
    uid: "mobile-preview",
    createdAtUtc: nowUtcIso(),
    recordedTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    pinnedMetrics: [...preset.pinnedMetrics],
    goals: { ...preset.goals },
    unitPrefs: { waterUnit: "fl_oz", sodiumDisplay: "sodium_mg" },
    waterQuickAmountsOz: [8, 16, 24],
    linkedProviders: ["google.com"],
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
