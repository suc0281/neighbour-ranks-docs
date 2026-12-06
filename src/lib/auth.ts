import type { Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { sha256Hex, signToken, verifyToken } from "./crypto";
import type { AppEnv, User } from "../types";

export const SESSION_COOKIE = "nr_session";
const SESSION_DAYS = 30;

type SessionPayload = { uid: string; exp: number };

export async function startSession(c: Context<AppEnv>, userId: string) {
  const exp = Date.now() + SESSION_DAYS * 86_400_000;
  const token = await signToken(c.env.SESSION_SECRET, { uid: userId, exp } satisfies SessionPayload);
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === "https:",
    sameSite: "Strict",
    path: "/",
    maxAge: SESSION_DAYS * 86_400,
  });
}

export function endSession(c: Context<AppEnv>) {
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

/** Who is calling: a signed-in browser (cookie) or the CLI/Claude (bearer token). */
export async function resolveUser(c: Context<AppEnv>): Promise<{ user: User; via: "session" | "token" } | null> {
  const auth = c.req.header("authorization");
  if (auth?.startsWith("Bearer ")) {
    const hash = await sha256Hex(auth.slice(7).trim());
    const row = await c.env.DB.prepare(
      `SELECT u.id, u.email, u.name, t.id AS token_id FROM api_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ?`,
    )
      .bind(hash)
      .first<User & { token_id: string }>();
    if (!row) return null;
    c.executionCtx.waitUntil(
      c.env.DB.prepare(`UPDATE api_tokens SET last_used_at = ? WHERE id = ?`).bind(Date.now(), row.token_id).run(),
    );
    return { user: { id: row.id, email: row.email, name: row.name }, via: "token" };
  }

  const session = await verifyToken<SessionPayload>(c.env.SESSION_SECRET, getCookie(c, SESSION_COOKIE));
  if (!session || session.exp < Date.now()) return null;
  const user = await c.env.DB.prepare(`SELECT id, email, name FROM users WHERE id = ?`).bind(session.uid).first<User>();
  return user ? { user, via: "session" } : null;
}
