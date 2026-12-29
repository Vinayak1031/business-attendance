require("dotenv").config();

const crypto = require("crypto");
const express = require("express");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const pool = require("./db/pool");
const { createLoginLimiter, sendLocked } = require("./login-limiter");
const {
  CUTOFF_LABEL,
  clock,
  isClosed,
  firstDaySql,
  todayStatusSql,
} = require("./attendance-rules");
const appRelease = require("./app-release.json");

const app = express();
const PORT = process.env.PORT || 5000;

if (!process.env.JWT_SECRET || !process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL and JWT_SECRET must be configured in .env");
}

app.use(cors());
app.use(express.json({ limit: "3mb" }));

const adminLogins = createLoginLimiter();
const employeeLogins = createLoginLimiter();

// Phones stay signed in. Every request still checks the account in the database,
// so deactivating it or changing its PIN or password signs it out straight away.
const TOKEN_LIFETIME = "365d";

// Ties a login to the current PIN or password.
function credentialVersion(hash) {
  return crypto.createHash("sha256").update(hash).digest("hex").slice(0, 16);
}

function createToken(userId, role, claims = {}) {
  return jwt.sign({ ...claims, sub: String(userId), role }, process.env.JWT_SECRET, {
    expiresIn: TOKEN_LIFETIME,
  });
}

function authenticate(req, res, next) {
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice(7) : null;

  if (!token) {
    return res.status(401).json({ error: "Authentication required" });
  }

  try {
    req.auth = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired token" });
  }
}

function requireRole(role) {
  return (req, res, next) => {
    if (req.auth?.role !== role) {
      return res.status(403).json({ error: "Access denied" });
    }
    next();
  };
}

async function requireActiveEmployee(req, res, next) {
  try {
    const result = await pool.query(
      "SELECT pin_hash FROM employees WHERE id = $1 AND is_active = TRUE",
      [req.auth.sub]
    );
    if (result.rowCount === 0) {
      return res.status(403).json({ error: "Employee account is inactive or unavailable" });
    }
    const pinHash = result.rows[0].pin_hash;
    if (!pinHash || req.auth.pinVersion !== credentialVersion(pinHash)) {
      return res.status(401).json({ error: "Please sign in again" });
    }
  } catch (error) {
    console.error("Employee status check error:", error.message);
    return res.status(500).json({ error: "Unable to check your account right now" });
  }
  next();
}

async function requireActiveAdmin(req, res, next) {
  try {
    const result = await pool.query(
      "SELECT password_hash FROM admins WHERE id = $1 AND is_active = TRUE",
      [req.auth.sub]
    );
    if (result.rowCount === 0) {
      return res.status(403).json({ error: "Admin account is inactive or unavailable" });
    }
    if (req.auth.passwordVersion !== credentialVersion(result.rows[0].password_hash)) {
      return res.status(401).json({ error: "Please sign in again" });
    }
  } catch (error) {
    console.error("Admin status check error:", error.message);
    return res.status(500).json({ error: "Unable to check your account right now" });
  }
  next();
}

app.get("/", (req, res) => {
  res.json({ message: "RR Infra Attendance API is running" });
});

app.get("/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "OK", database: "connected" });
  } catch {
    res.status(503).json({ status: "ERROR", database: "unavailable" });
  }
});

// The app checks this and offers the download when it is out of date.
app.get("/app/latest", (req, res) => {
  res.json(appRelease);
});

// Admin login
app.post("/auth/admin/login", async (req, res) => {
  try {
    const { username, password } = req.body || {};

    if (
      typeof username !== "string" ||
      typeof password !== "string" ||
      username.length > 50 ||
      password.length > 200
    ) {
      return res.status(400).json({ error: "Enter a valid username and password" });
    }

    const waitMs = adminLogins.attempt(username);
    if (waitMs > 0) return sendLocked(res, waitMs);

    const result = await pool.query(
      `SELECT id, username, password_hash
       FROM admins
       WHERE username = $1 AND is_active = TRUE`,
      [username.trim()]
    );

    const admin = result.rows[0];
    const valid = admin
      ? await bcrypt.compare(password, admin.password_hash)
      : false;

    if (!valid) {
      return res.status(401).json({ error: "Invalid username or password" });
    }

    adminLogins.succeed(username);
    res.json({
      message: "Admin login successful",
      token: createToken(admin.id, "admin", {
        passwordVersion: credentialVersion(admin.password_hash),
      }),
      user: { id: admin.id, username: admin.username, role: "admin" },
    });
  } catch (error) {
    console.error("Admin login error:", error.message);
    res.status(500).json({ error: "Unable to log in right now" });
  }
});

