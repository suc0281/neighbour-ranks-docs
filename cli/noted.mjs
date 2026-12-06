#!/usr/bin/env node
// noted: publish HTML notes to docs.neighborranks.com from the terminal.
// No dependencies. Needs Node 18 or newer.

import { readFileSync, writeFileSync, mkdirSync, statSync, readdirSync, existsSync } from "node:fs";
import { join, relative, basename, resolve, sep } from "node:path";
import { homedir } from "node:os";
import { spawnSync } from "node:child_process";

const CONFIG_DIR = join(homedir(), ".config", "noted");
const CONFIG_FILE = join(CONFIG_DIR, "config.json");
const TEXT_EXT = /\.(html?|css|js|mjs|json|csv|txt|md|xml|svg)$/i;
const SKIP_DIRS = new Set(["node_modules", ".git", "__MACOSX"]);

const HELP = `noted: publish HTML notes

  noted login --api <dashboard url> --token <token>
  noted push <file.html | file.md | file.txt | folder> [--to folder/name] [--folder f] [--title "..."]
             [--tags "audit, acme"] [--password p | --private | --public]
             [--part-of folder/main-note]   (show it inside another note; it follows that note's access)
  noted list [folder] [--tag name]
  noted mkdir <folder>
  noted delete <folder/name>
  noted whoami

Without --to or --folder, notes go to /notes. The name comes from the page title.
A .md or .txt file becomes a text note: a clean page made from your text.
Pushing to a path that already exists replaces it, and the link stays the same.`;

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) out[key] = true;
      else out[key] = argv[++i];
    } else out._.push(a);
  }
  return out;
}

function loadConfig() {
  const fromFile = existsSync(CONFIG_FILE) ? JSON.parse(readFileSync(CONFIG_FILE, "utf8")) : {};
  const api = process.env.NOTED_API || fromFile.api;
  const token = process.env.NOTED_TOKEN || fromFile.token;
  if (!api || !token) fail("Not set up yet. Create a token in the dashboard, then run: noted login --api <url> --token <token>");
  return { api: api.replace(/\/+$/, ""), token };
}

function fail(msg) {
  console.error(`noted: ${msg}`);
  process.exit(1);
}

