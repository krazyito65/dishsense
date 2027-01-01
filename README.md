# DishSense

**DishSense** is an AI-driven, open-source food and water logging platform designed to replace rigid ingredient-splitting trackers. Describe meals naturally (*"Panda Express orange chicken and half chow mein"*), list structured restaurant dishes, speak them aloud, scan barcodes, or attach meal photos—and analyze whole dishes grounded against **My Foods**, **Open Food Facts**, and **USDA FoodData Central** using either a **local, idle-aware Ollama worker** (\$0/month, fully private) or an optional **Firebase Blaze Cloud Gemini** backend (`gemini-helium`, `gemini-4-neon`, `gemini-2.5-flash`) toggled live from the Admin panel.

## Architecture

- **Web Dashboard & Doctor Portal (`apps/web`):** React 19, TypeScript, Vite 8, Tailwind CSS v4, Recharts. Light-mode-first Warm Minimalist UI (with Warm Dark toggle), responsive wide-screen Meal Journal layout, **Calendar Day/Month/Year picker** with data-indicator dots, selected-day water logging, plain-English spelled-out macro labels (no weight tracking), structured **Restaurant + Multi-Dish** meal entry, collapsible **My Saved Foods** & **Past Foods** (zero-AI instant quick-log `0.5×–10×` servings, one-tap Save from Past Foods, delete), effective-dated **Goal History** with an ephemeral Mifflin-St Jeor target calculator, **90-day Activity / Audit Log**, up to **8 meal photos** with lightbox viewer, **Admin → AI Processing Backend** live toggle (`Local Worker ↔ Blaze Cloud Gemini`), **all-11-nutrient granular Share Portal & Reports** (interactive nutrient explorer, nutrient-selectable Top 10 foods and meal timing, expandable daily breakdown, searchable Meal-by-Meal Explorer, viewer unit/timezone toggles, full-10-nutrient CSV exports), public `/privacy` page, and `/mobile-auth` OAuth bridge. Works out of the box in a **Local Demo Sandbox** before Firebase is configured.
- **Android Mobile App (`apps/mobile`, iOS-ready):** Expo 58, React Native 0.89, Expo Router. Signs in via a local **Android Credential Manager** Expo module (`modules/google-credential-auth`, native 1-tap system bottom sheet, zero browser redirect) with automatic fallback to the `/mobile-auth` browser bridge (`dishsense://auth-callback`). Supports collapsible **My Saved Foods** & **Past Foods** zero-AI quick-log/save/delete, structured **Restaurant + Multi-Dish** entry, live on-device speech-to-text, raw voice memo uploads (transcribed via `faster-whisper` or Cloud Gemini), native barcode scanning, up to 8 client-compressed meal photos, selected-day quick water logging, clarifying-question push deep links, and Play Store release automation via `.github/workflows/build-android.yml`.
- **Cloud Backend (`functions/`, Firebase rules):** Node.js 24 2nd Gen Cloud Functions (`getSharedLogData`, `deleteUserAccount`, `bootstrapAccountSession`, `adminManageAccounts` with zero-knowledge backfill & live `set_ai_backend` toggle persisted in `systemConfig/aiBackend`, `onEntryQueued` single-pass multimodal Gemini API analyzer with `GEMINI_API_KEY` from Firebase Secret Manager / tunable thinking levels / optional Google Search grounding / token & cost audit logs, `onEntryUpdated`, `onShareLinkWritten`), Hosting target `"app"`, strict **UTC** Firestore storage with 90-day `auditLogs` TTL, `us-central1` Cloud Storage (5 GB Always Free tier), multi-OAuth federated login & account linking, **256-bit CSPRNG + `SHA3-256` revocable doctor share URLs**, and a full **Delete Account** erasure cascade.
- **Local AI Worker (`worker/`):** Python 3.15+ managed by `uv`. Automatically yields cleanly when `systemConfig/aiBackend.mode == "cloud_gemini"` (`--ignore-cloud-mode` override). Enforces strict idle + game/GPU guards (`>=10m` mouse/keyboard idle, blocklisted games & high GPU load pause execution even on manual force; CLI supports `--ignore-game-guard` for explicit one-off overrides), `faster-whisper` transcription, **My Foods** override priority, offline USDA FNDDS/SR/Foundation SQLite FTS5 DB (`scripts/build_usda_db.py`), dual-source Open Food Facts + USDA Branded conflict checks, optional PII-safe restaurant menu web grounding (Tavily / Brave / SearXNG, 30-day cached), receipt PII pre-parser, deterministic Python nutrient scaling, **hybrid Ollama vision + JSON pipeline** (`OLLAMA_VISION_MODEL=qwen3.5:9b` photo/OCR pre-pass + `OLLAMA_MODEL=gemma3:12b` structured JSON synthesis with mandatory `keep_alive: 0` VRAM eviction), and optional `LLM_PROVIDER=gemini` (`GeminiDishAnalyzer`) plus `scripts/benchmark_gemini_matrix.py`.
- **Shared Domain (`packages/shared`):** Zod v4 schemas, strict UTC/local-timezone bucketing utilities, unit conversions (`fl oz ↔ mL`, `mg sodium ↔ g salt`), configurable goal/limit presets, period-over-period comparison analytics, CSV/formula-safe exporters, and a pure-TypeScript NIST `SHA3-256` helper.

