#!/usr/bin/env node
// Creates a dashboard login.
//   npm run user:create -- --email you@example.com --name "Your Name"            (local database)
//   npm run user:create -- --email you@example.com --name "Your Name" --remote   (live database)
// The password is asked for and never stored in your shell history.

import { pbkdf2Sync, randomBytes, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline";

const ITERATIONS = 20_000; // must match src/lib/crypto.ts

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith("--")) acc.push([a.slice(2), all[i + 1]?.startsWith("--") || all[i + 1] === undefined ? true : all[i + 1]]);
    return acc;
  }, []),
);

if (!args.email || args.email === true) {
  console.error('Usage: npm run user:create -- --email you@example.com --name "Your Name" [--remote]');
  process.exit(1);
}

function ask(question) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => rl.output.write(s.includes(question) ? s : "");
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
  });
}

const b64url = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const password = process.env.NOTED_PASSWORD || (await ask("Password (at least 10 characters): "));
if (password.length < 10) {
  console.error("The password needs at least 10 characters.");
  process.exit(1);
}
const salt = randomBytes(16);
const hash = pbkdf2Sync(password, salt, ITERATIONS, 32, "sha256");
const stored = `pbkdf2$${ITERATIONS}$${b64url(salt)}$${b64url(hash)}`;

const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const name = args.name && args.name !== true ? args.name : args.email.split("@")[0];
const sql = `INSERT INTO users (id, email, name, password_hash, created_at) VALUES (${q(randomUUID())}, ${q(args.email)}, ${q(name)}, ${q(stored)}, ${Date.now()})
  ON CONFLICT(email) DO UPDATE SET password_hash = excluded.password_hash, name = excluded.name;`;

const where = args.remote ? "--remote" : "--local";
const res = spawnSync("npx", ["wrangler", "d1", "execute", "DB", where, "--command", sql], { stdio: ["inherit", "pipe", "inherit"] });
if (res.status !== 0) process.exit(res.status ?? 1);
console.log(`Login ready for ${args.email} (${args.remote ? "live" : "local"} database).`);