async function call(cfg, path, { method = "GET", body } = {}) {
  let res;
  try {
    res = await fetch(`${cfg.api}/api${path}`, {
      method,
      headers: { authorization: `Bearer ${cfg.token}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    fail(`could not reach ${cfg.api} (${err.cause?.code || err.message}).`);
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) fail("the token was refused. Create a new one in the dashboard and run noted login again.");
  if (!res.ok) fail(data.error || `request failed with status ${res.status}.`);
  return data;
}

function readEntry(abs, rel) {
  const buf = readFileSync(abs);
  return TEXT_EXT.test(rel)
    ? { path: rel, content: buf.toString("utf8"), encoding: "utf8" }
    : { path: rel, content: buf.toString("base64"), encoding: "base64" };
}

function walk(dir, root = dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name.startsWith(".") || SKIP_DIRS.has(name) || name === "Thumbs.db") continue;
    const abs = join(dir, name);
    const st = statSync(abs);
    if (st.isDirectory()) out.push(...walk(abs, root));
    else out.push(readEntry(abs, relative(root, abs).split(sep).join("/")));
  }
  return out;
}

function copyToClipboard(text) {
  const tool = process.platform === "darwin" ? ["pbcopy"] : process.platform === "win32" ? ["clip"] : ["xclip", "-selection", "clipboard"];
  try {
    return spawnSync(tool[0], tool.slice(1), { input: text }).status === 0;
  } catch {
    return false;
  }
}

const commands = {
  async login(args) {
    if (!args.api || !args.token) fail("usage: noted login --api <dashboard url> --token <token>");
    const cfg = { api: String(args.api).replace(/\/+$/, ""), token: String(args.token) };
    const me = await call(cfg, "/me");
    mkdirSync(CONFIG_DIR, { recursive: true });
    writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2) + "\n", { mode: 0o600 });
    console.log(`Signed in as ${me.user.email}. Notes publish to ${me.docs_origin}.`);
  },

  async whoami() {
    const cfg = loadConfig();
    const me = await call(cfg, "/me");
    console.log(`${me.user.name} <${me.user.email}> · dashboard ${cfg.api} · notes ${me.docs_origin}`);
  },

  async push(args) {
    const target = args._[0];
    if (!target) fail("usage: noted push <file.html | folder> [--to folder/name]");
    const abs = resolve(target);
    if (!existsSync(abs)) fail(`${target} does not exist.`);
    const isDir = statSync(abs).isDirectory();
    const files = isDir ? walk(abs) : [readEntry(abs, basename(abs))];
    if (!files.length) fail(`${target} is empty.`);

    const body = { files };
    if (args.to) body.path = String(args.to);
    else {
      body.folder = args.folder === undefined ? "notes" : String(args.folder === true ? "" : args.folder);
      if (isDir) body.slug = basename(abs).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    }
    if (args.title) body.title = String(args.title);
    if (args.tags && args.tags !== true) body.tags = String(args.tags);
    if (args["part-of"] && args["part-of"] !== true) body.part_of = String(args["part-of"]).replace(/^\/+|\/+$/g, "");
    if (args.password) {
      body.visibility = "password";
      body.password = String(args.password);
    } else if (args.private) body.visibility = "private";
    else if (args.public) body.visibility = "public";

    const cfg = loadConfig();
    const res = await call(cfg, "/notes", { method: "POST", body });
    const copied = copyToClipboard(res.url);
    console.log(`${res.created ? "Published" : `Updated (version ${res.version})`}: ${res.title}`);
    console.log(res.url + (copied ? "   (copied)" : ""));
    if (res.visibility !== "public") console.log(`Visibility: ${res.visibility}`);
    if (res.tags?.length) console.log(`Tags: ${res.tags.join(", ")}`);
    if (body.part_of) console.log(`Inside: /${body.part_of} (follows its access settings)`);
  },

  async list(args) {
    const cfg = loadConfig();
    const tree = await call(cfg, "/tree");
    const folder = (args._[0] || "").replace(/^\/+|\/+$/g, "");
    const tag = args.tag && args.tag !== true ? String(args.tag).toLowerCase() : "";
    const notes = tree.notes.filter(
      (n) => (!folder || n.folder === folder || n.folder.startsWith(folder + "/")) && (!tag || (n.tags || []).includes(tag)),
    );
    if (!notes.length) return console.log(tag ? `No notes tagged ${tag}${folder ? ` in /${folder}` : ""}.` : folder ? `Nothing in /${folder}.` : "No notes yet.");
    const shown = new Set(notes.map((n) => n.id));
    const line = (n, indent = "") => {
      const flag = n.visibility === "public" || n.parent_id ? "" : `  [${n.visibility}]`;
      const tags = (n.tags || []).length ? `  #${n.tags.join(" #")}` : "";
      console.log(`${indent}/${n.path}${n.file_count > 1 ? "/" : ""}  ${n.title}${flag}${tags}`);
    };
    for (const n of notes.sort((a, b) => a.path.localeCompare(b.path))) {
      if (n.parent_id && shown.has(n.parent_id)) continue;
      line(n);
      for (const p of tree.notes.filter((x) => x.parent_id === n.id)) line(p, "    └ ");
    }
  },

  async mkdir(args) {
    if (!args._[0]) fail("usage: noted mkdir <folder>");
    const cfg = loadConfig();
    const res = await call(cfg, "/folders", { method: "POST", body: { path: args._[0] } });
    console.log(`Created /${res.path}`);
  },

  async delete(args) {
    const path = (args._[0] || "").replace(/^\/+|\/+$/g, "");
    if (!path) fail("usage: noted delete <folder/name>");
    const cfg = loadConfig();
    const res = await call(cfg, `/note?path=${encodeURIComponent(path)}`, { method: "DELETE" });
    console.log(`Deleted /${res.deleted}`);
  },
};

const [cmd, ...rest] = process.argv.slice(2);
if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
  console.log(HELP);
} else if (!commands[cmd]) {
  fail(`unknown command "${cmd}". Run noted help.`);
} else {
  await commands[cmd](parseArgs(rest));
}
