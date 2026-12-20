# Mobile App Rules (`apps/mobile/`)
- Stack: Expo 58, React Native 0.89, Expo Router 58, TypeScript.
- Target Android first while keeping all configs (`app.config.ts`) and permissions iOS-ready.
- Never hardcode package IDs or personal identifiers; read `EXPO_PUBLIC_*` env variables with generic `org.dishsense.app` defaults.
- Compress meal photos (`<= 1280px` JPEG) via `expo-image-manipulator` prior to Cloud Storage upload.
- Emit strict UTC ISO-8601 (`...Z`) timestamps for all queued meals, water logs, and clarification answers.
