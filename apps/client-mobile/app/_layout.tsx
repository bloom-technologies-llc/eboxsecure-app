import { Platform } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import Toast from "react-native-toast-message";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { TRPCReactProvider } from "@/trpc/react";
import { ClerkLoaded, ClerkProvider } from "@clerk/clerk-expo";
import { tokenCache } from "@clerk/clerk-expo/token-cache";
import { BottomSheetModalProvider } from "@gorhom/bottom-sheet";
import {
  DarkTheme,
  DefaultTheme,
  ThemeProvider,
} from "@react-navigation/native";

import "react-native-reanimated";

import { useColorScheme } from "@/hooks/useColorScheme";

import "../global.css";

import { SessionTimeoutWrapper } from "@/components/SessionTimeoutWrapper";
import { SignInCredentialsProvider } from "@/hooks/useSignInCredentials";

export default function RootLayout() {
  const colorScheme = useColorScheme();
  const [loaded] = useFonts({
    SpaceMono: require("../assets/fonts/SpaceMono-Regular.ttf"),
  });

  if (!loaded) {
    // Async font loading only occurs in development.
    return null;
  }
  // Set per build profile in eas.json (EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY); falls back to QA.
  return (
    <ClerkProvider
      publishableKey={
        process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ??
        "pk_test_bW9kZXJuLWZlbGluZS0xMS5jbGVyay5hY2NvdW50cy5kZXYk"
      }
      tokenCache={tokenCache}
    >
      <SessionTimeoutWrapper>
        <SignInCredentialsProvider>
          <TRPCReactProvider>
            <ClerkLoaded>
              {/* <ThemeProvider
                  value={colorScheme === "dark" ? DarkTheme : DefaultTheme}
                > */}
              <GestureHandlerRootView>
                <BottomSheetModalProvider>
                  <Stack screenOptions={{ headerShown: false }} />
                </BottomSheetModalProvider>
              </GestureHandlerRootView>
              <Toast />
              {/* Android: the app is light-only, so status bar icons must be dark.
                  iOS keeps its default (light icons over page-sheet pop-ups). */}
              {Platform.OS === "android" && <StatusBar style="dark" />}
              {/* </ThemeProvider> */}
            </ClerkLoaded>
          </TRPCReactProvider>
        </SignInCredentialsProvider>
      </SessionTimeoutWrapper>
    </ClerkProvider>
  );
}
