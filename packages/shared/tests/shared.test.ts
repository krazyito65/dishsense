import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  AccountDirectoryEntrySchema,
  AiBackendConfigSchema,
  aggregateByLocalDay,
  DEFAULT_AI_BACKEND_CONFIG,
  estimateGeminiCostUsd,
  GEMINI_MODEL_PRICING_PER_1M,
  normalizeGeminiThinkingLevel,
  ALL_FOOD_METRIC_KEYS,
  AUDIT_LOG_RETENTION_DAYS,
  AuditLogEventSchema,
  buildCalendarMonthGrid,
  buildDecadeYearGrid,
  buildDoctorReportModel,
  buildCompletedCustomFoodEntry,
  buildCompletedPastFoodEntry,
  derivePastFoods,
  normalizePastFoodKey,
  CLINICAL_REPORT_DISCLAIMER_TEXT,
  collectDaysWithData,
  collectMonthsWithData,
  collectYearsWithData,
  comparePeriods,
  computeAuditTimestamps,
  computeMacroCalorieSplit,
  computeMealSlotNutrients,
  computeMetricRangeStats,
  computeNetCarbs,
  computePeriodInsights,
  countCalendarDaysInclusive,
  CURRENT_DISCLAIMER_VERSION,
  CustomFoodSchema,
  diffMealEditForAudit,
  DISCLAIMER_SECTIONS,
  emptyNutrientProfile,
  EnrollmentConfigSchema,
  escapeCsvCell,
  evaluateGoalProgress,
  exportDailySummaryCsv,
  exportItemizedLogsCsv,
  feetInchesToCm,
  flOzToMl,
  FoodEntrySchema,
  formatMealHeadline,
  formatMonthHeading,
  formatShortMonth,
  generateShareToken,
  getLocalDayKey,
  getLocalHour,
  getMonthKey,
  resolveLoggedAtUtcForDay,
  scaleNutrientProfile,
  GOAL_PRESETS,
  GoalHistoryEntrySchema,
  hasAcceptedCurrentDisclaimer,
  hashShareToken,
  isUtcIso,
  isWeekendDayKey,
  lbToKg,
  makeMonthKey,
  mlToFlOz,
  normalizeMealDishes,
  PreApprovedInviteSchema,
  rankFoodsByMetric,
  RawMealInputSchema,
  shiftMonthKey,
  resolveGoalsForDay,
  saltGramsToSodiumMg,
  SHARE_TOKEN_HASH_REGEX,
  shiftDayKey,
  sodiumMgToSaltGrams,
  stripUndefined,
  suggestTargetsMifflinStJeor,
  upsertGoalHistory,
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

