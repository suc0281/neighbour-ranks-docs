import { Hono } from "hono";
import { ownerMark } from "./serve";
import type { AppEnv, FolderRow, NoteRow, Visibility } from "./types";
import { endSession, resolveUser, startSession } from "./lib/auth";
import { b64Decode, hashPassword, randomToken, sha256Hex, verifyPassword } from "./lib/crypto";
import {
  PathError,
  ancestors,
  contentTypeFor,
  extractTitle,
  joinPath,
  normalizeFilePath,
  normalizePath,
  slugify,
  splitPath,
} from "./lib/paths";
import { textNotePage } from "./lib/markdown";

/** Largest stored file body. D1 caps a row at 2 MB. */
const MAX_FILE_CHARS = 1_900_000;
/** Bodies per INSERT statement, so a big folder stays inside D1's per-request query limit. */
const MAX_STATEMENT_CHARS = 1_800_000;
const MAX_ROWS_PER_STATEMENT = 12;
/** Older versions beyond this many are deleted on each publish. */
const KEEP_VERSIONS = 5;
const VISIBILITIES: Visibility[] = ["public", "password", "private"];

class HttpError extends Error {
  constructor(public status: 400 | 401 | 403 | 404 | 409 | 413, message: string) {
    super(message);
  }
}

export const api = new Hono<AppEnv>();

api.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.message }, err.status);
  if (err instanceof PathError) return c.json({ error: err.message }, 400);
  if (err instanceof SyntaxError) return c.json({ error: "The request body is not valid JSON." }, 400);
  console.error(err);
  return c.json({ error: "Something went wrong on the server." }, 500);
});

// ---------- sign in ----------

api.post("/login", async (c) => {
  const { email, password } = await c.req.json<{ email?: string; password?: string }>();
  const row = await c.env.DB.prepare(`SELECT id, password_hash FROM users WHERE email = ?`)
    .bind((email ?? "").trim())
    .first<{ id: string; password_hash: string }>();
  const ok = row ? await verifyPassword(password ?? "", row.password_hash) : false;
  if (!row || !ok) return c.json({ error: "Email or password is wrong." }, 401);
  await startSession(c, row.id);
  return c.json({ ok: true });
});

api.post("/logout", (c) => {
  endSession(c);
  return c.json({ ok: true });
});

// Everything below needs a signed-in user or an API token.
api.use("*", async (c, next) => {
  const who = await resolveUser(c);
  if (!who) return c.json({ error: "Not signed in." }, 401);
  // Browser calls must carry this header; a cross-site form cannot set it.
  if (who.via === "session" && c.req.method !== "GET" && c.req.header("x-noted") !== "1") {
    return c.json({ error: "Missing request header." }, 403);
  }
  c.set("user", who.user);
  await next();
});

api.get("/me", (c) => c.json({ user: c.get("user"), docs_origin: c.env.DOCS_ORIGIN }));

// ---------- helpers ----------

function noteUrl(env: AppEnv["Bindings"], note: Pick<NoteRow, "path" | "file_count">): string {
  return `${env.DOCS_ORIGIN}/${note.path}${note.file_count > 1 ? "/" : ""}`;
}

const MAX_TAGS = 20;

/** Accepts ["Client Work", "audit"] or "client work, audit". Returns ["client-work", "audit"]. */
function normalizeTags(input: unknown): string[] {
  const raw = Array.isArray(input) ? input : typeof input === "string" ? input.split(",") : [];
  const out: string[] = [];
  for (const t of raw) {
    const tag = slugify(String(t)).slice(0, 40).replace(/-+$/, "");
    if (tag && !out.includes(tag)) out.push(tag);
  }
  if (out.length > MAX_TAGS) throw new HttpError(400, `A note can have at most ${MAX_TAGS} tags.`);
  return out;
}

function tagStatements(db: D1Database, noteId: string, tags: string[]): D1PreparedStatement[] {
  const stmts = [db.prepare(`DELETE FROM note_tags WHERE note_id = ?`).bind(noteId)];
  if (tags.length) {
    stmts.push(
      db.prepare(`INSERT INTO note_tags (note_id, tag) VALUES ${tags.map(() => "(?, ?)").join(", ")}`).bind(...tags.flatMap((t) => [noteId, t])),
    );
  }
  return stmts;
}

async function tagsOf(db: D1Database, noteId: string): Promise<string[]> {
  const rows = await db.prepare(`SELECT tag FROM note_tags WHERE note_id = ? ORDER BY tag`).bind(noteId).all<{ tag: string }>();
  return rows.results.map((r) => r.tag);
}

