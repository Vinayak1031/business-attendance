const fs = require("fs");
const path = require("path");

// Applies schema.sql, then every migration in name order.
// Each file is safe to run again, so this works on new and existing databases.
async function migrate(pool) {
  const migrationsDir = path.join(__dirname, "migrations");
  const files = [
    path.join(__dirname, "schema.sql"),
    ...fs
      .readdirSync(migrationsDir)
      .filter((name) => name.endsWith(".sql"))
      .sort()
      .map((name) => path.join(migrationsDir, name)),
  ];

  for (const file of files) {
    await pool.query(fs.readFileSync(file, "utf8"));
    console.log(`Applied ${path.basename(file)}`);
  }
}

module.exports = migrate;