describe("Custom Foods, Goal History, Target Calculator & Period Insights", () => {
  it("validates CustomFoodSchema, custom item source, and GoalHistoryEntrySchema", () => {
    const custom = CustomFoodSchema.parse({
      id: "cf-1",
      name: "My Protein Shake",
      brand: "House Brand",
      servingDescription: "1 bottle",
      servingGrams: 325,
      barcode: "001234567890",
      nutrients: { ...emptyNutrientProfile(), calories: 160, protein_g: 30, sodium_mg: 240 },
      note: "Exact label from bottle",
      createdAtUtc: "2026-12-20T00:00:00.000Z",
      updatedAtUtc: "2026-12-20T00:00:00.000Z",
    });
    expect(custom.servingGrams).toBe(325);

    const entry = FoodEntrySchema.parse(
      makeEntry({
        items: [
          {
            id: "i-custom",
            name: "My Protein Shake",
            portionDescription: "1 bottle",
            source: "custom",
            sourceRef: "cf-1",
            confidence: 1,
            nutrients: custom.nutrients,
          },
        ],
      }),
    );
    expect(entry.items[0]?.source).toBe("custom");

    const hist = GoalHistoryEntrySchema.parse({
      effectiveFromDay: "2026-12-15",
      goals: { protein_g: { mode: "min_goal", target: 120 } },
      updatedAtUtc: "2026-12-15T12:00:00.000Z",
    });
    expect(hist.effectiveFromDay).toBe("2026-12-15");
  });

  it("handles local hour, weekend detection, and inclusive calendar day counts", () => {
    // 2026-12-20T03:30:00Z = 2026-12-19 21:30 America/Chicago (Saturday)
    expect(getLocalHour("2026-12-20T03:30:00.000Z", "America/Chicago")).toBe(21);
    expect(getLocalHour("2026-12-20T06:00:00.000Z", "America/Chicago")).toBe(0);
    expect(isWeekendDayKey("2026-12-19")).toBe(true); // Saturday
    expect(isWeekendDayKey("2026-12-20")).toBe(true); // Sunday
    expect(isWeekendDayKey("2026-12-21")).toBe(false); // Monday
    expect(countCalendarDaysInclusive("2026-12-15", "2026-12-21")).toBe(7);
    expect(countCalendarDaysInclusive("2026-12-21", "2026-12-15")).toBe(0);
  });

  it("resolves effective-dated goals and seeds baseline history when goals change", () => {
    const oldGoals = { protein_g: { mode: "min_goal" as const, target: 80 } };
    const newGoals = { protein_g: { mode: "min_goal" as const, target: 120 } };

    const history = upsertGoalHistory({
      existingHistory: [],
      previousGoals: oldGoals,
      profileCreatedDay: "2026-12-01",
      effectiveFromDay: "2026-12-15",
      nextGoals: newGoals,
      nowUtc: "2026-12-15T12:00:00.000Z",
    });
    expect(history).toHaveLength(2);
    expect(history[0]?.effectiveFromDay).toBe("2026-12-01");
    expect(resolveGoalsForDay("2026-12-10", newGoals, history).protein_g?.target).toBe(80);
    expect(resolveGoalsForDay("2026-12-15", newGoals, history).protein_g?.target).toBe(120);
    expect(resolveGoalsForDay("2026-12-20", newGoals, history).protein_g?.target).toBe(120);
  });

  it("computes ephemeral Mifflin-St Jeor target suggestions with clinical floor caution", () => {
    expect(lbToKg(180)).toBeCloseTo(81.65, 2);
    expect(feetInchesToCm(5, 10)).toBeCloseTo(177.8, 1);

    const standard = suggestTargetsMifflinStJeor({
      sex: "male",
      ageYears: 35,
      heightCm: 178,
      weightKg: 82,
      activity: "moderate",
      goalRateLbPerWeek: -1,
    });
    expect(standard.belowClinicalFloor).toBe(false);
    expect(standard.calories).toBeGreaterThan(2000);
    expect(standard.protein_g).toBe(131);
    expect(standard.fiber_g).toBe(30);
    expect(standard.sodium_mg).toBe(2300);

    const low = suggestTargetsMifflinStJeor({
      sex: "female",
      ageYears: 40,
      heightCm: 160,
      weightKg: 55,
      activity: "sedentary",
      goalRateLbPerWeek: -2,
    });
    expect(low.belowClinicalFloor).toBe(true);
    expect(low.clinicalFloorKcal).toBe(1200);
    expect(low.cautionMessage).toContain("physician");
  });

  it("excludes water-only days from nutrient averages/adherence and builds period insights", () => {
    const friLunch = makeEntry({
      id: "e-fri",
      loggedAtUtc: "2026-12-18T18:00:00.000Z", // Fri 12:00 CST
      createdAtUtc: "2026-12-18T18:00:00.000Z",
      mealSlot: "lunch",
      items: [
        {
          id: "i-1",
          name: "Chicken Bowl",
          portionDescription: "1 bowl",
          source: "usda",
          confidence: 0.9,
          nutrients: { ...emptyNutrientProfile(), calories: 600, protein_g: 50 },
        },
      ],
      totals: { ...emptyNutrientProfile(), calories: 600, protein_g: 50 },
    });
    const satLate = makeEntry({
      id: "e-sat",
      loggedAtUtc: "2026-12-20T03:30:00.000Z", // Sat 21:30 CST (late-night!)
      createdAtUtc: "2026-12-20T03:30:00.000Z",
      mealSlot: "dinner",
      items: [
        {
          id: "i-2",
          name: "chicken bowl",
          portionDescription: "1 bowl",
          source: "ollama_estimate",
          confidence: 0.4,
          nutrients: { ...emptyNutrientProfile(), calories: 400, protein_g: 25 },
        },
      ],
      totals: { ...emptyNutrientProfile(), calories: 400, protein_g: 25 },
    });
    const sunWaterOnly: WaterLog = {
      id: "w-sun",
      loggedAtUtc: "2026-12-20T18:00:00.000Z", // Sun 12:00 CST (water only, no meals!)
      amountMl: 1000,
      source: "quick_add",
    };

    const days = aggregateByLocalDay(
      [friLunch, satLate],
      [sunWaterOnly],
      "America/Chicago",
      "2026-12-15",
      "2026-12-21",
    );
    expect(days).toHaveLength(3);

    const history = [
      {
        effectiveFromDay: "2026-12-15",
        goals: { protein_g: { mode: "min_goal" as const, target: 40 } },
        updatedAtUtc: "2026-12-15T00:00:00.000Z",
      },
      {
        effectiveFromDay: "2026-12-19",
        goals: { protein_g: { mode: "min_goal" as const, target: 40 } },
        updatedAtUtc: "2026-12-19T00:00:00.000Z",
      },
    ];
    const cmp = comparePeriods(
      days,
      [],
      { protein_g: { mode: "min_goal", target: 100 }, water_ml: { mode: "min_goal", target: 800 } },
      history,
    );
    // Nutrient average ignores Sun water-only day: (50 + 25) / 2 = 37.5
    expect(cmp.metrics.protein_g.periodAAvg).toBe(37.5);
    expect(cmp.metrics.protein_g.periodACompliantDays).toBe(1);
    expect(cmp.metrics.protein_g.periodAEligibleDays).toBe(2);
    expect(cmp.metrics.protein_g.periodACompliancePct).toBe(50);

    const insights = computePeriodInsights({
      entries: [friLunch, satLate],
      periodADays: days,
      timeZone: "America/Chicago",
      fromDay: "2026-12-15",
      toDay: "2026-12-21",
    });
    expect(insights.totalCalendarDays).toBe(7);
    expect(insights.foodLoggedDays).toBe(2);
    expect(insights.weekdayVsWeekend.weekdayCount).toBe(1);
    expect(insights.weekdayVsWeekend.weekendCount).toBe(1);
    expect(insights.weekdayVsWeekend.metrics.calories.weekdayAvg).toBe(600);
    expect(insights.weekdayVsWeekend.metrics.calories.weekendAvg).toBe(400);
    expect(insights.lateNight.entryCount).toBe(1);
    expect(insights.lateNight.calorieSharePct).toBe(40);
    expect(insights.topFoods[0]).toEqual({
      name: "Chicken Bowl",
      count: 2,
      totalCalories: 1000,
      totalProteinG: 75,
      avgCalories: 500,
    });
    expect(insights.confidenceSummary.high.count).toBe(1);
    expect(insights.confidenceSummary.low.count).toBe(1);
    expect(insights.confidenceSummary.lowConfidenceWarning).toBe(true);
    expect(insights.confidenceSummary.lowCoverageWarning).toBe(true);
  });

  it("formats concise meal headlines for normal text, pasted receipts, photos, and water", () => {
    const item = (name: string) => ({
      id: name,
      name,
      portionDescription: "1 serving",
      source: "ollama_estimate" as const,
      confidence: 0.85,
      nutrients: emptyNutrientProfile(),
    });

    // Short text stays verbatim
    expect(
      formatMealHeadline({
        status: "completed",
        rawInput: { text: "Orange chicken", barcodes: [], photoPaths: [] },
        items: [item("Orange Chicken")],
      }),
    ).toBe("Orange chicken");

    // Completed pasted receipt summarizes parsed items
    expect(
      formatMealHeadline({
        status: "completed",
        rawInput: {
          text: "Taqueria Sol\n100 Main St\n2X Bistec\n3X Al Pastor\nTotal $20.00",
          barcodes: [],
          photoPaths: [],
        },
        items: [item("Bistec Tacos"), item("Al Pastor Tacos"), item("Lime Agua Fresca")],
      }),
    ).toBe("Bistec Tacos, Al Pastor Tacos, Lime Agua Fresca");

    // >3 items appends "+N more"
    expect(
      formatMealHeadline({
        status: "completed",
        rawInput: { text: "", barcodes: [], photoPaths: ["p.jpg"] },
        items: [item("Eggs"), item("Bacon"), item("Toast"), item("Juice")],
      }),
    ).toBe("Eggs, Bacon, Toast, +1 more");

    // Queued multi-line receipt uses first non-empty line
    expect(
      formatMealHeadline({
        status: "queued",
        rawInput: { text: "\nTaqueria Sol\n2X Bistec", barcodes: [], photoPaths: [] },
        items: [],
      }),
    ).toBe("Taqueria Sol");

    // Water-only & photo-only fallbacks
    expect(
      formatMealHeadline({
        status: "completed",
        rawInput: { text: "", barcodes: [], photoPaths: [] },
        items: [],
        extractedWaterMl: 500,
      }),
    ).toBe("Bottled Water");
    expect(
      formatMealHeadline({
        status: "queued",
        rawInput: { text: "", barcodes: [], photoPaths: ["p.jpg"] },
        items: [],
      }),
    ).toBe("Photo / Barcode Meal");
  });

  it("validates 90-day audit log events and builds compact meal edit diffs", () => {
    expect(AUDIT_LOG_RETENTION_DAYS).toBe(90);
    const ts = computeAuditTimestamps("2026-12-20T00:00:00.000Z");
    expect(ts.createdAtUtc).toBe("2026-12-20T00:00:00.000Z");
    expect(ts.expiresAtUtc).toBe("2027-03-20T00:00:00.000Z");
    expect(ts.expiresAtDate.toISOString()).toBe(ts.expiresAtUtc);

    const tacoHeader = {
      id: "hdr",
      name: "Taco Mex",
      portionDescription: "1 order",
      source: "ollama_estimate" as const,
      confidence: 0.7,
      nutrients: { ...emptyNutrientProfile(), calories: 480, protein_g: 25 },
    };
    const bistec = {
      id: "bis",
      name: "Bistec Tacos",
      portionDescription: "2 tacos",
      source: "ollama_estimate" as const,
      confidence: 0.85,
      nutrients: { ...emptyNutrientProfile(), calories: 360, protein_g: 30 },
    };
    const edit = diffMealEditForAudit(
      {
        mealSlot: "dinner",
        rawInput: { text: "Receipt", barcodes: [], photoPaths: [] },
        items: [tacoHeader, bistec],
        totals: { ...emptyNutrientProfile(), calories: 840, protein_g: 55 },
      },
      {
        mealSlot: "dinner",
        items: [bistec],
        totals: { ...emptyNutrientProfile(), calories: 360, protein_g: 30 },
      },
    );
    expect(edit.summary).toContain("Removed Taco Mex");
    expect(edit.summary).toContain("840 -> 360 kcal");
    expect((edit.diff.removedItems as Array<{ name: string }>)[0]?.name).toBe("Taco Mex");

    const parsed = AuditLogEventSchema.parse({
      id: "evt-1",
      entryId: "e-1",
      eventType: "user_edited",
      actor: "user_web",
      createdAtUtc: ts.createdAtUtc,
      expiresAtUtc: ts.expiresAtUtc,
      summary: edit.summary,
      payload: edit.diff,
    });
    expect(parsed.actor).toBe("user_web");
  });

  it("computes range stats, nutrient rankings, meal-slot nutrients, macro split, and full itemized CSV", () => {
    expect(ALL_FOOD_METRIC_KEYS).toHaveLength(10);

    const day1 = makeEntry({
      id: "r1",
      loggedAtUtc: "2026-12-18T14:00:00.000Z", // Fri 08:00 CST (breakfast)
      createdAtUtc: "2026-12-18T14:00:00.000Z",
      mealSlot: "breakfast",
      userEdited: true,
      items: [
        {
          id: "ri1",
          name: "Sweet Soda",
          portionDescription: "1 can",
          source: "openfoodfacts",
          confidence: 0.96,
          nutrients: {
            calories: 140,
            protein_g: 0,
            carbs_g: 39,
            fat_g: 0,
            sodium_mg: 45,
            fiber_g: 0,
            sugar_g: 39,
            net_carbs_g: 39,
            saturated_fat_g: 0,
            cholesterol_mg: 0,
          },
        },
        {
          id: "ri2",
          name: "Egg White Wrap",
          portionDescription: "1 wrap",
          source: "usda",
          confidence: 0.85,
          nutrients: {
            calories: 280,
            protein_g: 26,
            carbs_g: 24,
            fat_g: 9,
            sodium_mg: 620,
            fiber_g: 4,
            sugar_g: 2,
            net_carbs_g: 20,
            saturated_fat_g: 2.5,
            cholesterol_mg: 15,
          },
        },
      ],
      totals: {
        calories: 420,
        protein_g: 26,
        carbs_g: 63,
        fat_g: 9,
        sodium_mg: 665,
        fiber_g: 4,
        sugar_g: 41,
        net_carbs_g: 59,
        saturated_fat_g: 2.5,
        cholesterol_mg: 15,
      },
    });
    const day2 = makeEntry({
      id: "r2",
      loggedAtUtc: "2026-12-20T03:00:00.000Z", // Sat 21:00 CST (dinner, late night)
      createdAtUtc: "2026-12-20T03:00:00.000Z",
      mealSlot: "dinner",
      items: [
        {
          id: "ri3",
          name: "Crispy Burger",
          portionDescription: "1 burger",
          source: "ollama_estimate",
          confidence: 0.62,
          nutrients: {
            calories: 780,
            protein_g: 38,
            carbs_g: 46,
            fat_g: 48,
            sodium_mg: 1450,
            fiber_g: 3,
            sugar_g: 8,
            net_carbs_g: 43,
            saturated_fat_g: 18,
            cholesterol_mg: 120,
          },
        },
      ],
      totals: {
        calories: 780,
        protein_g: 38,
        carbs_g: 46,
        fat_g: 48,
        sodium_mg: 1450,
        fiber_g: 3,
        sugar_g: 8,
        net_carbs_g: 43,
        saturated_fat_g: 18,
        cholesterol_mg: 120,
      },
    });
    const day3 = makeEntry({
      id: "r3",
      loggedAtUtc: "2026-12-20T18:00:00.000Z", // Sun 12:00 CST (lunch)
      createdAtUtc: "2026-12-20T18:00:00.000Z",
      mealSlot: "lunch",
      items: [
        {
          id: "ri4",
          name: "Grilled Chicken Salad",
          portionDescription: "1 bowl",
          source: "usda",
          confidence: 0.9,
          nutrients: {
            calories: 500,
            protein_g: 48,
            carbs_g: 18,
            fat_g: 26,
            sodium_mg: 700,
            fiber_g: 6,
            sugar_g: 5,
            net_carbs_g: 12,
            saturated_fat_g: 5,
            cholesterol_mg: 110,
          },
        },
      ],
      totals: {
        calories: 500,
        protein_g: 48,
        carbs_g: 18,
        fat_g: 26,
        sodium_mg: 700,
        fiber_g: 6,
        sugar_g: 5,
        net_carbs_g: 12,
        saturated_fat_g: 5,
        cholesterol_mg: 110,
      },
    });
    const waterOnlyDay: WaterLog = {
      id: "rw1",
      loggedAtUtc: "2026-12-21T18:00:00.000Z", // Mon 12:00 CST (water only)
      amountMl: 1000,
      source: "quick_add",
    };

    const days = aggregateByLocalDay(
      [day1, day2, day3],
      [waterOnlyDay],
      "America/Chicago",
      "2026-12-18",
      "2026-12-21",
    );
    expect(days).toHaveLength(4);

    // Food nutrient stats exclude water-only day (3 eligible days: 420, 780, 500)
    const calStats = computeMetricRangeStats(days, "calories");
    expect(calStats.eligibleDays).toBe(3);
    expect(calStats.total).toBe(1700);
    expect(calStats.avg).toBe(567);
    expect(calStats.median).toBe(500);
    expect(calStats.min).toBe(420);
    expect(calStats.minDayKey).toBe("2026-12-18");
    expect(calStats.max).toBe(780);
    expect(calStats.maxDayKey).toBe("2026-12-19");

    // Water stats include all 4 days (0, 0, 0, 1000) -> median = 0
    const waterStats = computeMetricRangeStats(days, "water_ml");
    expect(waterStats.eligibleDays).toBe(4);
    expect(waterStats.total).toBe(1000);
    expect(waterStats.avg).toBe(250);
    expect(waterStats.median).toBe(0);
    expect(waterStats.maxDayKey).toBe("2026-12-21");

    // Empty days guard
    expect(computeMetricRangeStats([], "protein_g")).toEqual({
      metric: "protein_g",
      eligibleDays: 0,
      total: 0,
      avg: 0,
      median: null,
      min: null,
      max: null,
      minDayKey: null,
      maxDayKey: null,
    });

    // Ranking switches cleanly by metric
    const byCalories = rankFoodsByMetric({
      entries: [day1, day2, day3],
      timeZone: "America/Chicago",
      fromDay: "2026-12-18",
      toDay: "2026-12-21",
      metric: "calories",
    });
    expect(byCalories[0]?.name).toBe("Crispy Burger");

    const bySugar = rankFoodsByMetric({
      entries: [day1, day2, day3],
      timeZone: "America/Chicago",
      fromDay: "2026-12-18",
      toDay: "2026-12-21",
      metric: "sugar_g",
    });
    expect(bySugar[0]?.name).toBe("Sweet Soda");
    expect(bySugar[0]?.totalValue).toBe(39);

    const bySodium = rankFoodsByMetric({
      entries: [day1, day2, day3],
      timeZone: "America/Chicago",
      fromDay: "2026-12-18",
      toDay: "2026-12-21",
      metric: "sodium_mg",
    });
    expect(bySodium[0]?.name).toBe("Crispy Burger");

    const bySatFat = rankFoodsByMetric({
      entries: [day1, day2, day3],
      timeZone: "America/Chicago",
      fromDay: "2026-12-18",
      toDay: "2026-12-21",
      metric: "saturated_fat_g",
    });
    expect(bySatFat[0]?.name).toBe("Crispy Burger");

    const byProtein = rankFoodsByMetric({
      entries: [day1, day2, day3],
      timeZone: "America/Chicago",
      fromDay: "2026-12-18",
      toDay: "2026-12-21",
      metric: "protein_g",
    });
    expect(byProtein[0]?.name).toBe("Grilled Chicken Salad");

    // Meal timing & late-night across all nutrients
    const timing = computeMealSlotNutrients({
      entries: [day1, day2, day3],
      timeZone: "America/Chicago",
      fromDay: "2026-12-18",
      toDay: "2026-12-21",
    });
    expect(timing.slots.find((s) => s.slot === "breakfast")?.totals.sugar_g).toBe(41);
    expect(timing.slots.find((s) => s.slot === "lunch")?.totals.protein_g).toBe(48);
    expect(timing.lateNightEntryCount).toBe(1);
    expect(timing.lateNightTotals.sodium_mg).toBe(1450);

    // Macro calorie split + zero guard
    const split = computeMacroCalorieSplit({ protein_g: 25, carbs_g: 50, fat_g: 11.111 });
    expect(split.proteinCalories).toBe(100);
    expect(split.carbsCalories).toBe(200);
    expect(split.fatCalories).toBe(100);
    expect(split.proteinPct).toBe(25);
    expect(split.carbsPct).toBe(50);
    expect(split.fatPct).toBe(25);
    expect(computeMacroCalorieSplit({ protein_g: 0, carbs_g: 0, fat_g: 0 }).totalMacroCalories).toBe(0);

    // Expanded itemized CSV + optional date filtering
    const csv = exportItemizedLogsCsv(
      [day1, day2, day3],
      [waterOnlyDay],
      "America/Chicago",
      { waterUnit: "ml", sodiumDisplay: "salt_g" },
      { fromDay: "2026-12-18", toDay: "2026-12-19" },
    );
    const lines = csv.split("\r\n");
    expect(lines[0]).toContain("Confidence (%)");
    expect(lines[0]).toContain("Edited");
    expect(lines[0]).toContain("Net Carbs (g)");
    expect(lines[0]).toContain("Fiber (g)");
    expect(lines[0]).toContain("Sugar (g)");
    expect(lines[0]).toContain("Saturated Fat (g)");
    expect(lines[0]).toContain("Cholesterol (mg)");
    expect(lines[0]).toContain("Salt (g)");
    expect(csv).toContain("Sweet Soda");
    expect(csv).toContain("Crispy Burger");
    expect(csv).toContain(",96,yes,");
    expect(csv).not.toContain("Grilled Chicken Salad");
    expect(csv).not.toContain(",water,");
  });
});

