// Path rules shared by folders and notes.
// A segment is lowercase letters, digits, "-", "_" or "."; it cannot start with "." or "-".
const SEGMENT = /^[a-z0-9_][a-z0-9_.-]{0,99}$/;

export class PathError extends Error {}

export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
}

/** Turns " /Audit//Clients/ " into "audit/clients". Throws PathError on bad segments. */
export function normalizePath(input: string | undefined | null): string {
  if (!input) return "";
  const parts = input
    .trim()
    .toLowerCase()
    .split("/")
    .map((p) => p.trim())
    .filter(Boolean);
  for (const p of parts) {
    if (!SEGMENT.test(p) || p === "." || p === "..") {
      throw new PathError(`"${p}" is not allowed in a path. Use lowercase letters, numbers and dashes.`);
    }
  }
  if (parts.length > 8) throw new PathError("Folders can be nested at most 8 levels deep.");
  return parts.join("/");
}

export function joinPath(folder: string, slug: string): string {
  return folder ? `${folder}/${slug}` : slug;
}

export function splitPath(path: string): { folder: string; slug: string } {
  const i = path.lastIndexOf("/");
  return i === -1 ? { folder: "", slug: path } : { folder: path.slice(0, i), slug: path.slice(i + 1) };
}

/** "a/b/c" -> ["a", "a/b", "a/b/c"] */
export function ancestors(path: string): string[] {
  const parts = path.split("/").filter(Boolean);
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}

/** Path of a file inside a note. Keeps case, blocks escapes. */
export function normalizeFilePath(input: string): string {
  const parts = input.replace(/\\/g, "/").split("/").filter((p) => p && p !== ".");
  if (parts.some((p) => p === "..")) throw new PathError(`File path "${input}" cannot contain "..".`);
  if (!parts.length) throw new PathError("A file path is empty.");
  return parts.join("/");
}

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  csv: "text/csv; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  xml: "application/xml; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  pdf: "application/pdf",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
};

export function contentTypeFor(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return TYPES[ext] ?? "application/octet-stream";
}

export function isTextType(contentType: string): boolean {
  return /^text\/|charset=|svg\+xml|application\/(json|xml)/.test(contentType);
}

export function extractTitle(html: string): string | null {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) ?? html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (!m) return null;
  const text = m[1]
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text || null;
}
