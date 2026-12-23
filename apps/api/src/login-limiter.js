// Slows down PIN and password guessing. Counts are kept per account, in memory,
// so they reset when the server restarts and are not shared between servers.
const MAX_ATTEMPTS = 5;
const BASE_LOCK_MS = 15 * 60 * 1000;
const MAX_LOCK_MS = 4 * 60 * 60 * 1000;
const FORGET_AFTER_MS = 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 10000;

function createLoginLimiter({ now = Date.now } = {}) {
  const entries = new Map();

  // Counts an attempt before the password is checked, so that many requests
  // sent at once cannot slip past the limit. Returns the wait in ms, or 0.
  function attempt(account) {
    const key = account.trim().toLowerCase();
    const time = now();
    let entry = entries.get(key);

    if (entry && time - entry.last > FORGET_AFTER_MS) entry = undefined;
    if (entry && entry.lockedUntil > time) return entry.lockedUntil - time;

    if (!entry) entry = { attempts: 0, locks: 0, lockedUntil: 0, last: time };
    entry.attempts += 1;
    entry.last = time;

    if (entry.attempts >= MAX_ATTEMPTS) {
      // 15 minutes, then 30, 60... up to 4 hours. This attempt is still checked.
      entry.lockedUntil =
        time + Math.min(BASE_LOCK_MS * 2 ** entry.locks, MAX_LOCK_MS);
      entry.locks += 1;
      entry.attempts = 0;
    }

    // Re-insert so the map stays ordered from least to most recently used.
    entries.delete(key);
    entries.set(key, entry);
    if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value);
    return 0;
  }

  function succeed(account) {
    entries.delete(account.trim().toLowerCase());
  }

  return { attempt, succeed };
}

function sendLocked(res, waitMs) {
  const minutes = Math.ceil(waitMs / 60000);
  return res
    .status(429)
    .set("Retry-After", String(Math.ceil(waitMs / 1000)))
    .json({
      error: `Too many login attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
    });
}

module.exports = { createLoginLimiter, sendLocked };
