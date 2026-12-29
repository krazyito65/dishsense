import { randomUUID } from "node:crypto";
import {
  estimateGeminiCostUsd,
  normalizeGeminiThinkingLevel,
  nowUtcIso,
  type AiBackendConfig,
  type CustomFood,
  type GeminiModelId,
  type GeminiThinkingLevel,
  type NutrientProfile,
} from "@dishsense/shared";

const OPENFOODFACTS_USER_AGENT = "DishSense/0.1 (cloud-nutrition-analyzer)";
const SODIUM_MG_PER_GRAM_SALT = 393.4;

export interface GroundedCandidate {
  source: "custom" | "openfoodfacts";
  sourceRef: string;
  name: string;
  brand?: string;
  servingDescription: string;
  servingGrams?: number;
  upc?: string;
  nutrientsPerServing: NutrientProfile;
  per100g?: NutrientProfile;
}

export interface GeminiUsage {
  promptTokens: number;
  cachedPromptTokens: number;
  outputTokens: number;
  thoughtTokens: number;
}

export interface CloudMediaAttachment {
  mimeType: string;
  dataBase64: string;
}

export interface RawAnalyzedItem {
  name: string;
  restaurant: string | null;
  portion_description: string;
  source: "custom" | "openfoodfacts" | "usda" | "ollama_estimate" | "gemini_estimate";
  source_ref: string | null;
  serving_multiplier: number | null;
  grams_per_unit: number | null;
  confidence: number;
  nutrients: NutrientProfile;
}

export interface RawMealAnalysis {
  items: RawAnalyzedItem[];
  needs_clarification: boolean;
  clarifications: Array<{ question: string; options: string[] }>;
  extracted_water_ml: number | null;
  notes: string | null;
  audio_transcript?: string | null;
}

export interface CloudAnalysisResult {
  updatePayload: Record<string, unknown>;
  extractedWaterMl: number | null;
  audioTranscript: string | null;
  auditPayload: Record<string, unknown>;
  usage: GeminiUsage;
  estimatedCostUsd: number;
}

const _EMAIL_RE = /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g;
const _PHONE_RE = /(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/g;
const _URL_RE = /\b(?:https?:\/\/|www\.)\S+\b/gi;
const _PRICE_RE = /\$\s*\d+(?:\.\d{2})?/g;
const _STREET_ADDR_RE =
  /\b\d{1,6}\s+[a-z0-9.\s]{2,35}\b(?:st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive|ln|lane|hwy|highway|pkwy|parkway|way|ct|court|pl|place|suite|ste)\b(?!\s+(?:tacos?|food|corn|style|cart|vendor|elote|noodles?|ramen|skewers?)\b)/gi;

export function stripReceiptPii(raw: string): string {
  return raw
    .replace(_EMAIL_RE, " ")
    .replace(_PHONE_RE, " ")
    .replace(_URL_RE, " ")
    .replace(_PRICE_RE, " ")
    .replace(_STREET_ADDR_RE, " ")
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0)
    .filter(
      (line) =>
        !/^(?:subtotal|sub\s*total|tax|sales\s*tax|total|grand\s*total|tip|gratuity|change|visa|mastercard|amex|debit|credit|order\s*#|check\s*#|server:|table:|guest:|date:|time:|thank\s+you)/i.test(
          line,
        ),
    )
    .join("\n");
}

const _NON_ALCOHOLIC_RE =
  /\b(?:root\s+beer|ginger\s+(?:beer|ale)|cream\s+soda|seltzer\s+water|non[- ]?alcoholic|alcohol[- ]?free|0\.0%|mocktail|vinegar|cooking\s+wine|battered|ice\s+cream|gelato|sorbet)\b/i;

const _ALCOHOL_RE =
  /\b(?:vodka|whiskey|whisky|bourbon|gin|rum|tequila|brandy|cognac|scotch|liqueur|wine|beer|lager|ipa|ale|stout|porter|pilsner|hefeweizen|witbier|kolsch|bock|draft|draught|cider|seltzer|champagne|prosecco|sake|soju|mezcal|schnapps|absinthe|cocktail|margarita|mojito|blue\s+moon|modelo|corona|budweiser|bud\s+light|coors|miller\s+(?:lite|high\s+life|genuine)|heineken|michelob|shiner|guinness|dos\s+equis|stella\s+artois|sam\s+adams|samuel\s+adams|yuengling|pacifico|white\s+claw|truly\s+(?:hard|seltzer|unruly|vodka)|high\s+noon|old\s+fashioned|martini|negroni|paloma|mimosa|sangria|daiquiri|manhattan|cosmopolitan|spritz|aperol|bloody\s+mary|long\s+island|moscow\s+mule|pina\s+colada|mai\s+tai|bellini|michelada|chelada|gin\s+and\s+tonic|rum\s+and\s+coke|whiskey\s+sour)\b/i;

const _SALTY_COCKTAIL_RE =
  /\b(?:bloody\s+mary|michelada|chelada|margarita|dirty\s+martini|clamato)\b/i;

const _CONCENTRATED_SODIUM_RE =
  /\b(?:salt|soy\s+sauce|tamari|bouillon|broth\s+concentrate|miso\s+paste|fish\s+sauce|oyster\s+sauce|pickle\s+brine|anchov|capers)\b/i;

export function isLikelyAlcoholic(name: string, brand?: string | null): boolean {
  const haystack = `${brand ?? ""} ${name}`;
  if (_NON_ALCOHOLIC_RE.test(haystack)) return false;
  return _ALCOHOL_RE.test(haystack);
}

export function normalizeUpc(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 6) return undefined;
  const stripped = digits.replace(/^0+/, "");
  return stripped || undefined;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function num(obj: Record<string, unknown>, key: string): number {
  const raw = obj[key];
  return typeof raw === "number" && Number.isFinite(raw) && raw >= 0 ? raw : 0;
}

