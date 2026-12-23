// Runs against a throwaway schema inside TEST_DATABASE_URL, dropped at the end.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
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

const SELFIE = "data:image/jpeg;base64,AAAA";
let server;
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

// Expected values are worked out in JS, independently of the SQL being tested.
test("monthly absences skip Sundays, days before joining, and today", async () => {
  const today = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  const day = Number(today.slice(8));
  const dates = Array.from(
    { length: day },
    (_, i) => `${today.slice(0, 8)}${String(i + 1).padStart(2, "0")}`
  );
  const isSunday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
  const workdaysBeforeToday = (from) =>
    dates.filter((date) => date >= from && date < today && !isSunday(date)).length;

  const check = async (code, joined, attended) => {
    const id = await addEmployee(code);
    await pool.query("UPDATE employees SET created_at = $2::timestamptz WHERE id = $1", [
      id,
      `${joined}T10:00:00+05:30`,
    ]);
    for (const date of attended) {
      await pool.query(
        "INSERT INTO attendance (employee_id, attendance_date, selfie_data_url) VALUES ($1, $2, $3)",
        [id, date, SELFIE]
      );
    }
    const { data } = await call("GET", `/admin/employees/${id}/attendance`, { token: adminToken });
    return data.summary;
  };

  const sundays = dates.filter(isSunday);
  assert.deepEqual(await check("SUMSUN", "2020-01-01", sundays), {
    present: sundays.length,
    absent: workdaysBeforeToday(dates[0]),
  });

  const joined = dates[Math.floor(day / 2)];
  assert.deepEqual(await check("SUMJOIN", joined, []), {
    present: 0,
    absent: workdaysBeforeToday(joined),
  });

  assert.deepEqual(await check("SUMTODAY", today, []), { present: 0, absent: 0 });
  assert.deepEqual(await check("SUMALL", "2020-01-01", dates), { present: day, absent: 0 });
});
