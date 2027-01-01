import { z } from "zod";
import { nowUtcIso, UTC_ISO_REGEX } from "./time.js";

export const UtcIsoSchema = z
  .string()
  .regex(UTC_ISO_REGEX, "Timestamp must be an ISO-8601 UTC string ending in 'Z'")
  .refine((val) => Number.isFinite(Date.parse(val)), "Timestamp is not a valid calendar date");

export const MetricKeySchema = z.enum([
  "calories",
  "protein_g",
  "carbs_g",
  "fat_g",
  "sodium_mg",
  "fiber_g",
  "sugar_g",
  "net_carbs_g",
  "saturated_fat_g",
  "cholesterol_mg",
  "water_ml",
]);
export type MetricKey = z.infer<typeof MetricKeySchema>;

export const ALL_METRIC_KEYS: readonly MetricKey[] = MetricKeySchema.options;

export const METRIC_LABELS: Record<MetricKey, { label: string; shortLabel: string; unit: string }> = {
  calories: { label: "Calories", shortLabel: "Calories", unit: "calories" },
  protein_g: { label: "Protein", shortLabel: "Protein", unit: "g" },
  carbs_g: { label: "Total Carbs", shortLabel: "Carbs", unit: "g" },
  fat_g: { label: "Total Fat", shortLabel: "Fat", unit: "g" },
  sodium_mg: { label: "Sodium / Salt", shortLabel: "Sodium", unit: "mg" },
  fiber_g: { label: "Fiber", shortLabel: "Fiber", unit: "g" },
  sugar_g: { label: "Sugar", shortLabel: "Sugar", unit: "g" },
  net_carbs_g: { label: "Net Carbs", shortLabel: "Net Carbs", unit: "g" },
  saturated_fat_g: { label: "Saturated Fat", shortLabel: "Saturated Fat", unit: "g" },
  cholesterol_mg: { label: "Cholesterol", shortLabel: "Cholesterol", unit: "mg" },
  water_ml: { label: "Water Intake", shortLabel: "Water", unit: "mL" },
};

export const NutrientProfileSchema = z.object({
  calories: z.number().min(0),
  protein_g: z.number().min(0),
  carbs_g: z.number().min(0),
  fat_g: z.number().min(0),
  sodium_mg: z.number().min(0),
  fiber_g: z.number().min(0),
  sugar_g: z.number().min(0),
  net_carbs_g: z.number().min(0),
  saturated_fat_g: z.number().min(0),
  cholesterol_mg: z.number().min(0),
});
export type NutrientProfile = z.infer<typeof NutrientProfileSchema>;

export function emptyNutrientProfile(): NutrientProfile {
  return {
    calories: 0,
    protein_g: 0,
    carbs_g: 0,
    fat_g: 0,
    sodium_mg: 0,
    fiber_g: 0,
    sugar_g: 0,
    net_carbs_g: 0,
    saturated_fat_g: 0,
    cholesterol_mg: 0,
  };
}

export function computeNetCarbs(carbs_g: number, fiber_g: number): number {
  return Math.max(0, Math.round((carbs_g - fiber_g) * 10) / 10);
}

export function sumNutrientProfiles(profiles: readonly NutrientProfile[]): NutrientProfile {
  const sum = emptyNutrientProfile();
  for (const p of profiles) {
    sum.calories += p.calories;
    sum.protein_g += p.protein_g;
    sum.carbs_g += p.carbs_g;
    sum.fat_g += p.fat_g;
    sum.sodium_mg += p.sodium_mg;
    sum.fiber_g += p.fiber_g;
    sum.sugar_g += p.sugar_g;
    sum.net_carbs_g += p.net_carbs_g;
    sum.saturated_fat_g += p.saturated_fat_g;
    sum.cholesterol_mg += p.cholesterol_mg;
  }
  return {
    calories: Math.round(sum.calories),
    protein_g: Math.round(sum.protein_g * 10) / 10,
    carbs_g: Math.round(sum.carbs_g * 10) / 10,
    fat_g: Math.round(sum.fat_g * 10) / 10,
    sodium_mg: Math.round(sum.sodium_mg),
    fiber_g: Math.round(sum.fiber_g * 10) / 10,
    sugar_g: Math.round(sum.sugar_g * 10) / 10,
    net_carbs_g: Math.round(sum.net_carbs_g * 10) / 10,
    saturated_fat_g: Math.round(sum.saturated_fat_g * 10) / 10,
    cholesterol_mg: Math.round(sum.cholesterol_mg),
  };
}

