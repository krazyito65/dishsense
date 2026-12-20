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
  userInterfaceStyle: "automatic",
  icon: "./assets/icon.png",
  splash: {
    image: "./assets/splash-icon.png",
    resizeMode: "contain",
    backgroundColor: "#FAF8F5",
  },
  android: {
    package: androidPackage,
    versionCode: Number(process.env.EXPO_PUBLIC_ANDROID_VERSION_CODE || 1),
    adaptiveIcon: {
      foregroundImage: "./assets/adaptive-icon.png",
      backgroundColor: "#0F766E",
    },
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
    "expo-web-browser",
    "expo-camera",
    "expo-audio",
    "expo-notifications",
    "expo-speech-recognition",
    "./plugins/withRn089MainActivityFix",
    "./plugins/withReleaseSigning",
  ],
  experiments: {
    typedRoutes: false,
  },
};

export default config;
