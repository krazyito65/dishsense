import {
  buildCompletedCustomFoodEntry,
  FoodEntrySchema,
  hasAcceptedCurrentDisclaimer,
} from "@dishsense/shared";
import { describe, expect, it } from "vitest";
import { parseMobileAuthCallbackUrl } from "../src/auth/authCallback.js";
import {
  isBackendFailureCancellationReason,
  resolveMobileGoogleWebClientId,
  runGoogleSignInWithFallback,
} from "../src/auth/nativeGoogleSignIn.js";
import { MOBILE_OAUTH_PROVIDERS } from "../src/auth/providers.js";
import {
  applyClarificationAnswer,
  buildDisclaimerAcceptancePatch,
  buildQueuedMealPayload,
  dedupeAndMergeBarcode,
  MAX_MOBILE_PHOTO_WIDTH,
  mergeDictatedTranscript,
  MOBILE_PHOTO_JPEG_QUALITY,
  removeBarcode,
  removePhotoAt,
  updateBarcodeServings,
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

  it("supports pre-submit undo/remove draft helpers for photos, barcodes, and dictation", () => {
    let barcodes = dedupeAndMergeBarcode([], "001234567890", "upc_a");
    barcodes = updateBarcodeServings(barcodes, "001234567890", 2);
    expect(barcodes[0]?.servings).toBe(3);
    barcodes = updateBarcodeServings(barcodes, "001234567890", -3);
    expect(barcodes).toEqual([]);

    const twoBarcodes = [
      { code: "111", servings: 1 },
      { code: "222", servings: 2 },
    ];
    expect(removeBarcode(twoBarcodes, "111")).toEqual([{ code: "222", servings: 2 }]);

    expect(removePhotoAt(["a.jpg", "b.jpg", "c.jpg"], 1)).toEqual(["a.jpg", "c.jpg"]);

    expect(mergeDictatedTranscript("", "orange chicken")).toBe("orange chicken");
    expect(mergeDictatedTranscript("Had a Coke and", "orange chicken")).toBe(
      "Had a Coke and orange chicken",
    );
    expect(mergeDictatedTranscript("Already typed", "   ")).toBe("Already typed");
  });

  it("preserves optional dishes array on queued mobile meal payloads and omits when unset", () => {
    const multi = buildQueuedMealPayload({
      id: "m-multi",
      text: "Chicken yellow curry with rice\nMango sticky rice",
      dishes: ["Chicken yellow curry with rice", "Mango sticky rice"],
      restaurant: "Thai in Town",
      mealSlot: "dinner",
      barcodes: [],
      nowUtc: "2026-12-26T02:47:00.000Z",
    });
    const parsedMulti = FoodEntrySchema.parse(multi);
    expect(parsedMulti.rawInput.dishes).toEqual([
      "Chicken yellow curry with rice",
      "Mango sticky rice",
    ]);

    const single = buildQueuedMealPayload({
      id: "m-single",
      text: "Orange chicken",
      mealSlot: "lunch",
      barcodes: [],
      nowUtc: "2026-12-26T02:47:00.000Z",
    });
    const parsedSingle = FoodEntrySchema.parse(single);
    expect("dishes" in parsedSingle.rawInput).toBe(false);
  });

  it("builds a completed mobile quick-log entry from a saved custom food at 1.5x servings", () => {
    const entry = buildCompletedCustomFoodEntry({
      id: "cf-entry-1",
      itemId: "cf-item-1",
      mealSlot: "dinner",
      servings: 1.5,
      nowUtc: "2026-12-28T23:00:00.000Z",
      food: {
        id: "cf-1",
        name: "Creamy Protein Pasta",
        brand: "Homemade",
        servingDescription: "1/4 batch",
        nutrients: {
          calories: 1000,
          protein_g: 50,
          carbs_g: 60,
          fat_g: 40,
          sodium_mg: 900,
          fiber_g: 10,
          sugar_g: 8,
          net_carbs_g: 50,
          saturated_fat_g: 18,
          cholesterol_mg: 200,
        },
        createdAtUtc: "2026-12-28T20:00:00.000Z",
        updatedAtUtc: "2026-12-28T20:00:00.000Z",
      },
    });
    const parsed = FoodEntrySchema.parse(entry);
    expect(parsed.status).toBe("completed");
    expect(parsed.items[0]?.source).toBe("custom");
    expect(parsed.items[0]?.portionDescription).toBe("1.5 × 1/4 batch");
    expect(parsed.totals.calories).toBe(1500);
    expect(parsed.totals.protein_g).toBe(75);
    expect(parsed.totals.net_carbs_g).toBe(75);
  });

  it("handles native Android Credential Manager sign-in with safe browser fallback", async () => {
    expect(resolveMobileGoogleWebClientId(undefined)).toBeNull();
    expect(resolveMobileGoogleWebClientId("   ")).toBeNull();
    expect(resolveMobileGoogleWebClientId("your_web_client_id")).toBeNull();
    expect(resolveMobileGoogleWebClientId(" 12345.apps.googleusercontent.com ")).toBe(
      "12345.apps.googleusercontent.com",
    );

    // 1. Android native success skips browser bridge completely
    let browserCalled = false;
    let receivedToken = "";
    const okOutcome = await runGoogleSignInWithFallback({
      platform: "android",
      webClientId: "12345.apps.googleusercontent.com",
      nativeAvailable: true,
      nativeSignIn: async () => ({ cancelled: false, idToken: "native.id.token" }),
      completeWithIdToken: async (tok) => {
        receivedToken = tok;
      },
      browserSignIn: async () => {
        browserCalled = true;
        return true;
      },
    });
    expect(okOutcome).toEqual({ ok: true, cancelled: false, method: "native" });
    expect(receivedToken).toBe("native.id.token");
    expect(browserCalled).toBe(false);

    // 2. User cancel does NOT bounce to browser
    browserCalled = false;
    const cancelOutcome = await runGoogleSignInWithFallback({
      platform: "android",
      webClientId: "12345.apps.googleusercontent.com",
      nativeAvailable: true,
      nativeSignIn: async () => ({ cancelled: true, reason: "activity is cancelled by the user." }),
      completeWithIdToken: async () => {},
      browserSignIn: async () => {
        browserCalled = true;
        return true;
      },
    });
    expect(cancelOutcome).toEqual({ ok: false, cancelled: true, method: "native" });
    expect(browserCalled).toBe(false);

    // 2b. Backend Play Services failures disguised as cancellation DO fall back cleanly
    expect(isBackendFailureCancellationReason(undefined)).toBe(false);
    expect(isBackendFailureCancellationReason("")).toBe(false);
    expect(isBackendFailureCancellationReason("activity is cancelled by the user.")).toBe(false);
    expect(isBackendFailureCancellationReason("User canceled the sign-in flow.")).toBe(false);
    expect(isBackendFailureCancellationReason("[16] Account reauth failed.")).toBe(true);
    expect(
      isBackendFailureCancellationReason("[8] Unknown error [status=UNREGISTERED_ON_API_CONSOLE]."),
    ).toBe(true);
    expect(isBackendFailureCancellationReason("10: Developer error")).toBe(true);

    let backendFallbackSeen = false;
    browserCalled = false;
    const backendCancelOutcome = await runGoogleSignInWithFallback({
      platform: "android",
      webClientId: "12345.apps.googleusercontent.com",
      nativeAvailable: true,
      nativeSignIn: async () => ({ cancelled: true, reason: "[16] Account reauth failed." }),
      completeWithIdToken: async () => {},
      browserSignIn: async () => {
        browserCalled = true;
        return true;
      },
      onNativeFallback: () => {
        backendFallbackSeen = true;
      },
    });
    expect(backendFallbackSeen).toBe(true);
    expect(browserCalled).toBe(true);
    expect(backendCancelOutcome).toEqual({ ok: true, cancelled: false, method: "browser" });

    // 3. Native error (e.g. missing SHA-1 / Play Services) falls back cleanly to browser bridge
    let fallbackSeen = false;
    const fallbackOutcome = await runGoogleSignInWithFallback({
      platform: "android",
      webClientId: "12345.apps.googleusercontent.com",
      nativeAvailable: true,
      nativeSignIn: async () => {
        throw new Error("ERR_NO_CREDENTIAL");
      },
      completeWithIdToken: async () => {},
      browserSignIn: async () => true,
      onNativeFallback: () => {
        fallbackSeen = true;
      },
    });
    expect(fallbackSeen).toBe(true);
    expect(fallbackOutcome).toEqual({ ok: true, cancelled: false, method: "browser" });

    // 4. iOS or missing client ID goes straight to browser bridge
    let nativeCalled = false;
    const iosOutcome = await runGoogleSignInWithFallback({
      platform: "ios",
      webClientId: "12345.apps.googleusercontent.com",
      nativeAvailable: true,
      nativeSignIn: async () => {
        nativeCalled = true;
        return { cancelled: true };
      },
      completeWithIdToken: async () => {},
      browserSignIn: async () => true,
    });
    expect(nativeCalled).toBe(false);
    expect(iosOutcome).toEqual({ ok: true, cancelled: false, method: "browser" });

    const missingIdOutcome = await runGoogleSignInWithFallback({
      platform: "android",
      webClientId: null,
      nativeAvailable: true,
      nativeSignIn: async () => {
        nativeCalled = true;
        return { cancelled: true };
      },
      completeWithIdToken: async () => {},
      browserSignIn: async () => true,
    });
    expect(nativeCalled).toBe(false);
    expect(missingIdOutcome).toEqual({ ok: true, cancelled: false, method: "browser" });
  });
});
