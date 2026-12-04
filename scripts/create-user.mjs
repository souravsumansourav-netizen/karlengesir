#!/usr/bin/env node
/**
 * Create a confirmed account (and optionally give it full access).
 *
 *   node scripts/create-user.mjs <email> <username> [--full-access]
 *
 * You'll be asked for the password (input hidden) so it never lands in
 * shell history or the repo. Needs NEXT_PUBLIC_SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY in .env.local, and supabase/drive.sql applied.
 * If the account already exists, its password is reset to the new one.
 */
import { createClient } from "@supabase/supabase-js";
import fs from "fs";
import readline from "readline";

const [email, username, flag] = process.argv.slice(2);
if (!email || !username) {
  console.error("Usage: node scripts/create-user.mjs <email> <username> [--full-access]");
  process.exit(1);
}
const fullAccess = flag === "--full-access";

const env = { ...process.env };
if (fs.existsSync(".env.local")) {
  for (const line of fs.readFileSync(".env.local", "utf8").split("\n")) {
    const i = line.indexOf("=");
    if (i > 0 && !line.trim().startsWith("#")) {
      const k = line.slice(0, i).trim();
      if (!env[k]) env[k] = line.slice(i + 1).trim().replace(/^"|"$/g, "");
    }
  }
}
const url = env.NEXT_PUBLIC_SUPABASE_URL;
const key = env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.stdoutMuted = true;
    rl._writeToOutput = (s) => rl.output.write(rl.stdoutMuted ? (s.includes(question) ? s : "") : s);
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
  });
}

const password = await askHidden(`Password for ${email}: `);
if (password.length < 6) {
  console.error("Password must be at least 6 characters (Supabase minimum).");
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

let userId;
const { data: created, error } = await db.auth.admin.createUser({
  email,
  password,
  email_confirm: true,
  user_metadata: { username },
});
if (error) {
  if (!/already|registered|exists/i.test(error.message)) {
    console.error("Could not create user:", error.message);
    process.exit(1);
  }
  const { data: list } = await db.auth.admin.listUsers({ perPage: 1000 });
  const existing = list?.users?.find((u) => u.email?.toLowerCase() === email.toLowerCase());
  if (!existing) {
    console.error("User exists but could not be found:", error.message);
    process.exit(1);
  }
  userId = existing.id;
  await db.auth.admin.updateUserById(userId, { password, email_confirm: true });
  console.log(`Account already existed: password updated for ${email}`);
} else {
  userId = created.user.id;
  console.log(`Created ${email}`);
}

await db.from("profiles").upsert({ id: userId, username: username.toLowerCase(), email }, { onConflict: "id" });

if (fullAccess) {
  const { error: aErr } = await db.from("admins").upsert({ user_id: userId }, { onConflict: "user_id" });
  if (aErr) console.error("Could not grant full access:", aErr.message);
  else console.log("Full access granted (Files, Notes Board, Drive, Admin).");
} else {
  console.log("Drive-only account.");
}
