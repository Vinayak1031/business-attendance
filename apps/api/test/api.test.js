// Runs against a throwaway schema inside TEST_DATABASE_URL, dropped at the end.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { Pool } = require("pg");

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) throw new Error("Set TEST_DATABASE_URL to a PostgreSQL database for tests");

const schema = `attendance_test_${process.pid}_${Date.now()}`;
const scopedUrl = new URL(testUrl);
scopedUrl.searchParams.set("options", `-c search_path=${schema}`);
process.env.DATABASE_URL = scopedUrl.toString();
process.env.JWT_SECRET = "test-secret";

const setupPool = new Pool({ connectionString: testUrl });
const pool = require("../src/db/pool");
const migrate = require("../src/db/migrate");
const app = require("../src/server");
const { clock } = require("../src/attendance-rules");

const SELFIE = "data:image/jpeg;base64,AAAA";
let server;

// Tests start on a Wednesday at 9 AM in India.
const setTime = (value) => {
  clock.now = () => new Date(`${value}+05:30`);
};
setTime("2026-12-23T09:00:00");
let adminToken;

async function call(method, path, { token, body } = {}) {
  const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json(), headers: response.headers };
}

let phone = 9000000000;
async function addEmployee(code, pin = "123456") {
  phone += 1;
  const created = await call("POST", "/admin/employees", {
    token: adminToken,
    body: { employeeCode: code, fullName: `Employee ${code}`, phone: String(phone), pin },
  });
  assert.equal(created.status, 201);
  return created.data.employee.id;
}

const login = (employeeCode, pin = "123456") =>
  call("POST", "/auth/employee/login", { body: { employeeCode, pin } });

before(async () => {
  await setupPool.query(`CREATE SCHEMA ${schema}`);
  await migrate(pool);
  await migrate(pool); // Must be safe to run twice.
  await pool.query("INSERT INTO admins (username, password_hash) VALUES ('boss', $1)", [
    await bcrypt.hash("password1", 4),
  ]);
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  const result = await call("POST", "/auth/admin/login", {
    body: { username: "boss", password: "password1" },
  });
  adminToken = result.data.token;
  assert.ok(adminToken);
});

after(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  await pool.end();
  await setupPool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await setupPool.end();
});

test("employee marks attendance once, and photos load separately", async () => {
  const id = await addEmployee("MARK");
  const { token } = (await login("MARK")).data;
  const mark = () => call("POST", "/attendance/mark", { token, body: { selfie: SELFIE } });
  assert.equal((await mark()).status, 201);
  assert.equal((await mark()).status, 409);
  assert.equal((await call("GET", "/attendance/mine", { token })).data.attendance.length, 1);

  for (const path of ["/admin/attendance", `/admin/employees/${id}/attendance`]) {
    const { data } = await call("GET", path, { token: adminToken });
    const record = data.attendance.find((item) => item.employee_code === "MARK");
    assert.equal(record.has_selfie, true);
    assert.equal("selfie_data_url" in record, false);
    const photo = `/admin/attendance/${record.id}/selfie`;
    assert.equal((await call("GET", photo, { token: adminToken })).data.selfie, SELFIE);
    assert.equal((await call("GET", photo, { token })).status, 403);
    assert.equal((await call("GET", photo)).status, 401);
  }
  assert.equal((await call("GET", "/admin/attendance/999999/selfie", { token: adminToken })).status, 404);
});

const daysLeft = (token) => (jwt.decode(token).exp * 1000 - Date.now()) / 86400000;

test("logins last a year for employees and admins", async () => {
  await addEmployee("STAY");
  const { token } = (await login("STAY")).data;
  assert.ok(daysLeft(token) > 364);
  assert.ok(daysLeft(adminToken) > 364);
});

