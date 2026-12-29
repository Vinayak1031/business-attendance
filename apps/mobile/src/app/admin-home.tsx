
import React, { useCallback, useState } from "react";
import {
  View,
  Text,
  Image,
  KeyboardAvoidingView,
  Modal,
  TextInput,
  Pressable,
  ScrollView,
  StyleSheet,
  StatusBar,
  Alert,
  ActivityIndicator,
  RefreshControl,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import * as SecureStore from "expo-secure-store";

import { clearSession } from "@/session";

const API_URL = "https://rrinfra-attendance-api.onrender.com";

type Employee = {
  id: number;
  employee_code: string;
  full_name: string;
  phone: string;
  is_active: boolean;
  today_status?: "present" | "pending" | "absent" | "closed";
};

type Attendance = {
  id: number | string;
  employee_code: string;
  full_name: string;
  attendance_date: string;
  punch_time: string;
  has_selfie?: boolean;
};

const TODAY_LABELS = {
  present: "Today: Present",
  pending: "Today: Not marked yet",
  absent: "Today: Absent",
  closed: "Today: Not counted",
};

export default function AdminHomeScreen() {
  const router = useRouter();

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [attendance, setAttendance] = useState<Attendance[]>([]);
  const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(null);
  const [employeeHistory, setEmployeeHistory] = useState<Attendance[]>([]);
  const [monthlySummary, setMonthlySummary] = useState({ present: 0, absent: 0 });
  const [historyLoading, setHistoryLoading] = useState(false);
  const [deletingEmployeeId, setDeletingEmployeeId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);

  const [employeeCode, setEmployeeCode] = useState("");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [pinEmployee, setPinEmployee] = useState<Employee | null>(null);
  const [newPin, setNewPin] = useState("");
  const [resettingPin, setResettingPin] = useState(false);
  // Dates the admin has opened or closed. Untouched dates use the default below.
  const [toggledDates, setToggledDates] = useState<Record<string, boolean>>({});
  const [loadingPhotoId, setLoadingPhotoId] = useState<Attendance["id"] | null>(null);
  const [photo, setPhoto] = useState<{ uri: string; record: Attendance } | null>(null);

  const request = useCallback(
    async (path: string, options: RequestInit = {}) => {
      const token = await SecureStore.getItemAsync("rrinfra_admin_token");

      if (!token) {
        router.replace("/admin-login" as any);
        throw new Error("Your admin session has expired. Please sign in again.");
      }

      const response = await fetch(`${API_URL}${path}`, {
        ...options,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          ...options.headers,
        },
      });

      const data = await response.json().catch(() => ({}));

      if (response.status === 401 || response.status === 403) {
        await SecureStore.deleteItemAsync("rrinfra_admin_token");
        router.replace("/admin-login" as any);
        throw new Error(
          data.error || "Your admin session has expired. Please sign in again."
        );
      }

      if (!response.ok) {
        throw new Error(data.error || "The request could not be completed.");
      }

      return data;
    },
    [router]
  );

  const loadDashboard = useCallback(
    async (showSpinner = true) => {
      if (showSpinner) setLoading(true);
      setError("");

      try {
        const [employeeData, attendanceData] = await Promise.all([
          request("/admin/employees"),
          request("/admin/attendance"),
        ]);

        setEmployees(
          Array.isArray(employeeData.employees)
            ? employeeData.employees
            : []
        );

        setAttendance(
          Array.isArray(attendanceData.attendance)
            ? attendanceData.attendance
            : []
        );
      } catch (e) {
        setError(
          e instanceof Error ? e.message : "Unable to load dashboard."
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [request]
  );

  useFocusEffect(
    useCallback(() => {
      loadDashboard();
    }, [loadDashboard])
  );

  async function loadEmployeeHistory(employee: Employee) {
    setSelectedEmployee(employee);
    setHistoryLoading(true);
    setEmployeeHistory([]);
    setMonthlySummary({ present: 0, absent: 0 });
    try {
      const data = await request(`/admin/employees/${employee.id}/attendance`);
      setEmployeeHistory(Array.isArray(data.attendance) ? data.attendance : []);
      setMonthlySummary({
        present: Number(data.summary?.present) || 0,
        absent: Number(data.summary?.absent) || 0,
      });
    } catch (e) {
      Alert.alert("History unavailable", e instanceof Error ? e.message : "Could not load employee history.");
    } finally {
      setHistoryLoading(false);
    }
  }

  async function viewPhoto(record: Attendance) {
    if (loadingPhotoId !== null) return;
    setLoadingPhotoId(record.id);
    try {
      const data = await request(`/admin/attendance/${record.id}/selfie`);
      setPhoto({ uri: data.selfie, record });
    } catch (e) {
      Alert.alert("Photo unavailable", e instanceof Error ? e.message : "Could not load the photo.");
    } finally {
      setLoadingPhotoId(null);
    }
  }

  function renderPhotoButton(record: Attendance) {
    if (!record.has_selfie) return null;
    const isLoading = loadingPhotoId === record.id;
    return (
      <Pressable
        style={styles.photoButton}
        disabled={loadingPhotoId !== null}
        onPress={() => viewPhoto(record)}
        accessibilityRole="button"
        accessibilityLabel={`View attendance photo for ${record.full_name}`}
      >
        <Text style={styles.photoButtonText}>{isLoading ? "Loading…" : "View photo"}</Text>
      </Pressable>
    );
  }

  async function addEmployee() {
    if (
      !employeeCode.trim() ||
      !fullName.trim() ||
      !phone.trim() ||
      !pin
    ) {
      Alert.alert("Missing details", "Fill in all employee details.");
      return;
    }

    if (!/^\d{6,8}$/.test(pin)) {
      Alert.alert("Invalid PIN", "PIN must contain 6–8 digits.");
      return;
    }

    if (adding) return;
    setAdding(true);

    try {
      await request("/admin/employees", {
        method: "POST",
        body: JSON.stringify({
          employeeCode: employeeCode.trim(),
          fullName: fullName.trim(),
          phone: phone.trim(),
          pin,
        }),
      });

      setEmployeeCode("");
      setFullName("");
      setPhone("");
      setPin("");
      setShowAddForm(false);

      await loadDashboard(false);
      Alert.alert("Employee added", "The employee account has been created.");
    } catch (e) {
      Alert.alert(
        "Could not add employee",
        e instanceof Error ? e.message : "Please try again."
      );
    } finally {
      setAdding(false);
    }
  }

  function closePinReset() {
    if (resettingPin) return;
    setPinEmployee(null);
    setNewPin("");
  }

  async function resetPin() {
    if (!pinEmployee || resettingPin) return;
    if (!/^\d{6,8}$/.test(newPin)) {
      Alert.alert("Invalid PIN", "PIN must contain 6–8 digits.");
      return;
    }

    setResettingPin(true);
    try {
      await request(`/admin/employees/${pinEmployee.id}/pin`, {
        method: "PATCH",
        body: JSON.stringify({ pin: newPin }),
      });
      setPinEmployee(null);
      setNewPin("");
      Alert.alert("PIN reset", `Give ${pinEmployee.full_name} their new PIN privately. Their old PIN no longer works.`);
    } catch (e) {
      Alert.alert("PIN not reset", e instanceof Error ? e.message : "Please try again.");
    } finally {
      setResettingPin(false);
    }
  }

  async function deactivateEmployee(employee: Employee) {
    if (!employee.is_active) return;

    Alert.alert(
      "Deactivate employee",
      `Are you sure you want to deactivate ${employee.full_name}? They will no longer be able to log in, but their attendance history will be preserved.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Deactivate",
          style: "destructive",
          onPress: async () => {
            try {
              await request(
                `/admin/employees/${employee.id}/deactivate`,
                { method: "PATCH" }
              );

              await loadDashboard(false);

              Alert.alert(
                "Success",
                `${employee.full_name} has been deactivated.`
              );
            } catch (e) {
              Alert.alert(
                "Deactivation failed",
                e instanceof Error
                  ? e.message
                  : "Could not deactivate employee."
              );
            }
          },
        },
      ]
    );
  }

  async function deleteEmployee(employee: Employee) {
    Alert.alert(
      "Permanently delete employee?",
      `This will permanently delete ${employee.full_name}'s account and ALL attendance history and selfies. This cannot be undone.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete permanently",
          style: "destructive",
          onPress: async () => {
            setDeletingEmployeeId(employee.id);
            try {
              await request(`/admin/employees/${employee.id}`, { method: "DELETE" });
              if (selectedEmployee?.id === employee.id) setSelectedEmployee(null);
              await loadDashboard(false);
              Alert.alert("Employee deleted", `${employee.full_name} and their attendance history were deleted.`);
            } catch (e) {
              Alert.alert("Delete failed", e instanceof Error ? e.message : "Could not delete employee.");
            } finally {
              setDeletingEmployeeId(null);
            }
          },
        },
      ]
    );
  }

  async function signOut() {
    await clearSession();
    router.replace("/");
  }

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

  function formatDayHeading(value: string) {
    const day = formatDate(value);
    if (day === formatDate(new Date().toISOString())) return `Today, ${day}`;

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return day;
    const weekday = date.toLocaleDateString("en-IN", {
      weekday: "long",
      timeZone: "Asia/Kolkata",
    });
    return `${weekday}, ${day}`;
  }

  // Records arrive newest first, so the dates stay in that order too.
  function groupByDate(records: Attendance[]) {
    const groups = new Map<string, Attendance[]>();
    for (const record of records) {
      const group = groups.get(record.attendance_date);
      if (group) group.push(record);
      else groups.set(record.attendance_date, [record]);
    }
    return [...groups.entries()];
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
              loadDashboard(false);
            }}
          />
        }
      >
        <View style={styles.header}>
          <View>
            <Text style={styles.brand}>RR INFRA</Text>
            <Text style={styles.heading}>Admin Dashboard</Text>
            <Text style={styles.subtitle}>
              Employee attendance management
            </Text>
          </View>

          <Pressable style={styles.signOutButton} onPress={signOut}>
            <Text style={styles.signOutText}>Sign out</Text>
          </Pressable>
        </View>

        {error ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorTitle}>Dashboard error</Text>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable
              style={styles.retryButton}
              onPress={() => loadDashboard()}
            >
              <Text style={styles.retryText}>Try again</Text>
            </Pressable>
          </View>
        ) : null}

        <View style={styles.statsRow}>
          <View style={styles.statCard}>
            <Text style={styles.statNumber}>{employees.length}</Text>
            <Text style={styles.statLabel}>Total employees</Text>
          </View>

          <View style={styles.statCard}>
            <Text style={styles.statNumber}>{attendance.length}</Text>
            <Text style={styles.statLabel}>Attendance records</Text>
          </View>
        </View>

        <Pressable
          style={styles.primaryButton}
          onPress={() => setShowAddForm(!showAddForm)}
        >
          <Text style={styles.primaryButtonText}>
            {showAddForm ? "−  Close employee form" : "+  Add employee"}
          </Text>
        </Pressable>

        {showAddForm ? (
          <View style={styles.formCard}>
            <Text style={styles.sectionTitle}>Create employee account</Text>
            <Text style={styles.helpText}>
              Give the employee their code and PIN privately so they can sign
              in.
            </Text>

            <Text style={styles.label}>Employee code</Text>
            <TextInput
              value={employeeCode}
              onChangeText={setEmployeeCode}
              placeholder="e.g. EMP001"
              autoCapitalize="characters"
              autoCorrect={false}
              editable={!adding}
              style={styles.input}
            />

            <Text style={styles.label}>Full name</Text>
            <TextInput
              value={fullName}
              onChangeText={setFullName}
              placeholder="Employee's full name"
              autoCapitalize="words"
              editable={!adding}
              style={styles.input}
            />

            <Text style={styles.label}>Phone number</Text>
            <TextInput
              value={phone}
              onChangeText={setPhone}
              placeholder="Employee's phone number"
              keyboardType="phone-pad"
              editable={!adding}
              style={styles.input}
            />

            <Text style={styles.label}>Login PIN (6–8 digits)</Text>
            <TextInput
              value={pin}
              onChangeText={setPin}
              placeholder="Create a PIN"
              keyboardType="number-pad"
              secureTextEntry
              maxLength={8}
              editable={!adding}
              style={styles.input}
            />

            <Pressable
              style={[styles.primaryButton, adding && styles.disabledButton]}
              onPress={addEmployee}
              disabled={adding}
            >
              {adding ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.primaryButtonText}>Create employee</Text>
              )}
            </Pressable>
          </View>
        ) : null}

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Employees</Text>
          <Text style={styles.countText}>{employees.length} accounts</Text>
        </View>

        {loading ? (
          <ActivityIndicator
            color="#176B45"
            size="large"
            style={styles.loader}
          />
        ) : employees.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>No employees found</Text>
            <Text style={styles.emptyText}>
              Use Add employee to create the first employee account.
            </Text>
          </View>
        ) : (
          employees.map((employee) => (
            <Pressable key={String(employee.id)} style={styles.employeeCard} onPress={() => loadEmployeeHistory(employee)}>
              <View style={styles.employeeAvatar}>
                <Text style={styles.employeeAvatarText}>
                  {(employee.full_name || "E").charAt(0).toUpperCase()}
                </Text>
              </View>

              <View style={styles.employeeInfo}>
                <Text style={styles.employeeName}>{employee.full_name}</Text>
                <Text style={styles.employeeCode}>
                  {employee.employee_code}
                </Text>
                <Text style={styles.employeePhone}>{employee.phone}</Text>
                {employee.is_active && employee.today_status ? (
                  <Text
                    style={[
                      styles.todayStatus,
                      employee.today_status === "present" && styles.todayPresent,
                      employee.today_status === "absent" && styles.todayAbsent,
                    ]}
                  >
                    {TODAY_LABELS[employee.today_status]}
                  </Text>
                ) : null}
              </View>

              <View style={styles.employeeActions}>
                <Text
                  style={[
                    styles.activeBadge,
                    !employee.is_active && styles.inactiveBadge,
                  ]}
                >
                  {employee.is_active ? "Active" : "Inactive"}
                </Text>

                <Pressable
                  style={styles.resetPinButton}
                  onPress={() => setPinEmployee(employee)}
                >
                  <Text style={styles.resetPinButtonText}>Reset PIN</Text>
                </Pressable>

                <Pressable
                  style={styles.deleteButton}
                  disabled={deletingEmployeeId === employee.id}
                  onPress={() => deleteEmployee(employee)}
                >
                  <Text style={styles.deleteButtonText}>{deletingEmployeeId === employee.id ? "Deleting…" : "Delete"}</Text>
                </Pressable>

                {employee.is_active ? (
                  <Pressable
                    style={styles.deactivateButton}
                    onPress={() => deactivateEmployee(employee)}
                  >
                    <Text style={styles.deactivateButtonText}>
                      Deactivate
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </Pressable>
          ))
        )}

        {selectedEmployee ? (
          <View style={styles.historyCard}>
            <View style={styles.historyHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.sectionTitle}>{selectedEmployee.full_name}</Text>
                <Text style={styles.employeeCode}>{selectedEmployee.employee_code} · Attendance history</Text>
              </View>
              <Pressable onPress={() => setSelectedEmployee(null)} style={styles.closeHistoryButton}><Text style={styles.closeHistoryText}>Close</Text></Pressable>
            </View>
            <View style={styles.statsRow}>
              <View style={styles.monthStatCard}><Text style={styles.monthPresent}>{monthlySummary.present}</Text><Text style={styles.statLabel}>Present this month</Text></View>
              <View style={styles.monthStatCard}><Text style={styles.monthAbsent}>{monthlySummary.absent}</Text><Text style={styles.statLabel}>Absent this month</Text></View>
            </View>
            <Text style={styles.helpText}>Absences count Monday–Saturday from the day the account was created. Today is counted once attendance closes for the day.</Text>
            {historyLoading ? <ActivityIndicator color="#176B45" style={styles.loader} /> : employeeHistory.length === 0 ? (
              <Text style={styles.emptyText}>No attendance history for this employee yet.</Text>
            ) : employeeHistory.map((record, index) => (
              <View key={`${record.attendance_date}-${index}`} style={styles.historyRecord}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.employeeName}>{formatDate(record.attendance_date)}</Text>
                  <Text style={styles.employeePhone}>{formatTime(record.punch_time)}</Text>
                </View>
                {renderPhotoButton(record)}
                <Text style={styles.presentBadge}>Present</Text>
              </View>
            ))}
          </View>
        ) : null}

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Recent attendance</Text>
          <Text style={styles.countText}>{attendance.length} records</Text>
        </View>

        {!loading && attendance.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>No attendance records yet</Text>
            <Text style={styles.emptyText}>
              Attendance entries will appear here when employees mark
              attendance.
            </Text>
          </View>
        ) : (
          groupByDate(attendance).map(([date, records], index) => {
            // The latest date starts open and older dates start closed.
            const isOpen = toggledDates[date] ?? index === 0;
            return (
              <View key={date} style={styles.dateGroup}>
                <Pressable
                  style={styles.dateHeader}
                  onPress={() => setToggledDates((current) => ({ ...current, [date]: !isOpen }))}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: isOpen }}
                >
                  <Text style={styles.dateTitle}>{formatDayHeading(date)}</Text>
                  <Text style={styles.dateCount}>{records.length} present</Text>
                  <Text style={styles.dateArrow}>{isOpen ? "▲" : "▼"}</Text>
                </Pressable>

                {isOpen
                  ? records.map((record) => (
                      <View key={String(record.id)} style={styles.dateRecord}>
                        <View style={styles.employeeInfo}>
                          <Text style={styles.employeeName}>{record.full_name}</Text>
                          <Text style={styles.employeePhone}>
                            {record.employee_code} · {formatTime(record.punch_time)}
                          </Text>
                        </View>
                        {renderPhotoButton(record)}
                        <Text style={styles.presentBadge}>Present</Text>
                      </View>
                    ))
                  : null}
              </View>
            );
          })
        )}
      </ScrollView>

      <Modal visible={photo !== null} transparent animationType="fade" onRequestClose={() => setPhoto(null)}>
        <View style={styles.modalOverlay}>
          {photo ? (
            <View style={styles.modalCard}>
              <Text style={styles.sectionTitle}>{photo.record.full_name}</Text>
              <Text style={styles.employeePhone}>
                {formatDate(photo.record.attendance_date)} · {formatTime(photo.record.punch_time)}
              </Text>
              <Image
                source={{ uri: photo.uri }}
                style={styles.photoImage}
                resizeMode="contain"
                accessibilityLabel={`Attendance selfie for ${photo.record.full_name}`}
              />
              <Pressable style={styles.modalButton} onPress={() => setPhoto(null)}>
                <Text style={styles.primaryButtonText}>Close</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      </Modal>

      <Modal visible={pinEmployee !== null} transparent animationType="fade" onRequestClose={closePinReset}>
        <KeyboardAvoidingView behavior="padding" style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.sectionTitle}>Reset PIN</Text>
            <Text style={styles.helpText}>
              Set a new PIN for {pinEmployee?.full_name} ({pinEmployee?.employee_code}). They will be signed out and need the new PIN to log in.
            </Text>
            <Text style={styles.label}>New PIN (6–8 digits)</Text>
            <TextInput
              value={newPin}
              onChangeText={setNewPin}
              placeholder="Enter a new PIN"
              keyboardType="number-pad"
              maxLength={8}
              autoFocus
              editable={!resettingPin}
              style={styles.input}
            />
            <Pressable
              style={[styles.modalButton, resettingPin && styles.disabledButton]}
              onPress={resetPin}
              disabled={resettingPin}
            >
              {resettingPin ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryButtonText}>Save new PIN</Text>}
            </Pressable>
            <Pressable style={styles.cancelButton} onPress={closePinReset} disabled={resettingPin}>
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
          </View>
        </KeyboardAvoidingView>
      </Modal>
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
  brand: {
    color: "#176B45",
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 2,
  },
  heading: {
    color: "#183A2B",
    fontSize: 25,
    fontWeight: "800",
    marginTop: 5,
  },
  subtitle: { color: "#64756B", fontSize: 12, marginTop: 5 },
  signOutButton: {
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#D9E3DC",
    backgroundColor: "#FFFFFF",
  },
  signOutText: { color: "#176B45", fontWeight: "700" },
  statsRow: { flexDirection: "row", gap: 12, marginBottom: 18 },
  statCard: {
    flex: 1,
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: "#E5ECE7",
  },
  statNumber: { color: "#176B45", fontSize: 28, fontWeight: "800" },
  statLabel: { color: "#64756B", fontSize: 12, marginTop: 5 },
  primaryButton: {
    backgroundColor: "#176B45",
    padding: 15,
    borderRadius: 12,
    alignItems: "center",
    marginBottom: 20,
  },
  primaryButtonText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "800",
  },
  disabledButton: { opacity: 0.65 },
  formCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    borderColor: "#E5ECE7",
    marginBottom: 24,
  },
  sectionTitle: { color: "#183A2B", fontSize: 19, fontWeight: "800" },
  helpText: {
    color: "#64756B",
    fontSize: 12,
    lineHeight: 18,
    marginTop: 7,
    marginBottom: 20,
  },
  label: {
    color: "#183A2B",
    fontSize: 13,
    fontWeight: "700",
    marginBottom: 7,
  },
  input: {
    borderWidth: 1,
    borderColor: "#D9E3DC",
    borderRadius: 11,
    padding: 13,
    fontSize: 15,
    marginBottom: 16,
    color: "#183A2B",
  },
  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 8,
    marginBottom: 14,
  },
  countText: { color: "#64756B", fontSize: 12 },
  loader: { marginVertical: 30 },
  emptyCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 15,
    padding: 20,
    borderWidth: 1,
    borderColor: "#E5ECE7",
    marginBottom: 20,
  },
  emptyTitle: { color: "#183A2B", fontSize: 15, fontWeight: "700" },
  emptyText: {
    color: "#64756B",
    fontSize: 13,
    lineHeight: 19,
    marginTop: 7,
  },
  employeeCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E5ECE7",
    marginBottom: 10,
  },
  historyCard: { backgroundColor: "#FFFFFF", borderRadius: 16, padding: 16, borderWidth: 1, borderColor: "#D9E3DC", marginTop: 8, marginBottom: 22 },
  historyHeader: { flexDirection: "row", alignItems: "center", marginBottom: 16 },
  closeHistoryButton: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: "#E5F3E9" },
  closeHistoryText: { color: "#176B45", fontWeight: "800" },
  monthStatCard: { flex: 1, backgroundColor: "#F5F8F5", borderRadius: 12, padding: 14 },
  monthPresent: { color: "#176B45", fontSize: 26, fontWeight: "800" },
  monthAbsent: { color: "#B42318", fontSize: 26, fontWeight: "800" },
  historyRecord: { flexDirection: "row", alignItems: "center", paddingVertical: 12, borderTopWidth: 1, borderTopColor: "#E5ECE7" },
  deleteButton: { backgroundColor: "#B42318", borderRadius: 8, paddingHorizontal: 9, paddingVertical: 7 },
  deleteButtonText: { color: "#FFFFFF", fontSize: 10, fontWeight: "800" },
  resetPinButton: { backgroundColor: "#E5F3E9", borderRadius: 8, paddingHorizontal: 9, paddingVertical: 7 },
  resetPinButtonText: { color: "#176B45", fontSize: 10, fontWeight: "800" },
  cancelButton: { alignItems: "center", padding: 12, marginTop: 6 },
  cancelText: { color: "#64756B", fontWeight: "700" },
  photoButton: { borderWidth: 1, borderColor: "#D9E3DC", borderRadius: 8, paddingHorizontal: 9, paddingVertical: 7, marginHorizontal: 8 },
  photoButtonText: { color: "#176B45", fontSize: 10, fontWeight: "800" },
  modalOverlay: { flex: 1, backgroundColor: "rgba(0, 0, 0, 0.6)", justifyContent: "center", padding: 22 },
  modalCard: { backgroundColor: "#FFFFFF", borderRadius: 18, padding: 18 },
  photoImage: { width: "100%", height: 380, borderRadius: 12, marginVertical: 16, backgroundColor: "#E5ECE7" },
  modalButton: { backgroundColor: "#176B45", padding: 15, borderRadius: 12, alignItems: "center" },
  dateGroup: { backgroundColor: "#FFFFFF", borderRadius: 14, borderWidth: 1, borderColor: "#E5ECE7", marginBottom: 10, overflow: "hidden" },
  dateHeader: { flexDirection: "row", alignItems: "center", padding: 14, backgroundColor: "#E5F3E9" },
  dateTitle: { flex: 1, color: "#183A2B", fontSize: 14, fontWeight: "800" },
  dateCount: { color: "#176B45", fontSize: 12, fontWeight: "700", marginLeft: 8 },
  dateArrow: { color: "#176B45", fontSize: 11, marginLeft: 10 },
  dateRecord: { flexDirection: "row", alignItems: "center", padding: 14, borderTopWidth: 1, borderTopColor: "#E5ECE7" },
  employeeAvatar: {
    width: 40,
    height: 40,
    borderRadius: 13,
    backgroundColor: "#E5F3E9",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 11,
  },
  employeeAvatarText: {
    color: "#176B45",
    fontSize: 18,
    fontWeight: "800",
  },
  employeeInfo: { flex: 1 },
  employeeName: { color: "#183A2B", fontSize: 14, fontWeight: "800" },
  employeeCode: { color: "#176B45", fontSize: 12, marginTop: 3 },
  employeePhone: { color: "#64756B", fontSize: 11, marginTop: 4 },
  employeeActions: {
    alignItems: "flex-end",
    marginLeft: 8,
    gap: 8,
  },
  todayStatus: { color: "#64756B", fontSize: 12, fontWeight: "700", marginTop: 6 },
  todayPresent: { color: "#176B45" },
  todayAbsent: { color: "#B42318" },
  activeBadge: {
    color: "#176B45",
    backgroundColor: "#E5F3E9",
    overflow: "hidden",
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
    fontSize: 10,
    fontWeight: "800",
  },
  inactiveBadge: { color: "#9B2C1F", backgroundColor: "#FFF0ED" },
  deactivateButton: {
    backgroundColor: "#FFF0ED",
    borderWidth: 1,
    borderColor: "#F2C7BF",
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 7,
  },
  deactivateButtonText: {
    color: "#9B2C1F",
    fontSize: 10,
    fontWeight: "800",
  },
  presentBadge: {
    color: "#176B45",
    backgroundColor: "#E5F3E9",
    overflow: "hidden",
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
    fontSize: 10,
    fontWeight: "800",
  },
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
});
