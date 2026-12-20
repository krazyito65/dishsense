import { hasAcceptedCurrentDisclaimer } from "@dishsense/shared";
import * as Notifications from "expo-notifications";
import { Stack, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { MobileDisclaimerGate } from "../src/components/MobileDisclaimerGate";
import { MobileSessionProvider, useMobileSession } from "../src/lib/mobileSessionContext";
import { MobileThemeProvider, useMobileTheme } from "../src/lib/mobileThemeContext";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

function RootNavigator() {
  const router = useRouter();
  const { mode: themeMode, colors, toggle } = useMobileTheme();
  const {
    mode,
    loading,
    signingIn,
    authError,
    account,
    profile,
    refresh,
    signIn,
    signOut,
    acceptDisclaimer,
  } = useMobileSession();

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

  if (loading) {
    return (
      <View style={[styles.centered, { backgroundColor: colors.canvas }]}>
        <StatusBar style={themeMode === "dark" ? "light" : "dark"} />
        <View style={[styles.logoBadge, { backgroundColor: colors.tealSoft }]}>
          <Text style={[styles.logoText, { color: colors.tealText }]}>DS</Text>
        </View>
        <Text style={[styles.brandTitle, { color: colors.textPrimary }]}>DishSense</Text>
        <Text style={[styles.brandSub, { color: colors.textMuted }]}>Opening your journal...</Text>
        <ActivityIndicator style={{ marginTop: 18 }} color={colors.teal} />
      </View>
    );
  }

  // Unauthenticated Google Sign-In Gate
  if (mode === "firebase" && !account) {
    return (
      <View style={[styles.centered, { backgroundColor: colors.canvas }]}>
        <StatusBar style={themeMode === "dark" ? "light" : "dark"} />
        <View
          style={[
            styles.gateCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View style={[styles.logoBadge, { backgroundColor: colors.tealSoft }]}>
            <Text style={[styles.logoText, { color: colors.tealText }]}>DS</Text>
          </View>
          <Text style={[styles.gateTitle, { color: colors.textPrimary }]}>DishSense</Text>
          <Text style={[styles.gateSub, { color: colors.textSecondary }]}>
            A calm, everyday food and water journal that understands whole meals.
          </Text>

          {authError && (
            <View
              style={[
                styles.errorBox,
                { backgroundColor: colors.roseSoft, borderColor: colors.roseBorder },
              ]}
            >
              <Text style={[styles.errorText, { color: colors.roseText }]}>{authError}</Text>
            </View>
          )}

          <Pressable
            style={[
              styles.primaryBtn,
              { backgroundColor: colors.teal },
              signingIn && { opacity: 0.6 },
            ]}
            disabled={signingIn}
            onPress={() => void signIn()}
          >
            <Text style={styles.primaryBtnText}>
              {signingIn ? "Signing in..." : "Continue with Google"}
            </Text>
          </Pressable>

          <Pressable style={styles.themeLink} onPress={toggle}>
            <Text style={[styles.themeLinkText, { color: colors.textMuted }]}>
              {themeMode === "light" ? "Switch to Dark" : "Switch to Light"}
            </Text>
          </Pressable>
        </View>
      </View>
    );
  }

  // Invite-Only Pending Approval Gate
  if (account?.accountStatus === "pending_approval") {
    return (
      <View style={[styles.centered, { backgroundColor: colors.canvas }]}>
        <StatusBar style={themeMode === "dark" ? "light" : "dark"} />
        <View
          style={[
            styles.gateCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.gateTitle, { color: colors.textPrimary }]}>
            Waiting for approval
          </Text>
          <Text style={[styles.gateSub, { color: colors.textSecondary }]}>
            This DishSense journal is invite-only. An administrator will approve your account
            before you start logging.
          </Text>
          <View style={styles.btnRow}>
            <Pressable
              style={[styles.primaryBtn, { backgroundColor: colors.teal, flex: 1 }]}
              onPress={() => void refresh()}
            >
              <Text style={styles.primaryBtnText}>Check again</Text>
            </Pressable>
            <Pressable
              style={[
                styles.secondaryBtn,
                { borderColor: colors.border, backgroundColor: colors.surfaceMuted },
              ]}
              onPress={() => void signOut()}
            >
              <Text style={[styles.secondaryBtnText, { color: colors.textPrimary }]}>Sign Out</Text>
            </Pressable>
          </View>
        </View>
      </View>
    );
  }

  // Disabled / Banned Gate
  if (account?.accountStatus === "disabled" || account?.accountStatus === "banned") {
    const isBanned = account.accountStatus === "banned";
    return (
      <View style={[styles.centered, { backgroundColor: colors.canvas }]}>
        <StatusBar style={themeMode === "dark" ? "light" : "dark"} />
        <View
          style={[
            styles.gateCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.gateTitle, { color: colors.roseText }]}>
            {isBanned ? "Account banned" : "Account disabled"}
          </Text>
          <Text style={[styles.gateSub, { color: colors.textSecondary }]}>
            {account.statusReason ||
              (isBanned
                ? "This account can no longer access DishSense."
                : "This account is currently paused by an administrator.")}
          </Text>
          <Pressable
            style={[
              styles.secondaryBtn,
              { borderColor: colors.border, backgroundColor: colors.surfaceMuted, width: "100%" },
            ]}
            onPress={() => void signOut()}
          >
            <Text style={[styles.secondaryBtnText, { color: colors.textPrimary }]}>Sign Out</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  if (profile && !hasAcceptedCurrentDisclaimer(profile)) {
    return (
      <>
        <StatusBar style={themeMode === "dark" ? "light" : "dark"} />
        <MobileDisclaimerGate
          onAccept={acceptDisclaimer}
          onAccepted={() => {
            void refresh();
          }}
        />
      </>
    );
  }

  return (
    <>
      <StatusBar style={themeMode === "dark" ? "light" : "dark"} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.surface },
          headerTintColor: colors.textPrimary,
          headerShadowVisible: false,
          contentStyle: { backgroundColor: colors.canvas },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="auth-callback" options={{ headerShown: false }} />
        <Stack.Screen name="clarify/[id]" options={{ title: "Quick Question" }} />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <MobileThemeProvider>
      <MobileSessionProvider>
        <RootNavigator />
      </MobileSessionProvider>
    </MobileThemeProvider>
  );
}

const styles = StyleSheet.create({
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
  },
  logoBadge: {
    width: 56,
    height: 56,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  logoText: {
    fontSize: 20,
    fontWeight: "800",
    letterSpacing: -0.5,
  },
  brandTitle: {
    marginTop: 14,
    fontSize: 20,
    fontWeight: "700",
  },
  brandSub: {
    marginTop: 4,
    fontSize: 13,
  },
  gateCard: {
    width: "100%",
    maxWidth: 400,
    borderRadius: 28,
    borderWidth: 1,
    padding: 26,
    alignItems: "center",
    gap: 12,
  },
  gateTitle: {
    fontSize: 22,
    fontWeight: "700",
    textAlign: "center",
  },
  gateSub: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: "center",
  },
  errorBox: {
    width: "100%",
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
  },
  errorText: {
    fontSize: 12,
    lineHeight: 17,
  },
  primaryBtn: {
    width: "100%",
    borderRadius: 999,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 4,
  },
  primaryBtnText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
  },
  secondaryBtn: {
    borderRadius: 999,
    borderWidth: 1,
    paddingVertical: 13,
    paddingHorizontal: 18,
    alignItems: "center",
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: "600",
  },
  btnRow: {
    flexDirection: "row",
    gap: 10,
    width: "100%",
    marginTop: 4,
  },
  themeLink: {
    paddingTop: 6,
  },
  themeLinkText: {
    fontSize: 12,
    fontWeight: "500",
  },
});
