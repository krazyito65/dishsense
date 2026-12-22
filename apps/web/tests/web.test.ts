import { hasAcceptedCurrentDisclaimer } from "@dishsense/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OAUTH_PROVIDER_REGISTRY } from "../src/auth/AuthProviderRegistry.js";
import {
  clampLightboxIndex,
  resolveSwipeDirection,
  stepLightboxIndex,
} from "../src/components/PhotoLightbox.js";
import {
  filterReportEntries,
  formatFoodSourceLabel,
  sortReportEntries,
} from "../src/components/ReportGranularLog.js";
import {
  acceptCurrentDisclaimer,
  addWaterLog,
  clearDemoStore,
  createShareLink,
  deleteMealEntry,
  deleteWaterLog,
  fetchDemoSharedPayload,
  invokeAdminAction,
  loadDemoStore,
  queueMealEntry,
  requeueMealEntry,
  revokeShareLink,
  setDemoPreviewPersona,
  triggerProcessNow,
  updateEntryManualTotals,
  updateQueuedMealEntry,
  updateWaterLog,
} from "../src/lib/dataClient.js";
import { formatAuthError } from "../src/lib/firebase.js";
import { computeTargetDimensions } from "../src/lib/imageCompression.js";
import { getStoredTheme, toggleTheme } from "../src/lib/theme.js";
import {
  buildAuthDomainBridgeUrl,
  buildMobileAuthCallbackUrl,
} from "../src/pages/MobileAuthBridgePage.js";