// Employee login
app.post("/auth/employee/login", async (req, res) => {
  try {
    const { employeeCode, pin } = req.body || {};

    if (
      typeof employeeCode !== "string" ||
      typeof pin !== "string" ||
      employeeCode.length > 30 ||
      !/^\d{4,8}$/.test(pin)
    ) {
      return res.status(400).json({ error: "Enter a valid employee code and 4–8 digit PIN" });
    }

    const waitMs = employeeLogins.attempt(employeeCode);
    if (waitMs > 0) return sendLocked(res, waitMs);

    const result = await pool.query(
      `SELECT id, employee_code, full_name, pin_hash
       FROM employees
       WHERE employee_code = $1 AND is_active = TRUE`,
      [employeeCode.trim()]
    );

    const employee = result.rows[0];
    const valid =
      employee?.pin_hash &&
      (await bcrypt.compare(pin, employee.pin_hash));

    if (!valid) {
      return res.status(401).json({ error: "Invalid employee code or PIN" });
    }

    employeeLogins.succeed(employeeCode);
    res.json({
      message: "Employee login successful",
      token: createToken(employee.id, "employee", {
        pinVersion: credentialVersion(employee.pin_hash),
      }),
      user: {
        id: employee.id,
        employeeCode: employee.employee_code,
        fullName: employee.full_name,
        role: "employee",
      },
    });
  } catch (error) {
    console.error("Employee login error:", error.message);
    res.status(500).json({ error: "Unable to log in right now" });
  }
});

// Employee marks attendance with a newly captured camera selfie.
app.post("/attendance/mark", authenticate, requireRole("employee"), requireActiveEmployee, async (req, res) => {
  try {
    const now = clock.now();
    if (isClosed(now)) {
      return res.status(409).json({
        error: `Attendance closed at ${CUTOFF_LABEL} and can no longer be marked today.`,
      });
    }
    const selfie = req.body && req.body.selfie;
    if (typeof selfie !== "string" || !selfie.startsWith("data:image/jpeg;base64,") || selfie.length > 2500000) {
      return res.status(400).json({ error: "Capture a new photo with your camera before marking attendance." });
    }
    const result = await pool.query(
      "INSERT INTO attendance (employee_id, attendance_date, punch_time, selfie_data_url) VALUES ($1, ($3::timestamptz AT TIME ZONE 'Asia/Kolkata')::date, $3, $2) ON CONFLICT (employee_id, attendance_date) DO NOTHING RETURNING id, attendance_date, punch_time",
      [req.auth.sub, selfie, now]
    );
    if (result.rowCount === 0) return res.status(409).json({ error: "Attendance has already been marked for today" });
    res.status(201).json({ message: "Attendance marked successfully", attendance: result.rows[0] });
  } catch (error) {
    console.error("Attendance marking error:", error.message);
    res.status(500).json({ error: "Unable to mark attendance right now" });
  }
});

// Employee checks their own face enrollment status.
app.get(
  "/attendance/face-enrollment",
  authenticate,
  requireRole("employee"),
  requireActiveEmployee,
  async (req, res) => {
    try {
      const result = await pool.query(
        `SELECT face_enrollment_status, face_enrollment_submitted_at,
                (face_template IS NOT NULL) AS has_face_template
         FROM employees
         WHERE id = $1 AND is_active = TRUE`,
        [req.auth.sub]
      );

      if (result.rowCount === 0) {
        return res.status(404).json({ error: "Active employee not found" });
      }

      res.json({ enrollment: result.rows[0] });
    } catch (error) {
      console.error("Face enrollment status error:", error.message);
      res.status(500).json({ error: "Unable to load face enrollment status" });
    }
  }
);