export function scaleNutrientProfile(
  profile: NutrientProfile,
  multiplier: number,
): NutrientProfile {
  const factor = Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 1;
  const carbs = Math.round(profile.carbs_g * factor * 10) / 10;
  const fiber = Math.round(profile.fiber_g * factor * 10) / 10;
  return {
    calories: Math.round(profile.calories * factor),
    protein_g: Math.round(profile.protein_g * factor * 10) / 10,
    carbs_g: carbs,
    fat_g: Math.round(profile.fat_g * factor * 10) / 10,
    sodium_mg: Math.round(profile.sodium_mg * factor),
    fiber_g: fiber,
    sugar_g: Math.round(profile.sugar_g * factor * 10) / 10,
    net_carbs_g: Math.round(Math.max(0, carbs - fiber) * 10) / 10,
    saturated_fat_g: Math.round(profile.saturated_fat_g * factor * 10) / 10,
    cholesterol_mg: Math.round(profile.cholesterol_mg * factor),
  };
}

export interface PastFoodCandidate {
  key: string;
  name: string;
  restaurant?: string;
  portionDescription: string;
  source: FoodItem["source"];
  sourceRef?: string;
  confidence: number;
  nutrients: NutrientProfile;
  lastLoggedAtUtc: string;
  timesLogged: number;
}