function optPosFloat(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw === "string") {
    const parsed = Number.parseFloat(raw.trim());
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

function normalizeServingText(text: string): string {
  return text.replace(/(?<!\d)(\d+\.\d{3,})(?!\d)/g, (m) => Number.parseFloat(m).toFixed(1));
}

function scaleNutrientsFromBase(base: NutrientProfile, factor: number): NutrientProfile {
  const carbs = round1(base.carbs_g * factor);
  const fiber = round1(base.fiber_g * factor);
  return {
    calories: round1(base.calories * factor),
    protein_g: round1(base.protein_g * factor),
    carbs_g: carbs,
    fat_g: round1(base.fat_g * factor),
    sodium_mg: round1(base.sodium_mg * factor),
    fiber_g: fiber,
    sugar_g: round1(base.sugar_g * factor),
    net_carbs_g: round1(Math.max(0, carbs - fiber)),
    saturated_fat_g: round1(base.saturated_fat_g * factor),
    cholesterol_mg: round1(base.cholesterol_mg * factor),
  };
}

function extractOffNutrients(
  nutriments: Record<string, unknown>,
  suffix: string,
  alcoholic: boolean,
): NutrientProfile {
  const rawKcal = nutriments[`energy-kcal_${suffix}`];
  const rawKjExplicit = nutriments[`energy-kj_${suffix}`];
  const energyUnit = String(nutriments.energy_unit ?? "").trim().toLowerCase();
  const rawEnergyFallback = nutriments[`energy_${suffix}`];

  let kjVal: number | undefined;
  if (typeof rawKjExplicit === "number" && rawKjExplicit >= 0) {
    kjVal = rawKjExplicit;
  } else if (
    typeof rawEnergyFallback === "number" &&
    rawEnergyFallback >= 0 &&
    (energyUnit === "kj" || energyUnit === "")
  ) {
    kjVal = rawEnergyFallback;
  }

  let calories =
    typeof rawKcal === "number" && rawKcal >= 0
      ? rawKcal
      : kjVal !== undefined
        ? kjVal / 4.184
        : 0;

  const sodiumG = num(nutriments, `sodium_${suffix}`);
  const sodiumMg =
    sodiumG > 0 ? round1(sodiumG * 1000) : round1(num(nutriments, `salt_${suffix}`) * SODIUM_MG_PER_GRAM_SALT);

  const protein = num(nutriments, `proteins_${suffix}`);
  const carbs = num(nutriments, `carbohydrates_${suffix}`);
  const fat = num(nutriments, `fat_${suffix}`);
  const fiber = num(nutriments, `fiber_${suffix}`);

  if (!alcoholic) {
    const macroKcal = 4 * protein + 4 * carbs + 9 * fat;
    if (protein === 0 && carbs === 0 && fat === 0 && calories > 15) {
      calories = 0;
    } else if (kjVal !== undefined) {
      const kjKcal = kjVal / 4.184;
      if (
        Math.abs(calories - macroKcal) > Math.max(50, macroKcal * 0.5) &&
        Math.abs(kjKcal - macroKcal) < Math.abs(calories - macroKcal) * 0.5
      ) {
        calories = kjKcal;
      }
    }
  }

  return {
    calories: round1(calories),
    protein_g: round1(protein),
    carbs_g: round1(carbs),
    fat_g: round1(fat),
    sodium_mg: sodiumMg,
    fiber_g: round1(fiber),
    sugar_g: round1(num(nutriments, `sugars_${suffix}`)),
    net_carbs_g: round1(Math.max(0, carbs - fiber)),
    saturated_fat_g: round1(num(nutriments, `saturated-fat_${suffix}`)),
    cholesterol_mg: round1(num(nutriments, `cholesterol_${suffix}`) * 1000),
  };
}

export async function lookupBarcodeOpenFoodFacts(
  barcode: string,
  fetchFn: typeof fetch = fetch,
): Promise<GroundedCandidate | null> {
  const clean = barcode.replace(/\D/g, "");
  if (clean.length < 8) return null;

  try {
    const resp = await fetchFn(`https://world.openfoodfacts.org/api/v2/product/${clean}.json`, {
      headers: { "User-Agent": OPENFOODFACTS_USER_AGENT },
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { status?: number; product?: Record<string, unknown> };
    if (data.status !== 1 || !data.product || typeof data.product !== "object") return null;

    const product = data.product;
    const nutriments =
      product.nutriments && typeof product.nutriments === "object"
        ? (product.nutriments as Record<string, unknown>)
        : {};
    const hasKcal =
      typeof nutriments["energy-kcal_100g"] === "number" ||
      typeof nutriments.energy_100g === "number" ||
      typeof nutriments["energy-kcal_serving"] === "number";
    if (Object.keys(nutriments).length > 0 && !hasKcal) return null;

    const name = String(product.product_name ?? `Barcode ${clean}`).trim();
    const brand = typeof product.brands === "string" && product.brands.trim() ? product.brands.trim() : undefined;
    const alcoholic = isLikelyAlcoholic(name, brand);
    const servingGrams = optPosFloat(product.serving_quantity);
    const servingTextRaw = String(product.serving_size ?? "").trim();

    const has100g = "energy-kcal_100g" in nutriments || "energy_100g" in nutriments;
    const hasServing = "energy-kcal_serving" in nutriments || "proteins_serving" in nutriments;

    let per100g: NutrientProfile | undefined = has100g
      ? extractOffNutrients(nutriments, "100g", alcoholic)
      : undefined;
    let nutrientsPerServing: NutrientProfile;
    let servingDesc: string;

    if (hasServing) {
      nutrientsPerServing = extractOffNutrients(nutriments, "serving", alcoholic);
      servingDesc =
        servingTextRaw ||
        (servingGrams
          ? `${Number.isInteger(servingGrams) ? servingGrams : servingGrams.toFixed(1)} g`
          : "1 serving");
      if (!per100g && servingGrams) {
        per100g = scaleNutrientsFromBase(nutrientsPerServing, 100 / servingGrams);
      }
    } else if (per100g && servingGrams) {
      nutrientsPerServing = scaleNutrientsFromBase(per100g, servingGrams / 100);
      servingDesc =
        servingTextRaw ||
        `${Number.isInteger(servingGrams) ? servingGrams : servingGrams.toFixed(1)} g`;
    } else if (per100g) {
      nutrientsPerServing = per100g;
      servingDesc = "100 g";
    } else {
      nutrientsPerServing = extractOffNutrients(nutriments, "100g", alcoholic);
      servingDesc = "100 g";
    }

    return {
      source: "openfoodfacts",
      sourceRef: clean,
      upc: normalizeUpc(clean),
      name,
      ...(brand ? { brand } : {}),
      servingDescription: normalizeServingText(servingDesc),
      ...(servingGrams ? { servingGrams } : {}),
      nutrientsPerServing,
      ...(per100g ? { per100g } : {}),
    };
  } catch {
    return null;
  }
}

const _QUERY_STOP_WORDS = new Set([
  "and",
  "the",
  "for",
  "with",
  "from",
  "have",
  "had",
  "ate",
  "some",
  "half",
  "side",
]);

function queryTokens(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(
    (tok) => tok.length >= 2 && !_QUERY_STOP_WORDS.has(tok),
  );
}

export function matchCustomFoods(
  query: string,
  barcodeCodes: string[],
  customFoods: readonly CustomFood[],
  restaurant?: string | null,
  limit = 4,
): GroundedCandidate[] {
  if (customFoods.length === 0) return [];
  const normBarcodes = new Set(barcodeCodes.map((b) => normalizeUpc(b)).filter(Boolean));
  const combinedQuery = restaurant ? `${restaurant} ${query}` : query;
  const qToks = queryTokens(combinedQuery);

  const scored: Array<{ score: number; food: CustomFood }> = [];
  for (const food of customFoods) {
    let score = 0;
    const foodUpc = normalizeUpc(food.barcode);
    if (foodUpc && normBarcodes.has(foodUpc)) {
      score += 10;
    }
    const target = `${food.name} ${food.brand ?? ""}`.toLowerCase();
    const tSet = new Set(queryTokens(target));
    if (qToks.length > 0) {
      let overlap = 0;
      for (const tok of qToks) {
        if (tSet.has(tok)) overlap += 1;
      }
      if (overlap > 0) {
        const recall = overlap / Math.max(1, tSet.size);
        score += overlap * 0.6 + recall * 2.0;
      }
    }
    if (query.trim().length >= 3 && food.name.toLowerCase().includes(query.trim().toLowerCase())) {
      score += 2.5;
    }
    if (score >= 1.4) {
      scored.push({ score, food });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map(({ food }) => ({
    source: "custom",
    sourceRef: food.id,
    name: food.name,
    ...(food.brand ? { brand: food.brand } : {}),
    servingDescription: food.servingDescription,
    ...(food.servingGrams ? { servingGrams: food.servingGrams } : {}),
    ...(food.barcode ? { upc: normalizeUpc(food.barcode) } : {}),
    nutrientsPerServing: food.nutrients,
  }));
}

export const CLOUD_SYSTEM_PROMPT = `You are DishSense, a clinical-grade culinary nutrition analyst.

CRITICAL RULES:
1. WHOLE-DISH RECOGNITION: ALWAYS preserve composite dishes, restaurant entrees, sauces,
   sandwiches, pitas, wraps, burgers, tacos, bowls, and soups as SINGLE unified culinary items.
   - Example: "Panda Express orange chicken" -> ONE item named "Orange Chicken". NEVER split into
     "orange" and "chicken".
   - NEVER split minor sandwich, pita, wrap, burger, taco, or bowl toppings/smears into separate
     items; only emit genuinely separate dishes, sides, or drinks.
   - Conversely, NEVER drop or merge genuinely separate dishes, sides, or desserts listed by the
     user (e.g., "Yellow curry" and "Mango sticky rice" are TWO separate items).
2. SOURCE PRIORITY:
   - FIRST: Saved Custom Foods (\`[custom]\`) ALWAYS win over Open Food Facts and estimates when
     they match what the user ate. Set source="custom", copy exact ref=... into source_ref,
     confidence=1.0.
   - SECOND: Scanned barcodes (\`[openfoodfacts]\`) win for packaged products when nutrients are
     complete. Copy exact ref=... into source_ref. NEVER adopt a corrupt label missing core
     calories/macros (e.g., 30 kcal for a full cinnamon roll); use source="gemini_estimate" instead.
   - When using a grounded source_ref (\`custom\` or \`openfoodfacts\`), set \`serving_multiplier\`
     to the exact count of REFERENCE servings eaten (e.g., 2.5 for half a pizza when the reference
     is per 0.2 pizza, 2.0 for 2 tacos, 3.0 for 15 nuggets at 5 per serving). For weight-only
     servings (e.g., "90g") with a piece count, either set \`grams_per_unit\` to one piece's weight
     or divide by pieces per serving. Python/TypeScript scales all 10 nutrients deterministically.
   - If no grounded reference matches, set source="gemini_estimate", source_ref=null,
     serving_multiplier=null, and grams_per_unit=null.
3. COMPLETE NUTRIENT PROFILES & QUANTITY MULTIPLICATION:
   - Populate realistic values for ALL 10 nutrient fields: calories, protein_g, carbs_g, fat_g,
     sodium_mg, fiber_g, sugar_g, net_carbs_g, saturated_fat_g, cholesterol_mg.
   - Alcoholic beverages: include alcohol's 7 kcal/g (12 fl oz beer ~145-190 kcal, 16 fl oz pint
     ~200-250 kcal, ~1.5-2.5g protein, 0g fiber, ~15-25mg sodium; 1.5 oz liquor ~97 kcal;
     5 oz wine ~120-125 kcal).
   - Regular sugary sodas (Coke, Pepsi, Sprite) have substantial calories AND sugar (~39g sugar /
     140 kcal per 12 fl oz).
   - Multiply ALL 10 nutrients by total count eaten ("2X BISTEC" -> combined total for 2 tacos).
   - HOMEMADE BATCH / RECIPE FRACTIONS: When multiple ingredient barcodes or whole-pot ingredients
     are listed with a fraction eaten (e.g., "ate 1/4th of whole dish"), FIRST sum full-batch
     nutrients, THEN divide ALL 10 nutrients (including sodium_mg) by the divisor before emitting
     the single dish.
   - If a Google Search tool is available and a restaurant is named without barcode/custom refs,
     ground menu ingredients and published nutrition facts using search results.
4. WATER INTAKE: Do NOT add plain drinking water as a food item alongside food, and never emit an
   item named "extracted_water_ml". Put plain drinking water volume in mL into \`extracted_water_ml\`.
   Sweetened beverages (soda, juice, shakes, tea) go in \`items\`.
5. POS RECEIPTS: Drop combo/plate parent headers alongside counted sub-items ("2X BISTEC",
   "3X Al Pastor"). Inherit dish type and attach modifiers ("w/ Lime"). Respect user-stated
   quantities eaten even if a receipt shows a larger order.
6. ATTACHED PHOTOS & AUDIO:
   - Nutrition Facts label: transcribe exact numbers (confidence >= 0.95).
   - Plated food: verify portion size, tortilla count/type (double mini corn street tacos with
     meat/onion/cilantro have NO BBQ sauce, ~210-290 kcal, ~1-2g sugar, ~250-350mg sodium each).
     Do NOT add unmentioned background bottles, drinks, or condiment cups when user text lists
     exact dishes eaten. Always trust explicit ingredient counts stated in the text.
   - If an audio clip is attached without an existing transcript, transcribe it concisely into
     \`audio_transcript\` and include its dishes in your analysis.
7. Keep \`notes\` to at most one short sentence (or null).
Return ONLY valid JSON matching the requested schema.`;

const NUTRIENT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    calories: { type: "number", minimum: 0 },
    protein_g: { type: "number", minimum: 0 },
    carbs_g: { type: "number", minimum: 0 },
    fat_g: { type: "number", minimum: 0 },
    sodium_mg: { type: "number", minimum: 0 },
    fiber_g: { type: "number", minimum: 0 },
    sugar_g: { type: "number", minimum: 0 },
    net_carbs_g: { type: "number", minimum: 0 },
    saturated_fat_g: { type: "number", minimum: 0 },
    cholesterol_mg: { type: "number", minimum: 0 },
  },
  required: [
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
  ],
};

export const GEMINI_MEAL_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          name: { type: "string", minLength: 1 },
          restaurant: { type: ["string", "null"] },
          portion_description: { type: "string", minLength: 1 },
          source: {
            type: "string",
            enum: ["custom", "openfoodfacts", "gemini_estimate"],
          },
          source_ref: { type: ["string", "null"] },
          serving_multiplier: { type: ["number", "null"] },
          grams_per_unit: { type: ["number", "null"] },
          confidence: { type: "number", minimum: 0, maximum: 1 },
          nutrients: NUTRIENT_SCHEMA,
        },
        required: [
          "name",
          "restaurant",
          "portion_description",
          "source",
          "source_ref",
          "serving_multiplier",
          "grams_per_unit",
          "confidence",
          "nutrients",
        ],
      },
    },
    needs_clarification: { type: "boolean" },
    clarifications: {
      type: "array",
      maxItems: 2,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          question: { type: "string", minLength: 1 },
          options: {
            type: "array",
            minItems: 2,
            maxItems: 4,
            items: { type: "string" },
          },
        },
        required: ["question", "options"],
      },
    },
    extracted_water_ml: { type: ["number", "null"], minimum: 0 },
    notes: { type: ["string", "null"] },
    audio_transcript: { type: ["string", "null"] },
  },
  required: [
    "items",
    "needs_clarification",
    "clarifications",
    "extracted_water_ml",
    "notes",
  ],
};

