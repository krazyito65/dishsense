import { hasAcceptedCurrentDisclaimer } from "@dishsense/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OAUTH_PROVIDER_REGISTRY } from "../src/auth/AuthProviderRegistry.js";
import {
  acceptCurrentDisclaimer,
  clearDemoStore,
  createShareLink,
  fetchDemoSharedPayload,
  invokeAdminAction,
  loadDemoStore,
  queueMealEntry,
  revokeShareLink,
  setDemoPreviewPersona,
  triggerProcessNow,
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
});
