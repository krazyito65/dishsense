---
name: firebase-ops-and-security
description: >-
  Use this skill when setting up Firebase Blaze free-tier resources, deploying
  rules or Cloud Functions, adding secondary OAuth providers for account linking,
  auditing SHA3-256 share links, or verifying full Delete Account data erasure.
---

# Firebase Ops & Security Runbook

## Free-Tier Checklist (Stay at ~\$0/month)
- Use a dedicated Firebase project with a **\$2/month budget alert**.
- Provision Cloud Storage in **`us-central1`** (5 GB Always Free tier).
- Ensure `.firebaserc` maps `targets.<project-id>.hosting.app` to match `firebase.json`'s `"target": "app"`.
- Verify clients compress meal photos to `<= 1280px` JPEG/WebP (`~100–150 KB`) and `worker/` deletes temporary raw voice memos after transcription (`DELETE_AUDIO_AFTER_TRANSCRIBE=true`).

## Adding a Secondary OAuth Provider
1. Enable the provider (Apple, GitHub, Microsoft, or OIDC) in Firebase Authentication Console.
2. Enable the matching flag in `.env` (e.g., `VITE_ENABLE_GITHUB_OAUTH=true`).
3. Confirm Web account linking lives in `apps/web/src/auth/AuthProviderRegistry.ts` (`linkWithPopup` onto the existing `uid`). Mobile authentication uses the first-party `/mobile-auth` browser bridge in `apps/mobile/src/auth/mobileAuth.ts` (`dishsense://auth-callback`).
4. Never relax `firestore.rules` or `storage.rules` to allow `anonymous` or `password` sign-in providers.

## Admin Governance, Invite-Only Default & Zero-Knowledge Privacy
- Fresh deployments start in `invite_only` mode. The very first federated OAuth account to hit `POST /api/auth/bootstrap` is atomically promoted to `role: "admin"` and `accountStatus: "approved"`.
- Subsequent sign-ups become `pending_approval` (unless pre-invited via `preApprovedInvites` or when enrollment is toggled to `open`).
- Banned UIDs and SHA3-256 email hashes in `bannedIdentities` stay blocked even under `open` enrollment.
- **Privacy Audit:** Confirm `firestore.rules` and `storage.rules` NEVER grant `isActiveAdmin()` read/write access under `/users/{uid}` or its subcollections.

## Security & Erasure Audits
- Share URLs MUST carry 32-byte (256-bit) base64url tokens hashed with `SHA3-256` into server-only `shareTokens/{tokenHash}`.
- `POST /api/account/delete` MUST check `confirmationText === "DELETE"` and `auth_time <= 300s`, then delete `shareTokens`, `users/{uid}` recursively (including `entries`, `waterLogs`, `shareLinks`, `customFoods`, and 90-day TTL `auditLogs`), Storage prefix `users/{uid}/`, `accountDirectory/{uid}`, and the Firebase Auth user.
- Run before deploying:
  ```powershell
  npm run check:secrets
  npm test --workspace=@dishsense/functions
  ```