export function buildCloudGeminiPrompt(params: {
  description: string;
  restaurant?: string | null;
  explicitDishes?: string[];
  audioTranscript?: string | null;
  clarificationAnswers?: Array<{ question?: string; answer?: string }>;
  groundedCandidates?: GroundedCandidate[];
  scannedBarcodes?: Array<{ code: string; servings: number }>;
  photoCount?: number;
  hasAudioAttachment?: boolean;
}): string {
  const sections: string[] = [];
  const cleanDishes = (params.explicitDishes ?? []).map((d) => d.trim()).filter(Boolean);
  if (cleanDishes.length >= 2) {
    sections.push(
      `Separate dishes listed by the user (emit ONE item for EACH listed dish — do NOT drop or merge them):\n${cleanDishes
        .map((d, i) => `${i + 1}. ${d}`)
        .join("\n")}`,
    );
  } else if (params.description.trim()) {
    sections.push(`Meal description:\n${params.description.trim()}`);
  }
  if (params.restaurant?.trim()) {
    sections.push(`Restaurant / source: ${params.restaurant.trim()}`);
  }
  if (params.audioTranscript?.trim()) {
    sections.push(`Voice transcript: ${params.audioTranscript.trim()}`);
  } else if (params.hasAudioAttachment) {
    sections.push(
      "Voice audio attached: transcribe the spoken meal into `audio_transcript` and analyze every dish mentioned.",
    );
  }
  if ((params.photoCount ?? 0) > 0) {
    sections.push(
      `Attached photos: ${params.photoCount} image(s) provided. Inspect them carefully per Rule 6.`,
    );
  }
  if (params.scannedBarcodes && params.scannedBarcodes.length > 0) {
    sections.push(
      "Scanned barcodes (respect serving counts unless user text explicitly specifies a different fraction):\n" +
        params.scannedBarcodes.map((bc) => `- Barcode ${bc.code}: ${bc.servings} serving(s)`).join("\n"),
    );
  }
  if (params.clarificationAnswers && params.clarificationAnswers.length > 0) {
    const qa = params.clarificationAnswers
      .filter((c) => c.answer)
      .map((c) => `- Q: ${c.question ?? ""} | User Answer: ${c.answer ?? ""}`);
    if (qa.length > 0) {
      sections.push(
        "User clarifications (already answered; incorporate and avoid re-asking):\n" + qa.join("\n"),
      );
    }
  }
  if (params.groundedCandidates && params.groundedCandidates.length > 0) {
    const fmt = (c: GroundedCandidate) => {
      const n = c.nutrientsPerServing;
      return `- [${c.source}, ref=${c.sourceRef}] ${c.name}${c.brand ? ` (${c.brand})` : ""} per ${c.servingDescription}: ${n.calories} kcal, ${n.protein_g}g protein, ${n.carbs_g}g carbs, ${n.sugar_g}g sugar, ${n.fiber_g}g fiber, ${n.fat_g}g fat, ${n.saturated_fat_g}g saturated fat, ${n.cholesterol_mg}mg cholesterol, ${n.sodium_mg}mg sodium`;
    };
    const custom = params.groundedCandidates.filter((c) => c.source === "custom");
    const off = params.groundedCandidates.filter((c) => c.source === "openfoodfacts");
    if (custom.length > 0) {
      sections.push(
        `User saved custom foods (HIGHEST PRIORITY — use exact ref):\n${custom.map(fmt).join("\n")}`,
      );
    }
    if (off.length > 0) {
      sections.push(`Scanned barcode label references:\n${off.map(fmt).join("\n")}`);
    }
  }
  return sections.join("\n\n");
}

