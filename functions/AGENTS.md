# Cloud Functions Rules (`functions/`)
- Target 2nd Gen Cloud Functions on `nodejs24` in `us-central1`.
- Export pure dependency-injected handlers (`handleGetSharedLogData`, `handleDeleteUserAccount`, `buildClarificationNotification`) alongside Firebase triggers so tests run cleanly on Node 24 even without JDK 21+.
- Never expose `shareTokens` directly to client SDKs. Hash tokens strictly with `hashShareToken()` (`SHA3-256` over 256-bit base64url tokens).
- `deleteUserAccount` must verify `confirmationText === "DELETE"` and `auth_time <= 300s` before purging `shareTokens`, Firestore `recursiveDelete`, Storage prefix `users/{uid}/`, `accountDirectory/{uid}`, and Auth user.
- `bootstrapAccountSession` (`POST /api/auth/bootstrap`) atomically grants the very first OAuth account `role: "admin"` + `accountStatus: "approved"` while defaulting `systemConfig/enrollment` to `"invite_only"`.
- `adminManageAccounts` (`POST /api/admin/action`) MUST remain zero-knowledge: never add methods that read `/users/{uid}/**` content. Protect the last active admin from demotion, disable, ban, or deletion (when other accounts exist). Supports `backfill_all_entries` returning aggregate counts only and skipping `userEdited` entries by default.
- `onShareLinkWritten` syncs owner-writable `users/{uid}/shareLinks/{linkId}` mutations into the server-only `shareTokens/{tokenHash}` lookup index.
- `getSharedLogData` must reject share links when `accountDirectory/{ownerUid}.accountStatus !== "approved"`.