// Employee can view only their own attendance.
app.get(
  "/attendance/mine",
  authenticate,
  requireRole("employee"),
  requireActiveEmployee,
  async (req, res) => {
    try {
      const result = await pool.query(
        `SELECT attendance_date, punch_time
         FROM attendance
         WHERE employee_id = $1
         ORDER BY attendance_date DESC
         LIMIT 100`,
        [req.auth.sub]
      );

      const status = await pool.query(
        `SELECT ${todayStatusSql("$2")} AS today_status FROM employees e WHERE e.id = $1`,
        [req.auth.sub, clock.now()]
      );

      res.json({
        attendance: result.rows,
        todayStatus: status.rows[0]?.today_status,
        cutoff: CUTOFF_LABEL,
      });
    } catch (error) {
      console.error("Personal attendance error:", error.message);
      res.status(500).json({ error: "Unable to load attendance" });
    }
  }
);

// Admin creates an employee account
app.post(
  "/admin/employees",
  authenticate,
  requireRole("admin"),
  requireActiveAdmin,
  async (req, res) => {
    try {
      const { employeeCode, fullName, phone, pin } = req.body || {};

      if (
        typeof employeeCode !== "string" ||
        typeof fullName !== "string" ||
        typeof phone !== "string" ||
        typeof pin !== "string"
      ) {
        return res.status(400).json({
          error: "Employee code, full name, phone and PIN are required",
        });
      }

      const code = employeeCode.trim();
      const name = fullName.trim();
      const employeePhone = phone.trim();

      if (!/^[A-Za-z0-9_-]{1,30}$/.test(code)) {
        return res.status(400).json({ error: "Invalid employee code" });
      }

      if (name.length < 2 || name.length > 100) {
        return res.status(400).json({ error: "Name must be 2–100 characters" });
      }

      if (!/^[+0-9() -]{7,20}$/.test(employeePhone)) {
        return res.status(400).json({ error: "Invalid phone number" });
      }

      // Older accounts may still log in with a 4 or 5 digit PIN.
      if (!/^\d{6,8}$/.test(pin)) {
        return res.status(400).json({ error: "PIN must contain 6–8 digits" });
      }

      const pinHash = await bcrypt.hash(pin, 12);

      const result = await pool.query(
        `INSERT INTO employees
           (employee_code, full_name, phone, pin_hash)
         VALUES ($1, $2, $3, $4)
         RETURNING id, employee_code, full_name, phone, is_active, created_at`,
        [code, name, employeePhone, pinHash]
      );

      return res.status(201).json({
        message: "Employee created successfully",
        employee: result.rows[0],
      });
    } catch (error) {
      if (error.code === "23505") {
        return res.status(409).json({
          error: "Employee code or phone number already exists",
        });
      }

      console.error("Employee creation error:", error.message);
      return res.status(500).json({ error: "Unable to create employee" });
    }
  }
);

// Admin permanently deletes an employee and all attendance records (including selfies).
app.delete(
  "/admin/employees/:id",
  authenticate,
  requireRole("admin"),
  requireActiveAdmin,
  async (req, res) => {
    const employeeId = Number(req.params.id);
    if (!Number.isSafeInteger(employeeId) || employeeId <= 0) {
      return res.status(400).json({ error: "Invalid employee ID" });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const employee = await client.query(
        "SELECT id, employee_code, full_name FROM employees WHERE id = $1 FOR UPDATE",
        [employeeId]
      );
      if (employee.rowCount === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Employee not found" });
      }

      await client.query("DELETE FROM attendance WHERE employee_id = $1", [employeeId]);
      await client.query("DELETE FROM employees WHERE id = $1", [employeeId]);
      await client.query("COMMIT");
      return res.json({
        message: "Employee and attendance history permanently deleted",
        employee: employee.rows[0],
      });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      console.error("Employee deletion error:", error.message);
      return res.status(500).json({ error: "Unable to delete employee and attendance history" });
    } finally {
      client.release();
    }
  }
);

// Admin deactivates an employee without deleting attendance history.
app.patch(
  "/admin/employees/:id/deactivate",
  authenticate,
  requireRole("admin"),
  requireActiveAdmin,
  async (req, res) => {
    try {
      const employeeId = Number(req.params.id);

      if (!Number.isSafeInteger(employeeId) || employeeId <= 0) {
        return res.status(400).json({ error: "Invalid employee ID" });
      }

      const result = await pool.query(
        `UPDATE employees
         SET is_active = FALSE
         WHERE id = $1 AND is_active = TRUE
         RETURNING id, employee_code, full_name, is_active`,
        [employeeId]
      );

      if (result.rowCount === 0) {
        return res.status(404).json({
          error: "Employee not found or already inactive",
        });
      }

      res.json({
        message: "Employee deactivated successfully",
        employee: result.rows[0],
      });
    } catch (error) {
      console.error("Employee deactivation error:", error.message);
      res.status(500).json({ error: "Unable to deactivate employee" });
    }
  }
);