function publicNote(env: AppEnv["Bindings"], n: NoteRow, tags: string[] = []) {
  return {
    id: n.id,
    path: n.path,
    folder: n.folder_path,
    slug: n.slug,
    title: n.title,
    visibility: n.visibility,
    noindex: !!n.noindex,
    file_count: n.file_count,
    total_size: n.total_size,
    version: n.current_version,
    created_at: n.created_at,
    updated_at: n.updated_at,
    kind: n.kind,
    parent_id: n.parent_id ?? null,
    notify: !!n.notify,
    tags,
    url: noteUrl(env, n),
  };
}

function checkVisibility(v: unknown): Visibility | undefined {
  if (v === undefined || v === null) return undefined;
  if (!VISIBILITIES.includes(v as Visibility)) throw new HttpError(400, `Visibility must be one of ${VISIBILITIES.join(", ")}.`);
  return v as Visibility;
}

/** Makes sure nothing else already owns `path`, so every URL points to exactly one thing. */
async function assertPathFree(db: D1Database, path: string, kind: "note" | "folder", exceptNoteId?: string) {
  if (!path) return;
  const up = ancestors(path).slice(0, -1);
  const ph = up.map(() => "?").join(",");

  const folder = await db.prepare(`SELECT 1 FROM folders WHERE path = ?`).bind(path).first();
  if (folder && kind === "note") throw new HttpError(409, `There is already a folder at /${path}.`);
  if (folder && kind === "folder") throw new HttpError(409, `The folder /${path} already exists.`);

  const note = await db.prepare(`SELECT id FROM notes WHERE path = ?`).bind(path).first<{ id: string }>();
  if (note && note.id !== exceptNoteId) throw new HttpError(409, `There is already a note at /${path}.`);

  if (up.length) {
    const parent = await db.prepare(`SELECT path FROM notes WHERE path IN (${ph})`).bind(...up).first<{ path: string }>();
    if (parent) throw new HttpError(409, `/${path} would sit inside the note /${parent.path}. Notes cannot contain folders or other notes.`);
  }
  const below = await db
    .prepare(
      `SELECT path FROM notes WHERE substr(path, 1, ?) = ? AND id != ?
       UNION ALL SELECT path FROM folders WHERE substr(path, 1, ?) = ? LIMIT 1`,
    )
    .bind(path.length + 1, `${path}/`, exceptNoteId ?? "", path.length + 1, `${path}/`)
    .first<{ path: string }>();
  if (below && kind === "note") throw new HttpError(409, `/${path} already has /${below.path} inside it.`);
}

/** Statements that create a folder and all its parents if missing. */
async function ensureFolders(db: D1Database, folder: string): Promise<D1PreparedStatement[]> {
  if (!folder) return [];
  const chain = ancestors(folder);
  const ph = chain.map(() => "?").join(",");
  const clash = await db.prepare(`SELECT path FROM notes WHERE path IN (${ph})`).bind(...chain).first<{ path: string }>();
  if (clash) throw new HttpError(409, `/${clash.path} is a note, so it cannot also be a folder.`);
  const now = Date.now();
  return chain.map((p) => db.prepare(`INSERT OR IGNORE INTO folders (path, created_at) VALUES (?, ?)`).bind(p, now));
}

async function getNote(c: { env: AppEnv["Bindings"]; req: { query(k: string): string | undefined } }): Promise<NoteRow> {
  const id = c.req.query("id");
  const path = c.req.query("path");
  let note: NoteRow | null = null;
  if (id) note = await c.env.DB.prepare(`SELECT * FROM notes WHERE id = ?`).bind(id).first<NoteRow>();
  else if (path) note = await c.env.DB.prepare(`SELECT * FROM notes WHERE path = ?`).bind(normalizePath(path)).first<NoteRow>();
  else throw new HttpError(400, "Give an id or a path.");
  if (!note) throw new HttpError(404, "That note does not exist.");
  return note;
}

/**
 * Works out the note that `noteId` should become part of. Returns null to detach.
 * Only one level: a main note cannot itself be part of another, and a part cannot have parts.
 */
async function resolveParent(db: D1Database, value: unknown, noteId: string | null): Promise<string | null> {
  if (value === null || value === "" || value === false) return null;
  if (typeof value !== "string") throw new HttpError(400, "part_of must be a note path or id.");
  let parent = await db.prepare(`SELECT id, path, parent_id FROM notes WHERE id = ?`).bind(value).first<{ id: string; path: string; parent_id: string | null }>();
  if (!parent) {
    let p: string;
    try {
      p = normalizePath(value);
    } catch {
      throw new HttpError(400, `"${value}" is not a valid note path.`);
    }
    parent = await db.prepare(`SELECT id, path, parent_id FROM notes WHERE path = ?`).bind(p).first();
  }
  if (!parent) throw new HttpError(404, `There is no note at /${value.replace(/^\/+/, "")} to add this to.`);
  if (parent.id === noteId) throw new HttpError(400, "A note cannot be part of itself.");
  if (parent.parent_id) throw new HttpError(400, `/${parent.path} is itself part of another note. Add this to that main note instead.`);
  if (noteId) {
    const kids = await db.prepare(`SELECT COUNT(*) AS n FROM notes WHERE parent_id = ?`).bind(noteId).first<{ n: number }>();
    if (kids && kids.n > 0) throw new HttpError(400, "This note has its own parts, so it cannot go inside another note.");
  }
  return parent.id;
}

