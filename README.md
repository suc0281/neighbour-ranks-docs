# Docs (docs.neighborranks.com)

Publish HTML notes or plain written notes, organise them in folders and tags, and share them by link or password.
One Cloudflare Worker and one D1 database. See [PLAN.md](PLAN.md) for the full plan.

- Notes are served at `https://docs.neighborranks.com/<folder>/<name>`.
- The dashboard is at `https://docs-admin.neighborranks.com`.

## Run it on your Mac

```bash
npm install
npm run db:migrate:local
npm run user:create -- --email you@example.com --name "Your Name"
npm run dev
```

- Dashboard: http://127.0.0.1:8787
- Notes: http://localhost:8787

`.dev.vars` holds the local settings and a local signing secret. It is not committed.

## Put it live

It is live on the Cloudflare account that owns `neighborranks.com` (account id in `wrangler.jsonc`).
The Cloudflare login for this project is kept apart from any other Cloudflare login on the Mac, so start each session with:

```bash
export XDG_CONFIG_HOME=$HOME/.config/neighborranks
npx wrangler whoami            # should show the neighborranks account
```

Then:

```bash
npm run deploy                 # ship code changes
npm run db:migrate:remote      # after adding a file to migrations/
npm run user:create -- --email someone@neighborranks.com --name "Name" --remote
```

`SESSION_SECRET` is already set on Cloudflare. Replacing it signs everyone out: `npx wrangler secret put SESSION_SECRET`.

To deploy on every push to GitHub, connect the repository in Cloudflare: Workers & Pages → neighborranks-docs → Settings → Builds.

## Publish from the terminal

In the dashboard, click the gear icon and create a token. Then:

```bash
npm link                      # makes the `noted` command available everywhere
noted login --api https://docs-admin.neighborranks.com --token <token>
noted push report.html --folder audit
noted push call-notes.md --folder clients/acme --tags "acme, calls"   # a text note with tags
noted push ./course-folder --to notes/course --password <password>
noted list --tag acme
noted mkdir clients/acme
noted delete audit/old-report
```

## Publish with the API

Any script or tool can publish with the same token. Send it as a Bearer header to the dashboard host.

```bash
# An HTML note. Pushing to a path that exists replaces it; the link stays the same.
curl -X POST https://docs-admin.neighborranks.com/api/notes \
  -H "Authorization: Bearer $NOTED_TOKEN" -H "Content-Type: application/json" \
  -d '{"path": "notes/my-report", "files": [{"path": "index.html", "content": "<h1>Hello</h1>"}]}'

# A text note (simple Markdown), with tags, inside another note
curl -X POST https://docs-admin.neighborranks.com/api/notes \
  -H "Authorization: Bearer $NOTED_TOKEN" -H "Content-Type: application/json" \
  -d '{"folder": "notes", "title": "Call notes", "text": "# Call\n- point one", "tags": "acme", "part_of": "notes/my-report"}'
```

Fields for `POST /api/notes`:

- `path` (`folder/name`), or `folder` with an optional `slug`. Without a slug the name comes from the title.
- `files`: `[{ path, content, encoding }]`. Use `encoding: "base64"` for images and other binary files. A folder note needs an `index.html`.
- `text`: plain text or Markdown, sent instead of `files`.
- Optional: `title`, `tags`, `visibility` (`public`, `password` or `private`), `password`, `noindex`, `part_of`, `notify` (turns on "Opened" alerts).

The answer has the note's `url`. Other calls: `GET /api/tree` lists everything, `PATCH /api/note?path=…` moves or changes a note, `DELETE /api/note?path=…` deletes one.

## "Opened" alerts

On a note's page in the dashboard, click **Alerts off** to turn them on. From then on, each time someone opens the note it is recorded with the time, country and device type (no IP addresses), and the bell at the top of the dashboard shows new opens. Your own visits from a browser where you are signed in to the dashboard are not counted, and link-preview robots (WhatsApp, Slack and others) are ignored. Click the button again to stop; the history stays until you click **Clear**. For a note inside another note, the main note's switch decides.

## Publish from Claude

Copy the skill into your Claude skills folder once:

```bash
cp -R skills/noted ~/.claude/skills/
```

Then say "push this as a note to /audit" at the end of a session.

## Limits

- Each file can be at most about 1.9 MB (about 1.4 MB for images), because D1 stores up to 2 MB per row.
- A folder note can have up to 500 files.
- Passwords are hashed with 20,000 rounds of PBKDF2 to stay inside the free plan's CPU limit per request.
- The last 5 versions of each note are kept.
