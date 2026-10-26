require("dotenv").config();
const bcrypt = require("bcryptjs");
const readline = require("readline");
const pool = require("../db/pool");

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

function ask(question) {
  return new Promise((resolve) => rl.question(question, resolve));
}

async function main() {
  const username = (await ask("Admin username: ")).trim();
  const password = await ask("Admin password (minimum 8 characters): ");

  if (!/^[a-zA-Z0-9_.-]{3,50}$/.test(username)) {
    throw new Error("Username must be 3–50 characters (letters, numbers, _, ., -).");
  }

  if (password.length < 8) {
    throw new Error("Password must be at least 8 characters.");
  }

  const passwordHash = await bcrypt.hash(password, 12);

  await pool.query(
    `INSERT INTO admins (username, password_hash)
     VALUES ($1, $2)
     ON CONFLICT (username)
     DO UPDATE SET password_hash = EXCLUDED.password_hash,
                   is_active = TRUE`,
    [username, passwordHash]
  );

  console.log(`Admin account "${username}" created/updated successfully.`);
}

main()
  .catch((error) => {
    console.error("Admin setup failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    rl.close();
    await pool.end();
  });