// Admin sets a new PIN for any employee. Attendance history is kept.
app.patch(
  "/admin/employees/:id/pin",
  authenticate,
  requireRole("admin"),
  requireActiveAdmin,
  async (req, res) => {
    try {
      const employeeId = Number(req.params.id);
      const { pin } = req.body || {};

      if (!Number.isSafeInteger(employeeId) || employeeId <= 0) {
        return res.status(400).json({ error: "Invalid employee ID" });
      }
      if (typeof pin !== "string" || !/^\d{6,8}$/.test(pin)) {
        return res.status(400).json({ error: "PIN must contain 6–8 digits" });
      }

      const result = await pool.query(
        `UPDATE employees
         SET pin_hash = $2
         WHERE id = $1
         RETURNING id, employee_code, full_name`,
        [employeeId, await bcrypt.hash(pin, 12)]
      );
      if (result.rowCount === 0) {
        return res.status(404).json({ error: "Employee not found" });
      }

      // Let the employee in straight away if wrong PINs had locked them out.
      employeeLogins.succeed(result.rows[0].employee_code);
      res.json({ message: "PIN reset successfully", employee: result.rows[0] });
    } catch (error) {
      console.error("PIN reset error:", error.message);
      res.status(500).json({ error: "Unable to reset PIN" });
    }
  }
);

// Admin views all employee accounts.
app.get(
  "/admin/employees",
  authenticate,
  requireRole("admin"),
  requireActiveAdmin,
  async (req, res) => {
    try {
      const result = await pool.query(
        `SELECT e.id, e.employee_code, e.full_name, e.phone, e.is_active, e.created_at,
                ${todayStatusSql("$1")} AS today_status
         FROM employees e
         ORDER BY e.full_name ASC`,
        [clock.now()]
      );

      res.json({ employees: result.rows });
    } catch (error) {
      console.error("Employee list error:", error.message);
      res.status(500).json({ error: "Unable to load employees" });
    }
  }
);

// Admin views complete attendance history and current-month summary for one employee.
app.get(
  "/admin/employees/:id/attendance",
  authenticate,
  requireRole("admin"),
  requireActiveAdmin,
  async (req, res) => {
    try {
      const employeeId = Number(req.params.id);
      if (!Number.isSafeInteger(employeeId) || employeeId <= 0) {
        return res.status(400).json({ error: "Invalid employee ID" });
      }
      const employeeResult = await pool.query(
        "SELECT id, employee_code, full_name FROM employees WHERE id = $1",
        [employeeId]
      );
      if (employeeResult.rowCount === 0) {
        return res.status(404).json({ error: "Employee not found" });
      }
      const now = clock.now();
      const [historyResult, summaryResult] = await Promise.all([
        pool.query(
          `SELECT a.id, e.employee_code, e.full_name, a.attendance_date, a.punch_time,
                  (a.selfie_data_url IS NOT NULL) AS has_selfie
           FROM attendance a
           JOIN employees e ON e.id = a.employee_id
           WHERE a.employee_id = $1
           ORDER BY a.attendance_date DESC, a.punch_time DESC`,
          [employeeId]
        ),
        pool.query(
          // Absences are Monday–Saturday dates with no attendance, counted from the
          // first day the employee could attend. Today counts once attendance closes.
          `WITH bounds AS (
             SELECT
               ($2::timestamptz AT TIME ZONE 'Asia/Kolkata')::date AS today,
               date_trunc('month', $2::timestamptz AT TIME ZONE 'Asia/Kolkata')::date AS month_start,
               ${firstDaySql("created_at")} AS first_day
             FROM employees
             WHERE id = $1
           )
           SELECT
             (SELECT COUNT(*)::int
              FROM attendance a
              WHERE a.employee_id = $1
                AND a.attendance_date BETWEEN b.month_start AND b.today) AS present,
             (SELECT COUNT(*)::int
              FROM generate_series(GREATEST(b.month_start, b.first_day), b.today - $3::int, interval '1 day') AS day
              WHERE EXTRACT(DOW FROM day) <> 0
                AND NOT EXISTS (
                  SELECT 1 FROM attendance a
                  WHERE a.employee_id = $1 AND a.attendance_date = day::date
                )) AS absent
           FROM bounds b`,
          [employeeId, now, isClosed(now) ? 0 : 1]
        ),
      ]);
      return res.json({
        employee: employeeResult.rows[0],
        attendance: historyResult.rows,
        summary: summaryResult.rows[0] || { present: 0, absent: 0 },
      });
    } catch (error) {
      console.error("Employee attendance history error:", error.message);
      return res.status(500).json({ error: "Unable to load employee attendance history" });
    }
  }
);

