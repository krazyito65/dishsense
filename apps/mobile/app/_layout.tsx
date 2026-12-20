import { CURRENT_DISCLAIMER_VERSION } from "@dishsense/shared";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { Stack, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import {
  MOBILE_DISCLAIMER_STORAGE_KEY,
  MobileDisclaimerGate,
} from "../src/components/MobileDisclaimerGate";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

export default function RootLayout() {
  const router = useRouter();
  const [disclaimerChecked, setDisclaimerChecked] = useState(false);
  const [accepted, setAccepted] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(MOBILE_DISCLAIMER_STORAGE_KEY)
      .then((val) => {
        setAccepted(val === CURRENT_DISCLAIMER_VERSION);
      })
      .finally(() => setDisclaimerChecked(true));
  }, []);

  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as {
        type?: string;
        entryId?: string;
      };
      if (data.type === "needs_clarification" && data.entryId) {
        router.push(`/clarify/${encodeURIComponent(data.entryId)}`);
      }
    });
    return () => sub.remove();
  }, [router]);

  if (!disclaimerChecked) {
    return null;
  }

  if (!accepted) {
    return <MobileDisclaimerGate onAccepted={() => setAccepted(true)} />;
  }

  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: "#020617" },
        headerTintColor: "#f8fafc",
        contentStyle: { backgroundColor: "#020617" },
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="clarify/[id]" options={{ title: "Clarify & Edit Meal" }} />
    </Stack>
  );
}