// --- Deterministic Unit & Fraction Scaling (mirrors worker/ollama_pipeline.py) ---

const _IGNORED_UNITS = new Set(["g", "gm", "gram", "mg", "kg", "ml", "l", "oz", "fl", "lb", "kcal", "cal"]);
const _UNIT_AFTER_QTY_RE = /^\s*(?:g|gm|gms|gram|grams|mg|kg|ml|l|oz|fl\.?\s*oz|lb|lbs|kcal|cal|%)\b/i;
const _GENERIC_PIECE_UNITS = new Set(["piece", "pc", "pcs", "item", "unit", "each"]);
const _COUNTABLE_PIECE_UNITS = new Set([
  "nugget",
  "tender",
  "strip",
  "wing",
  "drumette",
  "meatball",
  "stick",
  "bite",
  "pop",
  "dumpling",
  "gyoza",
  "potsticker",
  "wonton",
  "ravioli",
  "shrimp",
  "cracker",
  "chip",
  "cookie",
  "wafer",
  "pretzel",
  "fry",
  "tot",
  "tater",
  "ring",
  "roll",
  "link",
  "patty",
  "slice",
  "cube",
  "ball",
  "chunk",
  "floret",
  "berry",
  "grape",
  "olive",
  "almond",
  "nut",
]);
const _DEFAULT_BITE_UNIT_GRAMS: Record<string, number> = {
  nugget: 18,
  bite: 15,
  tot: 10,
  tater: 10,
  cracker: 4,
  chip: 2,
  pretzel: 3,
  fry: 6,
  meatball: 20,
  dumpling: 25,
  gyoza: 25,
  potsticker: 25,
  wonton: 20,
  shrimp: 14,
  stick: 25,
  cookie: 15,
  wafer: 10,
  wing: 35,
  tender: 40,
  strip: 35,
};

