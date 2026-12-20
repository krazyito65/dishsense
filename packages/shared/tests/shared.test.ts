import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  AccountDirectoryEntrySchema,
  aggregateByLocalDay,
  buildDoctorReportModel,
  CLINICAL_REPORT_DISCLAIMER_TEXT,
  comparePeriods,
  computeNetCarbs,
  CURRENT_DISCLAIMER_VERSION,
  DISCLAIMER_SECTIONS,
  emptyNutrientProfile,
  EnrollmentConfigSchema,
  escapeCsvCell,
  evaluateGoalProgress,
  exportDailySummaryCsv,
  exportItemizedLogsCsv,
  flOzToMl,
  FoodEntrySchema,
  generateShareToken,
  getLocalDayKey,
  GOAL_PRESETS,
  hasAcceptedCurrentDisclaimer,
  hashShareToken,
  isUtcIso,
  mlToFlOz,
  PreApprovedInviteSchema,
  saltGramsToSodiumMg,
  SHARE_TOKEN_HASH_REGEX,
  shiftDayKey,
  sodiumMgToSaltGrams,
  stripUndefined,
  UtcIsoSchema,
  type FoodEntry,
  type WaterLog,
} from "../src/index.js";

function makeEntry(overrides: Partial<FoodEntry> = {}): FoodEntry {
  return {
    id: "e1",
    loggedAtUtc: "2026-12-20T03:30:00.000Z", // 2026-12-19 21:30 America/Chicago!
    createdAtUtc: "2026-12-20T03:30:00.000Z",
    mealSlot: "dinner",
    status: "completed",
    forceProcess: false,
    rawInput: { text: "Orange chicken", barcodes: [], photoPaths: [] },
    clarifications: [],
    items: [
      {
        id: "i1",
        name: "Orange Chicken",
        restaurant: "Sample Grill",
        portionDescription: "1 entree",
        source: "usda",
        confidence: 0.88,
        nutrients: {
          ...emptyNutrientProfile(),
          calories: 490,
          protein_g: 25,
          carbs_g: 51,
          fat_g: 21,
          sodium_mg: 820,
          fiber_g: 2,
          sugar_g: 19,
          net_carbs_g: 49,
        },
      },
    ],
    totals: {
      ...emptyNutrientProfile(),
      calories: 490,
      protein_g: 25,
      carbs_g: 51,
      fat_g: 21,
      sodium_mg: 820,
      fiber_g: 2,
      sugar_g: 19,
      net_carbs_g: 49,
    },
    userEdited: false,
    ...overrides,
  };
}

describe("UTC & Local Timezone Invariants", () => {
  it("accepts valid UTC ISO strings ending in Z and rejects offsets", () => {
    expect(isUtcIso("2026-12-20T03:30:00Z")).toBe(true);
    expect(isUtcIso("2026-12-20T03:30:00.123Z")).toBe(true);
    expect(isUtcIso("2026-12-19T21:30:00-06:00")).toBe(false);
    expect(isUtcIso("2026-12-19 21:30:00")).toBe(false);
    expect(() => UtcIsoSchema.parse("2026-12-19T21:30:00-06:00")).toThrow();
  });

  it("buckets UTC midnight crossovers into the viewer's local calendar day", () => {
    expect(getLocalDayKey("2026-12-20T03:30:00.000Z", "America/Chicago")).toBe("2026-12-19");
    expect(getLocalDayKey("2026-12-20T03:30:00.000Z", "UTC")).toBe("2026-12-20");
    // DST spring-forward boundary in America/Chicago (2026-03-08 02:00 CST -> 03:00 CDT)
    expect(getLocalDayKey("2026-03-08T07:30:00.000Z", "America/Chicago")).toBe("2026-03-08");
    expect(shiftDayKey("2026-03-08", 1)).toBe("2026-03-09");
  });
});

describe("Units & Nutrition Helpers", () => {
  it("converts water and sodium/salt accurately", () => {
    expect(flOzToMl(16)).toBeCloseTo(473.2, 1);
    expect(mlToFlOz(1892.7)).toBeCloseTo(64.0, 1);
    expect(sodiumMgToSaltGrams(2000)).toBeCloseTo(5.08, 2);
    expect(saltGramsToSodiumMg(5)).toBe(1967);
    expect(computeNetCarbs(35, 7)).toBe(28);
    expect(computeNetCarbs(4, 10)).toBe(0);
  });
});

