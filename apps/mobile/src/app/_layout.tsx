import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import * as SplashScreen from "expo-splash-screen";

import { AnimatedSplashOverlay } from "@/components/animated-icon";
import { UpdatePrompt } from "@/components/update-prompt";

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  useEffect(() => {
    SplashScreen.hideAsync();
  }, []);

  return (
    <>
      <StatusBar style="dark" />
      <AnimatedSplashOverlay />
      <UpdatePrompt />
      <Stack
        screenOptions={{
          headerShown: false,
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen name="employee-login" />
        <Stack.Screen name="admin-login" />
        <Stack.Screen name="employee-home" />
        <Stack.Screen name="admin-home" />
      </Stack>
    </>
  );
}
