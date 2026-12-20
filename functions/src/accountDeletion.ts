export interface VerifiedAuthToken {
  uid: string;
  auth_time: number; // Unix epoch seconds
  sign_in_provider?: string;
}

export interface AccountDeletionDeps {
  getNowEpochSec: () => number;
  deleteShareTokensForUser: (uid: string) => Promise<number>;
  recursiveDeleteUserDoc: (uid: string) => Promise<void>;
  deleteStoragePrefix: (prefix: string) => Promise<void>;
  deleteDirectoryEntry?: (uid: string) => Promise<void>;
  resetEnrollmentIfEmpty?: () => Promise<void>;
  revokeAndDeleteAuthUser: (uid: string) => Promise<void>;
}

export interface AccountDeletionResult {
  status: number;
  body: Record<string, unknown>;
}

export const MAX_REAUTH_AGE_SECONDS = 300; // 5 minutes

export async function handleDeleteUserAccount(
  deps: AccountDeletionDeps,
  params: {
    authTokenPayload: VerifiedAuthToken | null;
    confirmationText?: string;
  },
): Promise<AccountDeletionResult> {
  if (!params.authTokenPayload?.uid) {
    return { status: 401, body: { error: "UNAUTHENTICATED" } };
  }
  const { uid, auth_time: authTime, sign_in_provider: provider } = params.authTokenPayload;
  if (provider === "anonymous" || provider === "password") {
    return { status: 403, body: { error: "FORBIDDEN_PROVIDER" } };
  }
  if (params.confirmationText !== "DELETE") {
    return { status: 400, body: { error: "CONFIRMATION_REQUIRED" } };
  }
  const nowSec = deps.getNowEpochSec();
  if (!Number.isFinite(authTime) || nowSec - authTime > MAX_REAUTH_AGE_SECONDS) {
    return { status: 401, body: { error: "REAUTH_REQUIRED" } };
  }

  // Order ensures share links become unusable first, then DB, media, directory, and Auth record.
  const deletedTokens = await deps.deleteShareTokensForUser(uid);
  await deps.recursiveDeleteUserDoc(uid);
  await deps.deleteStoragePrefix(`users/${uid}/`);
  if (deps.deleteDirectoryEntry) {
    await deps.deleteDirectoryEntry(uid);
  }
  if (deps.resetEnrollmentIfEmpty) {
    await deps.resetEnrollmentIfEmpty();
  }
  await deps.revokeAndDeleteAuthUser(uid);

  return {
    status: 200,
    body: {
      deleted: true,
      deletedShareTokens: deletedTokens,
    },
  };
}