describe("Calendar Date Picker Helpers", () => {
  it("computes and shifts month keys and formats month headings", () => {
    expect(getMonthKey("2026-12-24")).toBe("2026-12");
    expect(shiftMonthKey("2026-12", 1)).toBe("2027-01");
    expect(shiftMonthKey("2026-01", -1)).toBe("2025-12");
    const heading = formatMonthHeading("2026-12");
    expect(heading).toContain("December");
    expect(heading).toContain("2026");
  });

  it("builds DST-safe Sunday-through-Saturday calendar grids including leap years", () => {
    const dec2026 = buildCalendarMonthGrid("2026-12");
    expect(dec2026).toHaveLength(35);
    expect(dec2026[0]).toEqual({ dayKey: "2026-11-29", dayOfMonth: 29, inMonth: false });
    expect(dec2026[dec2026.length - 1]).toEqual({
      dayKey: "2027-01-02",
      dayOfMonth: 2,
      inMonth: false,
    });
    expect(dec2026.filter((c) => c.inMonth)).toHaveLength(31);

    const feb2024 = buildCalendarMonthGrid("2024-02");
    expect(feb2024.some((c) => c.dayKey === "2024-02-29" && c.inMonth)).toBe(true);

    const feb2026 = buildCalendarMonthGrid("2026-02");
    expect(feb2026).toHaveLength(28);
    expect(feb2026[0]?.dayKey).toBe("2026-02-01");
    expect(feb2026[27]?.dayKey).toBe("2026-02-28");
  });

  it("collects local day keys for food-only, water-only, and late-night UTC entries", () => {
    const days = collectDaysWithData(
      [
        { loggedAtUtc: "2026-12-25T03:00:00.000Z" }, // 2026-12-24 21:00 CST
        { loggedAtUtc: "not-a-valid-timestamp" },
      ],
      [{ loggedAtUtc: "2026-12-20T18:00:00.000Z" }],
      "America/Chicago",
    );
    expect(Array.from(days).sort()).toEqual(["2026-12-20", "2026-12-24"]);
  });

  it("builds decade year grids, formats short months, and rolls up months/years with data", () => {
    expect(makeMonthKey(2026, 3)).toBe("2026-03");
    expect(makeMonthKey(2026, 12)).toBe("2026-12");
    expect(formatShortMonth(12)).toContain("Dec");

    const decade = buildDecadeYearGrid(2026);
    expect(decade.decadeStart).toBe(2020);
    expect(decade.decadeEnd).toBe(2029);
    expect(decade.years).toHaveLength(12);
    expect(decade.years[0]).toEqual({ year: 2019, inDecade: false });
    expect(decade.years[11]).toEqual({ year: 2030, inDecade: false });
    expect(decade.years.filter((y) => y.inDecade)).toHaveLength(10);

    const days = new Set(["2025-11-05", "2026-12-20", "2026-12-24"]);
    expect(Array.from(collectMonthsWithData(days)).sort()).toEqual(["2025-11", "2026-12"]);
    expect(Array.from(collectYearsWithData(days)).sort()).toEqual([2025, 2026]);
  });
});

