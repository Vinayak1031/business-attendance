
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  Image,
  Pressable,
  StyleSheet,
  StatusBar,
  Alert,
  AppState,
  ScrollView,
  ActivityIndicator,
  RefreshControl,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import * as SecureStore from "expo-secure-store";
import { CameraView, useCameraPermissions } from "expo-camera";

const API_URL = "https://rrinfra-attendance-api.onrender.com";

type AttendanceRecord = {
  attendance_date: string;
  punch_time: string;
};

type TodayStatus = "present" | "pending" | "absent" | "closed";

type EmployeeUser = {
  fullName?: string;
  employeeCode?: string;
};

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

function formatTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  });
}

export default function EmployeeHomeScreen() {
  const router = useRouter();
  const [employee, setEmployee] = useState<EmployeeUser>({});
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [todayStatus, setTodayStatus] = useState<TodayStatus>("pending");
  const [cutoff, setCutoff] = useState("10:00 AM");
  const [loading, setLoading] = useState(true);
  const [marking, setMarking] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [selfie, setSelfie] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);

  const markedToday = todayStatus === "present";
  const canMark = todayStatus === "pending";
  const statusText = {
    present: {
      title: "Attendance completed",
      description: "Your attendance for today is recorded.",
      button: "Attendance Already Marked",
    },
    pending: {
      title: "Not marked yet",
      description: `Mark your attendance before ${cutoff}. After that you will be marked absent.`,
      button: "Capture Photo & Mark Attendance",
    },
    absent: {
      title: "Absent",
      description: `Attendance closed at ${cutoff} and yours was not marked today.`,
      button: "Attendance Closed",
    },
    closed: {
      title: "Attendance closed",
      description: `Attendance closed at ${cutoff}. You are not counted absent today.`,
      button: "Attendance Closed",
    },
  }[todayStatus];

  const loadAttendance = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    setError("");

    try {
      const token = await SecureStore.getItemAsync("rrinfra_employee_token");
      if (!token) {
        router.replace("/employee-login" as any);
        return;
      }

      const response = await fetch(`${API_URL}/attendance/mine`, {
        headers: { Authorization: `Bearer ${token}` },
      });

      const data = await response.json().catch(() => ({}));

      if (response.status === 401 || response.status === 403) {
        await SecureStore.deleteItemAsync("rrinfra_employee_token");
        router.replace("/employee-login" as any);
        return;
      }

      if (!response.ok) {
        throw new Error(data.error || "Could not load attendance records.");
      }

      setRecords(Array.isArray(data.attendance) ? data.attendance : []);
      if (data.todayStatus) setTodayStatus(data.todayStatus);
      if (data.cutoff) setCutoff(data.cutoff);

      const savedUser = await SecureStore.getItemAsync("rrinfra_employee_user");
      if (savedUser) {
        try {
          setEmployee(JSON.parse(savedUser));
        } catch {
          setEmployee({});
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not connect to the server.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [router]);

  useFocusEffect(
    useCallback(() => {
      loadAttendance();
    }, [loadAttendance])
  );

  // Reopening the app may be on a new day or after the cutoff, so refresh.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") loadAttendance(false);
    });
    return () => subscription.remove();
  }, [loadAttendance]);

  async function openCamera() {
    if (!permission?.granted) {
      const result = await requestPermission();
      if (!result.granted) {
        Alert.alert("Camera permission required", "Allow camera access to capture attendance.");
        return;
      }
    }
    setSelfie(null);
    setCameraOpen(true);
  }

  async function captureSelfie() {
    if (!cameraRef.current || capturing) return;
    setCapturing(true);
    try {
      const photo = await cameraRef.current.takePictureAsync({ quality: 0.4, base64: true });
      if (!photo?.base64) throw new Error("Photo capture failed. Please try again.");
      setSelfie("data:image/jpeg;base64," + photo.base64);
      setCameraOpen(false);
    } catch (e) {
      Alert.alert("Photo not captured", e instanceof Error ? e.message : "Please try again.");
    } finally {
      setCapturing(false);
    }
  }

  async function markAttendance() {
    if (marking || !canMark || !selfie) return;
    setMarking(true);
    try {
      const token = await SecureStore.getItemAsync("rrinfra_employee_token");
      if (!token) { router.replace("/employee-login" as any); return; }
      const response = await fetch(`${API_URL}/attendance/mark`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ selfie }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 401 || response.status === 403) {
        await SecureStore.deleteItemAsync("rrinfra_employee_token");
        router.replace("/employee-login" as any);
        return;
      }
      if (!response.ok) {
        if (response.status === 409) {
          setSelfie(null);
          await loadAttendance(false);
        }
        throw new Error(data.error || "Unable to mark attendance.");
      }
      setSelfie(null);
      Alert.alert("Attendance marked", "Attendance and selfie saved successfully.");
      await loadAttendance(false);
    } catch (e) {
      Alert.alert("Attendance not marked", e instanceof Error ? e.message : "Please try again.");
    } finally {
      setMarking(false);
    }
  }

  async function signOut() {
    await SecureStore.deleteItemAsync("rrinfra_employee_token");
    await SecureStore.deleteItemAsync("rrinfra_employee_user");
    router.replace("/");
  }

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadAttendance(false);
            }}
          />
        }
      >
        <View style={styles.header}>
          <View>
            <Text style={styles.brand}>RR INFRA</Text>
            <Text style={styles.heading}>My Attendance</Text>
          </View>
          <Pressable onPress={signOut} style={styles.signOutButton}>
            <Text style={styles.signOutText}>Sign out</Text>
          </Pressable>
        </View>

        <View style={styles.profileCard}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>
              {(employee.fullName || "E").charAt(0).toUpperCase()}
            </Text>
          </View>
          <View style={styles.profileInfo}>
            <Text style={styles.employeeName}>
              {employee.fullName || "Employee"}
            </Text>
            <Text style={styles.employeeCode}>
              Employee code: {employee.employeeCode || "—"}
            </Text>
          </View>
        </View>

        <View style={styles.statusCard}>
          <Text style={styles.sectionLabel}>TODAY'S STATUS</Text>
          {loading ? (
            <ActivityIndicator color="#176B45" style={styles.statusLoader} />
          ) : (
            <>
              <View style={styles.statusRow}>
                <View
                  style={[
                    styles.statusDot,
                    markedToday
                      ? styles.statusDotDone
                      : todayStatus === "absent"
                        ? styles.statusDotAbsent
                        : styles.statusDotPending,
                  ]}
                />
                <Text style={styles.statusTitle}>
                  {statusText.title}
                </Text>
              </View>
              <Text style={styles.statusDescription}>
                {statusText.description}
              </Text>
            </>
          )}

          {cameraOpen ? (
            <View style={styles.cameraWrap}>
              <CameraView ref={cameraRef} style={styles.camera} facing="front" />
              <Pressable style={styles.markButton} onPress={captureSelfie} disabled={capturing}>
                {capturing ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.markButtonText}>Capture Photo</Text>}
              </Pressable>
              <Pressable style={styles.cancelPhotoButton} onPress={() => setCameraOpen(false)}>
                <Text style={styles.cancelPhotoText}>Cancel</Text>
              </Pressable>
            </View>
          ) : selfie ? (
            <View style={styles.cameraWrap}>
              <Image source={{ uri: selfie }} style={styles.selfiePreview} />
              <Pressable style={styles.markButton} onPress={markAttendance} disabled={marking}>
                {marking ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.markButtonText}>Confirm & Mark Attendance</Text>}
              </Pressable>
              <Pressable style={styles.cancelPhotoButton} onPress={() => setSelfie(null)}>
                <Text style={styles.cancelPhotoText}>Retake Photo</Text>
              </Pressable>
            </View>
          ) : (
            <Pressable
              style={[styles.markButton, (!canMark || marking || loading || Boolean(error)) && styles.markButtonDisabled]}
              onPress={openCamera}
              disabled={!canMark || marking || loading || Boolean(error)}
            >
              {marking ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.markButtonText}>{statusText.button}</Text>}
            </Pressable>
          )}

          <Text style={styles.note}>
            A new camera photo is required. Gallery uploads are not allowed.
          </Text>
        </View>

        {error ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorTitle}>Unable to load attendance</Text>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable
              style={styles.retryButton}
              onPress={() => loadAttendance()}
            >
              <Text style={styles.retryText}>Try again</Text>
            </Pressable>
          </View>
        ) : null}

        <View style={styles.historyHeader}>
          <Text style={styles.historyTitle}>Attendance History</Text>
          <Text style={styles.historyCount}>{records.length} records</Text>
        </View>

        {!loading && !error && records.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>No attendance records yet</Text>
            <Text style={styles.emptyText}>
              Your attendance entries will appear here after you mark attendance.
            </Text>
          </View>
        ) : null}

        {records.map((record, index) => (
          <View
            key={`${record.attendance_date}-${index}`}
            style={styles.recordCard}
          >
            <View style={styles.recordIcon}>
              <Text style={styles.recordIconText}>✓</Text>
            </View>
            <View style={styles.recordInfo}>
              <Text style={styles.recordDate}>
                {formatDate(record.attendance_date)}
              </Text>
              <Text style={styles.recordTime}>
                Recorded at {formatTime(record.punch_time)}
              </Text>
            </View>
            <Text style={styles.recordBadge}>Present</Text>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F5F8F5" },
  content: { padding: 22, paddingTop: 30, paddingBottom: 40 },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 24,
  },
  brand: { color: "#176B45", fontSize: 12, fontWeight: "800", letterSpacing: 2 },
  heading: { color: "#183A2B", fontSize: 26, fontWeight: "800", marginTop: 5 },
  signOutButton: {
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#D9E3DC",
    backgroundColor: "#FFFFFF",
  },
  signOutText: { color: "#176B45", fontWeight: "700" },
  profileCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    borderColor: "#E5ECE7",
    marginBottom: 18,
  },
  avatar: {
    width: 50,
    height: 50,
    borderRadius: 16,
    backgroundColor: "#176B45",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 14,
  },
  avatarText: { color: "#FFFFFF", fontSize: 23, fontWeight: "800" },
  profileInfo: { flex: 1 },
  employeeName: { color: "#183A2B", fontSize: 17, fontWeight: "800" },
  employeeCode: { color: "#64756B", fontSize: 13, marginTop: 5 },
  statusCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    padding: 20,
    borderWidth: 1,
    borderColor: "#E5ECE7",
    marginBottom: 26,
  },
  sectionLabel: {
    color: "#64756B",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 1.5,
    marginBottom: 18,
  },
  statusLoader: { marginVertical: 10 },
  statusRow: { flexDirection: "row", alignItems: "center" },
  statusDot: { width: 10, height: 10, borderRadius: 5, marginRight: 10 },
  statusDotDone: { backgroundColor: "#18864B" },
  statusDotAbsent: { backgroundColor: "#B42318" },
  statusDotPending: { backgroundColor: "#D99A25" },
  statusTitle: { color: "#183A2B", fontSize: 17, fontWeight: "800" },
  statusDescription: { color: "#64756B", fontSize: 13, marginTop: 8, lineHeight: 19 },
  markButton: {
    backgroundColor: "#176B45",
    padding: 16,
    borderRadius: 12,
    alignItems: "center",
    marginTop: 22,
  },
  markButtonDisabled: { opacity: 0.55 },
  cameraWrap: { marginTop: 18 },
  camera: { width: "100%", height: 320, borderRadius: 12, overflow: "hidden" },
  selfiePreview: { width: "100%", height: 320, borderRadius: 12 },
  cancelPhotoButton: { alignItems: "center", padding: 12 },
  cancelPhotoText: { color: "#64756B", fontWeight: "700" },
  markButtonText: { color: "#FFFFFF", fontSize: 15, fontWeight: "800" },
  note: { color: "#758278", fontSize: 11, textAlign: "center", marginTop: 13 },
  errorCard: {
    backgroundColor: "#FFF3F0",
    borderRadius: 14,
    padding: 16,
    marginBottom: 20,
  },
  errorTitle: { color: "#9B2C1F", fontWeight: "800", fontSize: 15 },
  errorText: { color: "#7A342D", marginTop: 6, lineHeight: 20 },
  retryButton: {
    alignSelf: "flex-start",
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 9,
    marginTop: 12,
  },
  retryText: { color: "#176B45", fontWeight: "700" },
  historyHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 14,
  },
  historyTitle: { color: "#183A2B", fontSize: 20, fontWeight: "800" },
  historyCount: { color: "#64756B", fontSize: 12 },
  emptyCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 15,
    padding: 20,
    borderWidth: 1,
    borderColor: "#E5ECE7",
  },
  emptyTitle: { color: "#183A2B", fontSize: 15, fontWeight: "700" },
  emptyText: { color: "#64756B", fontSize: 13, lineHeight: 19, marginTop: 7 },
  recordCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    padding: 15,
    borderWidth: 1,
    borderColor: "#E5ECE7",
    marginBottom: 10,
  },
  recordIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: "#E5F3E9",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  recordIconText: { color: "#176B45", fontSize: 18, fontWeight: "800" },
  recordInfo: { flex: 1 },
  recordDate: { color: "#183A2B", fontSize: 14, fontWeight: "700" },
  recordTime: { color: "#64756B", fontSize: 12, marginTop: 5 },
  recordBadge: { color: "#176B45", fontSize: 11, fontWeight: "800" },
});