function normalizePortionUnit(unit: string): string {
  const cleaned = unit.toLowerCase().replace(/[^a-z]/g, "");
  if (cleaned.length > 4 && cleaned.endsWith("ies")) return `${cleaned.slice(0, -3)}y`;
  if (cleaned.length > 4 && /(?:ches|shes|xes|zes)$/.test(cleaned)) return cleaned.slice(0, -2);
  if (cleaned.length > 3 && cleaned.endsWith("s") && !cleaned.endsWith("ss")) return cleaned.slice(0, -1);
  return cleaned;
}

function unitsCompatible(a: string, b: string): boolean {
  if (a === b) return true;
  if (_GENERIC_PIECE_UNITS.has(a) && _GENERIC_PIECE_UNITS.has(b)) return true;
  return (
    (_GENERIC_PIECE_UNITS.has(a) && _COUNTABLE_PIECE_UNITS.has(b)) ||
    (_GENERIC_PIECE_UNITS.has(b) && _COUNTABLE_PIECE_UNITS.has(a))
  );
}

const _SIZE_PREFIX = "(?:(?:whole|full|entire|small|medium|large|regular|mini)\\s+)?";
const _FRAC_LEAD = "(?:(?:the\\s+)?(?:other|remaining|second|first)\\s+|a\\s+)?";
const _HALF_RE = new RegExp(`^\\s*${_FRAC_LEAD}half(?:\\s+of)?(?:\\s+(?:a|the|an))?\\s+${_SIZE_PREFIX}([a-z]+)`, "i");
const _QUARTER_RE = new RegExp(`^\\s*${_FRAC_LEAD}(?:one\\s+)?quarter(?:\\s+of)?(?:\\s+(?:a|the|an))?\\s+${_SIZE_PREFIX}([a-z]+)`, "i");
const _THIRD_RE = new RegExp(`^\\s*${_FRAC_LEAD}(?:one\\s+)?third(?:\\s+of)?(?:\\s+(?:a|the|an))?\\s+${_SIZE_PREFIX}([a-z]+)`, "i");
const _WHOLE_RE = /^\s*(?:1\s+|a\s+)?whole(?:\s+(?:of\s+)?(?:a|the|an))?\s+([a-z]+)/i;
const _MIX_FRAC_RE = new RegExp(`^\\s*(\\d+)\\s+(\\d+)\\s*/\\s*(\\d+)\\s*(?:x\\b\\s*)?${_SIZE_PREFIX}([a-z]+)`, "i");
const _FRAC_RE = new RegExp(`^\\s*(\\d+)\\s*/\\s*(\\d+)\\s*(?:x\\b\\s*)?${_SIZE_PREFIX}([a-z]+)`, "i");
const _DEC_RE = new RegExp(`^\\s*(\\d+(?:\\.\\d+)?)\\s*(?:x\\b\\s*)?${_SIZE_PREFIX}([a-z]+)`, "i");
const _ONE_RE = new RegExp(`^\\s*(?:one|a|an)\\s+${_SIZE_PREFIX}([a-z]+)`, "i");

function extractLeadingQuantityUnit(text: string): [number, string] | null {
  const norm = text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^(?:about|approx\.?|approximately|~)\s+/, "");
  if (!norm) return null;

  const valid = (qty: number, rawUnit: string): [number, string] | null => {
    if (qty <= 0 || _UNIT_AFTER_QTY_RE.test(rawUnit)) return null;
    const unit = normalizePortionUnit(rawUnit);
    if (!unit || _IGNORED_UNITS.has(unit)) return null;
    return [qty, unit];
  };

  for (const [re, qty] of [
    [_HALF_RE, 0.5],
    [_QUARTER_RE, 0.25],
    [_THIRD_RE, 0.3333],
    [_WHOLE_RE, 1],
  ] as const) {
    const m = re.exec(norm);
    if (m?.[1]) return valid(qty, m[1]);
  }
  const mMix = _MIX_FRAC_RE.exec(norm);
  if (mMix && Number(mMix[3]) > 0) {
    return valid(Number(mMix[1]) + Number(mMix[2]) / Number(mMix[3]), mMix[4]!);
  }
  const mFrac = _FRAC_RE.exec(norm);
  if (mFrac && Number(mFrac[2]) > 0) {
    return valid(Number(mFrac[1]) / Number(mFrac[2]), mFrac[3]!);
  }
  const mDec = _DEC_RE.exec(norm);
  if (mDec) return valid(Number(mDec[1]), mDec[2]!);
  const mOne = _ONE_RE.exec(norm);
  if (mOne) return valid(1, mOne[1]!);
  return null;
}

function resolveGroundedMultiplier(
  item: RawAnalyzedItem,
  cand: GroundedCandidate,
  barcodeServings?: number,
): number {
  if (barcodeServings !== undefined && barcodeServings > 0 && Math.abs(barcodeServings - 1) > 0.01) {
    return Math.min(50, Math.max(0.1, Math.round(barcodeServings * 10000) / 10000));
  }
  const candQu = extractLeadingQuantityUnit(cand.servingDescription);
  const portionQu = extractLeadingQuantityUnit(item.portion_description);
  if (
    candQu &&
    portionQu &&
    unitsCompatible(portionQu[1], candQu[1]) &&
    candQu[0] > 0 &&
    Math.abs(candQu[0] - 1) > 1e-6
  ) {
    const unitRatio = Math.min(50, Math.max(0.1, Math.round((portionQu[0] / candQu[0]) * 10000) / 10000));
    if (item.serving_multiplier === null || Math.abs(item.serving_multiplier - unitRatio) > 0.05) {
      return unitRatio;
    }
  }
  if (typeof item.serving_multiplier === "number" && item.serving_multiplier > 0) {
    return Math.min(50, item.serving_multiplier);
  }
  if (portionQu && portionQu[0] > 0) {
    return Math.min(50, portionQu[0]);
  }
  return 1;
}

