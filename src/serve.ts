import type { Env, NoteRow } from "./types";
import { ancestors, isTextType } from "./lib/paths";
import { b64Decode, hmac, timingSafeEqual, verifyPassword } from "./lib/crypto";
import { messagePage, passwordPage } from "./pages";

const BASE_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
};

function html(body: string, status: number, extra: Record<string, string> = {}) {
  return new Response(body, {
    status,
    headers: { ...BASE_HEADERS, "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex", ...extra },
  });
}

const notFound = () => html(messagePage("Not found", "There is nothing at this address."), 404);

/** Cookie value that proves the visitor entered this note's current password. */
async function passCookieValue(env: Env, note: NoteRow) {
  return hmac(env.SESSION_SECRET, `note:${note.id}:${note.password_hash}`);
}

function readCookie(req: Request, name: string): string | undefined {
  const raw = req.headers.get("cookie");
  if (!raw) return undefined;
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return undefined;
}

/** Finds the note that owns this URL: the longest note path that the URL starts with. */
async function findNote(env: Env, segments: string[]): Promise<NoteRow | null> {
  if (!segments.length) return null;
  const candidates = ancestors(segments.join("/")).slice(0, 9);
  const ph = candidates.map(() => "?").join(",");
  const note = await env.DB.prepare(`SELECT * FROM notes WHERE path IN (${ph}) ORDER BY length(path) DESC LIMIT 1`)
    .bind(...candidates)
    .first<NoteRow>();
  return note;
}

export async function serveDocs(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "POST") return html("Method not allowed", 405);

  let segments: string[];
  try {
    segments = url.pathname.split("/").filter(Boolean).map((s) => decodeURIComponent(s));
  } catch {
    return notFound();
  }
  if (url.pathname === "/") return html(messagePage("Docs", "Nothing to see here."), 200);
  if (url.pathname === "/robots.txt") {
    return new Response("User-agent: *\nDisallow:\n", { headers: { "content-type": "text/plain" } });
  }

  // Note paths are lowercase; files inside a note keep their case.
  const lowered = segments.map((s) => s.toLowerCase());
  const note = await findNote(env, lowered);
  if (!note) return notFound();
  const rest = segments.slice(note.path.split("/").length).join("/");
  const isFolderNote = note.file_count > 1;

  // A note that is part of another note follows the main note's access settings,
  // so one password (or one privacy switch) covers the whole report.
  const access = note.parent_id
    ? ((await env.DB.prepare(`SELECT * FROM notes WHERE id = ?`).bind(note.parent_id).first<NoteRow>()) ?? note)
    : note;

  if (access.visibility === "private") return notFound();

  // Clean URLs: a single-file note has no trailing slash; a folder note needs one so relative links work.
  if (rest === "") {
    const hasSlash = url.pathname.endsWith("/");
    if (isFolderNote && !hasSlash) return Response.redirect(`${url.origin}${url.pathname}/${url.search}`, 301);
    if (!isFolderNote && hasSlash) return Response.redirect(`${url.origin}${url.pathname.replace(/\/+$/, "")}${url.search}`, 301);
  }

  // Password gate. The page is never sent until the password is right.
  if (access.visibility === "password" && access.password_hash) {
    const cookieName = `nr_pass_${access.id.replace(/-/g, "")}`;
    const expected = await passCookieValue(env, access);
    const given = readCookie(req, cookieName);
    const enc = new TextEncoder();
    const allowed = !!given && timingSafeEqual(enc.encode(given), enc.encode(expected));

    if (!allowed) {
      if (req.method === "POST" && rest === "") {
        const form = await req.formData();
        const pw = String(form.get("password") ?? "");
        if (pw && (await verifyPassword(pw, access.password_hash))) {
          const secure = url.protocol === "https:" ? "; Secure" : "";
          return new Response(null, {
            status: 303,
            headers: {
              location: url.pathname + url.search,
              "set-cookie": `${cookieName}=${expected}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secure}`,
              "cache-control": "no-store",
            },
          });
        }
        return html(passwordPage(access.title, true), 401);
      }
      if (rest !== "") return notFound();
      return html(passwordPage(access.title, false), 401);
    }
  }
  if (req.method === "POST") return html("Method not allowed", 405, { allow: "GET, HEAD" });

  const wanted = rest === "" ? [note.entry] : [rest, `${rest}.html`, `${rest.replace(/\/$/, "")}/index.html`];
  const ph = wanted.map(() => "?").join(",");
  const file = await env.DB.prepare(
    `SELECT path, content_type, encoding, body, sha256 FROM files WHERE note_id = ? AND version = ? AND path IN (${ph})`,
  )
    .bind(note.id, note.current_version, ...wanted)
    .all<{ path: string; content_type: string; encoding: string; body: string; sha256: string }>();
  // Prefer the exact match, then .html, then folder/index.html.
  const hit = wanted.map((w) => file.results.find((f) => f.path === w)).find(Boolean);
  if (!hit) return notFound();

  const etag = `"${hit.sha256.slice(0, 32)}"`;
  const headers: Record<string, string> = {
    ...BASE_HEADERS,
    "content-type": hit.content_type,
    etag,
    "cache-control": access.visibility === "public" ? "public, max-age=0, must-revalidate" : "private, no-store",
  };
  if (access.noindex) headers["x-robots-tag"] = "noindex, nofollow";
  if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });

  const body = hit.encoding === "base64" ? b64Decode(hit.body) : hit.body;
  if (hit.encoding === "utf8" && !isTextType(hit.content_type)) headers["content-type"] = "text/plain; charset=utf-8";
  return new Response(req.method === "HEAD" ? null : body, { status: 200, headers });
}