describe("Post-Quantum Share Token Crypto (SHA3-256)", () => {
  it("generates 256-bit tokens and matches Node.js built-in NIST SHA3-256", () => {
    const { token, tokenHash } = generateShareToken();
    expect(token.length).toBe(43);
    expect(SHARE_TOKEN_HASH_REGEX.test(tokenHash)).toBe(true);
    const nodeDigest = createHash("sha3-256").update(token, "utf8").digest("hex");
    expect(tokenHash).toBe(nodeDigest);
    expect(hashShareToken(token)).toBe(nodeDigest);
    expect(() => hashShareToken("too-short")).toThrow();
  });
});

describe("Goal Evaluation, Aggregation, Period Comparison & CSV", () => {
  it("evaluates min_goal vs max_limit correctly", () => {
    expect(evaluateGoalProgress("protein_g", 110, { mode: "min_goal", target: 100 }).status).toBe("met");
    expect(evaluateGoalProgress("protein_g", 70, { mode: "min_goal", target: 100 }).status).toBe("under_goal");
    expect(evaluateGoalProgress("sodium_mg", 1500, { mode: "max_limit", target: 2000 }).status).toBe("within_limit");
    expect(evaluateGoalProgress("sodium_mg", 1800, { mode: "max_limit", target: 2000 }).status).toBe("near_limit");
    expect(evaluateGoalProgress("sodium_mg", 2300, { mode: "max_limit", target: 2000 }).status).toBe("over_limit");
  });

  it("validates FoodEntrySchema, aggregates local days, compares periods, and builds safe CSV", () => {
    const entryA = FoodEntrySchema.parse(makeEntry());
    const entryB = FoodEntrySchema.parse(
      makeEntry({
        id: "e2",
        loggedAtUtc: "2026-12-12T18:00:00.000Z",
        createdAtUtc: "2026-12-12T18:00:00.000Z",
        totals: { ...emptyNutrientProfile(), calories: 600, protein_g: 110, carbs_g: 40, sodium_mg: 1600 },
      }),
    );
    const water: WaterLog[] = [
      { id: "w1", loggedAtUtc: "2026-12-20T01:00:00.000Z", amountMl: 500, source: "quick_add" },
    ];

    const periodA = aggregateByLocalDay([entryA], water, "America/Chicago", "2026-12-19", "2026-12-19");
    expect(periodA).toHaveLength(1);
    expect(periodA[0]?.dayKey).toBe("2026-12-19");
    expect(periodA[0]?.totals.water_ml).toBe(500);

    const periodB = aggregateByLocalDay([entryB], [], "America/Chicago", "2026-12-12", "2026-12-12");
    const preset = GOAL_PRESETS[0]!;
    const cmp = comparePeriods(periodA, periodB, preset.goals);
    expect(cmp.metrics.protein_g.deltaAbsolute).toBe(-85);
    expect(cmp.metrics.sodium_mg.periodACompliancePct).toBe(100);

    const report = buildDoctorReportModel({
      generatedAtUtc: "2026-12-20T12:00:00.000Z",
      timeZone: "America/Chicago",
      periodALabel: "Current",
      periodBLabel: "Prior",
      periodADays: periodA,
      periodBDays: periodB,
      pinnedMetrics: preset.pinnedMetrics,
      goals: preset.goals,
      unitPrefs: { waterUnit: "fl_oz", sodiumDisplay: "salt_g" },
    });
    expect(report.comparison.periodADayCount).toBe(1);

    // Formula-injection neutralization
    expect(escapeCsvCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(escapeCsvCell('Orange "Chicken", Panda')).toBe('"Orange ""Chicken"", Panda"');

    const dailyCsv = exportDailySummaryCsv(periodA, { waterUnit: "fl_oz", sodiumDisplay: "salt_g" });
    expect(dailyCsv).toContain("Salt (g)");
    expect(dailyCsv).toContain("Water (fl oz)");
    expect(dailyCsv).toContain("2026-12-19");

    const itemCsv = exportItemizedLogsCsv([entryA], water, "America/Chicago", {
      waterUnit: "ml",
      sodiumDisplay: "sodium_mg",
    });
    expect(itemCsv).toContain("Orange Chicken (Sample Grill)");
    expect(itemCsv).toContain("2026-12-20T03:30:00.000Z");
  });
});

describe("Governance, Enrollment & Account Directory Schemas", () => {
  it("defaults enrollment config to invite_only and enforces UTC timestamps", () => {
    const cfg = EnrollmentConfigSchema.parse({
      updatedAtUtc: "2026-12-19T22:00:00.000Z",
    });
    expect(cfg.enrollmentMode).toBe("invite_only");
    expect(() =>
      EnrollmentConfigSchema.parse({
        enrollmentMode: "open",
        updatedAtUtc: "2026-12-19T16:00:00-06:00",
      }),
    ).toThrow();

    const dir = AccountDirectoryEntrySchema.parse({
      uid: "u1",
      email: "user@example.invalid",
      role: "admin",
      accountStatus: "approved",
      createdAtUtc: "2026-12-19T22:00:00.000Z",
      updatedAtUtc: "2026-12-19T22:00:00.000Z",
    });
    expect(dir.providers).toEqual(["google.com"]);

    const invite = PreApprovedInviteSchema.parse({
      id: "inv-1",
      emailNormalized: "guest@example.invalid",
      createdByUid: "u1",
      createdAtUtc: "2026-12-19T22:00:00.000Z",
    });
    expect(invite.assignRole).toBe("member");
  });
});

describe("Medical, Non-HIPAA & Security Disclaimer Metadata", () => {
  it("exposes required disclaimer sections, report text, and version-gated acceptance helper", () => {
    expect(DISCLAIMER_SECTIONS.map((s) => s.id)).toEqual([
      "not_medical",
      "ai_accuracy",
      "not_hipaa",
      "no_security_guarantee",
    ]);
    expect(CLINICAL_REPORT_DISCLAIMER_TEXT.toLowerCase()).toContain("hipaa");
    expect(CLINICAL_REPORT_DISCLAIMER_TEXT.toLowerCase()).toContain("medical");
    expect(CLINICAL_REPORT_DISCLAIMER_TEXT.toLowerCase()).toContain("security");

    expect(hasAcceptedCurrentDisclaimer(null)).toBe(false);
    expect(
      hasAcceptedCurrentDisclaimer({
        disclaimerAcceptedVersion: "old-version",
        disclaimerAcceptedAtUtc: "2026-01-01T00:00:00.000Z",
      }),
    ).toBe(false);
    expect(
      hasAcceptedCurrentDisclaimer({
        disclaimerAcceptedVersion: CURRENT_DISCLAIMER_VERSION,
        disclaimerAcceptedAtUtc: "2026-12-19T23:00:00.000Z",
      }),
    ).toBe(true);
  });

  it("strips nested undefined fields while preserving null, false, 0, empty string, and Date", () => {
    const dt = new Date("2026-12-20T00:00:00.000Z");
    const cleaned = stripUndefined({
      rawInput: {
        text: "Orange chicken",
        restaurant: undefined,
        audioPath: undefined,
        barcodes: [{ code: "123", servings: 1, format: undefined }],
      },
      expiresAtUtc: undefined,
      note: "",
      count: 0,
      forceProcess: false,
      deletedAt: null,
      at: dt,
      items: [{ name: "Soup", restaurant: undefined }, undefined],
    });

    expect(cleaned).toEqual({
      rawInput: {
        text: "Orange chicken",
        barcodes: [{ code: "123", servings: 1 }],
      },
      note: "",
      count: 0,
      forceProcess: false,
      deletedAt: null,
      at: dt,
      items: [{ name: "Soup" }],
    });
    expect("restaurant" in cleaned.rawInput).toBe(false);
    expect("audioPath" in cleaned.rawInput).toBe(false);
    expect("expiresAtUtc" in cleaned).toBe(false);
  });
});
