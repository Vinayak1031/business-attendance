import { useEffect } from "react";
import { Alert, AppState, Linking, Platform } from "react-native";
import Constants from "expo-constants";

const API_URL = "https://rrinfra-attendance-api.onrender.com";
const ASK_AGAIN_AFTER_MS = 12 * 60 * 60 * 1000;

function isNewer(latest: string, installed: string) {
  const a = latest.split(".").map(Number);
  const b = installed.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const difference = (a[i] || 0) - (b[i] || 0);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

function openDownload(url: string) {
  Linking.openURL(url).catch(() => {
    Alert.alert("Could not open the download", "Ask your admin for the new app link.");
  });
}

// Offers the newest APK when the API lists a later version than this one.
export function UpdatePrompt() {
  useEffect(() => {
    const installed = Constants.expoConfig?.version;
    if (Platform.OS !== "android" || !installed) return;

    let checking = false;
    let lastAsked = 0;

    async function check(installedVersion: string) {
      if (checking || Date.now() - lastAsked < ASK_AGAIN_AFTER_MS) return;
      checking = true;
      try {
        const response = await fetch(`${API_URL}/app/latest`);
        if (!response.ok) return;
        const { version, downloadUrl } = await response.json();
        if (!version || !downloadUrl || !isNewer(version, installedVersion)) return;

        lastAsked = Date.now();
        Alert.alert(
          "Update available",
          `Version ${version} of RR Infra Attendance is ready. Download it, then open the file to install. You do not need to remove the old app.`,
          [
            { text: "Later", style: "cancel" },
            { text: "Download", onPress: () => openDownload(downloadUrl) },
          ]
        );
      } catch {
        // Attendance must still work if the update check fails.
      } finally {
        checking = false;
      }
    }

    check(installed);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") check(installed);
    });
    return () => subscription.remove();
  }, []);

  return null;
}