describe("Structured Meal Dishes Helper", () => {
  it("normalizes single vs multiple dish inputs and validates backwards-compatible schemas", () => {
    expect(normalizeMealDishes([])).toEqual({ text: "", dishes: undefined });
    expect(normalizeMealDishes(["  ", ""])).toEqual({ text: "", dishes: undefined });
    expect(normalizeMealDishes(["Chicken pita", "  "])).toEqual({
      text: "Chicken pita",
      dishes: undefined,
    });
    expect(
      normalizeMealDishes(["  Yellow curry with chicken and rice ", "Mango sticky rice", " "]),
    ).toEqual({
      text: "Yellow curry with chicken and rice\nMango sticky rice",
      dishes: ["Yellow curry with chicken and rice", "Mango sticky rice"],
    });

    const legacy = RawMealInputSchema.parse({ text: "Orange chicken" });
    expect(legacy.dishes).toBeUndefined();

    const multi = RawMealInputSchema.parse({
      text: "Yellow curry\nMango sticky rice",
      dishes: ["Yellow curry", "Mango sticky rice"],
      restaurant: "Thai in Town",
    });
    expect(multi.dishes).toEqual(["Yellow curry", "Mango sticky rice"]);
    expect(multi.restaurant).toBe("Thai in Town");
  });
});