export function normalizePastFoodKey(
  name: string,
  restaurant?: string,
  portionDescription?: string,
): string {
  const norm = (value?: string) => (value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  return [norm(name), norm(restaurant), norm(portionDescription)].join("||");
}

/**
 * Derive deduplicated past food items from completed meal entries, excluding
 * any food that currently exists in `customFoods` (My Saved Foods). When a food
 * is removed from `customFoods`, it automatically reappears here.
 */
export function derivePastFoods(
  entries: readonly FoodEntry[],
  customFoods: readonly CustomFood[] = [],
  limit = 50,
): PastFoodCandidate[] {
  const customFoodIds = new Set(customFoods.map((f) => f.id));
  const savedNameBrandKeys = new Set(
    customFoods.map((f) => normalizePastFoodKey(f.name, f.brand)),
  );

  const completed = entries
    .filter((e) => e.status === "completed" && e.items.length > 0)
    .slice()
    .sort((a, b) => {
      const cmp = b.loggedAtUtc.localeCompare(a.loggedAtUtc);
      if (cmp !== 0) return cmp;
      return (b.processedAtUtc ?? b.createdAtUtc).localeCompare(
        a.processedAtUtc ?? a.createdAtUtc,
      );
    });

  const byKey = new Map<string, PastFoodCandidate>();
  for (const entry of completed) {
    for (const item of entry.items) {
      const cleanName = item.name.trim();
      if (!cleanName) continue;
      const restaurant = item.restaurant?.trim() || entry.rawInput.restaurant?.trim() || undefined;
      if (
        (item.source === "custom" && item.sourceRef && customFoodIds.has(item.sourceRef)) ||
        savedNameBrandKeys.has(normalizePastFoodKey(cleanName, restaurant))
      ) {
        continue;
      }

      const key = normalizePastFoodKey(cleanName, restaurant, item.portionDescription);
      const existing = byKey.get(key);
      if (existing) {
        existing.timesLogged += 1;
        continue;
      }
      byKey.set(
        key,
        stripUndefined({
          key,
          name: cleanName,
          restaurant,
          portionDescription: item.portionDescription,
          source: item.source,
          sourceRef: item.sourceRef,
          confidence: item.confidence,
          nutrients: { ...item.nutrients },
          lastLoggedAtUtc: entry.loggedAtUtc,
          timesLogged: 1,
        }),
      );
    }
  }

  return Array.from(byKey.values())
    .sort((a, b) => b.lastLoggedAtUtc.localeCompare(a.lastLoggedAtUtc))
    .slice(0, limit);
}

export function buildCompletedPastFoodEntry(params: {
  id: string;
  itemId: string;
  pastFood: PastFoodCandidate;
  mealSlot: MealSlot;
  servings?: number;
  loggedAtUtc?: string;
  nowUtc?: string;
}): FoodEntry {
  const servings =
    params.servings !== undefined && Number.isFinite(params.servings) && params.servings > 0
      ? Math.round(params.servings * 100) / 100
      : 1;
  const ts = params.nowUtc ?? nowUtcIso();
  const loggedAt = params.loggedAtUtc ?? ts;
  const nutrients = scaleNutrientProfile(params.pastFood.nutrients, servings);
  const portionDescription =
    servings === 1
      ? params.pastFood.portionDescription
      : `${servings} × ${params.pastFood.portionDescription}`;
  return stripUndefined({
    id: params.id,
    loggedAtUtc: loggedAt,
    createdAtUtc: ts,
    processedAtUtc: ts,
    mealSlot: params.mealSlot,
    status: "completed",
    forceProcess: false,
    rawInput: {
      text: params.pastFood.name,
      restaurant: params.pastFood.restaurant,
      barcodes: [],
      photoPaths: [],
    },
    clarifications: [],
    items: [
      {
        id: params.itemId,
        name: params.pastFood.name,
        restaurant: params.pastFood.restaurant,
        portionDescription,
        source: params.pastFood.source,
        sourceRef: params.pastFood.sourceRef,
        confidence: params.pastFood.confidence,
        nutrients,
      },
    ],
    totals: nutrients,
    userEdited: false,
  });
}

export function buildCompletedCustomFoodEntry(params: {
  id: string;
  itemId: string;
  food: CustomFood;
  mealSlot: MealSlot;
  servings?: number;
  loggedAtUtc?: string;
  nowUtc?: string;
}): FoodEntry {
  const servings =
    params.servings !== undefined && Number.isFinite(params.servings) && params.servings > 0
      ? Math.round(params.servings * 100) / 100
      : 1;
  const ts = params.nowUtc ?? nowUtcIso();
  const loggedAt = params.loggedAtUtc ?? ts;
  const nutrients = scaleNutrientProfile(params.food.nutrients, servings);
  const portionDescription =
    servings === 1
      ? params.food.servingDescription
      : `${servings} × ${params.food.servingDescription}`;
  return stripUndefined({
    id: params.id,
    loggedAtUtc: loggedAt,
    createdAtUtc: ts,
    processedAtUtc: ts,
    mealSlot: params.mealSlot,
    status: "completed",
    forceProcess: false,
    rawInput: {
      text: params.food.name,
      restaurant: params.food.brand,
      barcodes: [],
      photoPaths: [],
    },
    clarifications: [],
    items: [
      {
        id: params.itemId,
        name: params.food.name,
        restaurant: params.food.brand,
        portionDescription,
        source: "custom",
        sourceRef: params.food.id,
        confidence: 1,
        nutrients,
      },
    ],
    totals: nutrients,
    userEdited: false,
  });
}

export const GoalModeSchema = z.enum(["min_goal", "max_limit", "range", "track_only"]);
export type GoalMode = z.infer<typeof GoalModeSchema>;

export const GoalRuleSchema = z.object({
  mode: GoalModeSchema,
  target: z.number().min(0).optional(),
  min: z.number().min(0).optional(),
  max: z.number().min(0).optional(),
});
export type GoalRule = z.infer<typeof GoalRuleSchema>;

export const GoalsMapSchema = z.partialRecord(MetricKeySchema, GoalRuleSchema);
export type GoalsMap = Partial<Record<MetricKey, GoalRule>>;

export const UnitPrefsSchema = z.object({
  waterUnit: z.enum(["fl_oz", "ml"]),
  sodiumDisplay: z.enum(["sodium_mg", "salt_g"]),
});

export interface GoalPreset {
  id: "clinical_focus" | "standard_macros" | "low_sodium_heart";
  name: string;
  description: string;
  pinnedMetrics: MetricKey[];
  goals: GoalsMap;
}

export const GOAL_PRESETS: readonly GoalPreset[] = [
  {
    id: "clinical_focus",
    name: "Clinical Focus",
    description: "Protein & water goals paired with carbs & sodium/salt limits.",
    pinnedMetrics: ["protein_g", "carbs_g", "sodium_mg", "water_ml"],
    goals: {
      protein_g: { mode: "min_goal", target: 100 },
      carbs_g: { mode: "max_limit", target: 120 },
      sodium_mg: { mode: "max_limit", target: 2000 },
      water_ml: { mode: "min_goal", target: 1893 }, // ~64 fl oz
      calories: { mode: "track_only" },
      fat_g: { mode: "track_only" },
      fiber_g: { mode: "track_only" },
      sugar_g: { mode: "track_only" },
      net_carbs_g: { mode: "track_only" },
      saturated_fat_g: { mode: "track_only" },
      cholesterol_mg: { mode: "track_only" },
    },
  },
  {
    id: "standard_macros",
    name: "Standard Macros",
    description: "Track calories, protein, carbs, fat, and daily water.",
    pinnedMetrics: ["calories", "protein_g", "carbs_g", "fat_g", "water_ml"],
    goals: {
      calories: { mode: "range", min: 1700, max: 2100 },
      protein_g: { mode: "min_goal", target: 130 },
      carbs_g: { mode: "max_limit", target: 200 },
      fat_g: { mode: "max_limit", target: 70 },
      sodium_mg: { mode: "max_limit", target: 2300 },
      water_ml: { mode: "min_goal", target: 2366 }, // ~80 fl oz
    },
  },
  {
    id: "low_sodium_heart",
    name: "Low-Sodium Focus",
    description: "Prioritize sodium, saturated fat, calories, protein, and hydration.",
    pinnedMetrics: ["sodium_mg", "saturated_fat_g", "protein_g", "calories", "water_ml"],
    goals: {
      sodium_mg: { mode: "max_limit", target: 1500 },
      saturated_fat_g: { mode: "max_limit", target: 13 },
      protein_g: { mode: "min_goal", target: 90 },
      calories: { mode: "max_limit", target: 2000 },
      water_ml: { mode: "min_goal", target: 1893 },
    },
  },
] as const;

export const MealSlotSchema = z.enum(["breakfast", "lunch", "dinner", "snack"]);
export type MealSlot = z.infer<typeof MealSlotSchema>;

export const EntryStatusSchema = z.enum([
  "queued",
  "processing",
  "needs_clarification",
  "completed",
  "failed",
]);
export type EntryStatus = z.infer<typeof EntryStatusSchema>;

export const BarcodeAttachmentSchema = z.object({
  code: z.string().min(4).max(64),
  servings: z.number().positive().default(1),
  format: z.string().optional(),
});
export type BarcodeAttachment = z.infer<typeof BarcodeAttachmentSchema>;

export const MAX_PHOTOS_PER_ENTRY = 8;
export const MAX_DISHES_PER_ENTRY = 12;

export function normalizeMealDishes(rawDishes: readonly string[]): {
  text: string;
  dishes?: string[];
} {
  const cleaned = rawDishes
    .map((d) => d.trim())
    .filter((d) => d.length > 0)
    .slice(0, MAX_DISHES_PER_ENTRY);
  return {
    text: cleaned.join("\n"),
    dishes: cleaned.length >= 2 ? cleaned : undefined,
  };
}

export const RawMealInputSchema = z.object({
  text: z.string().max(4000).default(""),
  dishes: z.array(z.string().min(1).max(1000)).max(MAX_DISHES_PER_ENTRY).optional(),
  restaurant: z.string().max(200).optional(),
  barcodes: z.array(BarcodeAttachmentSchema).default([]),
  photoPaths: z.array(z.string()).default([]),
  audioPath: z.string().optional(),
  audioTranscript: z.string().optional(),
});
export type RawMealInput = z.infer<typeof RawMealInputSchema>;

export const ClarificationQASchema = z.object({
  id: z.string().min(1),
  question: z.string().min(1),
  options: z.array(z.string()).default([]),
  answer: z.string().optional(),
  answeredAtUtc: UtcIsoSchema.optional(),
});
export type ClarificationQA = z.infer<typeof ClarificationQASchema>;

export const FoodItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  restaurant: z.string().optional(),
  portionDescription: z.string().min(1),
  source: z.enum(["custom", "openfoodfacts", "usda", "ollama_estimate", "gemini_estimate", "manual"]),
  sourceRef: z.string().optional(),
  confidence: z.number().min(0).max(1),
  nutrients: NutrientProfileSchema,
});
export type FoodItem = z.infer<typeof FoodItemSchema>;

