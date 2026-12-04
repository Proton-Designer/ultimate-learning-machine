import { Redirect, Tabs } from "expo-router";

import { Loading, Screen } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { colors } from "@/lib/theme";

// The web's four main places, as tabs at the bottom. Signed out, every tab goes to sign-in.
export default function TabsLayout() {
  const { session, loading } = useAuth();
  if (loading)
    return (
      <Screen>
        <Loading />
      </Screen>
    );
  if (!session) return <Redirect href="/login" />;
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: { backgroundColor: colors.background, borderTopColor: colors.border },
        tabBarActiveTintColor: colors.foreground,
        tabBarInactiveTintColor: colors.mutedForeground,
        // words only: with no icon given, a hidden "⏷" stands in for it and is still read out with the tab's name
        tabBarIcon: () => null,
        tabBarIconStyle: { display: "none" },
        tabBarLabelStyle: { fontSize: 15, fontWeight: "500" },
        tabBarItemStyle: { justifyContent: "center" },
      }}>
      <Tabs.Screen name="library" options={{ title: "Library" }} />
      <Tabs.Screen name="review" options={{ title: "Review" }} />
      <Tabs.Screen name="feed" options={{ title: "Feed" }} />
      <Tabs.Screen name="settings" options={{ title: "Settings" }} />
    </Tabs>
  );
}
