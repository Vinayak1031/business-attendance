
import React, { useCallback, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  StatusBar,
  ActivityIndicator,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";

import { getSavedRole } from "@/session";

export default function HomeScreen() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);

  // Someone who is already signed in goes straight to their home screen.
  useFocusEffect(
    useCallback(() => {
      let active = true;
      getSavedRole().then((role) => {
        if (!active) return;
        if (role) router.replace(`/${role}-home` as any);
        else setChecking(false);
      });
      return () => {
        active = false;
      };
    }, [router])
  );

  if (checking) {
    return (
      <View style={styles.container}>
        <ActivityIndicator size="large" color="#176B45" />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" />

      <View style={styles.header}>
        <View style={styles.logo}>
          <Text style={styles.logoText}>A</Text>
        </View>

        <Text style={styles.title}>AttendEase</Text>
        <Text style={styles.subtitle}>
          Simple, secure employee attendance
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.welcome}>Welcome</Text>
        <Text style={styles.description}>
          Choose your account type to continue.
        </Text>

        <Pressable
          style={styles.employeeButton}
          onPress={() => router.push("/employee-login" as any)}
        >
          <Text style={styles.buttonTitle}>Employee Login</Text>
          <Text style={styles.buttonSubtitle}>
            Mark attendance with a selfie
          </Text>
        </Pressable>

        <Pressable
          style={styles.adminButton}
          onPress={() => router.push("/admin-login" as any)}
        >
          <Text style={styles.adminButtonTitle}>Admin Login</Text>
          <Text style={styles.adminButtonSubtitle}>
            Manage employees and view attendance
          </Text>
        </Pressable>
      </View>

      <Text style={styles.footer}>
        Employee Attendance Management
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#F5F8F5",
    paddingHorizontal: 24,
    justifyContent: "center",
  },
  header: {
    alignItems: "center",
    marginBottom: 36,
  },
  logo: {
    width: 66,
    height: 66,
    borderRadius: 22,
    backgroundColor: "#176B45",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
  },
  logoText: {
    color: "#FFFFFF",
    fontSize: 34,
    fontWeight: "800",
  },
  title: {
    fontSize: 30,
    fontWeight: "800",
    color: "#183A2B",
  },
  subtitle: {
    fontSize: 14,
    color: "#64756B",
    marginTop: 7,
    textAlign: "center",
  },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 24,
    padding: 22,
    borderWidth: 1,
    borderColor: "#E5ECE7",
  },
  welcome: {
    fontSize: 24,
    fontWeight: "800",
    color: "#183A2B",
  },
  description: {
    fontSize: 14,
    color: "#718078",
    marginTop: 7,
    marginBottom: 24,
  },
  employeeButton: {
    backgroundColor: "#176B45",
    borderRadius: 15,
    padding: 18,
    marginBottom: 14,
  },
  buttonTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: "#FFFFFF",
  },
  buttonSubtitle: {
    fontSize: 12,
    color: "#E1F2E8",
    marginTop: 6,
  },
  adminButton: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1.5,
    borderColor: "#176B45",
    borderRadius: 15,
    padding: 18,
  },
  adminButtonTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: "#176B45",
  },
  adminButtonSubtitle: {
    fontSize: 12,
    color: "#64756B",
    marginTop: 6,
  },
  footer: {
    textAlign: "center",
    color: "#87948B",
    fontSize: 12,
    marginTop: 28,
  },
});