describe("resolveLoggedAtUtcForDay", () => {
  it("preserves nowUtc on the same local day and anchors other days to local noon UTC", () => {
    const nowUtc = "2026-12-26T21:00:00.000Z";
    expect(resolveLoggedAtUtcForDay("2026-12-26", "America/Chicago", nowUtc)).toBe(nowUtc);

    const prevDay = resolveLoggedAtUtcForDay("2026-12-25", "America/Chicago", nowUtc);
    expect(prevDay).toBe("2026-12-25T18:00:00.000Z");
    expect(prevDay.endsWith("Z")).toBe(true);
    expect(getLocalDayKey(prevDay, "America/Chicago")).toBe("2026-12-25");

    // DST spring-forward day in America/Chicago (CDT UTC-5 at local noon)
    const dstDay = resolveLoggedAtUtcForDay("2026-03-08", "America/Chicago", nowUtc);
    expect(dstDay.endsWith("Z")).toBe(true);
    expect(getLocalDayKey(dstDay, "America/Chicago")).toBe("2026-03-08");
    expect(dstDay).toBe("2026-03-08T17:00:00.000Z");

    // Extreme positive, negative, and half-hour offsets
    const kiritimati = resolveLoggedAtUtcForDay("2026-12-25", "Pacific/Kiritimati", nowUtc);
    expect(kiritimati.endsWith("Z")).toBe(true);
    expect(getLocalDayKey(kiritimati, "Pacific/Kiritimati")).toBe("2026-12-25");

    const honolulu = resolveLoggedAtUtcForDay("2026-12-25", "Pacific/Honolulu", nowUtc);
    expect(honolulu.endsWith("Z")).toBe(true);
    expect(getLocalDayKey(honolulu, "Pacific/Honolulu")).toBe("2026-12-25");

    const kolkata = resolveLoggedAtUtcForDay("2026-12-25", "Asia/Kolkata", nowUtc);
    expect(kolkata.endsWith("Z")).toBe(true);
    expect(getLocalDayKey(kolkata, "Asia/Kolkata")).toBe("2026-12-25");
  });
});