export const CustomFoodSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(200),
  brand: z.string().max(120).optional(),
  servingDescription: z.string().min(1).max(120),
  servingGrams: z.number().positive().optional(),
  barcode: z.string().max(64).optional(),
  nutrients: NutrientProfileSchema,
  note: z.string().max(300).optional(),
  createdAtUtc: UtcIsoSchema,
  updatedAtUtc: UtcIsoSchema,
});
export type CustomFood = z.infer<typeof CustomFoodSchema>;

export const GoalHistoryEntrySchema = z.object({
  effectiveFromDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD day key"),
  goals: GoalsMapSchema,
  updatedAtUtc: UtcIsoSchema,
  note: z.string().max(200).optional(),
});
export type GoalHistoryEntry = z.infer<typeof GoalHistoryEntrySchema>;

export const AUDIT_LOG_RETENTION_DAYS = 90;

export const AuditEventTypeSchema = z.enum([
  "meal_created",
  "ai_processed",
  "ai_failed",
  "clarification_answered",
  "user_edited",
  "reanalyze_requested",
  "meal_deleted",
  "custom_food_saved",
]);
export type AuditEventType = z.infer<typeof AuditEventTypeSchema>;

export const AuditActorSchema = z.enum(["user_web", "user_mobile", "worker", "cloud_gemini"]);
export type AuditActor = z.infer<typeof AuditActorSchema>;

