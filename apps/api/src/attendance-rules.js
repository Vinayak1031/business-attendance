// Attendance closes at this time every day, in India time. To change it, edit both lines.
const CUTOFF = "10:15";
const CUTOFF_LABEL = "10:15 AM";

const INDIA_OFFSET_MS = 5.5 * 60 * 60 * 1000;

// Kept in an object so tests can set the time.
const clock = { now: () => new Date() };

function isClosed(date) {
  const indiaTime = new Date(date.getTime() + INDIA_OFFSET_MS).toISOString().slice(11, 16);
  return indiaTime >= CUTOFF;
}

// The first day an employee can be absent: the day the account was created,
// or the next day if it was created after that day's cutoff.
const firstDaySql = (createdAt) =>
  `(${createdAt} AT TIME ZONE 'Asia/Kolkata' + interval '24 hours' - time '${CUTOFF}')::date`;

// Today's status for employee row `e`; `now` is a timestamptz parameter such as $1.
//   present: marked    pending: not marked, still open
//   absent: missed it  closed: missed it, but not a counted day (Sunday or new account)
const todayStatusSql = (now) => `CASE
  WHEN EXISTS (
    SELECT 1 FROM attendance t
    WHERE t.employee_id = e.id
      AND t.attendance_date = (${now}::timestamptz AT TIME ZONE 'Asia/Kolkata')::date
  ) THEN 'present'
  WHEN (${now}::timestamptz AT TIME ZONE 'Asia/Kolkata')::time < time '${CUTOFF}' THEN 'pending'
  WHEN EXTRACT(DOW FROM ${now}::timestamptz AT TIME ZONE 'Asia/Kolkata') = 0
    OR ${firstDaySql("e.created_at")} > (${now}::timestamptz AT TIME ZONE 'Asia/Kolkata')::date
    THEN 'closed'
  ELSE 'absent'
END`;

module.exports = { CUTOFF_LABEL, clock, isClosed, firstDaySql, todayStatusSql };
