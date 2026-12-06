export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** Where notes are served, e.g. https://docs.neighborranks.com */
  DOCS_ORIGIN: string;
  /** Host of the dashboard and API, e.g. docs-admin.neighborranks.com */
  ADMIN_HOST: string;
  /** Signs session and note-password cookies. Set with `wrangler secret put SESSION_SECRET`. */
  SESSION_SECRET: string;
}

export type User = { id: string; email: string; name: string };

export type AppEnv = { Bindings: Env; Variables: { user: User } };

export type Visibility = "public" | "password" | "private";

export type NoteRow = {
  id: string;
  path: string;
  folder_path: string;
  slug: string;
  title: string;
  entry: string;
  file_count: number;
  total_size: number;
  visibility: Visibility;
  password_hash: string | null;
  noindex: number;
  current_version: number;
  created_by: string | null;
  created_at: number;
  updated_at: number;
  kind: "html" | "text";
  source_text: string | null;
  parent_id: string | null;
  notify: number;
};

export type FolderRow = {
  path: string;
  default_visibility: Visibility;
  default_password_hash: string | null;
  created_at: number;
};