describe("Web Helpers, Demo Sandbox & Admin Governance", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_FIREBASE_API_KEY", "");
    vi.stubEnv("VITE_FIREBASE_PROJECT_ID", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("caps uploaded meal photos cleanly at 1280px preserving aspect ratio", () => {
    expect(computeTargetDimensions(4032, 3024, 1280)).toEqual({ width: 1280, height: 960 });
    expect(computeTargetDimensions(1000, 800, 1280)).toEqual({ width: 1000, height: 800 });
    expect(computeTargetDimensions(2000, 4000, 1280)).toEqual({ width: 640, height: 1280 });
  });

  it("enables Google OAuth by default while keeping secondary providers pluggable", () => {
    const ids = OAUTH_PROVIDER_REGISTRY.map((p) => p.id);
    expect(ids).toContain("google.com");
    expect(ids).toContain("apple.com");
    expect(ids).toContain("github.com");
    expect(ids).toContain("microsoft.com");
    expect(OAUTH_PROVIDER_REGISTRY.find((p) => p.id === "google.com")?.enabled).toBe(true);
  });

  it("creates, reads, and revokes SHA3-256 share links in Demo Sandbox", async () => {
    clearDemoStore();
    const seeded = loadDemoStore();
    expect(seeded.entries.every((e) => e.loggedAtUtc.endsWith("Z"))).toBe(true);

    const { link, rawUrl } = await createShareLink({
      label: "Doctor Test",
      includePhotos: true,
    });
    const token = rawUrl.split("/share/")[1]!;
    const ok = fetchDemoSharedPayload(token);
    expect(ok.status).toBe(200);
    expect(ok.data?.label).toBe("Doctor Test");

    await revokeShareLink(link.id);
    const revoked = fetchDemoSharedPayload(token);
    expect(revoked.status).toBe(403);
    expect(revoked.error).toBe("TOKEN_REVOKED");
  });

  it("manages invite_only/open toggle, approvals, roles, bans, and zero-knowledge privacy in Demo Admin", async () => {
    clearDemoStore();
    const overview = await invokeAdminAction({ action: "get_overview" });
    expect(overview.enrollment.enrollmentMode).toBe("invite_only");
    expect("entries" in overview).toBe(false);
    expect("waterLogs" in overview).toBe(false);

    // Toggle to open enrollment
    const opened = await invokeAdminAction({ action: "set_enrollment_mode", enrollmentMode: "open" });
    expect(opened.enrollment.enrollmentMode).toBe("open");

    // Protect last active admin
    await expect(
      invokeAdminAction({ action: "set_role", targetUid: "demo-user", role: "member" }),
    ).rejects.toThrow("LAST_ADMIN_PROTECTED");

    // Approve pending user and promote to admin
    const approved = await invokeAdminAction({ action: "approve_account", targetUid: "demo-pending-1" });
    expect(approved.accounts.find((a) => a.uid === "demo-pending-1")?.accountStatus).toBe("approved");

    const promoted = await invokeAdminAction({
      action: "set_role",
      targetUid: "demo-pending-1",
      role: "admin",
    });
    expect(promoted.accounts.find((a) => a.uid === "demo-pending-1")?.role).toBe("admin");

    // Ban & delete member
    const banned = await invokeAdminAction({ action: "ban_account", targetUid: "demo-member-2" });
    expect(banned.accounts.find((a) => a.uid === "demo-member-2")?.accountStatus).toBe("banned");
    expect(banned.bannedCount).toBe(1);

    const deleted = await invokeAdminAction({ action: "delete_account", targetUid: "demo-member-2" });
    expect(deleted.accounts.find((a) => a.uid === "demo-member-2")).toBeUndefined();
  });

  it("gates first-login users behind medical/non-HIPAA/security disclaimer acceptance", async () => {
    clearDemoStore();
    expect(hasAcceptedCurrentDisclaimer(loadDemoStore().user)).toBe(false);
    const patch = await acceptCurrentDisclaimer();
    expect(patch.disclaimerAcceptedAtUtc.endsWith("Z")).toBe(true);
    expect(hasAcceptedCurrentDisclaimer(loadDemoStore().user)).toBe(true);
  });

  it("defaults theme strictly to light mode and toggles cleanly to warm dark mode", () => {
    expect(getStoredTheme()).toBe("light");
    expect(toggleTheme("light")).toBe("dark");
    expect(toggleTheme("dark")).toBe("light");
  });

  it("formats Firebase Auth errors into clear actionable messages", () => {
    expect(formatAuthError({ code: "auth/api-key-not-valid" })).toContain("39 characters");
    expect(formatAuthError(new Error("Firebase: Error (auth/api-key-not-valid)."))).toContain(
      "VITE_FIREBASE_API_KEY",
    );
    expect(formatAuthError({ code: "auth/unauthorized-domain" })).toContain("Authorized domains");
    expect(formatAuthError({ code: "auth/operation-not-allowed" })).toContain("Sign-in method");
    expect(formatAuthError({ code: "auth/popup-blocked" })).toContain("blocked the sign-in popup");
    expect(formatAuthError({ code: "auth/popup-closed-by-user" })).toContain("closed before");
    expect(formatAuthError(new Error("Custom error"))).toBe("Custom error");
    expect(formatAuthError(null)).toContain("Sign-in failed");
  });

  it("restricts forceProcess and triggerProcessNow strictly to admins", async () => {
    clearDemoStore();
    setDemoPreviewPersona("member");

    const memberEntry = await queueMealEntry({
      text: "Turkey sandwich",
      mealSlot: "lunch",
      barcodes: [],
      forceProcess: true,
    });
    expect(memberEntry.forceProcess).toBe(false);
    await expect(triggerProcessNow(memberEntry.id)).rejects.toThrow("ADMIN_REQUIRED");

    setDemoPreviewPersona("admin");
    const adminEntry = await queueMealEntry({
      text: "Orange chicken",
      mealSlot: "dinner",
      barcodes: [],
      forceProcess: true,
    });
    expect(adminEntry.forceProcess).toBe(true);
    await triggerProcessNow(adminEntry.id);
    expect(loadDemoStore().entries.find((e) => e.id === adminEntry.id)?.status).toBe("completed");
  });

  it("edits and deletes queued/processed meals and quick water logs", async () => {
    clearDemoStore();
    setDemoPreviewPersona("admin");

    // 1. Edit queued meal BEFORE processing
    const queued = await queueMealEntry({
      text: "Orange chiken",
      restaurant: "Wrong Spot",
      mealSlot: "lunch",
      barcodes: [],
    });
    await updateQueuedMealEntry(queued.id, {
      text: "Orange chicken and super greens",
      restaurant: "Sample Express",
      mealSlot: "dinner",
    });
    const editedQueued = loadDemoStore().entries.find((e) => e.id === queued.id)!;
    expect(editedQueued.rawInput.text).toBe("Orange chicken and super greens");
    expect(editedQueued.rawInput.restaurant).toBe("Sample Express");
    expect(editedQueued.mealSlot).toBe("dinner");

    // 2. Process then edit items/meta (remove one dish and update totals)
    await triggerProcessNow(queued.id);
    const keepItem = {
      id: "manual-1",
      name: "Orange Chicken",
      portionDescription: "1 entree",
      source: "manual" as const,
      confidence: 1,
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
    await updateEntryManualTotals(queued.id, [keepItem], {
      text: "Orange chicken only",
      restaurant: undefined,
      mealSlot: "snack",
    });
    const editedProcessed = loadDemoStore().entries.find((e) => e.id === queued.id)!;
    expect(editedProcessed.items).toHaveLength(1);
    expect(editedProcessed.totals.protein_g).toBe(25);
    expect(editedProcessed.rawInput.text).toBe("Orange chicken only");
    expect("restaurant" in editedProcessed.rawInput).toBe(false);
    expect(editedProcessed.mealSlot).toBe("snack");

    // 3. Delete meal
    await deleteMealEntry(queued.id);
    expect(loadDemoStore().entries.find((e) => e.id === queued.id)).toBeUndefined();

    // 4. Add, edit, clear note, and delete quick water log
    const water = await addWaterLog(473.2, "Quick bottle");
    expect(water.id).toBeTruthy();
    await updateWaterLog(water.id, 710, "Large tumbler");
    let savedWater = loadDemoStore().waterLogs.find((w) => w.id === water.id)!;
    expect(savedWater.amountMl).toBe(710);
    expect(savedWater.note).toBe("Large tumbler");

    await updateWaterLog(water.id, 500, "");
    savedWater = loadDemoStore().waterLogs.find((w) => w.id === water.id)!;
    expect(savedWater.amountMl).toBe(500);
    expect(savedWater.note).toBeUndefined();

    await deleteWaterLog(water.id);
    expect(loadDemoStore().waterLogs.find((w) => w.id === water.id)).toBeUndefined();
  });

  it("requeues individual meals respecting admin-only forceProcess and runs zero-knowledge backfill", async () => {
    clearDemoStore();
    setDemoPreviewPersona("member");

    const entry = await queueMealEntry({
      text: "16oz coke",
      restaurant: "Local Diner",
      mealSlot: "lunch",
      barcodes: [],
    });
    await updateEntryManualTotals(entry.id, [
      {
        id: "m1",
        name: "Coca-Cola",
        portionDescription: "16 fl oz",
        source: "manual",
        confidence: 1,
        nutrients: {
          calories: 190,
          protein_g: 0,
          carbs_g: 52,
          fat_g: 0,
          sodium_mg: 55,
          fiber_g: 0,
          sugar_g: 52,
          net_carbs_g: 52,
          saturated_fat_g: 0,
          cholesterol_mg: 0,
        },
      },
    ]);

    // Member attempting forceProcess: true is clamped to false
    await requeueMealEntry(entry.id, {
      forceProcess: true,
      meta: { text: "16oz Coca-Cola Classic", restaurant: undefined, mealSlot: "snack" },
    });
    let updated = loadDemoStore().entries.find((e) => e.id === entry.id)!;
    expect(updated.status).toBe("queued");
    expect(updated.forceProcess).toBe(false);
    expect(updated.userEdited).toBe(false);
    expect(updated.rawInput.text).toBe("16oz Coca-Cola Classic");
    expect("restaurant" in updated.rawInput).toBe(false);
    expect(updated.mealSlot).toBe("snack");

    // Admin can request forceProcess: true on individual re-process
    setDemoPreviewPersona("admin");
    await requeueMealEntry(entry.id, { forceProcess: true });
    updated = loadDemoStore().entries.find((e) => e.id === entry.id)!;
    expect(updated.forceProcess).toBe(true);

    // Mark demo-e1 as manually edited and test backfill_all_entries with skipUserEdited: true
    const store = loadDemoStore();
    const e1 = store.entries.find((e) => e.id === "demo-e1")!;
    e1.userEdited = true;
    const e2 = store.entries.find((e) => e.id === "demo-e2")!;
    e2.status = "failed";
    e2.errorMessage = "Temporary error";
    const completedCountBefore = store.entries.filter(
      (e) => e.status === "completed" || e.status === "failed",
    ).length;
    // Save via localStorage-backed updateEntryManualTotals or store write
    await updateEntryManualTotals("demo-e1", e1.items);

    const skippedOverview = await invokeAdminAction({
      action: "backfill_all_entries",
      skipUserEdited: true,
    });
    expect("entries" in skippedOverview).toBe(false);
    expect("waterLogs" in skippedOverview).toBe(false);
    expect(skippedOverview.backfill?.skippedEditedCount).toBe(1);
    expect(skippedOverview.backfill?.queuedCount).toBe(completedCountBefore - 1);
    expect(loadDemoStore().entries.find((e) => e.id === "demo-e1")?.status).toBe("completed");
    expect(loadDemoStore().entries.find((e) => e.id === "demo-e4")?.forceProcess).toBe(false);

    // Re-running with skipUserEdited: false queues the manually edited entry and resets userEdited
    const includeEditedOverview = await invokeAdminAction({
      action: "backfill_all_entries",
      skipUserEdited: false,
    });
    expect(includeEditedOverview.backfill?.queuedCount).toBe(1);
    expect(includeEditedOverview.backfill?.skippedEditedCount).toBe(0);
    const reloadedE1 = loadDemoStore().entries.find((e) => e.id === "demo-e1")!;
    expect(reloadedE1.status).toBe("queued");
    expect(reloadedE1.userEdited).toBe(false);
    expect(reloadedE1.forceProcess).toBe(false);
  });

  it("builds strict dishsense:// fragment callback URLs for mobile OAuth bridge", () => {
    const ok = buildMobileAuthCallbackUrl("dishsense://auth-callback", "state-123", {
      idToken: "id.jwt.tok",
      accessToken: "ya29.acc",
    });
    expect(ok.startsWith("dishsense://auth-callback#")).toBe(true);
    const params = new URLSearchParams(ok.split("#")[1]);
    expect(params.get("state")).toBe("state-123");
    expect(params.get("id_token")).toBe("id.jwt.tok");
    expect(params.get("access_token")).toBe("ya29.acc");

    expect(() =>
      buildMobileAuthCallbackUrl("https://evil.example/cb", "state-123", { idToken: "x" }),
    ).toThrow("dishsense://");
    expect(() =>
      buildMobileAuthCallbackUrl("javascript:alert(1)", "state-123", { idToken: "x" }),
    ).toThrow("dishsense://");
    expect(() =>
      buildMobileAuthCallbackUrl("dishsense://auth-callback", "", { idToken: "x" }),
    ).toThrow("state");
    expect(() =>
      buildMobileAuthCallbackUrl("dishsense://auth-callback", "state-123", {}),
    ).toThrow("token");
  });

  it("bounces mobile-auth onto first-party authDomain except when already matching or local", () => {
    const search = "?state=abc&redirect=dishsense%3A%2F%2Fauth-callback";
    expect(
      buildAuthDomainBridgeUrl("my-app.web.app", "my-app.firebaseapp.com", search),
    ).toBe(`https://my-app.firebaseapp.com/mobile-auth${search}`);
    expect(
      buildAuthDomainBridgeUrl("MY-APP.FIREBASEAPP.COM", "my-app.firebaseapp.com", search),
    ).toBeNull();
    expect(
      buildAuthDomainBridgeUrl("localhost", "my-app.firebaseapp.com", search),
    ).toBeNull();
    expect(
      buildAuthDomainBridgeUrl("127.0.0.1", "my-app.firebaseapp.com", search),
    ).toBeNull();
    expect(
      buildAuthDomainBridgeUrl("my-app.web.app", "", search),
    ).toBeNull();
  });

  it("records meal_created, user_edited diffs, and meal_deleted in Demo Sandbox auditLogs", async () => {
    clearDemoStore();
    setDemoPreviewPersona("admin");

    const created = await queueMealEntry({
      text: "Taco receipt",
      mealSlot: "dinner",
      barcodes: [],
    });
    await triggerProcessNow(created.id);
    await updateEntryManualTotals(created.id, []);
    await deleteMealEntry(created.id);

    const logs = loadDemoStore().auditLogs ?? [];
    const createdEvt = logs.find((l) => l.entryId === created.id && l.eventType === "meal_created");
    const editedEvt = logs.find((l) => l.entryId === created.id && l.eventType === "user_edited");
    const deletedEvt = logs.find((l) => l.entryId === created.id && l.eventType === "meal_deleted");
    expect(createdEvt).toBeDefined();
    expect(editedEvt?.summary).toContain("Removed");
    expect(deletedEvt).toBeDefined();
    expect(editedEvt?.createdAtUtc.endsWith("Z")).toBe(true);
    expect(editedEvt?.expiresAtUtc.endsWith("Z")).toBe(true);
  });

  it("clamps and wraps photo lightbox indices cleanly for single and multi-photo meals", () => {
    expect(clampLightboxIndex(0, 0)).toBe(0);
    expect(clampLightboxIndex(3, 0)).toBe(0);
    expect(clampLightboxIndex(-2, 5)).toBe(0);
    expect(clampLightboxIndex(0, 5)).toBe(0);
    expect(clampLightboxIndex(2.9, 5)).toBe(2);
    expect(clampLightboxIndex(99, 5)).toBe(4);

    expect(stepLightboxIndex(0, 1, 0)).toBe(0);
    expect(stepLightboxIndex(0, -1, 1)).toBe(0);
    expect(stepLightboxIndex(0, 1, 1)).toBe(0);
    expect(stepLightboxIndex(4, 1, 5)).toBe(0);
    expect(stepLightboxIndex(0, -1, 5)).toBe(4);
    expect(stepLightboxIndex(7, 1, 8)).toBe(0);
    expect(stepLightboxIndex(0, -1, 8)).toBe(7);
    expect(stepLightboxIndex(3, 2, 8)).toBe(5);
  });

  it("resolves horizontal lightbox touch swipes and ignores short or vertical drags", () => {
    expect(resolveSwipeDirection(-80, 10)).toBe(1);
    expect(resolveSwipeDirection(80, -12)).toBe(-1);
    expect(resolveSwipeDirection(-30, 5)).toBe(0);
    expect(resolveSwipeDirection(20, 0)).toBe(0);
    expect(resolveSwipeDirection(-50, 90)).toBe(0);
    expect(resolveSwipeDirection(60, -60)).toBe(0);
  });

  it("filters, sorts, and formats report entries and shared payload nutrients accurately", () => {
    clearDemoStore();
    const store = loadDemoStore();
    const token = store.rawTokens[store.shareLinks[0]!.tokenHash]!;
    const shared = fetchDemoSharedPayload(token);
    expect(shared.status).toBe(200);
    const completed = shared.data!.entries;
    expect(completed.every((e) => e.status === "completed")).toBe(true);
    expect(typeof completed[0]?.totals.saturated_fat_g).toBe("number");
    expect(typeof completed[0]?.totals.cholesterol_mg).toBe("number");
    expect(typeof completed[0]?.totals.sugar_g).toBe("number");
    expect(typeof completed[0]?.totals.net_carbs_g).toBe("number");

    expect(formatFoodSourceLabel("custom")).toBe("My Foods");
    expect(formatFoodSourceLabel("openfoodfacts")).toBe("Label / Barcode");
    expect(formatFoodSourceLabel("usda")).toBe("USDA Database");
    expect(formatFoodSourceLabel("ollama_estimate")).toBe("AI Estimate");
    expect(formatFoodSourceLabel("manual")).toBe("Manual Entry");

    const base = completed[0]!;
    const synthetic = [
      {
        ...base,
        id: "m-breakfast",
        loggedAtUtc: "2026-12-20T14:00:00.000Z", // 08:00 CST
        mealSlot: "breakfast" as const,
        userEdited: true,
        rawInput: { text: "Sweet coffee & muffin", restaurant: "Corner Cafe", barcodes: [], photoPaths: [] },
        items: [
          {
            ...base.items[0]!,
            name: "Iced Mocha",
            restaurant: "Corner Cafe",
            confidence: 0.92,
            nutrients: { ...base.totals, calories: 310, sugar_g: 42, sodium_mg: 180, protein_g: 8 },
          },
        ],
        totals: { ...base.totals, calories: 310, sugar_g: 42, sodium_mg: 180, protein_g: 8 },
      },
      {
        ...base,
        id: "m-lunch",
        loggedAtUtc: "2026-12-20T18:30:00.000Z", // 12:30 CST
        mealSlot: "lunch" as const,
        userEdited: false,
        rawInput: { text: "Salty ramen", restaurant: "Noodle Spot", barcodes: [], photoPaths: [] },
        items: [
          {
            ...base.items[0]!,
            name: "Tonkotsu Ramen",
            restaurant: "Noodle Spot",
            confidence: 0.45,
            nutrients: { ...base.totals, calories: 820, sugar_g: 6, sodium_mg: 1950, protein_g: 36 },
          },
        ],
        totals: { ...base.totals, calories: 820, sugar_g: 6, sodium_mg: 1950, protein_g: 36 },
      },
      {
        ...base,
        id: "m-queued",
        status: "queued" as const,
        loggedAtUtc: "2026-12-20T20:00:00.000Z",
        mealSlot: "dinner" as const,
        rawInput: { text: "Pending taco", barcodes: [], photoPaths: [] },
      },
    ];

    const byDate = filterReportEntries({
      entries: synthetic,
      timeZone: "America/Chicago",
      fromDay: "2026-12-20",
      toDay: "2026-12-20",
      slotFilter: "all",
      sourceFilter: "all",
      searchQuery: "",
    });
    expect(byDate.map((e) => e.id)).toEqual(["m-breakfast", "m-lunch"]);

    expect(
      filterReportEntries({
        entries: synthetic,
        timeZone: "America/Chicago",
        fromDay: "2026-12-20",
        toDay: "2026-12-20",
        slotFilter: "lunch",
        sourceFilter: "low",
        searchQuery: "noodle",
      }).map((e) => e.id),
    ).toEqual(["m-lunch"]);

    expect(
      filterReportEntries({
        entries: synthetic,
        timeZone: "America/Chicago",
        fromDay: "2026-12-20",
        toDay: "2026-12-20",
        slotFilter: "all",
        sourceFilter: "edited",
        searchQuery: "mocha",
      }).map((e) => e.id),
    ).toEqual(["m-breakfast"]);

    expect(sortReportEntries(byDate, "newest", "calories").map((e) => e.id)).toEqual([
      "m-lunch",
      "m-breakfast",
    ]);
    expect(sortReportEntries(byDate, "oldest", "calories").map((e) => e.id)).toEqual([
      "m-breakfast",
      "m-lunch",
    ]);
    expect(sortReportEntries(byDate, "metric_desc", "sugar_g").map((e) => e.id)).toEqual([
      "m-breakfast",
      "m-lunch",
    ]);
    expect(sortReportEntries(byDate, "metric_desc", "sodium_mg").map((e) => e.id)).toEqual([
      "m-lunch",
      "m-breakfast",
    ]);
    expect(sortReportEntries(byDate, "metric_desc", "protein_g").map((e) => e.id)).toEqual([
      "m-lunch",
      "m-breakfast",
    ]);
  });
});
