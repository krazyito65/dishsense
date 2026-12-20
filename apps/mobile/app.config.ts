import type { ExpoConfig } from "expo/config";

const appName = process.env.EXPO_PUBLIC_APP_NAME ?? "DishSense";
const androidPackage = process.env.EXPO_PUBLIC_ANDROID_PACKAGE ?? "org.dishsense.app";
const iosBundleId = process.env.EXPO_PUBLIC_IOS_BUNDLE_ID ?? "org.dishsense.app";

const config: ExpoConfig = {
  name: appName,
  slug: "dishsense",
  scheme: "dishsense",
  version: "0.1.0",
  orientation: "portrait",
  userInterfaceStyle: "dark",
  android: {
    package: androidPackage,
    permissions: [
      "CAMERA",
      "RECORD_AUDIO",
      "POST_NOTIFICATIONS",
    ],
  },
  ios: {
    bundleIdentifier: iosBundleId,
    supportsTablet: true,
    infoPlist: {
      NSCameraUsageDescription: "Scan food barcodes and capture meal photos for nutrition analysis.",
      NSMicrophoneUsageDescription: "Dictate meals or record voice notes for local Whisper transcription.",
      NSSpeechRecognitionUsageDescription: "Convert spoken meal descriptions to text on your device.",
    },
  },
  plugins: [
    "expo-router",
    "expo-camera",
    "expo-audio",
    "expo-notifications",
    "expo-speech-recognition",
  ],
  experiments: {
    typedRoutes: false,
  },
};

export default config;
