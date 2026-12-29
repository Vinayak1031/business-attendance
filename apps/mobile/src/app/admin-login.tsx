
import React, { useState } from "react";
import {
  View,
  Text,
  TextInput,
  Pressable,
  StyleSheet,
  StatusBar,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  ActivityIndicator,
} from "react-native";
import { useRouter } from "expo-router";

import { saveSession } from "@/session";

const API_URL = "https://rrinfra-attendance-api.onrender.com";

export default function AdminLoginScreen() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  // There is no earlier screen when a home screen sent the user here.
  function goBack() {
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }

  async function handleLogin() {
    if (!username.trim() || !password) {
      Alert.alert("Missing details", "Enter your admin username and password.");
      return;
    }

    if (loading) return;
    setLoading(true);

    try {
      const response = await fetch(`${API_URL}/auth/admin/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: username.trim(),
          password,
        }),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(
          data.message || data.error || "Login failed. Check your credentials."
        );
      }

      if (!data.token) {
        throw new Error("The server did not return an authentication token.");
      }

      await saveSession("admin", data.token);

      // Leave the login screens behind, so the phone's Back button does not return to them.
      if (router.canDismiss()) router.dismissAll();
      router.replace("/admin-home" as any);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Unable to connect to the server. Please try again.";

      Alert.alert("Admin login failed", message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <StatusBar barStyle="dark-content" />
      <ScrollView contentContainerStyle={styles.content}>
        <Pressable onPress={goBack} style={styles.backButton}>
          <Text style={styles.backText}>← Back</Text>
        </Pressable>

        <View style={styles.logo}>
          <Text style={styles.logoText}>A</Text>
        </View>

        <Text style={styles.title}>Admin Login</Text>
        <Text style={styles.subtitle}>
          Sign in to manage RR Infra attendance.
        </Text>

        <View style={styles.card}>
          <Text style={styles.label}>Admin username</Text>
          <TextInput
            value={username}
            onChangeText={setUsername}
            placeholder="Enter username"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!loading}
            style={styles.input}
          />

          <Text style={styles.label}>Password</Text>
          <TextInput
            value={password}
            onChangeText={setPassword}
            placeholder="Enter password"
            secureTextEntry
            autoCapitalize="none"
            editable={!loading}
            style={styles.input}
          />

          <Pressable
            style={[styles.button, loading && styles.buttonDisabled]}
            onPress={handleLogin}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.buttonText}>Sign in</Text>
            )}
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F5F8F5" },
  content: { flexGrow: 1, justifyContent: "center", padding: 24 },
  backButton: { marginBottom: 28, alignSelf: "flex-start" },
  backText: { color: "#176B45", fontSize: 16, fontWeight: "600" },
  logo: {
    width: 58,
    height: 58,
    borderRadius: 19,
    backgroundColor: "#176B45",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 20,
  },
  logoText: { color: "#FFFFFF", fontSize: 30, fontWeight: "800" },
  title: { fontSize: 28, fontWeight: "800", color: "#183A2B" },
  subtitle: {
    color: "#64756B",
    fontSize: 14,
    marginTop: 8,
    marginBottom: 26,
  },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: "#E5ECE7",
  },
  label: {
    color: "#183A2B",
    fontSize: 14,
    fontWeight: "600",
    marginBottom: 8,
  },
  input: {
    borderWidth: 1,
    borderColor: "#D9E3DC",
    borderRadius: 12,
    padding: 14,
    fontSize: 16,
    marginBottom: 20,
    color: "#183A2B",
  },
  button: {
    backgroundColor: "#176B45",
    padding: 16,
    borderRadius: 12,
    alignItems: "center",
    marginTop: 4,
  },
  buttonDisabled: { opacity: 0.65 },
  buttonText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
});