describe("scaleNutrientProfile & buildCompletedCustomFoodEntry", () => {
  it("scales all 10 nutrients cleanly across 0.5x, 1x, and 2x servings", () => {
    const base = {
      calories: 1354,
      protein_g: 61.2,
      carbs_g: 78.3,
      fat_g: 92.4,
      sodium_mg: 1140,
      fiber_g: 13.0,
      sugar_g: 13.0,
      net_carbs_g: 65.3,
      saturated_fat_g: 53.2,
      cholesterol_mg: 317,
    };
    expect(scaleNutrientProfile(base, 0.5)).toMatchObject({
      calories: 677,
      protein_g: 30.6,
      carbs_g: 39.2,
      fiber_g: 6.5,
      net_carbs_g: 32.7,
      sodium_mg: 570,
      cholesterol_mg: 159,
    });
    expect(scaleNutrientProfile(base, 1)).toEqual(base);
    expect(scaleNutrientProfile(base, 2).calories).toBe(2708);

    const entry = FoodEntrySchema.parse(
      buildCompletedCustomFoodEntry({
        id: "e-cf",
        itemId: "i-cf",
        mealSlot: "dinner",
        servings: 2,
        loggedAtUtc: "2026-12-27T18:00:00.000Z",
        nowUtc: "2026-12-28T23:00:00.000Z",
        food: {
          id: "cf-pasta",
          name: "Creamy Protein Pasta",
          brand: "Homemade",
          servingDescription: "1/4 batch",
          nutrients: base,
          createdAtUtc: "2026-12-28T20:00:00.000Z",
          updatedAtUtc: "2026-12-28T20:00:00.000Z",
        },
      }),
    );
    expect(entry.status).toBe("completed");
    expect(entry.forceProcess).toBe(false);
    expect(entry.loggedAtUtc).toBe("2026-12-27T18:00:00.000Z");
    expect(entry.items[0]?.source).toBe("custom");
    expect(entry.items[0]?.sourceRef).toBe("cf-pasta");
    expect(entry.items[0]?.portionDescription).toBe("2 × 1/4 batch");
    expect(entry.totals.calories).toBe(2708);
  });
});

