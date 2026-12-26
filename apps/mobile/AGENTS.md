# Mobile App Rules (`apps/mobile/`)
- Stack: Expo 58, React Native 0.89, Expo Router 58, TypeScript.
- Target Android first while keeping all configs (`app.config.ts`) and permissions iOS-ready.
- Never hardcode package IDs or personal identifiers; read `EXPO_PUBLIC_*` env variables with generic `org.dishsense.app` defaults.
- Authenticate via the first-party `/mobile-auth` browser bridge returning `dishsense://auth-callback` (using `expo-web-browser`, not `expo-auth-session`).
- Support up to `MAX_PHOTOS_PER_ENTRY = 8` compressed meal photos (`<= 1280px` JPEG) via `expo-image-manipulator` prior to Cloud Storage upload.
- Use plain-English spelled-out macro labels on cards and never add weight tracking.
- Play Store release builds run via `.github/workflows/build-android.yml` on `main` pushes touching `apps/mobile/**`, `packages/shared/**`, or `.github/workflows/build-android.yml`, as well as on `v*` tags, published releases, or manual `workflow_dispatch`.
- Emit strict UTC ISO-8601 (`...Z`) timestamps for all queued meals, water logs, and clarification answers.