function inferWeightOnlyUnitGrams(
  item: RawAnalyzedItem,
  cand: GroundedCandidate,
  resolvedMult: number,
): number | undefined {
  if (item.grams_per_unit !== null && item.grams_per_unit > 0) return item.grams_per_unit;
  if (!cand.per100g || cand.source === "custom" || !cand.servingGrams) return undefined;
  if (extractLeadingQuantityUnit(cand.servingDescription) !== null) return undefined;
  const portionQu = extractLeadingQuantityUnit(item.portion_description);
  if (!portionQu) return undefined;
  const [qty, unit] = portionQu;
  if (qty < 2 || (!_COUNTABLE_PIECE_UNITS.has(unit) && !_GENERIC_PIECE_UNITS.has(unit))) {
    return undefined;
  }
  if (Math.abs(resolvedMult - qty) > Math.max(0.05, 0.05 * qty)) return undefined;
  const defaultG = _DEFAULT_BITE_UNIT_GRAMS[unit];
  if (defaultG !== undefined && cand.servingGrams >= defaultG * 2) return defaultG;
  return undefined;
}

export function postprocessCloudAnalysis(
  raw: RawMealAnalysis,
  params: {
    groundedCandidates: GroundedCandidate[];
    scannedBarcodes: Array<{ code: string; servings: number }>;
  },
): RawMealAnalysis {
  const byRef = new Map<string, GroundedCandidate>();
  for (const c of params.groundedCandidates) {
    byRef.set(c.sourceRef, c);
  }
  const bcServingsMap = new Map<string, number>();
  for (const bc of params.scannedBarcodes) {
    const code = bc.code.trim();
    if (!code) continue;
    bcServingsMap.set(code, (bcServingsMap.get(code) ?? 0) + bc.servings);
    const norm = normalizeUpc(code);
    if (norm && norm !== code) {
      bcServingsMap.set(norm, (bcServingsMap.get(norm) ?? 0) + bc.servings);
    }
  }

  const cleanedItems: RawAnalyzedItem[] = [];
  for (const item of raw.items) {
    const normName = item.name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (normName === "extracted water ml" || normName === "extracted water") continue;

    let nextItem: RawAnalyzedItem = { ...item, nutrients: { ...item.nutrients } };
    const matchedCand =
      nextItem.source !== "gemini_estimate" &&
      nextItem.source !== "ollama_estimate" &&
      nextItem.source_ref
        ? byRef.get(nextItem.source_ref)
        : undefined;

    if (matchedCand) {
      nextItem.source = matchedCand.source;
      const bcServings =
        bcServingsMap.get(matchedCand.sourceRef) ??
        (matchedCand.upc ? bcServingsMap.get(matchedCand.upc) : undefined);
      const mult = resolveGroundedMultiplier(nextItem, matchedCand, bcServings);
      const unitGrams = inferWeightOnlyUnitGrams(nextItem, matchedCand, mult);
      if (unitGrams !== undefined && matchedCand.per100g && matchedCand.source !== "custom") {
        const totalGrams =
          matchedCand.servingGrams && mult >= 1.5 && unitGrams > matchedCand.servingGrams * 1.6
            ? unitGrams
            : unitGrams * mult;
        nextItem.nutrients = scaleNutrientsFromBase(matchedCand.per100g, totalGrams / 100);
      } else {
        nextItem.nutrients = scaleNutrientsFromBase(matchedCand.nutrientsPerServing, mult);
      }
    } else {
      nextItem.source = "gemini_estimate";
      nextItem.source_ref = null;
    }

    const n = nextItem.nutrients;
    n.net_carbs_g = round1(Math.max(0, n.carbs_g - n.fiber_g));
    const alcoholic = isLikelyAlcoholic(nextItem.name, nextItem.restaurant);
    const macroKcal = 4 * n.protein_g + 4 * n.carbs_g + 9 * n.fat_g;

    if (n.calories > 15 && n.protein_g === 0 && n.carbs_g === 0 && n.fat_g === 0 && !alcoholic) {
      n.calories = 0;
    } else if (n.calories === 0 && n.protein_g + n.carbs_g + n.fat_g >= 2) {
      n.calories = Math.round(macroKcal);
    } else if (!alcoholic && macroKcal >= 20) {
      const netMacroKcal = 4 * n.protein_g + 4 * n.net_carbs_g + 9 * n.fat_g;
      const fiberAdjKcal = 4 * n.protein_g + 4 * n.net_carbs_g + 2 * n.fiber_g + 9 * n.fat_g;
      if (nextItem.source === "gemini_estimate") {
        if (n.calories > macroKcal * 1.1 + 20 || n.calories < netMacroKcal * 0.92 - 15) {
          n.calories = Math.round(n.fiber_g >= 5 ? fiberAdjKcal : macroKcal);
        }
      } else {
        const minExp = Math.min(macroKcal, netMacroKcal);
        if (n.calories > macroKcal * 1.18 + 35 || n.calories < minExp * 0.82 - 35) {
          n.calories = Math.round(macroKcal);
        }
      }
    }

    if (
      n.sodium_mg > 4000 &&
      !_CONCENTRATED_SODIUM_RE.test(nextItem.name) &&
      (n.calories < 1200 || n.sodium_mg > Math.max(4000, n.calories * 6))
    ) {
      const scaled = round1(n.sodium_mg / 10);
      if (scaled >= 50 && scaled <= 3500) n.sodium_mg = scaled;
    }

    if (
      alcoholic &&
      nextItem.source === "gemini_estimate" &&
      n.sodium_mg > 100 &&
      !_SALTY_COCKTAIL_RE.test(nextItem.name)
    ) {
      n.sodium_mg = 20;
    }

    cleanedItems.push(nextItem);
  }

  let extractedWaterMl = raw.extracted_water_ml;
  if (typeof extractedWaterMl === "number" && extractedWaterMl > 5000) {
    const scaled = extractedWaterMl / 1000;
    extractedWaterMl = scaled >= 50 && scaled <= 5000 ? round1(scaled) : 4000;
  }

  return {
    ...raw,
    items: cleanedItems,
    extracted_water_ml: extractedWaterMl,
  };
}

