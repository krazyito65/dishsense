import type { AccountDirectoryEntry } from "@dishsense/shared";

export function canUserAccessLogs(account: AccountDirectoryEntry | null): boolean {
  return account?.accountStatus === "approved";
}

export function isApprovedAdmin(account: AccountDirectoryEntry | null): boolean {
  return account?.accountStatus === "approved" && account?.role === "admin";
}

export function canForceProcessMeal(account: AccountDirectoryEntry | null | undefined): boolean {
  return isApprovedAdmin(account ?? null);
}