## Quickstart

### Prerequisites
- **Node.js `>= 24`** (see `.nvmrc`) and npm 12+
- **Python `>= 3.15`** and **[uv](https://docs.astral.sh/uv/)** (`>= 0.14`)
- **Ollama** running locally (natively or in WSL) reachable at `http://127.0.0.1:11434` (`ollama pull gemma3:12b`; optionally `ollama pull qwen3.5:9b` for hybrid photo/OCR pre-pass)

### 1. Run Locally (Zero-Config Demo Mode)
```powershell
npm install
npm run build:shared
npm run dev:web
```
Opening the Web dashboard without `.env` starts an interactive **Local Demo Sandbox** persisted in `localStorage` so you can test meal logging, period comparisons, CSV/PDF doctor reports, share links, and settings immediately.

### 2. Run Verification Suites
```powershell
npm run check:secrets
npm run build:shared
npm run typecheck
npm test
npm run build --workspace=@dishsense/web

cd worker
uv sync --dev
uv run ruff check src tests scripts
uv run mypy src
uv run pytest
```

### 3. Connect Your Dedicated Firebase Project (Blaze Free Tier)
Run the interactive setup script:
```powershell
powershell -ExecutionPolicy Bypass -File scripts/connect-firebase.ps1
```
Key tips to stay within **\$0/month** free-tier quotas on Firebase Blaze:
1. Set a **\$2/month Google Cloud billing budget alert**.
2. Provision **Cloud Storage specifically in `us-central1`** (qualifies for the 5 GB Always Free tier).
3. Enable **Google Sign-In** in Firebase Authentication (and optionally toggle Apple, GitHub, or Microsoft later for multi-OAuth account linking). Disable Anonymous and Email/Password providers.
4. Grab a free **USDA FoodData Central API key** at `fdc.nal.usda.gov/api-key-signup` and put it in `worker/.env`.
5. Keep your Firebase Admin Service Account JSON in git-ignored `worker/secrets/service-account.json`.

#### Optional: Blaze Cloud Gemini Backend
To switch seamlessly between your local worker and paid-tier Google Gemini (`gemini-helium`, `gemini-4-neon`, or `gemini-2.5-flash`) from **Admin → AI Processing Backend**:
1. Store your Google AI Studio API key in Firebase Secret Manager (enables the Secret Manager API automatically):
   ```powershell
   npx -y firebase-tools@latest functions:secrets:set GEMINI_API_KEY --project <YOUR_PROJECT_ID>
   ```
2. Grant your GitHub Actions deploy service account the **`Secret Manager Admin`** (`roles/secretmanager.admin`) IAM role so CI deployments of `onEntryQueued` can validate the secret.
3. Deploy Functions & Hosting, then toggle between **Local Worker** and **Blaze Cloud (Gemini API)** anytime in **Admin → AI Processing Backend**. *(Your local worker automatically yields while Cloud mode is active and resumes immediately when toggled back.)*

#### Optional: Native In-App Android Google Sign-In
To use Android's native 1-tap Credential Manager account sheet instead of redirecting to Chrome:
1. Register your Android app package name in **Firebase Console → Project settings → Your apps → Android** and add your **Google Play App Signing SHA-1** (plus your Upload key SHA-1 if sideloading APKs).
2. Add your project's OAuth **Web client ID** (`*.apps.googleusercontent.com`, from **Authentication → Sign-in method → Google → Web SDK configuration** or `firebase apps:sdkconfig ANDROID`) as the GitHub Actions secret `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`.
3. Rebuild & release via `.github/workflows/build-android.yml`. If the secret or SHA-1 isn't present, the app falls back automatically to `/mobile-auth`.

### 4. Local Worker Usage (Windows 11 PC or macOS Apple Silicon)
```powershell
cd worker
cp .env.example .env
# Optional: build offline USDA FNDDS/SR/Foundation SQLite FTS5 database
uv run python scripts/build_usda_db.py
uv run python -m dishsense_worker.daemon --once --dry-run
# One-off manual processing ignoring the active game guard:
# uv run python -m dishsense_worker.daemon --once --force --ignore-game-guard
# Benchmark candidate Ollama vision models against golden dishes:
uv run python scripts/benchmark_models.py --models gemma3:12b qwen3.5:9b
# Read-only Gemini model & thinking-level benchmark matrix with hard USD spend cap:
# uv run python scripts/benchmark_gemini_matrix.py --source golden --matrix gemini-helium:low gemini-4-neon:low --max-usd 5.00
```
- **Windows background task:** `powershell -ExecutionPolicy Bypass -File worker/scripts/register-windows-task.ps1`
- **macOS `launchd` template:** `worker/scripts/org.dishsense.worker.plist`

## Core Invariants
1. **UTC Storage / Local Display:** All backend timestamps are ISO-8601 UTC (`...Z`). Frontends bucket daily totals and render times in the viewer's local IANA timezone.
2. **Post-Quantum Share Tokens:** Share URLs use 256-bit CSPRNG tokens (32 random bytes, 43 base64url chars); Firestore indexes only the **NIST `SHA3-256`** digest.
3. **Whole-Dish Parsing:** Composite dishes (*"orange chicken"*) stay one culinary entry rather than splitting into raw ingredients.
4. **Zero Gaming Impact:** `keep_alive: 0` unloads Ollama VRAM after every batch, and active games / GPU loads pause processing even when Admin-only `"Analyze now"` / `"Process Now"` (`forceProcess: true`) is clicked.
5. **Total Account Erasure:** **Settings → Account & Data → Delete Account** (Web) or **Settings → Delete Account** (Mobile) re-authenticates, removes all share tokens, recursively deletes Firestore user data (`entries`, `waterLogs`, `shareLinks`, `customFoods`, `auditLogs`), wipes Cloud Storage files, removes `accountDirectory/{uid}`, and deletes the Auth record.
6. **In-App Admin Access Boundary:** Instances start in **Invite-Only** mode; the very first OAuth user to sign in is atomically promoted to `admin`. In-app admins can toggle **Invite-Only ↔ Open Enrollment**, manage pre-approved invites, promote/demote admins, and approve/disable/ban/delete accounts—**without** read access to any user's meals, water logs, photos, or nutrition goals inside the app or Admin API. *(DishSense is not end-to-end encrypted: the Firebase project owner and local AI worker host retain backend infrastructure access for operations and debugging.)*

## Agentic Documentation & Future Upgrades
DishSense ships with hierarchical `AGENTS.md` instructions, `docs/architecture/stack-manifest.json`, and progressive-disclosure skills under `.agents/skills/`:
- `tech-radar-upgrade`: Evaluate newer Ollama vision models, ASR engines, runtimes, or PQC standards using reproducible benchmarks.
- `local-worker-ops`: Tune idle/game guards, run benchmarks, or migrate between Windows and macOS Apple Silicon.
- `firebase-ops-and-security`: Emulator checks, free-tier hygiene, OAuth linking, and account deletion audits.
- `fullstack-feature-flow`: End-to-end feature guide across `shared` → `functions` → `web` → `mobile`.

## Medical, Non-HIPAA & Data Security Disclaimer
- **Not Medical Professionals / Not Medical Advice:** DishSense is an informational self-tracking tool, not a medical device, and does not provide medical or dietary advice.
- **AI & Database Estimates:** Local LLM, speech-to-text, Open Food Facts, and USDA outputs can hallucinate or be inaccurate—verify critically important nutrition details independently.
- **Not HIPAA-Compliant:** DishSense is **not HIPAA-compliant**, provides **no BAA**, and must not be used as regulated clinical/EHR infrastructure.
- **No Security or Availability Guarantee:** Provided **"AS IS"** with no guarantee against unauthorized access, breaches, leaked share URLs, or data loss. You input data at your own risk.

See [DISCLAIMER.md](./DISCLAIMER.md) and [NOTICE](./NOTICE) for full details.

## License
Licensed under the **Apache License, Version 2.0** — see [LICENSE](./LICENSE) and [NOTICE](./NOTICE). Apache-2.0 preserves copyright, patent retaliation, trademark exclusion, warranty/liability disclaimers, and mandatory `NOTICE` retention on redistributions.
