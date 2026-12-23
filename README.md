# RR Infra Attendance

Employee attendance for RR Infra. Employees sign in with a code and PIN and mark
attendance once a day with a selfie. Admins manage employees and view attendance.

- `apps/mobile`: Expo / React Native app
- `apps/api`: Express API with PostgreSQL

## API

Create `apps/api/.env`:

```
DATABASE_URL=postgres://user:password@localhost:5432/attendance
JWT_SECRET=a-long-random-value
```

Then:

```bash
cd apps/api
npm install
npm run migrate        # creates or updates the tables; safe to run again
npm run create-admin   # adds an admin, or resets an admin's password
npm run dev
```

### Tests

The tests need a PostgreSQL database. They work in a temporary schema and remove
it afterwards.

```bash
TEST_DATABASE_URL=postgres://user:password@localhost:5432/attendance_test npm test
```

## Mobile app

```bash
cd apps/mobile
npm install
npx expo start
```

The API address is the `API_URL` constant in the login and home screens under
`src/app`.

To build an Android APK: `npx eas-cli@latest build --platform android --profile preview`

When a release changes both, deploy the API before sharing the new APK.

## How it counts

- One attendance record per employee per day, in India time.
- Absences are Monday to Saturday dates in the current month with no attendance,
  from the day the employee's account was created (or the next day, if it was
  created after that day's cutoff).
- Attendance closes at 10:00 AM. Anyone who has not marked it by then is absent
  for that day. The time is set in `apps/api/src/attendance-rules.js`.
- Five login attempts without success lock that account for 15 minutes. Repeated
  locks get longer, up to 4 hours. Restarting the API clears them.
- Admins can reset any employee's PIN. This signs the employee out and clears a lock.