test("changing the admin password or deactivating the admin ends old logins", async () => {
  await pool.query("INSERT INTO admins (username, password_hash) VALUES ('second', $1)", [
    await bcrypt.hash("password1", 4),
  ]);
  const signIn = (password) =>
    call("POST", "/auth/admin/login", { body: { username: "second", password } });
  const old = (await signIn("password1")).data.token;
  const paths = [
    ["GET", "/admin/employees"],
    ["GET", "/admin/attendance"],
    ["GET", "/admin/attendance/1/selfie"],
    ["GET", "/admin/employees/1/attendance"],
    ["GET", "/admin/face-enrollments"],
    ["POST", "/admin/employees"],
    ["PATCH", "/admin/employees/999999/pin"],
    ["PATCH", "/admin/employees/999999/deactivate"],
    ["PATCH", "/admin/face-enrollments/999999"],
    ["DELETE", "/admin/employees/999999"],
  ];
  const statuses = (token) =>
    Promise.all(paths.map(async ([method, path]) => (await call(method, path, { token })).status));

  assert.ok((await statuses(old)).every((status) => status !== 401 && status !== 403));
  await pool.query("UPDATE admins SET password_hash = $1 WHERE username = 'second'", [
    await bcrypt.hash("password2", 4),
  ]);
  assert.ok((await statuses(old)).every((status) => status === 401));

  const fresh = (await signIn("password2")).data.token;
  assert.equal((await call("GET", "/admin/employees", { token: fresh })).status, 200);
  await pool.query("UPDATE admins SET is_active = FALSE WHERE username = 'second'");
  assert.ok((await statuses(fresh)).every((status) => status === 403));
  assert.equal((await call("GET", "/admin/employees", { token: adminToken })).status, 200);

  // Admin logins made before this check existed have no password version.
  const id = jwt.decode(adminToken).sub;
  const legacy = jwt.sign({ sub: id, role: "admin" }, process.env.JWT_SECRET, { expiresIn: "8h" });
  assert.equal((await call("GET", "/admin/employees", { token: legacy })).status, 401);
});

test("the app can find the latest version without signing in", async () => {
  const { status, data } = await call("GET", "/app/latest");
  assert.equal(status, 200);
  assert.match(data.version, /^\d+\.\d+\.\d+$/);
  assert.match(data.downloadUrl, /^https:\/\/.+\.apk$/);
});

test("new PINs need 6 digits, but older 4 digit PINs still work", async () => {
  const short = await call("POST", "/admin/employees", {
    token: adminToken,
    body: { employeeCode: "SHORT", fullName: "Short Pin", phone: "9111111111", pin: "1234" },
  });
  assert.equal(short.status, 400);

  const id = await addEmployee("OLDPIN");
  await pool.query("UPDATE employees SET pin_hash = $2 WHERE id = $1", [id, await bcrypt.hash("1234", 4)]);
  assert.equal((await login("OLDPIN", "1234")).status, 200);
});

test("login locks after 5 wrong PINs, even when sent together", async () => {
  await addEmployee("LOCK");
  const results = await Promise.all(Array.from({ length: 12 }, () => login("LOCK", "000000")));
  assert.equal(results.filter((r) => r.status === 401).length, 5);
  assert.equal(results.filter((r) => r.status === 429).length, 7);
  const locked = await login("LOCK");
  assert.equal(locked.status, 429);
  assert.ok(Number(locked.headers.get("retry-after")) > 0);
});

test("admin login locks too", async () => {
  const attempt = () =>
    call("POST", "/auth/admin/login", { body: { username: "intruder", password: "wrong" } });
  for (let i = 0; i < 5; i += 1) assert.equal((await attempt()).status, 401);
  assert.equal((await attempt()).status, 429);
});

test("deactivated employees lose access immediately", async () => {
  const id = await addEmployee("GONE");
  const { token } = (await login("GONE")).data;
  assert.equal((await call("GET", "/attendance/mine", { token })).status, 200);
  await call("PATCH", `/admin/employees/${id}/deactivate`, { token: adminToken });
  assert.equal((await call("GET", "/attendance/mine", { token })).status, 403);
  assert.equal((await call("GET", "/attendance/face-enrollment", { token })).status, 403);
  assert.equal(
    (await call("POST", "/attendance/mark", { token, body: { selfie: SELFIE } })).status,
    403
  );
});

test("admin resets a PIN: old PIN, old login and lock all end", async () => {
  const id = await addEmployee("RESET");
  const otherId = await addEmployee("OTHER");
  const { token } = (await login("RESET")).data;
  const reset = (employeeId, pin, authToken) =>
    call("PATCH", `/admin/employees/${employeeId}/pin`, { token: authToken, body: { pin } });

  assert.equal((await reset(id, "654321")).status, 401);
  assert.equal((await reset(id, "654321", token)).status, 403);
  assert.equal((await reset(otherId, "654321", token)).status, 403);
  assert.equal((await reset(id, "1234", adminToken)).status, 400);
  assert.equal((await reset(999999, "654321", adminToken)).status, 404);
  assert.equal((await call("GET", "/attendance/mine", { token })).status, 200);

  for (let i = 0; i < 5; i += 1) await login("RESET", "000000");
  assert.equal((await login("RESET")).status, 429);

  assert.equal((await reset(id, "654321", adminToken)).status, 200);
  assert.equal((await call("GET", "/attendance/mine", { token })).status, 401);
  assert.equal((await login("RESET")).status, 401);
  const fresh = await login("RESET", "654321");
  assert.equal(fresh.status, 200);
  assert.equal((await call("GET", "/attendance/mine", { token: fresh.data.token })).status, 200);
  assert.equal((await login("OTHER")).status, 200);
});

