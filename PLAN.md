# Noted: build plan

A small app for publishing HTML notes. You push a file, it gets a URL, and you choose who can open it.
It follows the same logic as the seoloops notes app: code on GitHub, running on Cloudflare, data in D1.

## What the existing app does (observed 6 Dec 2026)

I looked at how `notes.seoloops.com` and `docs.seoloops.com` respond, without access to their code.

| Observation | Detail |
| --- | --- |
| Serving | A Cloudflare Worker returns each note's HTML exactly as it was pushed. Nothing is added around it. |
| Note format | One self-contained HTML file, 25 KB to 200 KB, with its CSS inline. Little or no JavaScript. |
| Multi-file notes | The Koray course is a folder: an index page, sub-pages, a shared CSS file, a script and a CSV. |
| URL layout | `/scratch/<slug>`, `/shared/<slug>`, `/custom/<month>/<slug>`. |
| Search engines | Some notes carry a `noindex` tag written into the HTML by hand. Others have none. |
| Password | Checked in the browser only. The server sends the full page before any password is typed. |
| Site root | No index page. `notes.` shows "Hello World", `docs.` shows a staging card. |

Two things the new app should fix:

1. **Passwords must be checked on the server.** Today anyone who views the page source can read a protected note.
2. **`noindex` should be a setting**, not something each note has to remember to include.

## What we are building

- **Push:** send an HTML file or a folder from the terminal (or from Claude) and get a URL back in seconds.
- **Serve:** the note appears exactly as written, at a clean path such as `/scratch/my-note`.
- **Share:** each note is public, password-protected, private, or reachable through a share link that can expire or be revoked.
- **Manage:** a dashboard to list, search, rename, re-share and delete notes.
- **History:** every push is kept as a version, so a note can be rolled back.

## Architecture

One Cloudflare Worker, written in TypeScript with the Hono router. One D1 database. GitHub holds the code, and a push to `main` deploys it.

| Part | Choice | Why |
| --- | --- | --- |
| Runtime | One Cloudflare Worker | Same as the existing app. Free tier covers this easily. |
| Storage | D1 for everything, file contents included | Notes are small. One database means one thing to back up. |
| Large files | 1.9 MB limit per file in version 1 | D1 caps a row at 2 MB. R2 can be added later if a note needs big images. |
| Deploys | GitHub repo connected to Cloudflare Workers Builds | Push to `main`, the app updates. |
| Publishing notes | An API call, not a git commit | A note goes live in seconds with no deploy. |

### Two hostnames

Notes are raw HTML and can contain scripts. If the dashboard lived on the same hostname, a script inside a note could act as the logged-in owner.

- `docs.neighborranks.com` serves notes only.
- `docs-admin.neighborranks.com` serves the dashboard and the API.

Both need `neighborranks.com` to have its DNS on Cloudflare. If it does not, the domain has to be moved there first.

### Database tables

| Table | Holds |
| --- | --- |
| `notes` | Path, title, folder, kind (HTML or text), visibility, password hash, noindex flag, current version, dates |
| `note_tags` | Note and tag, so a note can carry several tags |
| `files` | Note, version, file path, content type, size, checksum, contents |
| `share_links` | Hashed token, note, expiry date, revoked flag |
| `api_tokens` | Hashed token, owner name, last used date |

### Visibility

| Setting | Who can open the note |
| --- | --- |
| Public | Anyone with the URL. `noindex` is on unless you turn it off. |
| Password | Anyone who enters the password. The server checks it and sets a signed cookie for that note. |
| Private | Only someone signed in to the dashboard. |
| Share link | Anyone holding the link, until it expires or you revoke it. Works on private notes too. |

### Folders

Notes are organised in folders, and the folder is part of the URL: a note called `plumber-site` in the `audit` folder lives at `docs.neighborranks.com/audit/plumber-site`.

- **Create any folder you like:** `/audit`, `/notes`, `/clients`, and so on. Folders can be nested, for example `/clients/durabuilt/reviews`.
- **Dashboard view:** a folder tree on the left, the notes in the selected folder on the right. Create, rename and delete folders there.
- **Moving:** drag a note onto another folder, or pick the folder from a menu. Dropping a file onto a folder publishes it there.
- **Folder settings:** a folder can carry a default visibility and password. New notes in it start with those settings.
- **Folder pages stay hidden:** visiting `/audit` on the public site shows nothing, so nobody can browse your list of notes.

Folders are stored in their own `folders` table, so an empty folder can exist before it has any notes.

### Tags

Tags group notes across folders, for example a client name, `audit` or `draft`. A note can have up to 20.