export const AuditLogEventSchema = z.object({
  id: z.string().min(1),
  entryId: z.string().min(1).optional(),
  eventType: AuditEventTypeSchema,
  actor: AuditActorSchema,
  createdAtUtc: UtcIsoSchema,
  expiresAtUtc: UtcIsoSchema,
  summary: z.string().min(1).max(300),
  payload: z.record(z.string(), z.unknown()).default({}),
});
export type AuditLogEvent = z.infer<typeof AuditLogEventSchema>;

export const FoodEntrySchema = z.object({
  id: z.string().min(1),
  loggedAtUtc: UtcIsoSchema,
  createdAtUtc: UtcIsoSchema,
  processedAtUtc: UtcIsoSchema.optional(),
  mealSlot: MealSlotSchema,
  status: EntryStatusSchema,
  forceProcess: z.boolean().default(false),
  rawInput: RawMealInputSchema,
  clarifications: z.array(ClarificationQASchema).default([]),
  items: z.array(FoodItemSchema).default([]),
  totals: NutrientProfileSchema,
  extractedWaterMl: z.number().min(0).optional(),
  notes: z.string().optional(),
  errorMessage: z.string().optional(),
  userEdited: z.boolean().default(false),
  photoUrls: z.array(z.string()).optional(),
});
export type FoodEntry = z.infer<typeof FoodEntrySchema>;

export const WaterLogSchema = z.object({
  id: z.string().min(1),
  loggedAtUtc: UtcIsoSchema,
  amountMl: z.number().positive(),
  source: z.enum(["quick_add", "ai_extracted", "manual"]),
  entryId: z.string().optional(),
  note: z.string().optional(),
});
export type WaterLog = z.infer<typeof WaterLogSchema>;

