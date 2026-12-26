import {
  CURRENT_DISCLAIMER_VERSION,
  emptyNutrientProfile,
  nowUtcIso,
  stripUndefined,
  type BarcodeAttachment,
  type ClarificationQA,
  type FoodEntry,
  type MealSlot,
} from "@dishsense/shared";

export const MAX_MOBILE_PHOTO_WIDTH = 1280;
export const MOBILE_PHOTO_JPEG_QUALITY = 0.8;

export function dedupeAndMergeBarcode(
  existing: readonly BarcodeAttachment[],
  code: string,
  format?: string,
): BarcodeAttachment[] {
  const clean = code.trim();
  if (!clean) return [...existing];
  const idx = existing.findIndex((b) => b.code === clean);
  if (idx === -1) {
    return [...existing, { code: clean, servings: 1, format }];
  }
  return existing.map((b, i) => (i === idx ? { ...b, servings: b.servings + 1 } : b));
}

export function updateBarcodeServings(
  existing: readonly BarcodeAttachment[],
  code: string,
  delta: number,
): BarcodeAttachment[] {
  return existing.flatMap((b) => {
    if (b.code !== code) return [b];
    const next = b.servings + delta;
    return next > 0 ? [{ ...b, servings: next }] : [];
  });
}

export function removeBarcode(
  existing: readonly BarcodeAttachment[],
  code: string,
): BarcodeAttachment[] {
  return existing.filter((b) => b.code !== code);
}

export function removePhotoAt(existing: readonly string[], index: number): string[] {
  return existing.filter((_, i) => i !== index);
}

export function mergeDictatedTranscript(baseText: string, transcript: string): string {
  const cleanTranscript = transcript.trim();
  if (!cleanTranscript) return baseText;
  const trimmedBase = baseText.trimEnd();
  if (!trimmedBase) return cleanTranscript;
  return `${trimmedBase} ${cleanTranscript}`;
}

export function buildQueuedMealPayload(params: {
  id: string;
  text: string;
  dishes?: string[];
  restaurant?: string;
  mealSlot: MealSlot;
  barcodes: BarcodeAttachment[];
  photoPaths?: string[];
  audioPath?: string;
  forceProcess?: boolean;
  nowUtc?: string;
}): FoodEntry {
  const ts = params.nowUtc ?? nowUtcIso();
  return stripUndefined({
    id: params.id,
    loggedAtUtc: ts,
    createdAtUtc: ts,
    mealSlot: params.mealSlot,
    status: "queued",
    forceProcess: Boolean(params.forceProcess),
    rawInput: {
      text: params.text.trim(),
      dishes: params.dishes && params.dishes.length > 0 ? params.dishes : undefined,
      restaurant: params.restaurant?.trim() || undefined,
      barcodes: params.barcodes,
      photoPaths: params.photoPaths ?? [],
      audioPath: params.audioPath,
    },
    clarifications: [],
    items: [],
    totals: emptyNutrientProfile(),
    userEdited: false,
  });
}

export function applyClarificationAnswer(
  clarifications: readonly ClarificationQA[],
  questionId: string,
  answer: string,
  nowUtc: string = nowUtcIso(),
  forceProcess = false,
): {
  clarifications: ClarificationQA[];
  status: "queued";
  forceProcess: boolean;
} {
  return {
    clarifications: clarifications.map((q) =>
      q.id === questionId ? { ...q, answer: answer.trim(), answeredAtUtc: nowUtc } : q,
    ),
    status: "queued",
    forceProcess: Boolean(forceProcess),
  };
}

export function buildDisclaimerAcceptancePatch(nowUtc: string = nowUtcIso()): {
  disclaimerAcceptedVersion: string;
  disclaimerAcceptedAtUtc: string;
} {
  return {
    disclaimerAcceptedVersion: CURRENT_DISCLAIMER_VERSION,
    disclaimerAcceptedAtUtc: nowUtc,
  };
}
