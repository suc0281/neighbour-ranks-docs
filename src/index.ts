import { Hono } from "hono";
import type { AppEnv, Env } from "./types";
import { api } from "./api";
import { serveDocs } from "./serve";
import { resolveUser } from "./lib/auth";

// The dashboard and API live on their own hostname, so scripts inside a note
// (served on the docs hostname) can never act as the signed-in owner.
const admin = new Hono<AppEnv>();

admin.route("/api", api);

admin.get("*", async (c) => {
  const path = new URL(c.req.url).pathname;
  // "/" serves admin/index.html (the dashboard), "/login" serves admin/login.html.
  if (path === "/" && !(await resolveUser(c))) return c.redirect("/login");
  if (path === "/login" && (await resolveUser(c))) return c.redirect("/");
  return withAdminHeaders(await c.env.ASSETS.fetch(c.req.raw));
});

function withAdminHeaders(res: Response): Response {
  const out = new Response(res.body, res);
  out.headers.set("x-robots-tag", "noindex, nofollow");
  out.headers.set("x-frame-options", "DENY");
  out.headers.set("referrer-policy", "same-origin");
  out.headers.set("cache-control", "no-store");
  return out;
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const host = new URL(req.url).host;
    if (host === env.ADMIN_HOST) return admin.fetch(req, env, ctx);
    return serveDocs(req, env, ctx);
  },
} satisfies ExportedHandler<Env>;
