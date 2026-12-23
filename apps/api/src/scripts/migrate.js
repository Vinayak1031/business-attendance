require("dotenv").config();
const pool = require("../db/pool");
const migrate = require("../db/migrate");

migrate(pool)
  .then(() => console.log("Database is up to date."))
  .catch((error) => {
    console.error("Migration failed:", error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
