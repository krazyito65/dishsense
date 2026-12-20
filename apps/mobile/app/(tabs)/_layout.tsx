import { Tabs } from "expo-router";
import { Pressable, StyleSheet, Text } from "react-native";
import { useMobileSession } from "../../src/lib/mobileSessionContext";
import { useMobileTheme } from "../../src/lib/mobileThemeContext";

export default function TabsLayout() {
  const { mode, colors, toggle } = useMobileTheme();
  const { isAdmin } = useMobileSession();

  return (
    <Tabs
      screenOptions={{
        headerStyle: {
          backgroundColor: colors.surface,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        },
        headerTintColor: colors.textPrimary,
        headerTitleStyle: { fontWeight: "700", fontSize: 17 },
        headerShadowVisible: false,
        headerRight: () => (
          <Pressable
            onPress={toggle}
            accessibilityLabel="Toggle light or dark mode"
            style={[
              styles.themeBtn,
              {
                backgroundColor: colors.surfaceMuted,
                borderColor: colors.border,
              },
            ]}
          >
            <Text style={[styles.themeBtnText, { color: colors.textSecondary }]}>
              {mode === "light" ? "Dark" : "Light"}
            </Text>
          </Pressable>
        ),
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          borderTopWidth: 1,
        },
        tabBarActiveTintColor: colors.teal,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarLabelStyle: { fontSize: 11, fontWeight: "600" },
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Today" }} />
      <Tabs.Screen name="log" options={{ title: "Log Meal" }} />
      <Tabs.Screen name="settings" options={{ title: "Settings" }} />
      <Tabs.Screen
        name="admin"
        options={{
          title: "Admin",
          href: isAdmin ? undefined : null,
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  themeBtn: {
    marginRight: 14,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  themeBtnText: {
    fontSize: 12,
    fontWeight: "600",
  },
});