export const ShareLinkSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1).max(120),
  tokenHash: z.string().regex(/^[a-f0-9]{64}$/),
  shareUrl: z.string().url().optional(),
  includePhotos: z.boolean().default(false),
  dateFromUtc: UtcIsoSchema.optional(),
  dateToUtc: UtcIsoSchema.optional(),
  expiresAtUtc: UtcIsoSchema.optional(),
  revokedAtUtc: UtcIsoSchema.optional(),
  createdAtUtc: UtcIsoSchema,
  lastAccessedAtUtc: UtcIsoSchema.optional(),
  accessCount: z.number().int().min(0).default(0),
});
export type ShareLink = z.infer<typeof ShareLinkSchema>;

export const WorkerStateSchema = z.enum([
  "idle_ready",
  "processing",
  "paused_user_active",
  "paused_game_active",
  "offline",
]);
export type WorkerState = z.infer<typeof WorkerStateSchema>;

export const WorkerStatusSchema = z.object({
  hostname: z.string(),
  platform: z.string(),
  model: z.string(),
  state: WorkerStateSchema,
  reason: z.string().optional(),
  idleSeconds: z.number().min(0).optional(),
  lastHeartbeatAtUtc: UtcIsoSchema,
});
export type WorkerStatus = z.infer<typeof WorkerStatusSchema>;

export const UserProfileSchema = z.object({
  uid: z.string().min(1),
  createdAtUtc: UtcIsoSchema,
  recordedTimezone: z.string().min(1),
  displayName: z.string().optional(),
  pinnedMetrics: z.array(MetricKeySchema).min(1),
  goals: GoalsMapSchema,
  goalHistory: z.array(GoalHistoryEntrySchema).optional(),
  unitPrefs: UnitPrefsSchema,
  waterQuickAmountsOz: z.array(z.number().positive()).default([8, 16, 24]),
  linkedProviders: z.array(z.string()).default(["google.com"]),
  disclaimerAcceptedVersion: z.string().min(1).optional(),
  disclaimerAcceptedAtUtc: UtcIsoSchema.optional(),
});
export type UserProfile = z.infer<typeof UserProfileSchema>;

// --- AI Processing Backend Configuration (Local Worker vs Blaze Cloud Gemini) ---

export const AiBackendModeSchema = z.enum(["local_worker", "cloud_gemini"]);
export type AiBackendMode = z.infer<typeof AiBackendModeSchema>;

export const GeminiModelIdSchema = z.enum([
  "gemini-helium",
  "gemini-4-neon",
  "gemini-2.5-flash",
]);
export type GeminiModelId = z.infer<typeof GeminiModelIdSchema>;

export const GeminiThinkingLevelSchema = z.enum(["minimal", "low", "medium", "high"]);
export type GeminiThinkingLevel = z.infer<typeof GeminiThinkingLevelSchema>;

export const AiBackendConfigSchema = z.object({
  mode: AiBackendModeSchema.default("local_worker"),
  geminiModel: GeminiModelIdSchema.default("gemini-helium"),
  geminiThinkingLevel: GeminiThinkingLevelSchema.default("low"),
  enableGoogleSearchGrounding: z.boolean().default(true),
  updatedAtUtc: UtcIsoSchema,
  updatedByUid: z.string().optional(),
});
export type AiBackendConfig = z.infer<typeof AiBackendConfigSchema>;

export const DEFAULT_AI_BACKEND_CONFIG: Omit<AiBackendConfig, "updatedAtUtc"> = {
  mode: "local_worker",
  geminiModel: "gemini-helium",
  geminiThinkingLevel: "low",
  enableGoogleSearchGrounding: true,
};

/**
 * Gemini 4 Neon rejects `thinkingLevel: "MINIMAL"` with HTTP 400; normalize it to `"low"`.
 */
export function normalizeGeminiThinkingLevel(
  model: GeminiModelId,
  level: GeminiThinkingLevel,
): GeminiThinkingLevel {
  if (model === "gemini-4-neon" && level === "minimal") {
    return "low";
  }
  return level;
}

export const GEMINI_MODEL_PRICING_PER_1M: Record<
  GeminiModelId,
  { input: number; output: number; cachedInput: number }
