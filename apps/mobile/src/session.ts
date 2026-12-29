import * as SecureStore from "expo-secure-store";

export type Role = "employee" | "admin";

const TOKEN_KEYS: Record<Role, string> = {
  employee: "rrinfra_employee_token",
  admin: "rrinfra_admin_token",
};
const EMPLOYEE_USER_KEY = "rrinfra_employee_user";

export async function clearSession() {
  await SecureStore.deleteItemAsync(TOKEN_KEYS.employee);
  await SecureStore.deleteItemAsync(TOKEN_KEYS.admin);
  await SecureStore.deleteItemAsync(EMPLOYEE_USER_KEY);
}

// A phone stays signed in to one account at a time, so the last login wins.
export async function saveSession(role: Role, token: string, employee?: object) {
  await clearSession();
  if (employee) {
    await SecureStore.setItemAsync(EMPLOYEE_USER_KEY, JSON.stringify(employee));
  }
  await SecureStore.setItemAsync(TOKEN_KEYS[role], token);
}

// Only reads the phone, so it also works offline. The home screens return to
// the login screen if the server no longer accepts the saved login.
export async function getSavedRole(): Promise<Role | null> {
  try {
    if (await SecureStore.getItemAsync(TOKEN_KEYS.employee)) return "employee";
    if (await SecureStore.getItemAsync(TOKEN_KEYS.admin)) return "admin";
  } catch {
    // An unreadable saved login is the same as not being signed in.
  }
  return null;
}
