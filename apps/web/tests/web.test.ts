import { hasAcceptedCurrentDisclaimer } from "@dishsense/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OAUTH_PROVIDER_REGISTRY } from "../src/auth/AuthProviderRegistry.js";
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
});
