#!/usr/bin/env node
/**
 * Run a .sql file against the Supabase database.
 *
 *   npm install --no-save pg
 *   node scripts/run-sql.mjs supabase/drive.sql
 *
 * Asks for the Postgres connection string (input hidden) so the database
 * password never lands in shell history or the repo. Get it from
 * Supabase → Connect → "Session pooler" URI, with your database password filled in.
 */
import fs from "fs";
import readline from "readline";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
let pg;
try {
  pg = require("pg");
} catch {
  console.error("The 'pg' package is missing. Run:  npm install --no-save pg");
  process.exit(1);
}

const file = process.argv[2];
if (!file || !fs.existsSync(file)) {
  console.error("Usage: node scripts/run-sql.mjs <file.sql>");
  process.exit(1);
}

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => rl.output.write(s.includes(question) ? s : "");
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer.trim());
    });
  });
}

const conn = process.env.DATABASE_URL || (await askHidden("Paste the Session pooler connection string: "));
if (!/^postgres(ql)?:\/\//.test(conn)) {
  console.error("That doesn't look like a postgres:// connection string.");
  process.exit(1);
}
if (conn.includes("[YOUR-PASSWORD]")) {
  console.error("Replace [YOUR-PASSWORD] in the string with your database password.");
  process.exit(1);
}

const client = new pg.Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
try {
  await client.connect();
  await client.query(fs.readFileSync(file, "utf8"));
  console.log(`✅ Ran ${file} successfully.`);
} catch (err) {
  console.error("❌ SQL failed:", err.message);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
