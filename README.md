# DishSense

**DishSense** is an AI-driven, open-source food and water logging platform designed to replace rigid ingredient-splitting trackers. Describe meals naturally (*"Panda Express orange chicken and half chow mein"*), speak them aloud, scan barcodes, or attach meal photos—and let a **local, idle-aware Ollama model** analyze whole dishes and ground nutrition against **Open Food Facts** and **USDA FoodData Central** without paying per-token API fees or slowing down your desktop PC.

## Architecture

- **Web Dashboard & Doctor Portal (`apps/web`):** React 19, TypeScript, Vite 8, Tailwind CSS v4, Recharts. Works out of the box in a **Local Demo Sandbox** before Firebase is configured.
- **Android Mobile App (`apps/mobile`, iOS-ready):** Expo 58, React Native 0.89, Expo Router. Supports live on-device speech-to-text, raw voice memo uploads (transcribed locally via `faster-whisper`), native barcode scanning, client-compressed meal photos, quick water logging, and clarifying-question push deep links.
- **Cloud Backend (`functions/`, Firebase rules):** Node.js 24 2nd Gen Cloud Functions, strict **UTC** Firestore storage, `us-central1` Cloud Storage (5 GB Always Free tier), multi-OAuth federated login & account linking, **256-bit CSPRNG + `SHA3-256` revocable doctor share URLs**, and a full **Delete Account** erasure cascade.
- **Local AI Worker (`worker/`):** Python 3.15+ managed by `uv`. Strict idle + game/GPU guard (`>=10m` mouse/keyboard idle, blocklisted games & high GPU load pause execution even on manual force), `faster-whisper` transcription, SQLite-cached nutrition grounding, structured-output `gemma3:12b` Ollama vision + JSON pipeline, and mandatory `keep_alive: 0` VRAM eviction.
- **Shared Domain (`packages/shared`):** Zod v4 schemas, strict UTC/local-timezone bucketing utilities, unit conversions (`fl oz ↔ mL`, `mg sodium ↔ g salt`), configurable goal/limit presets, period-over-period comparison analytics, CSV/formula-safe exporters, and a pure-TypeScript NIST `SHA3-256` helper.

## Quickstart

### Prerequisites
- **Node.js `>= 24`** (see `.nvmrc`) and npm 12+
- **Python `>= 3.15`** and **[uv](https://docs.astral.sh/uv/)** (`>= 0.14`)
- **Ollama** running locally on `http://127.0.0.1:11434` (`ollama pull gemma3:12b`)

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

### 4. Local Worker Usage (Windows 11 PC or macOS Apple Silicon)
```powershell
cd worker
cp .env.example .env
uv run python -m dishsense_worker.daemon --once --dry-run
# Benchmark candidate Ollama vision models against golden dishes:
uv run python scripts/benchmark_models.py --models gemma3:12b
```
- **Windows background task:** `powershell -ExecutionPolicy Bypass -File worker/scripts/register-windows-task.ps1`
- **macOS `launchd` template:** `worker/scripts/org.dishsense.worker.plist`

## Core Invariants
1. **UTC Storage / Local Display:** All backend timestamps are ISO-8601 UTC (`...Z`). Frontends bucket daily totals and render times in the viewer's local IANA timezone.
2. **Post-Quantum Share Tokens:** Share URLs use 256-bit CSPRNG tokens (32 random bytes, 43 base64url chars); Firestore indexes only the **NIST `SHA3-256`** digest.
3. **Whole-Dish Parsing:** Composite dishes (*"orange chicken"*) stay one culinary entry rather than splitting into raw ingredients.
4. **Zero Gaming Impact:** `keep_alive: 0` unloads Ollama VRAM after every batch, and active games / GPU loads pause processing even when `"Process Now"` is clicked.
5. **Total Account Erasure:** Settings → **Danger Zone → Delete Account** re-authenticates, removes all share tokens, recursively deletes Firestore user data, wipes Cloud Storage files, removes `accountDirectory/{uid}`, and deletes the Auth record.
6. **Zero-Knowledge Admin Governance:** Instances start in **Invite-Only** mode; the very first OAuth user to sign in is atomically promoted to `admin`. Admins can toggle **Invite-Only ↔ Open Enrollment**, manage pre-approved invites, promote/demote admins, and approve/disable/ban/delete accounts—**without** ever gaining read access to any user's meals, water logs, photos, or nutrition goals.

## Agentic Documentation & Future Upgrades
DishSense ships with hierarchical `AGENTS.md` instructions, `docs/architecture/stack-manifest.json`, and progressive-disclosure skills under `.agents/skills/`:
- `tech-radar-upgrade`: Evaluate newer Ollama vision models, ASR engines, runtimes, or PQC standards using reproducible benchmarks.
- `local-worker-ops`: Tune idle/game guards, run benchmarks, or migrate between Windows and Mac mini M3.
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