// Admin views attendance records.
app.get(
  "/admin/attendance",
  authenticate,
  requireRole("admin"),
  requireActiveAdmin,
  async (req, res) => {
    try {
      const result = await pool.query(
        `SELECT a.id, e.employee_code, e.full_name,
                a.attendance_date, a.punch_time,
                (a.selfie_data_url IS NOT NULL) AS has_selfie
         FROM attendance a
         JOIN employees e ON e.id = a.employee_id
         ORDER BY a.attendance_date DESC, a.punch_time DESC
         LIMIT 500`
      );

      res.json({ attendance: result.rows });
    } catch (error) {
      console.error("Attendance list error:", error.message);
      res.status(500).json({ error: "Unable to load attendance" });
    }
  }
);

// Admin loads one attendance photo. Lists leave photos out to stay small.
app.get(
  "/admin/attendance/:id/selfie",
  authenticate,
  requireRole("admin"),
  requireActiveAdmin,
  async (req, res) => {
    try {
      const attendanceId = Number(req.params.id);
      if (!Number.isSafeInteger(attendanceId) || attendanceId <= 0) {
        return res.status(400).json({ error: "Invalid attendance ID" });
      }

      const result = await pool.query(
        "SELECT selfie_data_url FROM attendance WHERE id = $1",
        [attendanceId]
      );
      if (!result.rows[0]?.selfie_data_url) {
        return res.status(404).json({ error: "Photo not found" });
      }

      res.json({ selfie: result.rows[0].selfie_data_url });
    } catch (error) {
      console.error("Attendance photo error:", error.message);
      res.status(500).json({ error: "Unable to load photo" });
    }
  }
);

// Admin lists face enrollments awaiting review.
app.get(
  "/admin/face-enrollments",
  authenticate,
  requireRole("admin"),
  requireActiveAdmin,
  async (req, res) => {
    try {
      const result = await pool.query(
        `SELECT id, employee_code, full_name, face_enrollment_status,
                face_enrollment_submitted_at
         FROM employees
         WHERE face_enrollment_status IN ('pending', 'approved', 'rejected')
         ORDER BY face_enrollment_submitted_at DESC NULLS LAST`
      );
      res.json({ enrollments: result.rows });
    } catch (error) {
      console.error("Face enrollment list error:", error.message);
      res.status(500).json({ error: "Unable to load face enrollments" });
    }
  }
);

// Admin approves or rejects an enrollment only when a template exists.
app.patch(
  "/admin/face-enrollments/:id",
  authenticate,
  requireRole("admin"),
  requireActiveAdmin,
  async (req, res) => {
    try {
      const employeeId = Number(req.params.id);
      const { decision } = req.body || {};

      if (!Number.isSafeInteger(employeeId) || employeeId <= 0) {
        return res.status(400).json({ error: "Invalid employee ID" });
      }
      if (!["approved", "rejected"].includes(decision)) {
        return res.status(400).json({ error: "Decision must be approved or rejected" });
      }

      const result = await pool.query(
        `UPDATE employees
         SET face_enrollment_status = $2
         WHERE id = $1
           AND is_active = TRUE
           AND face_enrollment_status = 'pending'
           AND ($2 = 'rejected' OR face_template IS NOT NULL)
         RETURNING id, employee_code, full_name, face_enrollment_status`,
        [employeeId, decision]
      );

      if (result.rowCount === 0) {
        return res.status(409).json({
          error: "Enrollment not pending, employee inactive, or face template missing",
        });
      }
      res.json({ employee: result.rows[0] });
    } catch (error) {
      console.error("Face enrollment decision error:", error.message);
      res.status(500).json({ error: "Unable to update face enrollment" });
    }
  }
);

app.use((req, res) => {
  res.status(404).json({ error: "Route not found" });
});

if (require.main === module) {
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`RR Infra Attendance API running on port ${PORT}`);
  });
}

module.exports = app;
