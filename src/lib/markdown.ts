// Turns a plain-text note into a styled HTML page.
// Understands a small, safe part of Markdown. All other text is escaped, so raw HTML in a note shows as text.

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function safeUrl(url: string): string | null {
  const u = url.trim();
  if (/^(https?:\/\/|mailto:|\/|#)/i.test(u)) return u;
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(u)) return `https://${u}`;
  return null;
}

/** Bold, italic, inline code, links and bare URLs. Input is raw text; output is safe HTML. */
function inline(raw: string): string {
  const codes: string[] = [];
  let s = raw.replace(/`([^`]+)`/g, (_, c: string) => {
    codes.push(`<code>${esc(c)}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  const links: string[] = [];
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, text: string, url: string) => {
    const href = safeUrl(url);
    if (!href) return m;
    links.push(`<a href="${esc(href)}">${inlineNoLinks(text)}</a>`);
    return `\u0001${links.length - 1}\u0001`;
  });
  s = esc(s);
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+[^\s<).,;:!?'"])/g, (_, pre: string, url: string) => `${pre}<a href="${url}">${url}</a>`);
  s = emphasis(s);
  s = s.replace(/\u0001(\d+)\u0001/g, (_, i: string) => links[Number(i)]);
  return s.replace(/\u0000(\d+)\u0000/g, (_, i: string) => codes[Number(i)]);
}

function inlineNoLinks(raw: string): string {
  return emphasis(esc(raw));
}

function emphasis(s: string): string {
  return s
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "<strong>$1</strong>")
    .replace(/__(?=\S)([\s\S]*?\S)__/g, "<strong>$1</strong>")
    .replace(/(^|[^*\w])\*(?=\S)([^*]*?\S)\*(?!\*)/g, "$1<em>$2</em>")
    .replace(/(^|[^_\w])_(?=\S)([^_]*?\S)_(?!\w)/g, "$1<em>$2</em>")
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "<del>$1</del>");
}

export function renderMarkdown(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let para: string[] = [];
  let list: { type: "ul" | "ol"; items: string[] } | null = null;
  let quote: string[] = [];

  const flushPara = () => {
    if (para.length) out.push(`<p>${para.map(inline).join("<br>")}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list) out.push(`<${list.type}>${list.items.map((i) => `<li>${i}</li>`).join("")}</${list.type}>`);
    list = null;
  };
  const flushQuote = () => {
    if (quote.length) out.push(`<blockquote>${renderMarkdown(quote.join("\n"))}</blockquote>`);
    quote = [];
  };
  const flushAll = () => {
    flushPara();
    flushList();
    flushQuote();
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    const fence = line.match(/^\s*```(.*)$/);
    if (fence) {
      flushAll();
      const code: string[] = [];
      while (++i < lines.length && !/^\s*```\s*$/.test(lines[i])) code.push(lines[i]);
      out.push(`<pre><code>${esc(code.join("\n"))}</code></pre>`);
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      flushPara();
      flushList();
      quote.push(line.replace(/^\s*>\s?/, ""));
      continue;
    }
    flushQuote();

    if (!line.trim()) {
      flushPara();
      flushList();
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.+?)\s*#*\s*$/);
    if (h) {
      flushAll();
      const level = Math.min(h[1].length + 1, 5); // "#" becomes <h2>; the note title is the page's <h1>
      out.push(`<h${level}>${inline(h[2])}</h${level}>`);
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flushAll();
      out.push("<hr>");
      continue;
    }
    const ul = line.match(/^\s*[-*+]\s+(.*)$/);
    const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (ul || ol) {
      flushPara();
      const type = ul ? "ul" : "ol";
      if (list && list.type !== type) flushList();
      if (!list) list = { type, items: [] };
      let item = (ul ?? ol)![1];
      const task = item.match(/^\[( |x|X)\]\s+(.*)$/);
      if (task) {
        item = `<span class="task${task[1] === " " ? "" : " done"}" aria-hidden="true"></span>${inline(task[2])}`;
        list.items.push(item);
      } else list.items.push(inline(item));
      continue;
    }
    if (list && /^\s{2,}\S/.test(line)) {
      list.items[list.items.length - 1] += `<br>${inline(line.trim())}`;
      continue;
    }
    flushList();
    para.push(line.trim());
  }
  flushAll();
  return out.join("\n");
}

export function textNotePage(title: string, text: string, updatedAt: number): string {
  const date = new Date(updatedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const plain = text.replace(/[#*_>`~\[\]()-]/g, " ").replace(/\s+/g, " ").trim();
  const words = plain ? plain.split(" ").length : 0;
  const mins = Math.max(1, Math.round(words / 230));
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(plain.slice(0, 160))}">
<style>
:root{--bg:#fbfaf7;--ink:#1d1c1a;--muted:#6f6b64;--line:#e6e3dc;--accent:#1f5f4a;--code:#f1efe9;--mark:#e3efe9}
@media (prefers-color-scheme:dark){:root{--bg:#151514;--ink:#e9e7e2;--muted:#9d998f;--line:#2d2c29;--accent:#7cc6a7;--code:#1f1e1c;--mark:#1d2f28}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:18px/1.7 Charter,"Iowan Old Style","Source Serif Pro",Georgia,serif;-webkit-font-smoothing:antialiased}
main{max-width:680px;margin:0 auto;padding:64px 20px 96px}
header{margin-bottom:36px;padding-bottom:20px;border-bottom:1px solid var(--line)}
h1{font:700 clamp(28px,5vw,38px)/1.15 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;letter-spacing:-.02em;margin:0 0 10px}
.meta{font:14px/1.4 ui-sans-serif,system-ui,-apple-system,sans-serif;color:var(--muted)}
h2,h3,h4,h5{font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;letter-spacing:-.01em;line-height:1.25;margin:1.8em 0 .5em}
h2{font-size:24px}h3{font-size:20px}h4,h5{font-size:17px}
p,ul,ol,blockquote,pre{margin:0 0 1.1em}
ul,ol{padding-left:1.4em}
li{margin:.25em 0}
a{color:var(--accent);text-underline-offset:2px}
strong{font-weight:700}
blockquote{margin-left:0;padding:.2em 0 .2em 1em;border-left:3px solid var(--accent);color:var(--muted)}
blockquote p:last-child{margin-bottom:0}
code{font:.86em ui-monospace,"SF Mono",Menlo,Consolas,monospace;background:var(--code);padding:.1em .35em;border-radius:4px}
pre{background:var(--code);padding:14px 16px;border-radius:8px;overflow:auto;line-height:1.5}
pre code{background:none;padding:0;font-size:14px}
hr{border:0;border-top:1px solid var(--line);margin:2em 0}
.task{display:inline-block;width:.85em;height:.85em;border:1.5px solid var(--muted);border-radius:3px;margin-right:.5em;vertical-align:-.05em}
.task.done{background:var(--accent);border-color:var(--accent)}
li:has(.task){list-style:none;margin-left:-1.2em}
@media (max-width:600px){body{font-size:17px}main{padding:40px 16px 72px}}
</style>
</head>
<body>
<main>
<header><h1>${esc(title)}</h1><div class="meta">Updated ${esc(date)} · ${mins} min read</div></header>
<article>
${renderMarkdown(text)}
</article>
</main>
</body>
</html>
`;
}
