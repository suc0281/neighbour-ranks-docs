// Dashboard for docs.neighborranks.com. Plain JavaScript, no build step.

const $ = (id) => document.getElementById(id);
const state = { folders: [], notes: [], docsOrigin: "", current: "", tag: "", search: "", user: null, kind: "all", sort: localStorage.getItem("nr_sort") || "recent", open: new Set(), note: "", expanded: new Set(JSON.parse(localStorage.getItem("nr_expanded") || "[]")) };
const saveExpanded = () => localStorage.setItem("nr_expanded", JSON.stringify([...state.expanded]));

// ---------- API ----------

async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { "content-type": "application/json", "x-noted": "1" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) {
    location.href = "/login";
    throw new Error("Not signed in.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status}).`), { status: res.status });
  return data;
}

const regionName = new Intl.DisplayNames(undefined, { type: "region" });
function place(code) {
  if (!code || code === "XX" || code === "T1") return "Unknown place";
  try {
    return regionName.of(code) || code;
  } catch {
    return code;
  }
}
const DEVICE = { phone: "phone", tablet: "tablet", computer: "computer" };
const openLine = (o) => `${place(o.country)} · ${DEVICE[o.device] || "device"}`;
const unseenTotal = () => state.notes.reduce((s, n) => s + (n.opens?.unseen || 0), 0);

function renderBell() {
  const n = unseenTotal();
  $("bellCount").hidden = !n;
  $("bellCount").textContent = n > 99 ? "99+" : String(n);
  $("bellBtn").title = n ? `${n} new open${n > 1 ? "s" : ""}` : "Opened alerts";
}

async function openBell() {
  const menu = $("bellMenu");
  menu.hidden = false;
  $("bellBtn").setAttribute("aria-expanded", "true");
  menu.innerHTML = `<div class="bell-empty">Loading…</div>`;
  const { opens } = await api("/opens?limit=30");
  const watching = state.notes.filter((x) => x.notify).length;
  menu.innerHTML =
    `<div class="bell-head">Opened <small class="muted">${watching} note${watching === 1 ? "" : "s"} with alerts on</small></div>` +
    (opens.length
      ? opens
          .map(
            (o) =>
              `<button class="open-row${o.seen ? "" : " new"}" data-note="${o.note_id}"><span class="dot"></span><b>${esc(o.title)}</b><small>${ago(o.at)} · ${esc(openLine(o))}</small></button>`,
          )
          .join("")
      : `<div class="bell-empty">No opens yet. Turn on <b>Alerts</b> on a note's page, and each time someone opens it shows up here. Your own visits are not counted.</div>`);
  if (unseenTotal()) {
    await api("/opens/seen", { method: "POST", body: {} });
    for (const x of state.notes) if (x.opens) x.opens.unseen = 0;
    renderBell();
    renderTree();
  }
}
function closeBell() {
  $("bellMenu").hidden = true;
  $("bellBtn").setAttribute("aria-expanded", "false");
}
$("bellBtn").onclick = () => ($("bellMenu").hidden ? openBell().catch((err) => toast(esc(err.message), { error: true })) : closeBell());

/** The opens list on a note's page. Viewing it marks that note's opens as seen. */
async function loadNoteOpens(n) {
  const box = document.querySelector(".nv-opens");
  if (!box) return;
  const { opens } = await api(`/opens?note=${n.id}&limit=50`);
  if (state.note !== n.id) return;
  box.innerHTML = opens.length
    ? `<div class="opens-list">${opens
        .map((o) => `<div class="o${o.seen ? "" : " new"}"><b title="${new Date(o.at).toLocaleString()}">${ago(o.at)}</b><span>${esc(openLine(o))}</span></div>`)
        .join("")}</div>`
    : `<div class="nv-empty">${n.notify ? "Nobody has opened it since alerts were turned on." : "Turn on Alerts to see each time someone opens this note."}</div>`;
  if (n.opens?.unseen) {
    await api("/opens/seen", { method: "POST", body: { note: n.id } });
    n.opens.unseen = 0;
    renderBell();
    renderTree();
  }
}

async function refresh() {
  const t = await api("/tree");
  state.folders = t.folders;
  state.notes = t.notes;
  state.docsOrigin = t.docs_origin;
  $("brandSub").textContent = t.docs_origin.replace(/^https?:\/\//, "");
  $("brandSub").href = t.docs_origin;
  if (state.current && !state.folders.some((f) => f.path === state.current)) state.current = "";
  render();
  renderBell();
}

// ---------- helpers ----------

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const icon = (name) => `<svg class="i"><use href="#i-${name}"/></svg>`;
const folderName = (p) => (p ? p.split("/").pop() : "All notes");
const parentOf = (p) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

function slugify(s) {
  return s
    .normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80).replace(/-+$/g, "");
}

function ago(ms) {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} d ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** A calendar date like "6 Dec 2026". */
function day(ms) {
  return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function size(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const VIS_LABEL = { public: "Public", password: "Password", private: "Private" };

function toast(html, { error = false, ms = 5000 } = {}) {
  const el = document.createElement("div");
  el.className = `toast${error ? " err" : ""}`;
  el.innerHTML = `<span class="grow">${html}</span>`;
  $("toasts").append(el);
  setTimeout(() => el.remove(), ms);
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

async function copyLink(note) {
  const ok = await copy(note.url);
  toast(ok ? `Link copied · <a href="${esc(note.url)}" target="_blank" rel="noopener">${esc(note.url)}</a>` : esc(note.url));
}

function confirmBox(title, text, yes = "Delete") {
  $("cTitle").textContent = title;
  $("cText").textContent = text;
  $("cYes").textContent = yes;
  const dlg = $("confirmDlg");
  dlg.returnValue = "";
  dlg.showModal();
  return new Promise((resolve) => dlg.addEventListener("close", () => resolve(dlg.returnValue === "yes"), { once: true }));
}

function folderOptions(select, selected) {
  select.innerHTML = [`<option value="">/ (top level)</option>`]
    .concat(state.folders.map((f) => `<option value="${esc(f.path)}">/${esc(f.path)}</option>`))
    .join("");
  select.value = selected || "";
}

// ---------- tags ----------

function tagCounts() {
  const m = new Map();
  for (const n of state.notes) for (const t of n.tags || []) m.set(t, (m.get(t) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

const tagSlug = (t) => slugify(t).slice(0, 40).replace(/-+$/, "");

/** A small chip input: type a tag, press Enter or comma. */
function tagInput(id) {
  const box = document.querySelector(`[data-tags="${id}"]`);
  const entry = box.querySelector(".tag-entry");
  let tags = [];
  const draw = () => {
    box.querySelectorAll(".tag-chip").forEach((c) => c.remove());
    for (const t of tags) {
      const chip = document.createElement("span");
      chip.className = "tag-chip";
      chip.innerHTML = `${esc(t)}<button type="button" aria-label="Remove ${esc(t)}">×</button>`;
      chip.querySelector("button").onclick = () => {
        tags = tags.filter((x) => x !== t);
        draw();
      };
      box.insertBefore(chip, entry);
    }
  };
  const add = (raw) => {
    for (const part of String(raw).split(",")) {
      const t = tagSlug(part);
      if (t && !tags.includes(t) && tags.length < 20) tags.push(t);
    }
    entry.value = "";
    draw();
  };
  entry.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === ",") && entry.value.trim()) {
      e.preventDefault();
      add(entry.value);
    } else if (e.key === "Enter") {
      e.preventDefault();
    } else if (e.key === "Backspace" && !entry.value && tags.length) {
      tags.pop();
      draw();
    }
  });
  entry.addEventListener("input", (e) => {
    // Picking a suggestion from the list fills the whole value at once.
    if (!e.inputType || e.inputType === "insertReplacementText") {
      if (state.notes.some((n) => (n.tags || []).includes(entry.value))) add(entry.value);
    }
  });
  entry.addEventListener("blur", () => entry.value.trim() && add(entry.value));
  box.addEventListener("click", (e) => e.target === box && entry.focus());
  return {
    get: () => {
      if (entry.value.trim()) add(entry.value);
      return [...tags];
    },
    set: (arr) => {
      tags = [...(arr || [])];
      entry.value = "";
      draw();
      $("tagList").innerHTML = tagCounts().map(([t]) => `<option value="${esc(t)}">`).join("");
    },
  };
}

const pTags = tagInput("pTags");
const eTags = tagInput("eTags");

// ---------- rendering ----------

function render() {
  if (state.note && !noteById(state.note)) state.note = "";
  renderTree();
  const note = state.note ? noteById(state.note) : null;
  $("folderSettingsBtn").hidden = !!note || !state.current || !!state.tag;
  $("tagSettingsBtn").hidden = !!note || !state.tag;
  if (note) {
    renderNoteView(note);
    loadNoteOpens(note).catch(() => {});
  } else {
    renderCrumbs();
    renderMain();
    $("pageTitle").textContent = state.tag ? `#${state.tag}` : folderName(state.current);
    const where = state.current ? `/${state.current}` : "the top level";
    const f = state.folders.find((x) => x.path === state.current);
    const lock = f && f.default_visibility !== "public" ? ` New notes here start as ${f.default_visibility}.` : "";
    $("pageSub").textContent = state.tag
      ? "Notes with this tag, from every folder."
      : `Drop a file anywhere on this page to publish it to ${where}. Drag notes in the sidebar to organise them.${lock}`;
  }
  document.title = `${note ? note.title : state.tag ? "#" + state.tag : folderName(state.current)} · NeighborRanks Docs`;
  closeDrawer();
  closeBell();
}

function renderNoteView(n) {
  const main = n.parent_id ? noteById(n.parent_id) : null;
  const parts = main ? [] : partsOf(n.id);
  const folderParts = n.folder ? n.folder.split("/") : [];
  const crumbs = [`<button data-folder="">All notes</button>`];
  folderParts.forEach((p, i) => crumbs.push(`<span class="sep">/</span><button data-folder="${esc(folderParts.slice(0, i + 1).join("/"))}">${esc(p)}</button>`));
  if (main) crumbs.push(`<span class="sep">/</span><button data-note="${main.id}">${esc(main.title)}</button>`);
  crumbs.push(`<span class="sep">/</span>`);
  $("crumbs").innerHTML = crumbs.join("");
  $("pageTitle").textContent = n.title;
  $("pageSub").textContent = "";
  $("folderChips").innerHTML = "";

  const k = KIND(n);
  const access = main || n;
  const visText = { public: "Anyone with the link", password: "Password protected", private: "Only you (hidden)" }[access.visibility];
  const chips = [
    `<span class="meta-chip">${icon(KIND_ICON[k])}${KIND_LABEL[k]}</span>`,
    `<span class="meta-chip ${access.visibility}">${icon(access.visibility === "public" ? "globe" : access.visibility === "password" ? "lock" : "eye-off")}${visText}${main ? " · from main note" : ""}</span>`,
    `<span class="meta-chip" title="${new Date(n.created_at).toLocaleString()}">Created ${day(n.created_at)}</span>`,
    `<span class="meta-chip" title="${new Date(n.updated_at).toLocaleString()}">Updated ${ago(n.updated_at)}</span>`,
    `<span class="meta-chip">${n.file_count > 1 ? `${n.file_count} files · ` : ""}${size(n.total_size)}</span>`,
    ...(n.tags || []).map((t) => `<button class="tag-chip" data-tag="${esc(t)}">#${esc(t)}</button>`),
  ].join("");

  const partsBox = main
    ? `<div class="nv-section"><div class="section-title">Part of</div><div class="list">${noteRow(main, true, { child: false, compact: true })}</div></div>`
    : `<div class="nv-section"><div class="section-title">Pages inside${parts.length ? ` · ${parts.length}` : ""}</div>${
        parts.length
          ? `<div class="list">${parts.map((p) => noteRow(p, true, { child: true })).join("")}</div>`
          : `<div class="nv-empty" data-note-drop="${n.id}">Drag a note onto this note in the sidebar to put it inside, for example the data behind a report. It keeps its own link and follows this note's access.</div>`
      }</div>`;

  // Loaded through the dashboard, so password and private notes preview too. Sandboxed: no access to the dashboard.
  const preview = `<iframe class="nv-frame" src="/api/preview/${n.id}/" title="Preview of ${esc(n.title)}" loading="lazy"></iframe>`;

  $("notes").innerHTML = `<div class="note-view" data-id="${n.id}">
    <div class="nv-bar">
      <a class="nv-url" href="${esc(n.url)}" target="_blank" rel="noopener">${icon("link")}<span>${esc(n.url.replace(/^https?:\/\//, ""))}</span></a>
      <button class="btn" data-act="copy">${icon("link")}Copy link</button>
      <a class="btn" href="${esc(n.url)}" target="_blank" rel="noopener">${icon("open")}Open</a>
      ${
        main
          ? ""
          : `<button class="btn${n.notify ? " on" : ""}" data-act="notify" title="${n.notify ? "Alerts are on: each open is recorded. Click to turn off." : "Record each time someone opens this note"}">${icon(n.notify ? "bell" : "bell-off")}Alerts ${n.notify ? "on" : "off"}</button>`
      }
      <button class="btn primary" data-act="edit">${icon("edit")}Edit</button>
    </div>
    <div class="nv-meta">${chips}</div>
    ${partsBox}
    ${
      !main && (n.notify || n.opens?.total)
        ? `<div class="nv-section"><div class="section-row"><div class="section-title">Opens${n.opens?.total ? ` · ${n.opens.total}` : ""}</div>${
            n.opens?.total ? `<button class="link-btn" data-act="clear-opens">Clear</button>` : ""
          }</div><div class="nv-opens"><div class="nv-empty">Loading…</div></div></div>`
        : ""
    }
    <div class="nv-section"><div class="section-title">Preview</div>${preview}</div>
  </div>`;
}

function countIn(path) {
  return state.notes.filter((n) => !n.parent_id && (n.folder === path || n.folder.startsWith(path + "/"))).length;
}

function renderTree() {
  const sel = state.note ? noteById(state.note) : null;
  // Keep the path to whatever is open visible.
  const openFolder = sel ? sel.folder : state.current;
  if (openFolder) for (const p of ancestorsOf(openFolder)) state.expanded.add(p);
  if (sel?.parent_id) state.expanded.add("n:" + sel.parent_id);

  const items = [
    `<button class="tree-item${!state.note && state.current === "" && !state.tag ? " active" : ""}" data-folder="" style="--d:0">${icon("all")}<span class="name">All notes</span><span class="count">${state.notes.filter((n) => !n.parent_id).length}</span></button>`,
  ];
  const noteItem = (n, depth) => {
    const parts = partsOf(n.id);
    const open = state.expanded.has("n:" + n.id);
    const k = KIND(n);
    items.push(
      `<div class="tree-row" style="--d:${depth}">` +
        (parts.length
          ? `<button class="twist${open ? " open" : ""}" data-expand="n:${n.id}" aria-label="${open ? "Hide" : "Show"} pages inside">${icon("chev-r")}</button>`
          : `<span class="twist-gap"></span>`) +
        `<button class="tree-item note-item${state.note === n.id ? " active" : ""}${n.parent_id ? " part" : ""}" data-note="${n.id}" draggable="true" title="/${esc(n.path)}">` +
        `<span class="ti ${k}">${icon(KIND_ICON[k])}</span><span class="name">${esc(n.title)}</span>` +
        `${n.opens?.unseen ? `<span class="new-opens" title="${n.opens.unseen} new open${n.opens.unseen > 1 ? "s" : ""}">${n.opens.unseen}</span>` : ""}` +
        `${!n.parent_id && n.visibility !== "public" ? `<span class="vis-dot" title="${VIS_LABEL[n.visibility]}">${icon(n.visibility === "password" ? "lock" : "eye-off")}</span>` : ""}</button></div>`,
    );
    if (open) for (const p of parts) noteItem(p, depth + 1);
  };
  const folderItem = (f, depth) => {
    const open = state.expanded.has(f.path);
    const subs = state.folders.filter((x) => parentOf(x.path) === f.path);
    const notes = mainNotesIn(f.path);
    const has = subs.length || notes.length;
    items.push(
      `<div class="tree-row" style="--d:${depth}">` +
        (has
          ? `<button class="twist${open ? " open" : ""}" data-expand="${esc(f.path)}" aria-label="${open ? "Collapse" : "Expand"} folder">${icon("chev-r")}</button>`
          : `<span class="twist-gap"></span>`) +
        `<button class="tree-item${!state.note && state.current === f.path && !state.tag ? " active" : ""}" data-folder="${esc(f.path)}" title="/${esc(f.path)}">` +
        `${icon(f.default_visibility === "password" ? "lock" : "folder")}<span class="name">${esc(folderName(f.path))}</span><span class="count">${countIn(f.path) || ""}</span></button></div>`,
    );
    if (!open) return;
    for (const sub of subs) folderItem(sub, depth + 1);
    for (const n of notes) noteItem(n, depth + 1);
  };
  for (const f of state.folders.filter((x) => !x.path.includes("/"))) folderItem(f, 0);
  for (const n of mainNotesIn("")) noteItem(n, 0);
  $("tree").innerHTML = items.join("");

  const tags = tagCounts();
  $("tagTree").innerHTML = tags.length
    ? tags
        .map(([t, n]) => `<button class="tree-item${state.tag === t ? " active" : ""}" data-tag="${esc(t)}" style="--d:0">${icon("tag")}<span class="name">${esc(t)}</span><span class="count">${n}</span></button>`)
        .join("")
    : `<p class="hint" style="margin:2px 12px 8px">No tags yet. Add them when you publish or edit a note.</p>`;
}

const ancestorsOf = (p) => p.split("/").map((_, i, a) => a.slice(0, i + 1).join("/"));
const mainNotesIn = (folder) =>
  state.notes.filter((n) => n.folder === folder && !n.parent_id).sort((a, b) => a.title.localeCompare(b.title));

function renderCrumbs() {
  if (state.tag) {
    $("crumbs").innerHTML = `<button data-folder="">All notes</button><span class="sep">/</span><span>Tags</span>`;
    return;
  }
  const parts = state.current ? state.current.split("/") : [];
  if (!parts.length) {
    $("crumbs").innerHTML = "";
    return;
  }
  const html = [`<button data-folder="">All notes</button>`];
  parts.slice(0, -1).forEach((p, i) => {
    html.push(`<span class="sep">/</span><button data-folder="${esc(parts.slice(0, i + 1).join("/"))}">${esc(p)}</button>`);
  });
  html.push(`<span class="sep">/</span>`);
  $("crumbs").innerHTML = html.join("");
}

const KIND = (n) => (n.kind === "text" ? "text" : n.file_count > 1 ? "bundle" : "html");
const KIND_ICON = { text: "doc", bundle: "stack", html: "code" };
const KIND_LABEL = { text: "Text note", bundle: "HTML folder", html: "HTML page" };

const partsOf = (id) => state.notes.filter((x) => x.parent_id === id).sort((a, b) => a.title.localeCompare(b.title));
const noteById = (id) => state.notes.find((x) => x.id === id);

function noteRow(n, showFolder, { child = false, inList = null } = {}) {
  const k = KIND(n);
  const parts = child ? [] : partsOf(n.id);
  const main = n.parent_id ? noteById(n.parent_id) : null;
  const open = state.open.has(n.id) || (state.search.trim() && parts.length);
  const toggle = parts.length
    ? `<button class="parts-toggle${open ? " open" : ""}" data-toggle="${n.id}" aria-expanded="${open ? "true" : "false"}">${icon("chev-r")}${parts.length} page${parts.length === 1 ? "" : "s"} inside</button>`
    : "";
  // Shown on its own (its main note is not in this list): say what it belongs to.
  const partOf = main && !child && !(inList && inList.has(main.id))
    ? `<button class="part-of" data-open-main="${main.id}" title="Show the main note">${icon("corner")}Part of ${esc(main.title)}</button>`
    : "";
  const vis =
    child || main
      ? ""
      : n.visibility === "public"
      ? ""
      : `<span class="badge ${n.visibility}">${icon(n.visibility === "password" ? "lock" : "eye-off")}${VIS_LABEL[n.visibility]}</span>`;
  const tags = (n.tags || []).length
    ? `<span class="tags">${n.tags.map((t) => `<button class="tag-chip${state.tag === t ? " on" : ""}" data-tag="${esc(t)}">#${esc(t)}</button>`).join("")}</span>`
    : "";
  const row = `<div class="note${child ? " child" : ""}" draggable="true" data-id="${n.id}">
    <span class="ntype ${k}" title="${KIND_LABEL[k]}">${icon(KIND_ICON[k])}</span>
    <div class="nmain">
      <div class="title"><a href="#note/${n.id}" data-note="${n.id}">${esc(n.title)}</a>${vis}</div>
      <div class="sub"><span class="p">/${esc(showFolder || child ? n.path : n.slug)}${n.file_count > 1 ? "/" : ""}</span>${toggle}${partOf}${tags}</div>
    </div>
    <div class="meta"><span title="Created ${new Date(n.created_at).toLocaleString()}">${day(n.created_at)}</span><small title="Last updated ${new Date(n.updated_at).toLocaleString()}">edited ${ago(n.updated_at)} · ${size(n.total_size)}</small></div>
    <div class="acts">
      <button class="icon-btn" data-act="copy" title="Copy link" aria-label="Copy link">${icon("link")}</button>
      <a class="icon-btn" href="${esc(n.url)}" target="_blank" rel="noopener" title="Open" aria-label="Open">${icon("open")}</a>
      <button class="icon-btn" data-act="edit" title="Edit" aria-label="Edit">${icon("edit")}</button>
    </div>
  </div>`;
  if (!parts.length) return row;
  return `<div class="note-group${open ? " open" : ""}">${row}<div class="parts"${open ? "" : " hidden"}>${parts
    .map((p) => noteRow(p, showFolder, { child: true }))
    .join("")}</div></div>`;
}

function renderMain() {
  const q = state.search.trim().toLowerCase();
  const sub = state.folders.filter((f) => parentOf(f.path) === state.current);
  let notes;
  const pool = state.tag ? state.notes.filter((n) => (n.tags || []).includes(state.tag)) : state.notes;
  if (q) notes = pool.filter((n) => (n.title + " " + n.path + " " + (n.tags || []).join(" ")).toLowerCase().includes(q));
  else if (state.tag || state.current === "") notes = pool;
  else notes = state.notes.filter((n) => n.folder === state.current);

  // Count what the list shows: a page inside a note is counted with its main note, not on its own.
  const listed = new Set(notes.map((n) => n.id));
  const shown = notes.filter((n) => !(n.parent_id && listed.has(n.parent_id)));
  const counts = { all: shown.length, html: 0, text: 0 };
  for (const n of shown) counts[n.kind === "text" ? "text" : "html"]++;
  if (state.kind !== "all") notes = notes.filter((n) => (n.kind === "text" ? "text" : "html") === state.kind);
  const SORTS = {
    recent: (x, y) => y.updated_at - x.updated_at,
    created: (x, y) => y.created_at - x.created_at,
    oldest: (x, y) => x.created_at - y.created_at,
    name: (x, y) => x.title.localeCompare(y.title),
  };
  notes = [...notes].sort(SORTS[state.sort] || SORTS.recent);

  $("folderChips").innerHTML =
    !q && !state.tag && sub.length
      ? `<div class="folder-grid">${sub
          .map((f) => {
            const n = countIn(f.path);
            const kids = state.folders.filter((x) => parentOf(x.path) === f.path).length;
            const bits = [n ? `${n} note${n === 1 ? "" : "s"}` : "Empty", kids ? `${kids} folder${kids === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ");
            return `<button class="fcard" data-folder="${esc(f.path)}"><span class="ficon">${icon(f.default_visibility === "password" ? "lock" : "folder")}</span><span class="ftext"><b>${esc(folderName(f.path))}</b><small>${bits}</small></span></button>`;
          })
          .join("")}</div>`
      : "";

  const seg = (k, label) =>
    `<button class="${state.kind === k ? "on" : ""}" data-kind="${k}">${label}<span>${counts[k]}</span></button>`;
  const toolbar = `<div class="list-bar">
      <div class="section-title">${q ? `Results for “${esc(state.search.trim())}”` : "Notes"}</div>
      <div class="seg" role="group" aria-label="Type">${seg("all", "All")}${seg("html", "HTML")}${seg("text", "Text")}</div>
      <select class="sort" id="sortSel" aria-label="Sort">${[
        ["recent", "Recently updated"],
        ["created", "Newest created"],
        ["oldest", "Oldest created"],
        ["name", "Name A–Z"],
      ]
        .map(([v, l]) => `<option value="${v}"${state.sort === v ? " selected" : ""}>${l}</option>`)
        .join("")}</select>
    </div>`;

  if (!notes.length) {
    const nothingAtAll = !q && !counts.all;
    $("notes").innerHTML =
      (counts.all || q ? toolbar : "") +
      (nothingAtAll && !state.tag && sub.length
        ? `<div class="nv-empty">No notes directly in this folder. Open a folder above, or drop a file here to publish it to /${esc(state.current)}.</div>`
        : nothingAtAll && !state.tag
        ? `<div class="drop-empty">
            <span class="dz-icon">${icon("upload")}</span>
            <strong>Nothing in ${state.current ? "this folder" : "here"} yet</strong>
            <p>Drop an HTML file, a folder or a .md file anywhere on this page, or start one here.</p>
            <div class="row"><button class="btn" data-start="upload">${icon("upload")}Upload</button><button class="btn" data-start="paste">${icon("code")}Paste HTML</button><button class="btn primary" data-start="write">${icon("edit")}Write note</button></div>
          </div>`
        : `<div class="list"><div class="empty"><strong>${q ? "No matches" : state.tag ? "No notes with this tag" : "No notes of this type"}</strong>${q ? "Try a different word." : ""}</div></div>`);
    return;
  }
  const showFolder = q || state.tag || state.current === "";
  // A part is listed under its main note. Main notes stay in the list when only a part matched a search.
  const ids = new Set(notes.map((n) => n.id));
  if (q) for (const n of [...notes]) if (n.parent_id && !ids.has(n.parent_id) && noteById(n.parent_id)) { ids.add(n.parent_id); notes.push(noteById(n.parent_id)); }
  const top = notes.filter((n) => !(n.parent_id && ids.has(n.parent_id)));
  $("notes").innerHTML = toolbar + `<div class="list">${top.map((n) => noteRow(n, showFolder, { inList: ids })).join("")}</div>`;
}

// ---------- navigation ----------

function goNote(id) {
  state.note = id;
  state.tag = "";
  state.search = "";
  $("search").value = "";
  render();
  history.replaceState(null, "", `#note/${id}`);
  $("notes").closest(".content").scrollTop = 0;
}

function go(folder) {
  state.note = "";
  state.current = folder;
  state.kind = "all";
  state.tag = "";
  state.search = "";
  $("search").value = "";
  render();
  history.replaceState(null, "", folder ? `#/${folder}` : "#");
}

function goTag(tag) {
  state.note = "";
  state.tag = tag;
  state.kind = "all";
  state.current = "";
  state.search = "";
  $("search").value = "";
  render();
  history.replaceState(null, "", `#tag/${tag}`);
}

function applyHash() {
  const h = decodeURIComponent(location.hash.replace(/^#/, ""));
  if (h.startsWith("tag/")) return { tag: h.slice(4), folder: "" };
  if (h.startsWith("note/")) return { tag: "", folder: "", note: h.slice(5) };
  return { tag: "", folder: h.replace(/^\/?/, "") };
}

document.addEventListener("click", (e) => {
  const closer = e.target.closest("[data-close]");
  if (closer) return closer.closest("dialog").close();

  const ex = e.target.closest("[data-expand]");
  if (ex) {
    const key = ex.dataset.expand;
    state.expanded.has(key) ? state.expanded.delete(key) : state.expanded.add(key);
    saveExpanded();
    return renderTree();
  }
  const noteLink = e.target.closest("[data-note]");
  if (noteLink && !e.metaKey && !e.ctrlKey) {
    e.preventDefault();
    return goNote(noteLink.dataset.note);
  }
  const tog = e.target.closest("[data-toggle]");
  if (tog) {
    const id = tog.dataset.toggle;
    state.open.has(id) ? state.open.delete(id) : state.open.add(id);
    return renderMain();
  }
  const om = e.target.closest("[data-open-main]");
  if (om) {
    const main = noteById(om.dataset.openMain);
    state.open.add(main.id);
    go(main.folder);
    return requestAnimationFrame(() => document.querySelector(`.note[data-id="${main.id}"]`)?.scrollIntoView({ block: "center" }));
  }
  const kindBtn = e.target.closest("[data-kind]");
  if (kindBtn) {
    state.kind = kindBtn.dataset.kind;
    return renderMain();
  }
  const start = e.target.closest("[data-start]");
  if (start) {
    if (start.dataset.start === "upload") return $("fileInput").click();
    return $(start.dataset.start === "paste" ? "pasteBtn" : "writeBtn").click();
  }
  if (!e.target.closest(".menu-wrap")) closeMenu();
  if (!e.target.closest(".menu-wrap") || e.target.closest(".open-row")) closeBell();

  const tagBtn = e.target.closest("[data-tag]");
  if (tagBtn) return goTag(tagBtn.dataset.tag);

  const f = e.target.closest("[data-folder]");
  if (f && (f.closest("#tree") || f.closest("#crumbs") || f.closest("#folderChips"))) {
    if (f.closest("#tree") && f.dataset.folder) {
      state.expanded.add(f.dataset.folder);
      saveExpanded();
    }
    return go(f.dataset.folder);
  }

  const act = e.target.closest("[data-act]");
  if (act) {
    const note = state.notes.find((n) => n.id === act.closest("[data-id]").dataset.id);
    if (act.dataset.act === "copy") copyLink(note);
    if (act.dataset.act === "edit") openEdit(note);
    if (act.dataset.act === "notify") setNotify(note, !note.notify);
    if (act.dataset.act === "clear-opens") clearOpens(note);
  }
});

$("search").addEventListener("input", (e) => {
  state.search = e.target.value;
  renderMain();
});
document.addEventListener("change", (e) => {
  if (e.target.id === "sortSel") {
    state.sort = e.target.value;
    localStorage.setItem("nr_sort", state.sort);
    renderMain();
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "\\" && (e.ctrlKey || e.metaKey) && !phone.matches) {
    e.preventDefault();
    setSide(sideClosed() ? "locked" : "closed");
    return;
  }
  const el = e.target instanceof Element ? e.target : document.body;
  const typing = el.closest("input, textarea, select, [contenteditable]") || document.querySelector("dialog[open]");
  if (e.key === "/" && !typing) {
    e.preventDefault();
    $("search").focus();
  } else if (e.key === "Escape" && e.target.id === "search" && e.target.value) {
    e.target.value = "";
    state.search = "";
    renderMain();
  } else if (e.key === "Escape") {
    closeMenu();
    closeBell();
    closeDrawer();
  }
});

// Upload menu and the folders drawer on small screens.
function closeMenu() {
  $("uploadMenu").hidden = true;
  $("uploadBtn").setAttribute("aria-expanded", "false");
}
$("uploadBtn").onclick = () => {
  const open = $("uploadMenu").hidden;
  $("uploadMenu").hidden = !open;
  $("uploadBtn").setAttribute("aria-expanded", String(open));
};
function closeDrawer() {
  $("app").classList.remove("drawer");
}
$("scrim").onclick = closeDrawer;

// Sidebar: locked open (default) or closed. Closed, it slides in over the page when you point at the
// left edge or the menu button, and slides away when the pointer leaves. Remembered on this browser.
const phone = matchMedia("(max-width: 760px)");
function setSide(mode) {
  localStorage.setItem("nr_side", mode);
  const closed = mode === "closed";
  $("app").classList.toggle("side-closed", closed);
  $("app").classList.remove("peek");
  const label = closed ? "Keep sidebar open" : "Close sidebar";
  $("sideToggle").title = `${label} (Ctrl+\\)`;
  $("sideToggle").setAttribute("aria-label", label);
  $("sideToggle").querySelector("use").setAttribute("href", closed ? "#i-pin" : "#i-sidebar");
}
let peekTimer;
function peek(on) {
  clearTimeout(peekTimer);
  if (on) $("app").classList.add("peek");
  else peekTimer = setTimeout(() => $("app").classList.remove("peek"), 250);
}
const sideClosed = () => $("app").classList.contains("side-closed") && !phone.matches;
$("sideToggle").onclick = () => (phone.matches ? closeDrawer() : setSide(sideClosed() ? "locked" : "closed"));
$("menuBtn").onclick = () => (phone.matches ? $("app").classList.add("drawer") : $("app").classList.toggle("peek"));
$("menuBtn").onmouseenter = () => sideClosed() && peek(true);
$("sideEdge").onmouseenter = () => peek(true);
$("sideEdge").ondragenter = () => peek(true);
$("side").onmouseenter = () => sideClosed() && peek(true);
$("side").onmouseleave = () => sideClosed() && peek(false);
// Also slide it away when the pointer moves well past it, on a click outside it, or on Esc.
const peeking = () => sideClosed() && $("app").classList.contains("peek");
document.addEventListener("pointermove", (e) => {
  if (peeking() && e.clientX > $("side").getBoundingClientRect().right + 60) peek(false);
});
document.addEventListener("pointerdown", (e) => {
  if (peeking() && !e.target.closest("#side, #menuBtn")) $("app").classList.remove("peek");
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && peeking()) $("app").classList.remove("peek");
});
setSide(localStorage.getItem("nr_side") === "closed" ? "closed" : "locked");

// ---------- reading dropped files ----------

const TEXT_EXT = /\.(html?|css|js|mjs|json|csv|txt|md|xml|svg)$/i;
const SKIP = /(^|\/)(\.|__MACOSX\/|Thumbs\.db$)/;

function readFile(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onerror = () => reject(r.error);
    if (TEXT_EXT.test(file.name)) {
      r.onload = () => resolve({ content: r.result, encoding: "utf8" });
      r.readAsText(file);
    } else {
      r.onload = () => resolve({ content: String(r.result).split(",")[1] || "", encoding: "base64" });
      r.readAsDataURL(file);
    }
  });
}

/** Walks a dropped folder. Returns [{path, file}] with paths relative to the dropped item. */
async function walkEntry(entry, prefix = "") {
  if (entry.isFile) {
    const file = await new Promise((res, rej) => entry.file(res, rej));
    return [{ path: prefix + entry.name, file }];
  }
  const reader = entry.createReader();
  const out = [];
  let batch;
  do {
    batch = await new Promise((res, rej) => reader.readEntries(res, rej));
    for (const child of batch) out.push(...(await walkEntry(child, `${prefix}${entry.name}/`)));
  } while (batch.length);
  return out;
}

/** Removes a shared top folder ("my-report/index.html" -> "index.html") and returns its name. */
function stripTop(list) {
  const tops = new Set(list.map((x) => x.path.split("/")[0]));
  if (tops.size === 1 && list.every((x) => x.path.includes("/"))) {
    const top = [...tops][0];
    return { top, list: list.map((x) => ({ ...x, path: x.path.slice(top.length + 1) })) };
  }
  return { top: null, list };
}

async function prepareUpload(raw, targetFolder) {
  const kept = raw.filter((x) => !SKIP.test(x.path));
  if (!kept.length) return toast("Nothing to publish in what you dropped.", { error: true });
  if (kept.length === 1 && /\.(md|markdown|txt)$/i.test(kept[0].path)) {
    const text = await kept[0].file.text();
    const name = kept[0].path.split("/").pop().replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ");
    return openPublish({ write: true, text, title: /^\s*#\s/.test(text) ? "" : name, folder: targetFolder });
  }
  const { top, list } = stripTop(kept);
  const files = await Promise.all(list.map(async (x) => ({ path: x.path, ...(await readFile(x.file)) })));
  const single = files.length === 1;
  if (single && !/\.html?$/i.test(files[0].path)) {
    return toast("Drop an HTML file, a .md or .txt file, or a folder that has an index.html.", { error: true });
  }
  if (!single && !files.some((f) => f.path === "index.html")) {
    const roots = files.filter((f) => !f.path.includes("/") && /\.html?$/i.test(f.path));
    if (roots.length !== 1) return toast("A folder needs an index.html at its top level.", { error: true });
  }
  const entry = files.find((f) => f.path === "index.html") || files.find((f) => /\.html?$/i.test(f.path));
  const title = titleFrom(entry.content) || (top ? top : entry.path.replace(/\.[^.]+$/, ""));
  openPublish({ files, title, folder: targetFolder, slugHint: top ? slugify(top) : "" });
}

function titleFrom(html) {
  try {
    const doc = new DOMParser().parseFromString(html, "text/html");
    return (doc.title || doc.querySelector("h1")?.textContent || "").replace(/\s+/g, " ").trim();
  } catch {
    return "";
  }
}

// Drag and drop anywhere on the page, or onto a folder in the sidebar.
let dragDepth = 0;
const isFileDrag = (e) => [...(e.dataTransfer?.types || [])].includes("Files");

document.addEventListener("dragenter", (e) => {
  if (!isFileDrag(e)) return;
  dragDepth++;
  $("overlay").hidden = false;
});
document.addEventListener("dragleave", (e) => {
  if (!isFileDrag(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) $("overlay").hidden = true;
});
document.addEventListener("dragover", (e) => {
  if (isFileDrag(e) || draggingNote) e.preventDefault();
  const target = e.target.closest?.("[data-folder]");
  document.querySelectorAll(".drop-target").forEach((el) => el !== target && el.classList.remove("drop-target"));
  if (target && (target.closest("#tree") || target.closest("#folderChips"))) target.classList.add("drop-target");
  const nt = draggingNote && noteDropTarget(e.target);
  if (nt) nt.el.classList.add("drop-target");
});
document.addEventListener("drop", async (e) => {
  e.preventDefault();
  dragDepth = 0;
  $("overlay").hidden = true;
  document.querySelectorAll(".drop-target").forEach((el) => el.classList.remove("drop-target"));
  const target = e.target.closest?.("[data-folder]");
  const folder = target && (target.closest("#tree") || target.closest("#folderChips")) ? target.dataset.folder : state.current;

  const nt = draggingNote && noteDropTarget(e.target);
  if (nt) return setPartOf(draggingNote, nt.id);
  if (draggingNote) return moveNote(draggingNote, folder);
  if (!isFileDrag(e)) return;

  const entries = [...e.dataTransfer.items].map((it) => it.webkitGetAsEntry?.()).filter(Boolean);
  try {
    let raw;
    if (entries.length) {
      raw = (await Promise.all(entries.map((en) => walkEntry(en)))).flat();
    } else {
      raw = [...e.dataTransfer.files].map((file) => ({ path: file.name, file }));
    }
    if (entries.length > 1 && raw.every((x) => !x.path.includes("/"))) {
      return toast("Drop one HTML file or one folder at a time.", { error: true });
    }
    await prepareUpload(raw, folder);
  } catch (err) {
    toast(esc(err.message || "Could not read what you dropped."), { error: true });
  }
});

$("pickFileBtn").onclick = () => {
  closeMenu();
  $("fileInput").click();
};
$("pickDirBtn").onclick = () => {
  closeMenu();
  $("dirInput").click();
};
$("fileInput").onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (file) await prepareUpload([{ path: file.name, file }], state.current);
};
$("dirInput").onchange = async (e) => {
  const raw = [...e.target.files].map((file) => ({ path: file.webkitRelativePath || file.name, file }));
  e.target.value = "";
  if (raw.length) await prepareUpload(raw, state.current);
};

// ---------- moving notes by dragging rows ----------

let draggingNote = null;
document.addEventListener("dragstart", (e) => {
  const row = e.target.closest?.(".note, .note-item");
  if (!row) return;
  draggingNote = noteById(row.dataset.id || row.dataset.note);
  if (!draggingNote) return;
  row.classList.add("dragging");
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/plain", draggingNote.url);
});
document.addEventListener("dragend", () => {
  document.querySelectorAll(".dragging").forEach((el) => el.classList.remove("dragging"));
  document.querySelectorAll(".drop-target").forEach((el) => el.classList.remove("drop-target"));
  setTimeout(() => (draggingNote = null), 0);
});

/** A main note (not itself a page) that the dragged note can go inside. */
function noteDropTarget(el) {
  const t = el.closest?.(".note:not(.child), .note-item, [data-note-drop]");
  if (!t || !draggingNote) return null;
  const id = t.dataset.id || t.dataset.note || t.dataset.noteDrop;
  const target = noteById(id);
  if (!target || target.id === draggingNote.id || target.parent_id || partsOf(draggingNote.id).length) return null;
  return { el: t, id };
}

async function moveNote(note, folder) {
  draggingNote = null;
  if (note.folder === folder && !note.parent_id) return;
  try {
    // Dropping a page onto a folder takes it out of its main note.
    const body = note.parent_id ? { folder, part_of: null } : { folder };
    const updated = await api(`/note?id=${note.id}`, { method: "PATCH", body });
    await refresh();
    toast(note.parent_id ? `Now a separate note in /${esc(updated.folder || "")}` : `Moved to /${esc(updated.path)}`);
  } catch (err) {
    toast(esc(err.message), { error: true });
  }
}

async function setPartOf(note, mainId) {
  draggingNote = null;
  if (note.parent_id === mainId) return;
  try {
    await api(`/note?id=${note.id}`, { method: "PATCH", body: { part_of: mainId } });
    state.open.add(mainId);
    await refresh();
    toast(mainId ? `“${esc(note.title)}” is now inside “${esc(noteById(mainId).title)}”. Its link has not changed.` : "Saved.");
  } catch (err) {
    toast(esc(err.message), { error: true });
  }
}

// ---------- publish dialog ----------

let pending = null; // { files, mode: "files" | "paste" | "write", editNote }

function openPublish({ files = null, title, folder, slugHint, paste = false, write = false, text = "", editNote = null }) {
  pending = { files, mode: write ? "write" : paste ? "paste" : "files", editNote };
  $("publishTitle").textContent = editNote
    ? "Edit note"
    : write
      ? "Write a note"
      : paste
        ? "Paste HTML"
        : files.length > 1
          ? `Publish folder (${files.length} files)`
          : "Publish";
  $("pasteWrap").hidden = !paste;
  $("writeWrap").hidden = !write;
  $("filesWrap").hidden = paste || write;
  $("writeArea").value = text;
  $("pTitle").placeholder = write ? "From the first line" : "Taken from the page";
  $("filesBox").innerHTML = (files || []).slice(0, 200).map((f) => esc(f.path)).join("<br>") + ((files || []).length > 200 ? "<br>…" : "");
  $("pasteArea").value = "";
  $("pTitle").value = title || "";
  $("pSlug").value = slugHint || "";
  $("pSlug").dataset.auto = slugHint ? "0" : "1";
  folderOptions($("pFolder"), editNote ? editNote.folder : folder);
  if (editNote) $("pSlug").value = editNote.slug;
  $("pFolder").disabled = $("pSlug").disabled = !!editNote;
  $("pVis").closest(".row").hidden = !!editNote;
  pTags.set(editNote ? editNote.tags : state.tag ? [state.tag] : []);
  $("pVis").value = "";
  $("pPw").value = "";
  $("pErr").hidden = true;
  syncPublish();
  $("publishDlg").showModal();
  (paste ? $("pasteArea") : write ? $("writeArea") : $("pTitle")).focus();
}

function publishTarget() {
  const folder = $("pFolder").value;
  const firstLine = pending?.mode === "write" ? ($("writeArea").value.split("\n").find((l) => l.trim()) || "").replace(/^\s*#+\s*/, "").slice(0, 80) : "";
  const slug = slugify($("pSlug").value) || slugify($("pTitle").value) || slugify(firstLine) || "note";
  return { folder, slug, path: folder ? `${folder}/${slug}` : slug };
}

function syncPublish() {
  const { path } = publishTarget();
  const multi = pending?.files && pending.files.length > 1;
  $("pPath").textContent = `${state.docsOrigin}/${path}${multi ? "/" : ""}`;
  const folderDefault = state.folders.find((f) => f.path === $("pFolder").value)?.default_visibility || "public";
  const vis = $("pVis").value || folderDefault;
  $("pVis").options[0].textContent = `Folder default (${VIS_LABEL[folderDefault]})`;
  $("pPwWrap").hidden = $("pVis").value !== "password";
  const existing = pending?.editNote ? null : state.notes.find((n) => n.path === path);
  const clashFolder = state.folders.some((f) => f.path === path);
  $("pWarn").hidden = !existing && !clashFolder;
  $("pWarn").textContent = clashFolder
    ? `A folder already uses /${path}. Pick another name.`
    : existing
      ? `This replaces the note at /${path} (now version ${existing.version}). Its link stays the same.`
      : "";
  $("publishGo").textContent = pending?.editNote ? "Save changes" : existing ? "Replace and copy link" : "Publish and copy link";
  $("publishGo").disabled = clashFolder;
  void vis;
}

$("pTitle").addEventListener("input", () => {
  if ($("pSlug").dataset.auto === "1") $("pSlug").value = "";
  syncPublish();
});
$("pSlug").addEventListener("input", () => {
  $("pSlug").dataset.auto = $("pSlug").value ? "0" : "1";
  syncPublish();
});
$("pFolder").addEventListener("change", syncPublish);
$("pVis").addEventListener("change", syncPublish);
$("pasteArea").addEventListener("input", () => {
  if (!$("pTitle").value) $("pTitle").value = titleFrom($("pasteArea").value);
  syncPublish();
});

$("pasteBtn").onclick = () => openPublish({ files: null, title: "", folder: state.current, paste: true });
$("writeBtn").onclick = () => openPublish({ title: "", folder: state.current, write: true });
$("writeArea").addEventListener("input", syncPublish);

$("publishForm").addEventListener("submit", async (e) => {
  if (e.submitter?.value !== "go") return;
  e.preventDefault();
  $("pErr").hidden = true;
  let files = pending.files;
  if (pending.mode === "paste") {
    const html = $("pasteArea").value.trim();
    if (!html) {
      $("pErr").textContent = "Paste some HTML first.";
      $("pErr").hidden = false;
      return;
    }
    files = [{ path: "index.html", content: html, encoding: "utf8" }];
  }
  const { folder, slug } = publishTarget();
  const body = { folder, slug, title: $("pTitle").value.trim() || undefined, files };
  if (pending.mode === "write") {
    const text = $("writeArea").value;
    if (!text.trim()) {
      $("pErr").textContent = "Write something first.";
      $("pErr").hidden = false;
      return;
    }
    delete body.files;
    body.text = text;
    // With no title, the server uses a leading "# Heading" or the first line; the URL name follows the title.
    if (!body.title && !$("pSlug").value) delete body.slug;
  }
  const tags = pTags.get();
  // Only send tags when there are some, so replacing a note by drag and drop keeps its existing tags.
  if (tags.length || pending.editNote) body.tags = tags;
  if (pending.editNote) {
    delete body.folder;
    delete body.slug;
    body.path = pending.editNote.path;
  }
  if ($("pVis").value) body.visibility = $("pVis").value;
  if ($("pVis").value === "password") {
    if (!$("pPw").value) {
      $("pErr").textContent = "Enter a password, or pick another option.";
      $("pErr").hidden = false;
      return;
    }
    body.password = $("pPw").value;
  }
  $("publishGo").disabled = true;
  $("publishGo").textContent = "Publishing…";
  try {
    const res = await api("/notes", { method: "POST", body });
    $("publishDlg").close();
    await refresh();
    const ok = await copy(res.url);
    if (pending.editNote) return toast(`Saved · <a href="${esc(res.url)}" target="_blank" rel="noopener">${esc(res.url)}</a>`);
    toast(`${res.created ? "Published" : "Updated"}${ok ? " · link copied" : ""} · <a href="${esc(res.url)}" target="_blank" rel="noopener">${esc(res.url)}</a>`, { ms: 8000 });
  } catch (err) {
    $("pErr").textContent = err.message;
    $("pErr").hidden = false;
  } finally {
    $("publishGo").disabled = false;
    syncPublish();
  }
});

// ---------- edit dialog ----------

let editing = null;

function openEdit(note) {
  editing = note;
  $("eTitle").value = note.title;
  folderOptions($("eFolder"), note.folder);
  $("eSlug").value = note.slug;
  $("eVis").value = note.visibility;
  $("ePw").value = "";
  $("eIndex").checked = !note.noindex;
  eTags.set(note.tags);
  const hasParts = partsOf(note.id).length > 0;
  const mains = state.notes.filter((x) => !x.parent_id && x.id !== note.id).sort((a, b) => a.title.localeCompare(b.title));
  $("ePart").innerHTML =
    `<option value="">Nothing. This is a main note</option>` +
    mains.map((m) => `<option value="${m.id}"${m.id === note.parent_id ? " selected" : ""}>${esc(m.title)} · /${esc(m.path)}</option>`).join("");
  $("ePart").disabled = hasParts;
  $("ePart").title = hasParts ? "This note has pages inside it, so it cannot go inside another note." : "";
  $("eErr").hidden = true;
  $("eEditText").hidden = note.kind !== "text";
  $("eInfo").textContent = `Version ${note.version} · ${note.file_count} file${note.file_count > 1 ? "s" : ""} · ${size(note.total_size)} · created ${day(note.created_at)} · updated ${ago(note.updated_at)}`;
  syncEdit();
  $("editDlg").showModal();
}

function syncEdit() {
  const folder = $("eFolder").value;
  const slug = slugify($("eSlug").value) || editing.slug;
  $("ePath").textContent = `${state.docsOrigin}/${folder ? folder + "/" : ""}${slug}${editing.file_count > 1 ? "/" : ""}`;
  const main = noteById($("ePart").value);
  $("eVisRow").hidden = $("eIndexRow").hidden = !!main;
  $("ePartHint").hidden = !main && !partsOf(editing.id).length;
  $("ePartHint").textContent = main
    ? `Shows under “${main.title}” in the dashboard. Who can open it and search indexing follow that note. Its link stays the same.`
    : `${partsOf(editing.id).length} page(s) inside this note follow its access settings.`;
  $("ePwWrap").hidden = !!main || $("eVis").value !== "password";
  $("ePw").placeholder = editing.visibility === "password" ? "Leave blank to keep" : "Required";
}
["eFolder", "eSlug", "eVis", "ePart"].forEach((id) => $(id).addEventListener("input", syncEdit));

$("editForm").addEventListener("submit", async (e) => {
  if (e.submitter?.value !== "save") return;
  e.preventDefault();
  const body = {
    title: $("eTitle").value.trim(),
    folder: $("eFolder").value,
    slug: slugify($("eSlug").value) || editing.slug,
    visibility: $("eVis").value,
    noindex: !$("eIndex").checked,
    tags: eTags.get(),
  };
  if (($("ePart").value || null) !== (editing.parent_id || null)) body.part_of = $("ePart").value || null;
  if (body.part_of) {
    delete body.visibility;
    delete body.noindex;
  }
  if ($("ePw").value && !$("ePart").value) body.password = $("ePw").value;
  try {
    const moved = body.folder !== editing.folder || body.slug !== editing.slug;
    const res = await api(`/note?id=${editing.id}`, { method: "PATCH", body });
    $("editDlg").close();
    await refresh();
    toast(moved ? `Saved. New link: <a href="${esc(res.url)}" target="_blank" rel="noopener">${esc(res.url)}</a>` : "Saved.");
  } catch (err) {
    $("eErr").textContent = err.message;
    $("eErr").hidden = false;
  }
});

$("eEditText").onclick = async () => {
  const note = editing;
  try {
    const full = await api(`/note?id=${note.id}`);
    $("editDlg").close();
    openPublish({ write: true, text: full.source_text || "", title: note.title, editNote: note });
  } catch (err) {
    $("eErr").textContent = err.message;
    $("eErr").hidden = false;
  }
};

$("eDelete").onclick = async () => {
  const note = editing;
  $("editDlg").close();
  const n = partsOf(note.id).length;
  const extra = n ? ` The ${n} page${n === 1 ? "" : "s"} inside it stay, as separate notes.` : "";
  if (!(await confirmBox("Delete this note?", `“${note.title}” at /${note.path} will be deleted. Its link will stop working. This cannot be undone.${extra}`))) return;
  try {
    await api(`/note?id=${note.id}`, { method: "DELETE" });
    await refresh();
    toast("Note deleted.");
  } catch (err) {
    toast(esc(err.message), { error: true });
  }
};

// ---------- folder dialog ----------

let folderMode = null; // { kind: "new" } | { kind: "edit", folder }

function openFolder(kind) {
  const folder = kind === "edit" ? state.folders.find((f) => f.path === state.current) : null;
  folderMode = { kind, folder };
  $("fTitle").textContent = kind === "edit" ? `Folder settings` : "New folder";
  $("fPath").value = kind === "edit" ? folder.path : state.current ? `${state.current}/` : "";
  $("fVis").value = folder?.default_visibility || "public";
  $("fPw").value = "";
  $("fPw").placeholder = folder?.has_password ? "Leave blank to keep" : "";
  $("fDelete").hidden = kind !== "edit";
  $("fSave").textContent = kind === "edit" ? "Save" : "Create";
  $("fErr").hidden = true;
  $("fPwWrap").hidden = $("fVis").value !== "password";
  $("folderDlg").showModal();
  $("fPath").focus();
  $("fPath").setSelectionRange($("fPath").value.length, $("fPath").value.length);
}
$("fVis").addEventListener("change", () => ($("fPwWrap").hidden = $("fVis").value !== "password"));
$("newFolderBtn").onclick = () => openFolder("new");
$("folderSettingsBtn").onclick = () => openFolder("edit");

$("folderForm").addEventListener("submit", async (e) => {
  if (e.submitter?.value !== "save") return;
  e.preventDefault();
  const path = $("fPath").value.trim().replace(/^\/+|\/+$/g, "");
  const vis = $("fVis").value;
  try {
    if (folderMode.kind === "new") {
      const res = await api("/folders", {
        method: "POST",
        body: { path, default_visibility: vis, default_password: $("fPw").value || undefined },
      });
      $("folderDlg").close();
      await refresh();
      go(res.path);
      toast(`Folder /${esc(res.path)} created.`);
    } else {
      const body = { path: folderMode.folder.path, new_path: path, default_visibility: vis };
      if ($("fPw").value) body.default_password = $("fPw").value;
      const res = await api("/folders", { method: "PATCH", body });
      $("folderDlg").close();
      state.current = res.path;
      await refresh();
      go(res.path);
      toast(res.path !== folderMode.folder.path ? `Renamed to /${esc(res.path)}. Links inside it changed too.` : "Saved.");
    }
  } catch (err) {
    $("fErr").textContent = err.message;
    $("fErr").hidden = false;
  }
});

$("fDelete").onclick = async () => {
  const path = folderMode.folder.path;
  $("folderDlg").close();
  const inside = countIn(path);
  const subs = state.folders.filter((f) => f.path.startsWith(path + "/")).length;
  const text =
    inside || subs
      ? `/${path} has ${inside} note${inside === 1 ? "" : "s"} and ${subs} folder${subs === 1 ? "" : "s"} inside it. Everything will be deleted and their links will stop working. This cannot be undone.`
      : `The empty folder /${path} will be deleted.`;
  if (!(await confirmBox("Delete this folder?", text))) return;
  try {
    await api(`/folders?path=${encodeURIComponent(path)}&recursive=1`, { method: "DELETE" });
    go(parentOf(path));
    await refresh();
    toast("Folder deleted.");
  } catch (err) {
    toast(esc(err.message), { error: true });
  }
};

// ---------- tag dialog ----------

$("tagSettingsBtn").onclick = () => {
  $("tgName").value = state.tag;
  $("tgErr").hidden = true;
  $("tagDlg").showModal();
  $("tgName").focus();
};

$("tagForm").addEventListener("submit", async (e) => {
  if (e.submitter?.value !== "save") return;
  e.preventDefault();
  try {
    const res = await api("/tags", { method: "PATCH", body: { tag: state.tag, new_tag: $("tgName").value } });
    $("tagDlg").close();
    await refresh();
    goTag(res.tag);
    toast(`Tag renamed to ${esc(res.tag)}.`);
  } catch (err) {
    $("tgErr").textContent = err.message;
    $("tgErr").hidden = false;
  }
});

$("tgDelete").onclick = async () => {
  const tag = state.tag;
  $("tagDlg").close();
  const n = state.notes.filter((x) => (x.tags || []).includes(tag)).length;
  if (!(await confirmBox("Remove this tag?", `“${tag}” will be taken off ${n} note${n === 1 ? "" : "s"}. The notes stay.`, "Remove"))) return;
  await api(`/tags?tag=${encodeURIComponent(tag)}`, { method: "DELETE" });
  await refresh();
  go("");
  toast("Tag removed.");
};

// ---------- settings: API tokens ----------

async function loadTokens() {
  const { tokens } = await api("/tokens");
  $("tList").innerHTML = tokens.length
    ? tokens
        .map(
          (t) => `<div class="token-row"><div class="grow">${esc(t.name)}<br><span>Created ${ago(t.created_at)} · ${
            t.last_used_at ? "last used " + ago(t.last_used_at) : "never used"
          }</span></div><button class="btn danger" data-token="${t.id}" type="button">Revoke</button></div>`,
        )
        .join("")
    : `<p class="hint" style="margin:0">No tokens yet.</p>`;
}

$("settingsBtn").onclick = async () => {
  $("tNew").hidden = true;
  $("tName").value = "";
  $("settingsDlg").showModal();
  await loadTokens();
};
$("tCreate").onclick = async () => {
  const { token } = await api("/tokens", { method: "POST", body: { name: $("tName").value } });
  $("tValue").textContent = token;
  $("tCmd").textContent = `noted login --api ${location.origin} --token ${token}`;
  $("tNew").hidden = false;
  await copy(token);
  toast("Token copied.");
  await loadTokens();
};
$("tList").addEventListener("click", async (e) => {
  const id = e.target.closest("[data-token]")?.dataset.token;
  if (!id) return;
  await api(`/tokens?id=${id}`, { method: "DELETE" });
  await loadTokens();
});

$("logoutBtn").onclick = async () => {
  await api("/logout", { method: "POST" });
  location.href = "/login";
};

window.addEventListener("hashchange", () => {
  const { tag, folder, note } = applyHash();
  if (note) {
    if (note !== state.note) goNote(note);
    return;
  }
  if (tag && tag !== state.tag) goTag(tag);
  else if (!tag && (folder !== state.current || state.tag || state.note)) go(folder);
});

async function setNotify(note, on) {
  try {
    await api(`/note?path=${encodeURIComponent(note.path)}`, { method: "PATCH", body: { notify: on } });
    await refresh();
    toast(on ? "Alerts on. Each time someone opens this note, it shows under the bell." : "Alerts off. Opens are no longer recorded.");
  } catch (err) {
    toast(esc(err.message), { error: true });
  }
}

async function clearOpens(note) {
  if (!confirm(`Clear the open history of "${note.title}"? This cannot be undone.`)) return;
  try {
    await api(`/opens?note=${note.id}`, { method: "DELETE" });
    await refresh();
  } catch (err) {
    toast(esc(err.message), { error: true });
  }
}

// New opens show up without reloading: check when the tab comes back, and every minute while it is open.
async function quietRefresh() {
  if (document.hidden || document.querySelector("dialog[open]") || !$("bellMenu").hidden) return;
  const before = unseenTotal();
  const t = await api("/tree").catch(() => null);
  if (!t) return;
  const changed = JSON.stringify(t.notes) !== JSON.stringify(state.notes) || JSON.stringify(t.folders) !== JSON.stringify(state.folders);
  if (!changed) return;
  state.notes = t.notes;
  state.folders = t.folders;
  // Re-rendering the note page would reload its preview, so only the parts around it update there.
  if (state.note) {
    renderTree();
    renderBell();
  } else {
    render();
    renderBell();
  }
  if (unseenTotal() > before) document.title = `(${unseenTotal()}) ${document.title.replace(/^\(\d+\) /, "")}`;
}
document.addEventListener("visibilitychange", () => !document.hidden && quietRefresh());
setInterval(quietRefresh, 60000);

// ---------- start ----------

(async () => {
  const me = await api("/me");
  state.user = me.user;
  $("who").textContent = me.user.name || me.user.email;
  $("who").title = me.user.email;
  $("avatar").textContent = (me.user.name || me.user.email).trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  ({ tag: state.tag, folder: state.current, note: state.note = "" } = applyHash());
  await refresh();
  // Mark this browser on the docs site as the owner's, so opening your own notes is not counted.
  api("/owner-mark")
    .then(({ url }) => {
      const img = new Image();
      img.referrerPolicy = "no-referrer";
      img.src = url;
    })
    .catch(() => {});
})().catch((err) => toast(esc(err.message), { error: true }));