> = {
  "gemini-helium": { input: 1.5, output: 7.5, cachedInput: 0.075 },
  "gemini-4-neon": { input: 3.0, output: 15.0, cachedInput: 0.15 },
  "gemini-2.5-flash": { input: 0.3, output: 2.5, cachedInput: 0.03 },
};

export function estimateGeminiCostUsd(
  model: GeminiModelId,
  usage: {
    promptTokens?: number;
    cachedPromptTokens?: number;
    outputTokens?: number;
    thoughtTokens?: number;
  },
): number {
  const pricing = GEMINI_MODEL_PRICING_PER_1M[model];
  const promptTokens = Math.max(0, usage.promptTokens ?? 0);
  const cachedPromptTokens = Math.min(promptTokens, Math.max(0, usage.cachedPromptTokens ?? 0));
  const uncachedInputTokens = Math.max(0, promptTokens - cachedPromptTokens);
  const billedOutputTokens =
    Math.max(0, usage.outputTokens ?? 0) + Math.max(0, usage.thoughtTokens ?? 0);
  const cost =
    (uncachedInputTokens * pricing.input +
      cachedPromptTokens * pricing.cachedInput +
      billedOutputTokens * pricing.output) /
    1_000_000;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

// --- Governance, Enrollment & Zero-Knowledge Admin Directory ---

export const EnrollmentModeSchema = z.enum(["invite_only", "open"]);
export type EnrollmentMode = z.infer<typeof EnrollmentModeSchema>;

export const UserRoleSchema = z.enum(["admin", "member"]);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const AccountStatusSchema = z.enum([
  "pending_approval",
  "approved",
  "disabled",
  "banned",
]);
export type AccountStatus = z.infer<typeof AccountStatusSchema>;

export const EnrollmentConfigSchema = z.object({
  enrollmentMode: EnrollmentModeSchema.default("invite_only"),
  bootstrappedByUid: z.string().min(1).optional(),
  bootstrappedAtUtc: UtcIsoSchema.optional(),
  updatedAtUtc: UtcIsoSchema,
  updatedByUid: z.string().optional(),
});
export type EnrollmentConfig = z.infer<typeof EnrollmentConfigSchema>;

/**
 * Strictly non-health account metadata visible to admins for governance.
 * NEVER store meal data, water logs, photos, voice transcripts, or nutrition goals here.
 */
export const AccountDirectoryEntrySchema = z.object({
  uid: z.string().min(1),
  email: z.string().optional(),
  displayName: z.string().optional(),
  providers: z.array(z.string()).default(["google.com"]),
  role: UserRoleSchema,
  accountStatus: AccountStatusSchema,
  statusReason: z.string().max(300).optional(),
  createdAtUtc: UtcIsoSchema,
  updatedAtUtc: UtcIsoSchema,
  approvedAtUtc: UtcIsoSchema.optional(),
  approvedByUid: z.string().optional(),
});
export type AccountDirectoryEntry = z.infer<typeof AccountDirectoryEntrySchema>;

export const PreApprovedInviteSchema = z.object({
  id: z.string().min(1),
  emailNormalized: z.string().email(),
  assignRole: UserRoleSchema.default("member"),
  note: z.string().max(200).optional(),
  createdByUid: z.string().min(1),
  createdAtUtc: UtcIsoSchema,
  redeemedByUid: z.string().optional(),
  redeemedAtUtc: UtcIsoSchema.optional(),
});
export type PreApprovedInvite = z.infer<typeof PreApprovedInviteSchema>;

/**
 * Recursively removes keys with `undefined` values from plain objects and arrays
 * before writing to Firestore (which rejects `undefined` field values by default).
 * Leaves `null`, `false`, `0`, `""`, `Date`, and class instances (e.g. `FieldValue`) untouched.
 */
export function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === "object") {
    const proto = Object.getPrototypeOf(value);
    if (proto === Object.prototype || proto === null) {
      const out: Record<string, unknown> = {};
      for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
        if (val !== undefined) {
          out[key] = stripUndefined(val);
        }
      }
      return out as T;
    }
  }
  return value;
}
