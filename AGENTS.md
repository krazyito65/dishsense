# DishSense — Agent Guide

**DishSense** is a generic, open-source AI food and water logging platform built as a monorepo:
- `packages/shared` (`@dishsense/shared`) — Zod v4 schemas, strict UTC/local-TZ utilities, unit conversions, `SHA3-256` token hashing, goal presets, Period-over-Period analytics, CSV formula-safe exporters, and AI backend config/pricing helpers.
- `functions` (`@dishsense/functions`) — Firebase Cloud Functions 2nd Gen (`nodejs24`): `getSharedLogData`, `deleteUserAccount`, `bootstrapAccountSession`, `adminManageAccounts` (including zero-knowledge backfill & `set_ai_backend` toggle), `onEntryQueued` (Blaze Cloud Gemini multimodal analyzer with `GEMINI_API_KEY` secret), `onEntryUpdated`, `onShareLinkWritten`.
- `apps/web` (`@dishsense/web`) — React 19 + Vite 8 + Tailwind CSS v4 + Recharts Light-mode-first dashboard (wide-screen Meal Journal, Day/Month/Year picker, selected-day water logging, structured Restaurant + Multi-Dish entry, collapsible **My Saved Foods** & **Past Foods** zero-AI instant quick-log/save/delete, plain-English macro labels, 90-day Activity Log, up to 8 meal photos + lightbox, **Admin → AI Processing Backend** toggle), zero-login all-11-nutrient granular `/share/:token` doctor portal, `/privacy`, `/mobile-auth`, and Local Demo Sandbox when `.env` is unset.
- `apps/mobile` (`@dishsense/mobile`) — Expo 58 + React Native 0.89 + Expo Router native Android app (iOS-ready) with local **Android Credential Manager** Google Sign-In (`modules/google-credential-auth`) + `/mobile-auth` fallback (`dishsense://auth-callback`), collapsible **My Saved Foods** & **Past Foods** zero-AI quick-log/save/delete, structured Restaurant + Multi-Dish entry, selected-day water logging, and up to 8 compressed meal photos per entry.
- `worker/` — Python `>=3.15` (`uv`) local idle/game-guarded AI worker (automatically yields when `systemConfig/aiBackend.mode == "cloud_gemini"`), `faster-whisper`, My Foods priority, offline USDA FTS5 DB `usda.db`, Open Food Facts + USDA FDC SQLite cache, optional PII-safe restaurant web grounding (Tavily / Brave / SearXNG), receipt PII pre-parser, hybrid Ollama `qwen3.5:9b` vision + `gemma3:12b` synthesis with `keep_alive: 0`, optional `LLM_PROVIDER=gemini` (`GeminiDishAnalyzer`), `scripts/benchmark_gemini_matrix.py`, and 90-day `auditLogs`.