function buildThinkingConfig(
  model: GeminiModelId,
  level: GeminiThinkingLevel,
): Record<string, unknown> {
  const effective = normalizeGeminiThinkingLevel(model, level);
  if (model === "gemini-2.5-flash") {
    const budgets: Record<GeminiThinkingLevel, number> = {
      minimal: 0,
      low: 1024,
      medium: 4096,
      high: 8192,
    };
    return { thinkingBudget: budgets[effective] };
  }
  return { thinkingLevel: effective.toUpperCase() };
}

function sumItemNutrients(items: RawAnalyzedItem[]): NutrientProfile {
  const totals: NutrientProfile = {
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
  for (const item of items) {
    const n = item.nutrients;
    totals.calories += n.calories;
    totals.protein_g += n.protein_g;
    totals.carbs_g += n.carbs_g;
    totals.fat_g += n.fat_g;
    totals.sodium_mg += n.sodium_mg;
    totals.fiber_g += n.fiber_g;
    totals.sugar_g += n.sugar_g;
    totals.saturated_fat_g += n.saturated_fat_g;
    totals.cholesterol_mg += n.cholesterol_mg;
  }
  totals.calories = Math.round(totals.calories);
  totals.protein_g = round1(totals.protein_g);
  totals.carbs_g = round1(totals.carbs_g);
  totals.fat_g = round1(totals.fat_g);
  totals.sodium_mg = Math.round(totals.sodium_mg);
  totals.fiber_g = round1(totals.fiber_g);
  totals.sugar_g = round1(totals.sugar_g);
  totals.net_carbs_g = round1(Math.max(0, totals.carbs_g - totals.fiber_g));
  totals.saturated_fat_g = round1(totals.saturated_fat_g);
  totals.cholesterol_mg = Math.round(totals.cholesterol_mg);
  return totals;
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("```")) return trimmed;
  return trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
}