describe("AI Backend Config, Gemini Pricing & Sources", () => {
  it("validates AiBackendConfigSchema, normalizes Neon minimal thinking, and calculates cost", () => {
    const cfg = AiBackendConfigSchema.parse({
      updatedAtUtc: "2026-12-28T20:00:00.000Z",
    });
    expect(cfg.mode).toBe(DEFAULT_AI_BACKEND_CONFIG.mode);
    expect(cfg.geminiModel).toBe("gemini-helium");
    expect(cfg.geminiThinkingLevel).toBe("low");
    expect(cfg.enableGoogleSearchGrounding).toBe(true);

    expect(normalizeGeminiThinkingLevel("gemini-4-neon", "minimal")).toBe("low");
    expect(normalizeGeminiThinkingLevel("gemini-4-neon", "medium")).toBe("medium");
    expect(normalizeGeminiThinkingLevel("gemini-helium", "minimal")).toBe("minimal");
    expect(normalizeGeminiThinkingLevel("gemini-2.5-flash", "minimal")).toBe("minimal");

    expect(GEMINI_MODEL_PRICING_PER_1M["gemini-helium"].input).toBe(1.5);
    expect(GEMINI_MODEL_PRICING_PER_1M["gemini-4-neon"].output).toBe(15);

    // 4000 prompt tokens (1000 cached), 500 output + 300 thought tokens on gemini-helium
    const costHelium = estimateGeminiCostUsd("gemini-helium", {
      promptTokens: 4000,
      cachedPromptTokens: 1000,
      outputTokens: 500,
      thoughtTokens: 300,
    });
    // (3000 * 1.5 + 1000 * 0.075 + 800 * 7.5) / 1e6 = (4500 + 75 + 6000) / 1e6 = 0.010575
    expect(costHelium).toBe(0.010575);

    const costNeon = estimateGeminiCostUsd("gemini-4-neon", {
      promptTokens: 4000,
      outputTokens: 500,
      thoughtTokens: 500,
    });
    // (4000 * 3 + 1000 * 15) / 1e6 = 0.027
    expect(costNeon).toBe(0.027);

    const entry = FoodEntrySchema.parse(
      makeEntry({
        items: [
          {
            id: "i-gem",
            name: "Street Tacos",
            portionDescription: "2 tacos",
            source: "gemini_estimate",
            confidence: 0.85,
            nutrients: emptyNutrientProfile(),
          },
        ],
      }),
    );
    expect(entry.items[0]?.source).toBe("gemini_estimate");

    const audit = AuditLogEventSchema.parse({
      id: "a-gem",
      entryId: "e-gem",
      eventType: "ai_processed",
      actor: "cloud_gemini",
      createdAtUtc: "2026-12-28T20:00:00.000Z",
      expiresAtUtc: "2027-03-28T20:00:00.000Z",
      summary: "Cloud Gemini completed",
      payload: { model: "gemini-helium" },
    });
    expect(audit.actor).toBe("cloud_gemini");
  });

  it("derives deduplicated past foods excluding saved foods and restores them when unsaved", () => {
    const savedById = {
      id: "cf-1",
      name: "Greek Yogurt Bowl",
      brand: "Homemade",
      servingDescription: "1 bowl",
      nutrients: { ...emptyNutrientProfile(), calories: 300, protein_g: 25 },
      createdAtUtc: "2026-12-20T12:00:00.000Z",
      updatedAtUtc: "2026-12-20T12:00:00.000Z",
    };
    const savedByName = {
      id: "cf-2",
      name: "Queso Burrito",
      brand: "Casa Del Bro",
      servingDescription: "1 burrito",
      nutrients: { ...emptyNutrientProfile(), calories: 1200, protein_g: 68 },
      createdAtUtc: "2026-12-20T12:00:00.000Z",
      updatedAtUtc: "2026-12-20T12:00:00.000Z",
    };

    const older = makeEntry({
      id: "e-old",
      loggedAtUtc: "2026-12-28T18:00:00.000Z",
      status: "completed",
      rawInput: { text: "Elote", restaurant: "Casa Del Bro", barcodes: [], photoPaths: [] },
      items: [
        {
          id: "i-old-elote",
          name: "Elote",
          restaurant: "Casa Del Bro",
          portionDescription: "1 cup",
          source: "gemini_estimate",
          confidence: 0.8,
          nutrients: { ...emptyNutrientProfile(), calories: 350, protein_g: 8, sodium_mg: 620 },
        },
        {
          id: "i-old-burrito",
          name: "queso burrito",
          restaurant: "casa del bro",
          portionDescription: "1 burrito",
          source: "gemini_estimate",
          confidence: 0.85,
          nutrients: { ...emptyNutrientProfile(), calories: 1250, protein_g: 69 },
        },
      ],
    });
    const newer = makeEntry({
      id: "e-new",
      loggedAtUtc: "2026-12-30T23:00:00.000Z",
      status: "completed",
      rawInput: { text: "Elote & Yogurt", barcodes: [], photoPaths: [] },
      items: [
        {
          id: "i-new-elote",
          name: "Elote",
          restaurant: "Casa Del Bro",
          portionDescription: "1 cup",
          source: "manual",
          confidence: 1,
          nutrients: { ...emptyNutrientProfile(), calories: 390, protein_g: 10, sodium_mg: 680 },
        },
        {
          id: "i-yogurt",
          name: "Renamed Yogurt Entry",
          portionDescription: "1 bowl",
          source: "custom",
          sourceRef: "cf-1",
          confidence: 1,
          nutrients: { ...emptyNutrientProfile(), calories: 300, protein_g: 25 },
        },
      ],
    });
    const queued = makeEntry({
      id: "e-q",
      loggedAtUtc: "2026-12-31T01:00:00.000Z",
      status: "queued",
      items: [
        {
          id: "i-q",
          name: "Pending Dish",
          portionDescription: "1 plate",
          source: "gemini_estimate",
          confidence: 0.5,
          nutrients: emptyNutrientProfile(),
        },
      ],
    });

    expect(normalizePastFoodKey("  Queso   Burrito ", "Casa Del Bro")).toBe(
      "queso burrito||casa del bro||",
    );

    // Saved foods (matched by sourceRef id OR normalized name+brand) are excluded
    const pastWithSaved = derivePastFoods([older, newer, queued], [savedById, savedByName]);
    expect(pastWithSaved).toHaveLength(1);
    expect(pastWithSaved[0]?.name).toBe("Elote");
    expect(pastWithSaved[0]?.timesLogged).toBe(2);
    expect(pastWithSaved[0]?.nutrients.calories).toBe(390);
    expect(pastWithSaved[0]?.source).toBe("manual");
    expect(pastWithSaved[0]?.lastLoggedAtUtc).toBe("2026-12-30T23:00:00.000Z");

    // Removing saved foods automatically restores them in Past Foods
    const pastWithoutSaved = derivePastFoods([older, newer, queued], []);
    expect(pastWithoutSaved.map((p) => p.name)).toEqual([
      "Elote",
      "Renamed Yogurt Entry",
      "queso burrito",
    ]);

    const logged = buildCompletedPastFoodEntry({
      id: "pf-entry-1",
      itemId: "pf-item-1",
      pastFood: pastWithSaved[0]!,
      mealSlot: "dinner",
      servings: 1.5,
      nowUtc: "2026-12-31T18:00:00.000Z",
    });
    const parsed = FoodEntrySchema.parse(logged);
    expect(parsed.status).toBe("completed");
    expect(parsed.forceProcess).toBe(false);
    expect(parsed.totals.calories).toBe(585);
    expect(parsed.totals.protein_g).toBe(15);
    expect(parsed.items[0]?.portionDescription).toBe("1.5 × 1 cup");
  });
});