// ---------- tree ----------

api.get("/tree", async (c) => {
  const [folders, notes, tagRows, opensRows] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT path, default_visibility, default_password_hash IS NOT NULL AS has_password FROM folders ORDER BY path`),
    c.env.DB.prepare(`SELECT * FROM notes ORDER BY updated_at DESC`),
    c.env.DB.prepare(`SELECT note_id, tag FROM note_tags ORDER BY tag`),
    c.env.DB.prepare(`SELECT note_id, count(*) AS total, sum(seen = 0) AS unseen, max(at) AS last FROM opens GROUP BY note_id`),
  ]);
  const openMap = new Map<string, { total: number; unseen: number; last: number }>();
  for (const r of opensRows.results as Array<{ note_id: string; total: number; unseen: number; last: number }>) {
    openMap.set(r.note_id, { total: r.total, unseen: r.unseen, last: r.last });
  }
  const tagMap = new Map<string, string[]>();
  for (const r of tagRows.results as Array<{ note_id: string; tag: string }>) {
    tagMap.set(r.note_id, [...(tagMap.get(r.note_id) ?? []), r.tag]);
  }
  return c.json({
    docs_origin: c.env.DOCS_ORIGIN,
    folders: (folders.results as Array<{ path: string; default_visibility: Visibility; has_password: number }>).map((f) => ({
      path: f.path,
      default_visibility: f.default_visibility,
      has_password: !!f.has_password,
    })),
    notes: (notes.results as NoteRow[]).map((n) => ({
      ...publicNote(c.env, n, tagMap.get(n.id) ?? []),
      opens: openMap.get(n.id) ?? { total: 0, unseen: 0, last: 0 },
    })),
  });
});

// ---------- "Opened" alerts ----------

/** Recent opens, newest first: of one note (?note=id) or of all notes. */
api.get("/opens", async (c) => {
  const note = c.req.query("note");
  const limit = Math.min(Math.max(Number(c.req.query("limit")) || 50, 1), 200);
  const rows = await c.env.DB.prepare(
    `SELECT o.id, o.note_id, o.at, o.country, o.device, o.seen, n.title, n.path FROM opens o JOIN notes n ON n.id = o.note_id
      ${note ? "WHERE o.note_id = ?" : ""} ORDER BY o.at DESC LIMIT ?`,
  )
    .bind(...(note ? [note, limit] : [limit]))
    .all();
  return c.json({ opens: rows.results.map((r) => ({ ...r, seen: !!r.seen })) });
});

/** Mark opens as seen: of one note ({note: id}) or all of them. */
api.post("/opens/seen", async (c) => {
  const body = await c.req.json<{ note?: string }>().catch(() => ({}) as { note?: string });
  const stmt = body.note
    ? c.env.DB.prepare(`UPDATE opens SET seen = 1 WHERE seen = 0 AND note_id = ?`).bind(body.note)
    : c.env.DB.prepare(`UPDATE opens SET seen = 1 WHERE seen = 0`);
  await stmt.run();
  return c.json({ ok: true });
});

/** Clear a note's open history. */
api.delete("/opens", async (c) => {
  const note = c.req.query("note");
  if (!note) throw new HttpError(400, "Give a note id.");
  await c.env.DB.prepare(`DELETE FROM opens WHERE note_id = ?`).bind(note).run();
  return c.json({ ok: true });
});

/** A link that marks this browser on the docs site as the owner's, so their own visits are not counted. */
api.get("/owner-mark", async (c) => {
  const u = c.get("user").id;
  return c.json({ url: `${c.env.DOCS_ORIGIN}/.nr/owner?u=${encodeURIComponent(u)}&s=${await ownerMark(c.env, u)}` });
});

// ---------- folders ----------

api.post("/folders", async (c) => {
  const body = await c.req.json<{ path?: string; default_visibility?: Visibility; default_password?: string }>();
  const path = normalizePath(body.path);
  if (!path) throw new HttpError(400, "Give the folder a name.");
  await assertPathFree(c.env.DB, path, "folder");
  const visibility = checkVisibility(body.default_visibility) ?? "public";
  if (visibility === "password" && !body.default_password) throw new HttpError(400, "A password folder needs a password.");
  const stmts = await ensureFolders(c.env.DB, path);
  const pw = body.default_password ? await hashPassword(body.default_password) : null;
  stmts.push(
    c.env.DB.prepare(`UPDATE folders SET default_visibility = ?, default_password_hash = ? WHERE path = ?`).bind(visibility, pw, path),
  );
  await c.env.DB.batch(stmts);
  return c.json({ path }, 201);
});

api.patch("/folders", async (c) => {
  const body = await c.req.json<{
    path?: string;
    new_path?: string;
    default_visibility?: Visibility;
    default_password?: string | null;
  }>();
  const from = normalizePath(body.path);
  const folder = await c.env.DB.prepare(`SELECT * FROM folders WHERE path = ?`).bind(from).first<FolderRow>();
  if (!from || !folder) throw new HttpError(404, "That folder does not exist.");

  const stmts: D1PreparedStatement[] = [];
  const vis = checkVisibility(body.default_visibility);
  if (vis || body.default_password !== undefined) {
    const nextVis = vis ?? folder.default_visibility;
    let pw = folder.default_password_hash;
    if (body.default_password === null) pw = null;
    else if (body.default_password) pw = await hashPassword(body.default_password);
    if (nextVis === "password" && !pw) throw new HttpError(400, "A password folder needs a password.");
    stmts.push(
      c.env.DB.prepare(`UPDATE folders SET default_visibility = ?, default_password_hash = ? WHERE path = ?`).bind(nextVis, pw, from),
    );
  }

  let to = from;
  if (body.new_path !== undefined) {
    to = normalizePath(body.new_path);
    if (!to) throw new HttpError(400, "Give the folder a name.");
    if (to !== from) {
      if (to.startsWith(`${from}/`)) throw new HttpError(400, "A folder cannot be moved inside itself.");
      await assertPathFree(c.env.DB, to, "folder");
      const parent = splitPath(to).folder;
      stmts.push(...(await ensureFolders(c.env.DB, parent)));
      const n = from.length;
      // Remember every note's old address, so links to them keep working.
      stmts.push(
        c.env.DB.prepare(
          `INSERT OR REPLACE INTO redirects (path, note_id, created_at) SELECT path, id, ? FROM notes WHERE substr(path, 1, ?) = ?`,
        ).bind(Date.now(), n + 1, `${from}/`),
      );
      // Rename the folder, every folder below it, and every note below it.
      stmts.push(
        c.env.DB.prepare(
          `UPDATE folders SET path = ? || substr(path, ?) WHERE path = ? OR substr(path, 1, ?) = ?`,
        ).bind(to, n + 1, from, n + 1, `${from}/`),
        c.env.DB.prepare(
          `UPDATE notes SET path = ? || substr(path, ?), folder_path = ? || substr(folder_path, ?), updated_at = updated_at
           WHERE substr(path, 1, ?) = ?`,
        ).bind(to, n + 1, to, n + 1, n + 1, `${from}/`),
        c.env.DB.prepare(`DELETE FROM redirects WHERE path IN (SELECT path FROM notes)`),
      );
    }
  }
  if (stmts.length) await c.env.DB.batch(stmts);
  return c.json({ path: to });
});

api.delete("/folders", async (c) => {
  const path = normalizePath(c.req.query("path"));
  if (!path) throw new HttpError(400, "Give a folder path.");
  const exists = await c.env.DB.prepare(`SELECT 1 FROM folders WHERE path = ?`).bind(path).first();
  if (!exists) throw new HttpError(404, "That folder does not exist.");
  const n = path.length + 1;
  const counts = await c.env.DB.prepare(
    `SELECT (SELECT count(*) FROM notes WHERE substr(path, 1, ?) = ?) AS notes,
            (SELECT count(*) FROM folders WHERE substr(path, 1, ?) = ?) AS folders`,
  )
    .bind(n, `${path}/`, n, `${path}/`)
    .first<{ notes: number; folders: number }>();
  if ((counts!.notes || counts!.folders) && c.req.query("recursive") !== "1") {
    throw new HttpError(409, `This folder has ${counts!.notes} notes and ${counts!.folders} folders inside it.`);
  }
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM files WHERE note_id IN (SELECT id FROM notes WHERE substr(path, 1, ?) = ?)`).bind(n, `${path}/`),
    c.env.DB.prepare(`DELETE FROM note_tags WHERE note_id IN (SELECT id FROM notes WHERE substr(path, 1, ?) = ?)`).bind(n, `${path}/`),
    c.env.DB.prepare(`DELETE FROM redirects WHERE note_id IN (SELECT id FROM notes WHERE substr(path, 1, ?) = ?)`).bind(n, `${path}/`),
    c.env.DB.prepare(`DELETE FROM opens WHERE note_id IN (SELECT id FROM notes WHERE substr(path, 1, ?) = ?)`).bind(n, `${path}/`),
    c.env.DB.prepare(`UPDATE notes SET parent_id = NULL WHERE parent_id IN (SELECT id FROM notes WHERE substr(path, 1, ?) = ?)`).bind(n, `${path}/`),
    c.env.DB.prepare(`DELETE FROM notes WHERE substr(path, 1, ?) = ?`).bind(n, `${path}/`),
    c.env.DB.prepare(`DELETE FROM folders WHERE path = ? OR substr(path, 1, ?) = ?`).bind(path, n, `${path}/`),
  ]);
  return c.json({ deleted: path, notes: counts!.notes });
});