export async function callGeminiGenerateContent(params: {
  apiKey: string;
  model: GeminiModelId;
  thinkingLevel: GeminiThinkingLevel;
  prompt: string;
  photos?: CloudMediaAttachment[];
  audio?: CloudMediaAttachment | null;
  enableGoogleSearch?: boolean;
  fetchFn?: typeof fetch;
}): Promise<{
  analysis: RawMealAnalysis;
  usage: GeminiUsage;
  estimatedCostUsd: number;
  usedGoogleSearch: boolean;
}> {
  const fetchFn = params.fetchFn ?? fetch;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${params.model}:generateContent`;

  const parts: Array<Record<string, unknown>> = [{ text: params.prompt }];
  for (const photo of params.photos ?? []) {
    parts.push({
      inlineData: {
        mimeType: photo.mimeType,
        data: photo.dataBase64,
      },
    });
  }
  if (params.audio) {
    parts.push({
      inlineData: {
        mimeType: params.audio.mimeType,
        data: params.audio.dataBase64,
      },
    });
  }

  const makePayload = (includeSearch: boolean, temperature: number) => {
    const body: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: CLOUD_SYSTEM_PROMPT }] },
      contents: [{ role: "user", parts }],
      generationConfig: {
        temperature,
        responseMimeType: "application/json",
        responseJsonSchema: GEMINI_MEAL_JSON_SCHEMA,
        thinkingConfig: buildThinkingConfig(params.model, params.thinkingLevel),
      },
    };
    if (includeSearch) {
      body.tools = [{ googleSearch: {} }];
    }
    return body;
  };

  let includeSearch = Boolean(params.enableGoogleSearch);
  let lastError: unknown;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const temperature = attempt === 0 ? 0.1 : 0;
    const resp = await fetchFn(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": params.apiKey,
      },
      body: JSON.stringify(makePayload(includeSearch, temperature)),
    });

    if (resp.status === 400 && includeSearch) {
      includeSearch = false;
      attempt -= 1;
      continue;
    }

    if (!resp.ok) {
      const errText = await resp.text().catch(() => "");
      throw new Error(`Gemini API HTTP ${resp.status}: ${errText.slice(0, 300)}`);
    }

    const body = (await resp.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        thoughtsTokenCount?: number;
        cachedContentTokenCount?: number;
      };
    };

    const meta = body.usageMetadata ?? {};
    const usage: GeminiUsage = {
      promptTokens: Math.max(0, Number(meta.promptTokenCount ?? 0)),
      cachedPromptTokens: Math.max(0, Number(meta.cachedContentTokenCount ?? 0)),
      outputTokens: Math.max(0, Number(meta.candidatesTokenCount ?? 0)),
      thoughtTokens: Math.max(0, Number(meta.thoughtsTokenCount ?? 0)),
    };
    const estimatedCostUsd = estimateGeminiCostUsd(params.model, usage);

    const responseParts = body.candidates?.[0]?.content?.parts ?? [];
    const textPart = [...responseParts]
      .reverse()
      .find((p) => typeof p.text === "string" && !p.thought)?.text;
    const cleaned = stripJsonFences(textPart ?? "");

    try {
      const parsed = JSON.parse(cleaned) as RawMealAnalysis;
      if (!Array.isArray(parsed.items)) {
        throw new Error("Missing items array");
      }
      if (parsed.items.length === 0 && !(parsed.extracted_water_ml && parsed.extracted_water_ml > 0)) {
        throw new Error("Response must include at least one food item or extracted_water_ml");
      }
      return {
        analysis: parsed,
        usage,
        estimatedCostUsd,
        usedGoogleSearch: includeSearch,
      };
    } catch (err) {
      lastError = err;
    }
  }

  throw new Error(`Gemini structured output parse failed after retry: ${String(lastError)}`);
}

export async function analyzeEntryInCloud(
  entryData: Record<string, unknown>,
  deps: {
    apiKey: string;
    config: Pick<
      AiBackendConfig,
      "geminiModel" | "geminiThinkingLevel" | "enableGoogleSearchGrounding"
    >;
    customFoods: readonly CustomFood[];
    photos?: CloudMediaAttachment[];
    audio?: CloudMediaAttachment | null;
    fetchFn?: typeof fetch;
  },
): Promise<CloudAnalysisResult> {
  const startedAt = Date.now();
  const rawInput = (entryData.rawInput ?? {}) as Record<string, unknown>;
  const rawText = String(rawInput.text ?? "");
  const restaurant = typeof rawInput.restaurant === "string" && rawInput.restaurant.trim()
    ? rawInput.restaurant.trim()
    : undefined;
  const rawDishes = Array.isArray(rawInput.dishes)
    ? rawInput.dishes.map((d) => String(d).trim()).filter(Boolean)
    : [];
  const audioTranscriptInput =
    typeof rawInput.audioTranscript === "string" && rawInput.audioTranscript.trim()
      ? rawInput.audioTranscript.trim()
      : undefined;
  const rawBarcodes = Array.isArray(rawInput.barcodes) ? rawInput.barcodes : [];
  const clarifications = Array.isArray(entryData.clarifications) ? entryData.clarifications : [];
  const answeredClarifications = clarifications.filter(
    (c): c is { question?: string; answer?: string } =>
      Boolean(c && typeof c === "object" && (c as { answer?: unknown }).answer),
  );

  const cleanedText = stripReceiptPii(rawText);
  const bcMap = new Map<string, number>();
  for (const bc of rawBarcodes) {
    if (!bc) continue;
    const code = String(typeof bc === "object" ? (bc as { code?: unknown }).code ?? "" : bc).trim();
    if (!code) continue;
    const rawServ = typeof bc === "object" ? (bc as { servings?: unknown }).servings : 1;
    const serv = typeof rawServ === "number" && rawServ > 0 ? rawServ : 1;
    bcMap.set(code, (bcMap.get(code) ?? 0) + serv);
  }
  const scannedBarcodes = [...bcMap.entries()].map(([code, servings]) => ({ code, servings }));
  const barcodeCodes = scannedBarcodes.map((b) => b.code);

  const groundedCandidates: GroundedCandidate[] = [];
  const seenRefs = new Set<string>();
  const addCandidate = (cand: GroundedCandidate) => {
    const key = `${cand.source}:${cand.sourceRef}`;
    if (seenRefs.has(key)) return;
    seenRefs.add(key);
    groundedCandidates.push(cand);
  };

  for (const q of [cleanedText, ...rawDishes]) {
    for (const hit of matchCustomFoods(q, barcodeCodes, deps.customFoods, restaurant, 4)) {
      addCandidate(hit);
    }
  }
  if (groundedCandidates.length === 0 && barcodeCodes.length > 0) {
    for (const hit of matchCustomFoods("", barcodeCodes, deps.customFoods, restaurant, 4)) {
      addCandidate(hit);
    }
  }

  for (const code of barcodeCodes) {
    const hit = await lookupBarcodeOpenFoodFacts(code, deps.fetchFn);
    if (hit) addCandidate(hit);
  }

  const hasExactBarcodeOrCustom =
    barcodeCodes.length > 0 || groundedCandidates.some((c) => c.source === "custom");
  const enableSearch = Boolean(
    deps.config.enableGoogleSearchGrounding && restaurant && !hasExactBarcodeOrCustom,
  );

  const prompt = buildCloudGeminiPrompt({
    description: cleanedText,
    restaurant,
    explicitDishes: rawDishes.length >= 2 ? rawDishes : undefined,
    audioTranscript: audioTranscriptInput,
    clarificationAnswers: answeredClarifications,
    groundedCandidates,
    scannedBarcodes,
    photoCount: deps.photos?.length ?? 0,
    hasAudioAttachment: Boolean(deps.audio),
  });

  const effectiveLevel = normalizeGeminiThinkingLevel(
    deps.config.geminiModel,
    deps.config.geminiThinkingLevel,
  );

  const { analysis: rawAnalysis, usage, estimatedCostUsd, usedGoogleSearch } =
    await callGeminiGenerateContent({
      apiKey: deps.apiKey,
      model: deps.config.geminiModel,
      thinkingLevel: effectiveLevel,
      prompt,
      photos: deps.photos,
      audio: deps.audio,
      enableGoogleSearch: enableSearch,
      fetchFn: deps.fetchFn,
    });

  const analysis = postprocessCloudAnalysis(rawAnalysis, {
    groundedCandidates,
    scannedBarcodes,
  });

  const hasPriorClarifications = answeredClarifications.length > 0;
  const askClarification =
    analysis.needs_clarification &&
    Array.isArray(analysis.clarifications) &&
    analysis.clarifications.length > 0 &&
    !hasPriorClarifications;
  const status = askClarification ? "needs_clarification" : "completed";

  const itemsPayload = analysis.items.map((item) => ({
    id: randomUUID(),
    name: item.name,
    ...(item.restaurant ?? restaurant ? { restaurant: item.restaurant ?? restaurant } : {}),
    portionDescription: item.portion_description,
    source: item.source,
    ...(item.source_ref ? { sourceRef: item.source_ref } : {}),
    confidence: Math.round(item.confidence * 100) / 100,
    nutrients: item.nutrients,
  }));
  const totals = sumItemNutrients(analysis.items);

  const updatePayload: Record<string, unknown> = {
    status,
    forceProcess: false,
    processedAtUtc: nowUtcIso(),
    items: itemsPayload,
    totals,
  };
  if (analysis.notes) {
    updatePayload.notes = analysis.notes;
  }
  const extractedWaterMl =
    typeof analysis.extracted_water_ml === "number" && analysis.extracted_water_ml > 0
      ? round1(analysis.extracted_water_ml)
      : null;
  if (extractedWaterMl !== null) {
    updatePayload.extractedWaterMl = extractedWaterMl;
  }
  if (askClarification) {
    updatePayload.clarifications = analysis.clarifications.map((q) => ({
      id: randomUUID(),
      question: q.question,
      options: q.options,
    }));
  } else if (!hasPriorClarifications) {
    updatePayload.clarifications = [];
  }

  const audioTranscript =
    typeof analysis.audio_transcript === "string" && analysis.audio_transcript.trim()
      ? analysis.audio_transcript.trim()
      : null;

  const auditPayload: Record<string, unknown> = {
    provider: "cloud_gemini",
    model: deps.config.geminiModel,
    thinkingLevel: effectiveLevel,
    usedGoogleSearch,
    photoCount: deps.photos?.length ?? 0,
    barcodeCount: barcodeCodes.length,
    groundedSources: groundedCandidates.map((c) => ({
      source: c.source,
      ref: c.sourceRef,
      name: c.name,
    })),
    usage,
    estimatedCostUsd,
    durationMs: Date.now() - startedAt,
    status,
    items: itemsPayload,
    totals,
    extractedWaterMl,
  };

  return {
    updatePayload,
    extractedWaterMl,
    audioTranscript,
    auditPayload,
    usage,
    estimatedCostUsd,
  };
}