async function addEmployeeSince(code, createdAt) {
  const id = await addEmployee(code);
  await pool.query("UPDATE employees SET created_at = $2::timestamptz WHERE id = $1", [
    id,
    `${createdAt}+05:30`,
  ]);
  return id;
}

// December 2026: the 6th, 13th and 20th are Sundays, and today is Wednesday the 23rd.
test("monthly absences skip Sundays and days before joining, and add today at 10:15 AM", async () => {
  const summary = async (id) =>
    (await call("GET", `/admin/employees/${id}/attendance`, { token: adminToken })).data.summary;
  const attend = (id, dates) =>
    pool.query(
      `INSERT INTO attendance (employee_id, attendance_date, selfie_data_url)
       SELECT $1, d::date, $3 FROM unnest($2::text[]) AS d`,
      [id, dates, SELFIE]
    );

  const sundays = await addEmployeeSince("SUMSUN", "2020-01-01T09:00:00");
  await attend(sundays, ["2026-12-06", "2026-12-13", "2026-12-20", "2026-11-30"]);
  const joinedEarly = await addEmployeeSince("SUMEARLY", "2026-12-21T10:14:00");
  const joinedLate = await addEmployeeSince("SUMLATE", "2026-12-21T10:15:00");
  const presentToday = await addEmployeeSince("SUMTODAY", "2026-12-22T09:00:00");
  await attend(presentToday, ["2026-12-22", "2026-12-23"]);

  setTime("2026-12-23T10:14:59");
  assert.deepEqual(await summary(sundays), { present: 3, absent: 19 });
  assert.deepEqual(await summary(joinedEarly), { present: 0, absent: 2 });
  assert.deepEqual(await summary(joinedLate), { present: 0, absent: 1 });
  assert.deepEqual(await summary(presentToday), { present: 2, absent: 0 });

  setTime("2026-12-23T10:15:00");
  assert.deepEqual(await summary(sundays), { present: 3, absent: 20 });
  assert.deepEqual(await summary(joinedEarly), { present: 0, absent: 3 });
  assert.deepEqual(await summary(joinedLate), { present: 0, absent: 2 });
  assert.deepEqual(await summary(presentToday), { present: 2, absent: 0 });
  setTime("2026-12-23T09:00:00");
});

test("attendance closes at 10:15 AM and anyone unmarked becomes absent", async () => {
  await addEmployeeSince("ONTIME", "2026-12-01T09:00:00");
  await addEmployeeSince("TOOLATE", "2026-12-01T09:00:00");
  await addEmployeeSince("NEWTODAY", "2026-12-23T12:00:00");
  const tokens = {};
  for (const code of ["ONTIME", "TOOLATE", "NEWTODAY"]) {
    tokens[code] = (await login(code)).data.token;
  }
  const mark = (code) =>
    call("POST", "/attendance/mark", { token: tokens[code], body: { selfie: SELFIE } });
  // The employee and admin views must agree.
  const status = async (code) => {
    const mine = (await call("GET", "/attendance/mine", { token: tokens[code] })).data.todayStatus;
    const { employees } = (await call("GET", "/admin/employees", { token: adminToken })).data;
    assert.equal(employees.find((e) => e.employee_code === code).today_status, mine);
    return mine;
  };

  setTime("2026-12-23T10:14:59");
  assert.equal(await status("ONTIME"), "pending");
  assert.equal((await mark("ONTIME")).status, 201);

  setTime("2026-12-23T10:15:00");
  const late = await mark("TOOLATE");
  assert.equal(late.status, 409);
  assert.match(late.data.error, /10:15 AM/);
  assert.equal(await status("ONTIME"), "present");
  assert.equal(await status("TOOLATE"), "absent");
  assert.equal(await status("NEWTODAY"), "closed");

  setTime("2026-12-23T23:59:59");
  assert.equal((await mark("TOOLATE")).status, 409);
  setTime("2026-12-24T00:00:00");
  assert.equal(await status("TOOLATE"), "pending");
  assert.equal((await mark("TOOLATE")).status, 201);

  setTime("2026-12-27T12:00:00"); // Sunday
  assert.equal(await status("TOOLATE"), "closed");
  setTime("2026-12-23T09:00:00");
});