// ---------- notes ----------

type IncomingFile = { path: string; content: string; encoding?: "utf8" | "base64" };
type PublishBody = {
  path?: string;
  folder?: string;
  slug?: string;
  title?: string;
  files?: IncomingFile[];
  /** Plain text or simple Markdown. Sent instead of files to make a text note. */
  text?: string;
  /** Replaces the note's tags when given. */
  tags?: string[] | string;
  visibility?: Visibility;
  password?: string;
  noindex?: boolean;
  /** Path or id of the main note this one belongs to; null or "" detaches it. */
  part_of?: string | null;
  /** "Opened" alerts for this note. */
  notify?: boolean;
};

api.post("/notes", async (c) => {
  const body = await c.req.json<PublishBody>();
  const user = c.get("user");
  const db = c.env.DB;

  const now = Date.now();

  // 0. A single .md or .txt file becomes a text note.
  if (body.text === undefined && body.files?.length === 1 && /\.(md|markdown|txt)$/i.test(body.files[0].path) && body.files[0].encoding !== "base64") {
    body.text = body.files[0].content;
    if (!body.title && !/^\s*#\s/.test(body.text)) body.title = body.files[0].path.split("/").pop()!.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ");
  }

  // Text notes: the page is generated, the original text is kept for editing.
  let kind: "html" | "text" = "html";
  let sourceText: string | null = null;
  if (typeof body.text === "string") {
    let text = body.text.replace(/\r\n?/g, "\n");
    let title = body.title?.trim();
    const firstHeading = text.match(/^\s*#\s+(.+?)\s*#*\s*(\n|$)/);
    if (!title && firstHeading) {
      title = firstHeading[1];
      text = text.slice(firstHeading[0].length).replace(/^\n+/, "");
    }
    if (!title) {
      // Use the first line as the title and drop it from the body, unless it is the only line.
      const lines = text.split("\n");
      const first = lines.findIndex((l) => l.trim());
      const line = first === -1 ? "" : lines[first].trim();
      const rest = lines.slice(first + 1).join("\n").replace(/^\n+/, "");
      if (line.length <= 120 && rest.trim()) {
        title = line;
        text = rest;
      } else title = line.slice(0, 80) || "Untitled note";
    }
    if (!text.trim()) throw new HttpError(400, "The note is empty.");
    body.title = title;
    kind = "text";
    sourceText = text;
    body.files = [{ path: "index.html", content: textNotePage(title, text), encoding: "utf8" }];
  }

  // 1. Files
  if (!Array.isArray(body.files) || body.files.length === 0) throw new HttpError(400, "Send at least one file, or some text.");
  if (body.files.length > 500) throw new HttpError(413, "A note can have at most 500 files.");
  const seen = new Set<string>();
  const files = body.files.map((f) => {
    if (typeof f?.content !== "string" || typeof f?.path !== "string") throw new HttpError(400, "Every file needs a path and content.");
    const encoding = f.encoding === "base64" ? "base64" : "utf8";
    let path = normalizeFilePath(f.path);
    if (body.files!.length === 1 && /\.html?$/i.test(path)) path = "index.html";
    if (seen.has(path)) throw new HttpError(400, `The file ${path} appears twice.`);
    seen.add(path);
    if (f.content.length > MAX_FILE_CHARS) {
      throw new HttpError(413, `${path} is too large. Each file can be at most about 1.9 MB (1.4 MB for images).`);
    }
    const size = encoding === "base64" ? Math.floor((f.content.length * 3) / 4) : new TextEncoder().encode(f.content).length;
    return { path, content: f.content, encoding, size, contentType: contentTypeFor(path) };
  });

  // 2. Which file opens first
  const htmlAtRoot = files.filter((f) => !f.path.includes("/") && /\.html?$/i.test(f.path));
  const entry =
    files.find((f) => f.path === "index.html") ?? (htmlAtRoot.length === 1 ? htmlAtRoot[0] : files.length === 1 ? files[0] : null);
  if (!entry) throw new HttpError(400, "A folder note needs an index.html at its top level.");

  // 3. Where it goes
  let folder: string;
  let slug: string;
  if (body.path) {
    const p = normalizePath(body.path);
    ({ folder, slug } = splitPath(p));
  } else {
    folder = normalizePath(body.folder);
    slug = body.slug ? normalizePath(body.slug) : "";
  }
  const title =
    body.title?.trim() ||
    (entry.encoding === "utf8" && /html/.test(entry.contentType) ? extractTitle(entry.content) : null) ||
    entry.path.replace(/\.[^.]+$/, "");
  if (!slug) slug = slugify(title) || "note";
  if (slug.includes("/")) throw new HttpError(400, "The note name cannot contain a slash. Put folders in the folder field.");
  const path = joinPath(folder, slug);

  // 4. Settings
  const visibility = checkVisibility(body.visibility);
  const existing = await db.prepare(`SELECT * FROM notes WHERE path = ?`).bind(path).first<NoteRow>();
  const folderRow = folder ? await db.prepare(`SELECT * FROM folders WHERE path = ?`).bind(folder).first<FolderRow>() : null;

  const stmts: D1PreparedStatement[] = [];
  let noteId: string;
  let version: number;
  let finalVisibility: Visibility;
  let passwordHash: string | null;

  if (existing) {
    noteId = existing.id;
    version = existing.current_version + 1;
    finalVisibility = visibility ?? existing.visibility;
    passwordHash = body.password ? await hashPassword(body.password) : existing.password_hash;
    if (finalVisibility === "password" && !passwordHash) throw new HttpError(400, "A password note needs a password.");
    stmts.push(
      db
        .prepare(
          `UPDATE notes SET title = ?, entry = ?, file_count = ?, total_size = ?, visibility = ?, password_hash = ?,
             noindex = ?, current_version = ?, updated_at = ?, kind = ?, source_text = ? WHERE id = ?`,
        )
        .bind(
          title,
          entry.path,
          files.length,
          files.reduce((s, f) => s + f.size, 0),
          finalVisibility,
          passwordHash,
          body.noindex === undefined ? existing.noindex : body.noindex ? 1 : 0,
          version,
          now,
          kind,
          sourceText,
          noteId,
        ),
      db.prepare(`DELETE FROM files WHERE note_id = ? AND version <= ?`).bind(noteId, version - KEEP_VERSIONS),
    );
  } else {
    await assertPathFree(db, path, "note");
    stmts.push(...(await ensureFolders(db, folder)));
    stmts.push(db.prepare(`DELETE FROM redirects WHERE path = ?`).bind(path));
    noteId = crypto.randomUUID();
    version = 1;
    finalVisibility = visibility ?? folderRow?.default_visibility ?? "public";
    passwordHash = body.password ? await hashPassword(body.password) : (folderRow?.default_password_hash ?? null);
    if (finalVisibility === "password" && !passwordHash) throw new HttpError(400, "A password note needs a password.");
    stmts.push(
      db
        .prepare(
          `INSERT INTO notes (id, path, folder_path, slug, title, entry, file_count, total_size, visibility, password_hash,
             noindex, current_version, created_by, created_at, updated_at, kind, source_text)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
        )
        .bind(
          noteId,
          path,
          folder,
          slug,
          title,
          entry.path,
          files.length,
          files.reduce((s, f) => s + f.size, 0),
          finalVisibility,
          passwordHash,
          body.noindex === false ? 0 : 1,
          user.id,
          now,
          now,
          kind,
          sourceText,
        ),
    );
  }

  const tags = body.tags === undefined ? null : normalizeTags(body.tags);
  if (tags) stmts.push(...tagStatements(db, noteId, tags));

  // 5. File rows, several per statement
  const hashed = await Promise.all(
    files.map(async (f) => ({ ...f, sha: await sha256Hex(f.content) })),
  );
  let group: typeof hashed = [];
  let groupChars = 0;
  const flush = () => {
    if (!group.length) return;
    const values = group.map(() => "(?, ?, ?, ?, ?, ?, ?, ?)").join(", ");
    const params = group.flatMap((f) => [noteId, version, f.path, f.contentType, f.encoding, f.size, f.sha, f.content]);
    stmts.push(
      db.prepare(`INSERT INTO files (note_id, version, path, content_type, encoding, size, sha256, body) VALUES ${values}`).bind(...params),
    );
    group = [];
    groupChars = 0;
  };
  for (const f of hashed) {
    if (group.length >= MAX_ROWS_PER_STATEMENT || groupChars + f.content.length > MAX_STATEMENT_CHARS) flush();
    group.push(f);
    groupChars += f.content.length;
  }
  flush();

  if (body.part_of !== undefined) {
    const parentId = await resolveParent(db, body.part_of, existing ? noteId : null);
    stmts.push(db.prepare(`UPDATE notes SET parent_id = ? WHERE id = ?`).bind(parentId, noteId));
  }
  if (body.notify !== undefined) stmts.push(db.prepare(`UPDATE notes SET notify = ? WHERE id = ?`).bind(body.notify ? 1 : 0, noteId));

  await db.batch(stmts);
  const url = noteUrl(c.env, { path, file_count: files.length });
  return c.json(
    { id: noteId, path, title, kind, version, visibility: finalVisibility, tags: tags ?? (existing ? await tagsOf(db, noteId) : []), created: !existing, url },
    existing ? 200 : 201,
  );
});

api.get("/note", async (c) => {
  const note = await getNote(c);
  const files = await c.env.DB.prepare(
    `SELECT path, content_type, size FROM files WHERE note_id = ? AND version = ? ORDER BY path`,
  )
    .bind(note.id, note.current_version)
    .all();
  return c.json({ ...publicNote(c.env, note, await tagsOf(c.env.DB, note.id)), entry: note.entry, source_text: note.source_text, files: files.results });
});

/**
 * Owner preview: serves a note's current files to the signed-in owner, whatever its visibility.
 * The page runs in a sandbox (its own blank origin), so a script inside a note cannot act as the dashboard.
 * Files sit under /api/preview/<id>/ so relative links inside folder notes keep working.
 */
api.get("/preview/:id/*", async (c) => {
  const id = c.req.param("id");
  const note = await c.env.DB.prepare(`SELECT * FROM notes WHERE id = ?`).bind(id).first<NoteRow>();
  if (!note) return c.text("Not found", 404);
  const prefix = `/api/preview/${id}/`;
  const raw = c.req.path.startsWith(prefix) ? c.req.path.slice(prefix.length) : "";
  let rest: string;
  try {
    rest = decodeURIComponent(raw).replace(/^\/+/, "");
  } catch {
    return c.text("Not found", 404);
  }
  const wanted = rest === "" ? [note.entry] : [rest, `${rest}.html`, `${rest.replace(/\/$/, "")}/index.html`];
  const ph = wanted.map(() => "?").join(",");
  const rows = await c.env.DB.prepare(
    `SELECT path, content_type, encoding, body FROM files WHERE note_id = ? AND version = ? AND path IN (${ph})`,
  )
    .bind(note.id, note.current_version, ...wanted)
    .all<{ path: string; content_type: string; encoding: string; body: string }>();
  const hit = wanted.map((w) => rows.results.find((f) => f.path === w)).find(Boolean);
  if (!hit) return c.text("Not found", 404);
  const body = hit.encoding === "base64" ? b64Decode(hit.body) : hit.body;
  return new Response(body, {
    headers: {
      "content-type": hit.content_type,
      "content-security-policy": "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms",
      "x-frame-options": "SAMEORIGIN",
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
      "x-robots-tag": "noindex, nofollow",
    },
  });
});

api.patch("/note", async (c) => {
  const note = await getNote(c);
  const body = await c.req.json<{
    folder?: string;
    slug?: string;
    title?: string;
    visibility?: Visibility;
    password?: string;
    noindex?: boolean;
    tags?: string[] | string;
    part_of?: string | null;
    notify?: boolean;
  }>();
  const db = c.env.DB;
  const stmts: D1PreparedStatement[] = [];
  if (body.notify !== undefined) stmts.push(db.prepare(`UPDATE notes SET notify = ? WHERE id = ?`).bind(body.notify ? 1 : 0, note.id));
  if (body.part_of !== undefined) {
    stmts.push(db.prepare(`UPDATE notes SET parent_id = ? WHERE id = ?`).bind(await resolveParent(db, body.part_of, note.id), note.id));
  }
  if (body.tags !== undefined) stmts.push(...tagStatements(db, note.id, normalizeTags(body.tags)));

  const folder = body.folder !== undefined ? normalizePath(body.folder) : note.folder_path;
  const slug = body.slug !== undefined ? normalizePath(body.slug) : note.slug;
  if (!slug || slug.includes("/")) throw new HttpError(400, "The note name cannot be empty or contain a slash.");
  const path = joinPath(folder, slug);
  if (path !== note.path) {
    await assertPathFree(db, path, "note", note.id);
    stmts.push(...(await ensureFolders(db, folder)));
    // Keep the old address working: the docs site sends it on to the new one.
    stmts.push(
      db.prepare(`DELETE FROM redirects WHERE path = ?`).bind(path),
      db.prepare(`INSERT OR REPLACE INTO redirects (path, note_id, created_at) VALUES (?, ?, ?)`).bind(note.path, note.id, Date.now()),
    );
  }

  const visibility = checkVisibility(body.visibility) ?? note.visibility;
  const passwordHash = body.password ? await hashPassword(body.password) : note.password_hash;
  if (visibility === "password" && !passwordHash) throw new HttpError(400, "A password note needs a password.");

  const newTitle = body.title?.trim() || note.title;
  let version = note.current_version;
  if (note.kind === "text" && note.source_text !== null && newTitle !== note.title) {
    // The title is printed on a text note's page, so build a new version of the page.
    version += 1;
    const page = textNotePage(newTitle, note.source_text);
    stmts.push(
      db
        .prepare(`INSERT INTO files (note_id, version, path, content_type, encoding, size, sha256, body) VALUES (?, ?, 'index.html', ?, 'utf8', ?, ?, ?)`)
        .bind(note.id, version, contentTypeFor("index.html"), new TextEncoder().encode(page).length, await sha256Hex(page), page),
      db.prepare(`DELETE FROM files WHERE note_id = ? AND version <= ?`).bind(note.id, version - KEEP_VERSIONS),
    );
  }

  stmts.push(
    db
      .prepare(
        `UPDATE notes SET path = ?, folder_path = ?, slug = ?, title = ?, visibility = ?, password_hash = ?, noindex = ?, updated_at = ?,
           current_version = ? WHERE id = ?`,
      )
      .bind(
        path,
        folder,
        slug,
        newTitle,
        visibility,
        passwordHash,
        body.noindex === undefined ? note.noindex : body.noindex ? 1 : 0,
        Date.now(),
        version,
        note.id,
      ),
  );
  await db.batch(stmts);
  const updated = await db.prepare(`SELECT * FROM notes WHERE id = ?`).bind(note.id).first<NoteRow>();
  return c.json(publicNote(c.env, updated!, await tagsOf(db, note.id)));
});

api.delete("/note", async (c) => {
  const note = await getNote(c);
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM files WHERE note_id = ?`).bind(note.id),
    c.env.DB.prepare(`DELETE FROM note_tags WHERE note_id = ?`).bind(note.id),
    c.env.DB.prepare(`UPDATE notes SET parent_id = NULL WHERE parent_id = ?`).bind(note.id),
    c.env.DB.prepare(`DELETE FROM redirects WHERE note_id = ?`).bind(note.id),
    c.env.DB.prepare(`DELETE FROM opens WHERE note_id = ?`).bind(note.id),
    c.env.DB.prepare(`DELETE FROM notes WHERE id = ?`).bind(note.id),
  ]);
  return c.json({ deleted: note.path });
});

// ---------- tags ----------

/** Rename a tag everywhere, or merge it into an existing one. */
api.patch("/tags", async (c) => {
  const body = await c.req.json<{ tag?: string; new_tag?: string }>();
  const [from] = normalizeTags([body.tag ?? ""]);
  const [to] = normalizeTags([body.new_tag ?? ""]);
  if (!from || !to) throw new HttpError(400, "Give the tag and its new name.");
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT OR IGNORE INTO note_tags (note_id, tag) SELECT note_id, ? FROM note_tags WHERE tag = ?`).bind(to, from),
    c.env.DB.prepare(`DELETE FROM note_tags WHERE tag = ?`).bind(from),
  ]);
  return c.json({ tag: to });
});

/** Remove a tag from every note. The notes themselves stay. */
api.delete("/tags", async (c) => {
  const [tag] = normalizeTags([c.req.query("tag") ?? ""]);
  if (!tag) throw new HttpError(400, "Give a tag.");
  await c.env.DB.prepare(`DELETE FROM note_tags WHERE tag = ?`).bind(tag).run();
  return c.json({ deleted: tag });
});

// ---------- API tokens ----------

api.get("/tokens", async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT id, name, created_at, last_used_at FROM api_tokens WHERE user_id = ? ORDER BY created_at DESC`,
  )
    .bind(c.get("user").id)
    .all();
  return c.json({ tokens: rows.results });
});

api.post("/tokens", async (c) => {
  const { name } = await c.req.json<{ name?: string }>();
  const token = `nr_${randomToken(30)}`;
  const id = crypto.randomUUID();
  await c.env.DB.prepare(`INSERT INTO api_tokens (id, user_id, name, token_hash, created_at) VALUES (?, ?, ?, ?, ?)`)
    .bind(id, c.get("user").id, (name ?? "").trim() || "Token", await sha256Hex(token), Date.now())
    .run();
  return c.json({ id, token }, 201);
});

api.delete("/tokens", async (c) => {
  await c.env.DB.prepare(`DELETE FROM api_tokens WHERE id = ? AND user_id = ?`).bind(c.req.query("id") ?? "", c.get("user").id).run();
  return c.json({ ok: true });
});

