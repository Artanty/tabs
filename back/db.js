// Shared MySQL connection (mysql2/promise pool). Config comes from back/.env
// (git-ignored). Replaces the built-in node:sqlite used before the MySQL move.

const mysql = require("mysql2/promise");
const fs = require("fs");
const path = require("path");

require("dotenv").config({ path: path.join(__dirname, ".env") });

const pool = mysql.createPool({
  // safe api-v2 names first (PRJ_*), v1 unprefixed as local-dev fallback
  host: process.env.PRJ_DB_HOST || process.env.DB_HOST,
  user: process.env.PRJ_DB_USERNAME || process.env.DB_USERNAME,
  password: process.env.PRJ_DB_PASSWORD || process.env.DB_PASSWORD,
  database: process.env.PRJ_DB_DATABASE || process.env.DB_DATABASE,
  charset: "utf8mb4",
  waitForConnections: true,
  connectionLimit: 8,
  supportBigNumbers: true,
  multipleStatements: true, // schema.mysql.sql applied as one script
});

// tiny helpers so call sites stay terse
const q = (...args) => pool.query(...args);
const one = async (sql, params) => (await pool.query(sql, params))[0][0];
const rows = async (sql, params) => (await pool.query(sql, params))[0];

function applySchema() {
  const schema = fs.readFileSync(path.join(__dirname, "schema.mysql.sql"), "utf8");
  return pool.query(schema);
}

module.exports = { pool, q, one, rows, applySchema };
