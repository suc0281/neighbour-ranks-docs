---
name: noted
description: Publish an HTML file or folder as a note on docs.neighborranks.com and return its link. Use when the user says "push this as a note", "publish this to docs", "put this on neighborranks docs", "share this as a doc", or asks to list, move or delete their published notes.
---

# Publish notes to docs.neighborranks.com

Notes are published with the `noted` command. It is already signed in on this machine; check with `noted whoami`.
If that says "Not set up yet", tell the user to create a token in the dashboard (gear icon → Create token) and run the `noted login` line it shows. Never ask them to paste the token into chat.

## Publish

A note can be HTML or plain text. For a quick written note (meeting notes, ideas, a summary), save it as a `.md` file and push that: it becomes a clean, readable page. Simple Markdown works: `# heading`, `- list`, `**bold**`, links, `> quote`, `- [ ] task`. Raw HTML inside a .md note is shown as text, not run.

1. For an HTML note, make sure it is one HTML file, or a folder with an `index.html` at the top. CSS should be inline or in files inside that folder. Absolute links like `/assets/x.css` will break; use relative links.
2. Pick the folder. Ask only if the user has not said and it is not obvious. Common folders: `audit`, `notes`, `clients/<client>`. Run `noted list` to see existing ones.
3. Run one of:

```bash
noted push report.html --folder audit
noted push report.html --to clients/durabuilt/review-guide
noted push ./course-folder --to notes/koray-course --password <password>
noted push draft.html --folder notes --private
noted push call-notes.md --folder clients/acme --tags "acme, call-notes"
```

A note can sit inside another note, for example the raw data behind a report. Push it with `--part-of <main note path>`. It keeps its own link, shows under the main note in the dashboard, and follows the main note's password or privacy. When a note links to another of the user's notes that supports it, publish that one with `--part-of` and point the link at its new address on docs.neighborranks.com.

```bash
noted push dry-run.html --to notes/chatgpt-local-search-dry-run --part-of notes/steve-toth-ai-answer-trail
```

Tags group notes across folders (for example a client name, `audit`, `draft`). Add the ones the user mentions; do not invent many.

- The URL name comes from the page `<title>` unless `--to` gives one.
- Pushing to an existing path replaces that note. The link stays the same. Before replacing something the user did not mention, ask.
- New notes are public with search-engine indexing off, unless the folder has another default.
- A password comes from the user. Never invent one, and do not repeat it back in your reply.

4. Give the user the URL the command printed. It is also on their clipboard.

## Other commands

```bash
noted list [folder] [--tag x] # what is published
noted mkdir clients/acme     # create a folder
noted delete audit/old-note  # delete a note (ask the user first; it cannot be undone)
```

Moving, renaming and changing who can open a note are done in the dashboard.
