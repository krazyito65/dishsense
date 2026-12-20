import { FoodEntrySchema, hasAcceptedCurrentDisclaimer } from "@dishsense/shared";
import { describe, expect, it } from "vitest";
import { parseMobileAuthCallbackUrl } from "../src/auth/authCallback.js";
import { MOBILE_OAUTH_PROVIDERS } from "../src/auth/providers.js";
import {
  applyClarificationAnswer,
  buildDisclaimerAcceptancePatch,
  buildQueuedMealPayload,
  dedupeAndMergeBarcode,
  MAX_MOBILE_PHOTO_WIDTH,
  MOBILE_PHOTO_JPEG_QUALITY,
} from "../src/lib/entryPayloads.js";
import {
  canForceProcessMeal,
  canUserAccessLogs,
  isApprovedAdmin,
} from "../src/lib/governanceRules.js";
import {
  DEFAULT_MOBILE_THEME,
  MOBILE_THEME_PALETTES,
  toggleMobileTheme,
} from "../src/lib/mobileTheme.js";

describe("Mobile Payload & Media Helpers", () => {
  it("builds valid UTC-stamped queued meals", () => {
    const payload = buildQueuedMealPayload({
      id: "m1",
      text: "Orange chicken",
      restaurant: "Sample Express",
      mealSlot: "lunch",
      barcodes: dedupeAndMergeBarcode([], "001234567890", "upc_a"),
      nowUtc: "2026-12-20T03:30:00.000Z",
    });
    const parsed = FoodEntrySchema.parse(payload);
    expect(parsed.loggedAtUtc).toBe("2026-12-20T03:30:00.000Z");
    expect(parsed.status).toBe("queued");
  });

  it("dedupes repeated barcode scans by incrementing servings", () => {
    let list = dedupeAndMergeBarcode([], "001234567890", "upc_a");
    list = dedupeAndMergeBarcode(list, "001234567890", "upc_a");
    list = dedupeAndMergeBarcode(list, "009876543210", "ean13");
    expect(list).toHaveLength(2);
    expect(list[0]?.servings).toBe(2);
    expect(list[1]?.servings).toBe(1);
  });

  it("re-queues clarified entries in UTC with forceProcess defaulting to false", () => {
    const memberRes = applyClarificationAnswer(
      [{ id: "q1", question: "Type?", options: ["A", "B"] }],
      "q1",
      "A",
      "2026-12-20T04:00:00.000Z",
    );
    expect(memberRes.status).toBe("queued");
    expect(memberRes.forceProcess).toBe(false);
    expect(memberRes.clarifications[0]?.answer).toBe("A");
    expect(memberRes.clarifications[0]?.answeredAtUtc).toBe("2026-12-20T04:00:00.000Z");

    const adminRes = applyClarificationAnswer(
      [{ id: "q1", question: "Type?", options: ["A", "B"] }],
      "q1",
      "A",
      "2026-12-20T04:00:00.000Z",
      true,
    );
    expect(adminRes.forceProcess).toBe(true);
  });

  it("keeps mobile compression within free-tier targets and multi-OAuth slots ready", () => {
    expect(MAX_MOBILE_PHOTO_WIDTH).toBeLessThanOrEqual(1280);
    expect(MOBILE_PHOTO_JPEG_QUALITY).toBeLessThanOrEqual(0.82);
    expect(MOBILE_OAUTH_PROVIDERS.map((p) => p.id)).toEqual([
      "google.com",
      "apple.com",
      "github.com",
      "microsoft.com",
    ]);
  });

  it("enforces enrollment status and admin approval gates on mobile", () => {
    const base = {
      uid: "u1",
      providers: ["google.com"],
      createdAtUtc: "2026-12-19T22:00:00.000Z",
      updatedAtUtc: "2026-12-19T22:00:00.000Z",
    };
    expect(canUserAccessLogs(null)).toBe(false);
    expect(canUserAccessLogs({ ...base, role: "member", accountStatus: "pending_approval" })).toBe(false);
    expect(canUserAccessLogs({ ...base, role: "member", accountStatus: "disabled" })).toBe(false);
    expect(canUserAccessLogs({ ...base, role: "member", accountStatus: "banned" })).toBe(false);
    expect(canUserAccessLogs({ ...base, role: "member", accountStatus: "approved" })).toBe(true);

    expect(isApprovedAdmin({ ...base, role: "member", accountStatus: "approved" })).toBe(false);
    expect(isApprovedAdmin({ ...base, role: "admin", accountStatus: "disabled" })).toBe(false);
    expect(isApprovedAdmin({ ...base, role: "admin", accountStatus: "approved" })).toBe(true);

    expect(canForceProcessMeal(null)).toBe(false);
    expect(canForceProcessMeal({ ...base, role: "member", accountStatus: "approved" })).toBe(false);
    expect(canForceProcessMeal({ ...base, role: "member", accountStatus: "pending_approval" })).toBe(false);
    expect(canForceProcessMeal({ ...base, role: "admin", accountStatus: "disabled" })).toBe(false);
    expect(canForceProcessMeal({ ...base, role: "admin", accountStatus: "banned" })).toBe(false);
    expect(canForceProcessMeal({ ...base, role: "admin", accountStatus: "approved" })).toBe(true);
  });

  it("builds UTC disclaimer acceptance patch matching current version", () => {
    const patch = buildDisclaimerAcceptancePatch("2026-12-19T23:05:00.000Z");
    expect(hasAcceptedCurrentDisclaimer(patch)).toBe(true);
    expect(patch.disclaimerAcceptedAtUtc.endsWith("Z")).toBe(true);
  });

  it("defaults mobile theme strictly to warm light mode and toggles to warm dark mode", () => {
    expect(DEFAULT_MOBILE_THEME).toBe("light");
    expect(MOBILE_THEME_PALETTES.light.canvas).toBe("#FAF8F5");
    expect(MOBILE_THEME_PALETTES.dark.canvas).toBe("#141210");
    expect(toggleMobileTheme("light")).toBe("dark");
    expect(toggleMobileTheme("dark")).toBe("light");
  });

  it("parses mobile OAuth callback fragments and rejects state mismatch or missing tokens", () => {
    const parsed = parseMobileAuthCallbackUrl(
      "dishsense://auth-callback#state=s-42&id_token=id.tok&access_token=acc.tok",
      "s-42",
    );
    expect(parsed).toEqual({ idToken: "id.tok", accessToken: "acc.tok" });

    expect(() =>
      parseMobileAuthCallbackUrl("dishsense://auth-callback#state=wrong&id_token=id.tok", "s-42"),
    ).toThrow("state mismatch");
    expect(() =>
      parseMobileAuthCallbackUrl("dishsense://auth-callback#state=s-42", "s-42"),
    ).toThrow("valid Google token");
  });
});
