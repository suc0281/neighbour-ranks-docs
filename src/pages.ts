// Small server-rendered pages shown on the docs host: not found and the password gate.

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const STYLE = `
:root{--bg:#f6f5f1;--card:#fff;--ink:#1c1b19;--muted:#6b6862;--line:#e4e1da;--accent:#1f5f4a;--err:#a1321f}
@media (prefers-color-scheme:dark){:root{--bg:#141413;--card:#1d1c1a;--ink:#ecebe7;--muted:#9c9890;--line:#2e2d2a;--accent:#6fbf9f;--err:#ef8a74}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--ink);
  font:16px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;padding:16px}
.card{width:100%;max-width:400px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:32px}
h1{font-size:20px;margin:0 0 6px;letter-spacing:-.01em}
p{margin:0;color:var(--muted);font-size:15px}
form{margin-top:24px;display:grid;gap:12px}
input{font:inherit;padding:11px 12px;border:1px solid var(--line);border-radius:9px;background:transparent;color:var(--ink)}
input:focus{outline:2px solid var(--accent);outline-offset:1px;border-color:transparent}
button{font:inherit;font-weight:600;padding:11px 12px;border:0;border-radius:9px;background:var(--accent);color:#fff;cursor:pointer}
@media (prefers-color-scheme:dark){button{color:#0e1a15}}
.err{color:var(--err);font-size:14px}
.lock{width:36px;height:36px;border-radius:10px;display:grid;place-items:center;background:color-mix(in srgb,var(--accent) 14%,transparent);color:var(--accent);margin-bottom:16px}
`;

function shell(title: string, inner: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)}</title><style>${STYLE}</style></head><body>${inner}</body></html>`;
}

export function messagePage(title: string, text: string) {
  return shell(title, `<main class="card"><h1>${esc(title)}</h1><p>${esc(text)}</p></main>`);
}

export function passwordPage(noteTitle: string, wrong: boolean) {
  return shell(
    "Password required",
    `<main class="card">
  <div class="lock" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg></div>
  <h1>${esc(noteTitle)}</h1>
  <p>This document is protected. Enter the password to open it.</p>
  <form method="post">
    <input type="password" name="password" placeholder="Password" autocomplete="current-password" required autofocus aria-label="Password">
    ${wrong ? `<span class="err" role="alert">That password is not right.</span>` : ""}
    <button type="submit">Open</button>
  </form>
</main>`,
  );
}
