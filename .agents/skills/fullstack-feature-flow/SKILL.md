---
name: fullstack-feature-flow
description: >-
  Use this skill when adding a new nutrition metric, meal capture modality, goal
  mode, export column, or doctor report feature across DishSense's shared,
  functions, web, mobile, and Python worker layers.
---

# Fullstack Feature Flow

Follow this exact order so every client and the local AI worker stay in sync:

1. **`packages/shared`:** Update `MetricKeySchema`, `METRIC_LABELS`, `NutrientProfileSchema`, `GOAL_PRESETS`, `analytics.ts` (aggregations, comparisons, CSV exporters), and `tests/shared.test.ts`. Build with `npm run build:shared`.
2. **`worker/`:** Update Pydantic structured-output schema (`ollama_pipeline.py`), nutrition grounding (`nutrition_grounding.py`), golden regression cases (`tests/golden_meals.json`), and unit tests.
3. **`functions/`:** Update `shareApi.ts` if the field must appear on read-only `/share/:token` reports, and confirm `accountDeletion.ts` still erases any new subcollection or Storage prefix.
4. **`apps/web/`:** Update Dashboard cards/capture form, Analytics/Period Comparison charts, printable Doctor Report table, and Demo Sandbox sample data. Ensure timestamps use viewer local IANA timezone (`getLocalDayKey`).
5. **`apps/mobile/`:** Update Today cards, Log Meal capture screen, Clarification/Edit screen, and Settings. Keep all timestamps serialized as UTC ISO-8601 (`...Z`).
6. **Verify Everything:**
   ```powershell
   npm run check:secrets
   npm run typecheck
   npm test
   npm run build --workspace=@dishsense/web
   cd worker; uv run ruff check src tests scripts; uv run mypy src; uv run pytest
   ```
