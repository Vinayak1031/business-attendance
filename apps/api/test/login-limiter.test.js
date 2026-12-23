const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createLoginLimiter } = require("../src/login-limiter");

const MINUTE = 60 * 1000;

function setup() {
  const clock = { time: 1_000_000 };
  const limiter = createLoginLimiter({ now: () => clock.time });
  const useAllAttempts = () => {
    for (let i = 0; i < 5; i += 1) assert.equal(limiter.attempt("EMP1"), 0);
  };
  return { clock, limiter, useAllAttempts };
}

test("each lock is longer than the last, up to 4 hours", () => {
  const { clock, limiter, useAllAttempts } = setup();
  for (const minutes of [15, 30, 60, 120, 240, 240]) {
    useAllAttempts();
    assert.equal(limiter.attempt("emp1 "), minutes * MINUTE);
    clock.time += minutes * MINUTE;
  }
});

test("a successful login clears the count, and accounts are separate", () => {
  const { limiter, useAllAttempts } = setup();
  useAllAttempts();
  assert.equal(limiter.attempt("EMP2"), 0);
  limiter.succeed("EMP1");
  useAllAttempts();
});