## Non-Negotiable Invariants
1. **Strict UTC Storage / Local Display:** All timestamps written to Firestore, APIs, Storage metadata, and the worker MUST be ISO-8601 UTC strings ending in `Z` (`packages/shared/src/time.ts`). Frontends convert and bucket calendar days in the viewer's local IANA timezone.
2. **Whole-Dish Parsing:** Never split composite dishes (e.g., `"orange chicken"` stays one culinary dish, never `"orange"` + `"chicken"`). Keep regression tests in `worker/tests/golden_meals.json`.
3. **Zero PC / Gaming Burden:** `worker/` MUST enforce input-idle + game/GPU guards (active games/high GPU load pause even `forceProcess: true`) and call `evict_vram()` (`keep_alive: 0`) in `finally:` blocks so idle VRAM stays `0 MiB`. Only approved Admins may set `forceProcess: true` ("Analyze right away" / "Analyze now" / "Process Now"), enforced across Web UI, Mobile UI, `firestore.rules`, and `worker/`.
4. **Post-Quantum Share Tokens:** Share URLs use 32-byte (256-bit) CSPRNG base64url tokens; only the **NIST `SHA3-256`** hex digest is persisted in `shareTokens/{tokenHash}` (Server Admin SDK only).
5. **Multi-OAuth Extensibility:** Rules require federated OAuth (`sign_in_provider != 'anonymous' && sign_in_provider != 'password'`). Never hardcode Google-only assumptions in rules or registries; keep account linking (`linkWithPopup`) working on a single `uid`.
6. **Complete Account Deletion:** Settings -> Delete Account (`POST /api/account/delete`) must require fresh re-auth (`auth_time <= 300s`) + `"DELETE"` confirmation, then purge `shareTokens`, `users/{uid}` recursively, Cloud Storage `users/{uid}/`, `accountDirectory/{uid}`, and Firebase Auth user (resetting `systemConfig/enrollment` if zero accounts remain).
7. **Zero-Knowledge Admin Governance & Invite-Only Default:** Enrollment defaults to `"invite_only"` with atomic first-user Admin bootstrap (`POST /api/auth/bootstrap`). Admins can toggle `"invite_only"` ↔ `"open"`, pre-approve invites, manage admin roles (protecting the last active admin), and approve/disable/ban/delete accounts (`POST /api/admin/action`), **but MUST NEVER read any user's `/users/{uid}/**` health data or Storage media** without an explicit Share Link.
8. **Zero Personal Data in Git:** Never commit personal names, emails, project IDs, API keys, or `.env` / `service-account*.json` files. Run `npm run check:secrets` before committing.
9. **Apache-2.0 & 3-Layer Disclaimers:** Preserve `LICENSE` (`Apache-2.0`), `NOTICE`, `DISCLAIMER.md`, first-login consent gates (`disclaimerAcceptedVersion` + `disclaimerAcceptedAtUtc`), and the clinical/non-HIPAA/no-security-guarantee banner on `/share/:token` and printable Doctor PDF reports.
10. **No Weight Tracking & Plain-English Macro Labels:** Never add body-weight logging or tracking (the Mifflin-St Jeor target calculator is strictly ephemeral). Spell out macro names and units in UI cards, pills, and headers (`calories`, `protein`, `carbs`, `fat`, `saturated fat`, `cholesterol`, `sodium`, `Weekday`, `Weekend`) rather than abbreviations (`P`, `C`, `F`, `Na`, `Cal`, `kcal`, `Sat Fat`, `Chol`, `wd`, `we`).
11. **Keep Docs & Privacy Disclosures Current:** Whenever changing user-facing features, AI/third-party data flows (Cloud Gemini, local Ollama, web search grounding, OAuth, push notifications, storage retention, or deletion), or setup/deploy flows, proactively check and update `README.md`, `AGENTS.md`, `apps/web/src/pages/PrivacyPolicyPage.tsx`, and `packages/shared/src/disclaimer.ts` (and flag if Play Store Data Safety or `CURRENT_DISCLAIMER_VERSION` needs updating).

## Preferred Workflow (Antigravity CLI & Generic Agents)
- For multi-file architectural changes, align via `/plan` before editing.
- Load specialized runbooks from `.agents/skills/` on demand:
  - `tech-radar-upgrade`: Evaluate newer Ollama models, runtimes, or dependencies against `docs/architecture/stack-manifest.json`.
  - `local-worker-ops`: Test, benchmark, tune idle/game guards, or migrate Windows ↔ macOS Apple Silicon.
  - `firebase-ops-and-security`: Configure Blaze free tier (`us-central1` Storage), multi-OAuth, `SHA3-256` tokens, and erasure audits.
  - `fullstack-feature-flow`: Add nutrition metrics, capture modalities, or report views across all workspaces.

## Verification Commands
```powershell
npm run check:secrets
npm run build:shared
npm run typecheck
npm test
npm run build --workspace=@dishsense/web
cd worker; uv run ruff check src tests scripts; uv run mypy src; uv run pytest
```