- **Add them** in the Publish or Edit box, or with `--tags "acme, audit"` from the terminal.
- **Browse them** under Tags in the sidebar. Clicking one lists every note with that tag, from any folder.
- **Rename, merge or remove** a tag from the Tag button. Renaming to an existing tag merges the two.
- Tags are lowercased with spaces turned into dashes, so `Call Notes` and `call-notes` are the same tag.
- Tags are for you only. They never appear on the public page or in the URL.

### Adding a note

Adding a note should take one step. There are four ways in, and all of them end with the URL copied and ready to share.

| Way | How it works |
| --- | --- |
| Drag and drop | Drop an HTML file or a folder on the dashboard. The path is filled in from the page title. Press Publish. |
| Paste | Paste HTML into a box on the dashboard and press Publish. |
| Write | Press Write note, type plain text (simple Markdown optional) and publish. It becomes a clean page and stays editable. Dropping or pushing a `.md`/`.txt` file does the same. |
| Ask Claude | Say "push this as a note" at the end of a session. Claude publishes it and gives you the link. |
| Terminal | `noted push report.html`. The path is optional. |

Defaults that remove decisions: new notes go to the folder you are looking at (or `notes/` from the terminal), the slug comes from the page title, visibility is public with `noindex` on. Everything can be changed afterwards.

Terminal commands:

```
noted push report.html --to scratch/steve-toth-ai-answer-trail
noted push ./koray-course --to scratch/koray-semantic-seo-course --password magic
noted list
noted share scratch/my-note --expires 7d
noted delete scratch/my-note
```

The CLI is a small Node script that calls the API with a personal token. Pushing to a path that already exists creates a new version.
A Claude skill wraps the same commands, so a session can end with "push this as a note".

## Build phases

### Phase 1: push and serve (built and tested locally on 6 Dec 2026; not deployed)

The server-side password gate from phase 2 was built early, so password notes are already safe. Text notes and tags were added in the same round.

- Repo, Worker, D1 schema, deploy from GitHub.
- API: create or update a note, single file or folder.
- Serving: correct content types, clean URLs with and without a trailing slash, relative assets inside folder notes.
- Dashboard sign-in with a simple page to drag in a file or folder, or paste HTML, and a list of notes with copy-link and delete.
- Folders: create, rename, delete, nest, and move notes between them.
- CLI: `push`, `list`, `delete`.
- Claude skill for pushing.
- **Done when:** the Steve Toth note is added by drag and drop, the Koray folder by the CLI, and both look identical to the originals.

### Phase 2: sharing
- Server-side password gate with a plain, good-looking password page.
- Private notes, share links with expiry and revoke.
- `noindex` header on by default, with a per-note switch.
- **Done when:** a protected note returns no content without the password, checked with `curl`.

### Phase 3: dashboard
- Search notes and filter by section.
- Change path, title, visibility and password. Create and revoke share links.
- **Done when:** every CLI action can also be done in the browser.

### Phase 4: extras
- Version history with rollback.
- Import script that copies existing seoloops notes across from a list of URLs.

## Additions (decided)

Three additions are in. The other four ideas (redirects for moved notes, search inside notes, Markdown publishing, nightly backup) are not being built.

| Addition | How it works | Phase |
| --- | --- | --- |
| Share a whole folder | One password or one share link opens everything in a folder, with a simple index page listing its notes. | 2 |
| Link previews | A title, description and image are added automatically, so a link looks good in WhatsApp, Slack and email. | 2 |
| "Opened" alerts | A switch on each note, off by default. When on, each open is recorded and shown in the dashboard with its date and time. | 3 |

### How "Opened" alerts work

- **Off by default.** A note with the switch off records nothing, so it uses no database writes or storage.
- **On for a note:** every open is saved with its time. The dashboard shows a bell with unread opens and a per-note list of when it was opened.
- **Dashboard only.** No email or Slack messages.
- **Your own visits are ignored** when you are signed in to the dashboard in the same browser.
- **Link-preview robots are ignored,** so WhatsApp or Slack fetching the preview does not count as an open.
- A new `opens` table holds note, time and a rough visitor label (country and device type). No IP addresses are stored.

Left out on purpose: comments, in-browser editing of HTML, and multi-user permissions per folder.

## Decisions I need from you

| Question | My default if you don't mind |
| --- | --- |
| Which domain? | Decided: `docs.neighborranks.com`. |
| Is `neighborranks.com` on Cloudflare DNS? | Assumed yes. If not, I build on the free `workers.dev` address until it is. |
| Just you, or a team? | Team-ready: one dashboard login per person and one API token each. |
| Sections | Decided: folders you create yourself, such as `/audit` and `/notes`. See "Folders". |
| Which additions? | Decided: folder sharing, link previews, and opt-in "Opened" alerts. |

## Costs

Cloudflare's free plan covers the Worker and D1 at this size. The only likely cost is a domain, if you want a new one.
I have not checked current Cloudflare limits against their pricing page.
