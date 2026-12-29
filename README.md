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

### Releasing an update

Most changes to the app are only code or images, and reach phones without a new APK:

1. Merge the change. If the API changed too, let it deploy first.
2. Publish it from the latest `main`:

   ```bash
   cd apps/mobile
   npm install
   npx eas-cli@latest update --channel preview --environment preview --message "What changed"
   ```

Phones download it in the background when the app opens and use it the next time the
app starts. Do not raise `version` in `app.json` for these: phones only take updates
published for the version they have installed.

A new APK is needed when a change adds or upgrades a package with native code,
upgrades Expo, or edits `app.json` or the app icon. This also applies to any phone
on a version before 1.2.0.

### Releasing a new APK

Apps from version 1.1.0 onwards offer the newest APK when they are opened. The order
matters, so that nobody is sent to a download that is not there yet:

1. Raise `version` in `apps/mobile/app.json` (for example 1.1.0 to 1.2.0), and merge.
   If the API changed too, let it deploy.
2. Build the APK and rename it to `rr-infra-attendance.apk`.
3. On GitHub, create a new release and attach that file.
4. Set the same version in `apps/api/src/app-release.json` and merge. Once the API
   deploys, older apps show the update message.

## How it counts

- One attendance record per employee per day, in India time.
- Absences are Monday to Saturday dates in the current month with no attendance,
  from the day the employee's account was created (or the next day, if it was
  created after that day's cutoff).
- Attendance closes at 10:15 AM. Anyone who has not marked it by then is absent
  for that day. The time is set in `apps/api/src/attendance-rules.js`.
- Five login attempts without success lock that account for 15 minutes. Repeated
  locks get longer, up to 4 hours. Restarting the API clears them.
- Admins can reset any employee's PIN. This signs the employee out and clears a lock.
- Phones stay signed in for a year, or until the user signs out, the account is
  deactivated, or the PIN or password changes. If an admin's phone is lost, run
  `npm run create-admin` with the same username and a new password to sign it out.
