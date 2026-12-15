import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, extname } from "node:path";

const PAGE_EXT = new Set([".html", ".htm"]);
const TAG_RE = /<(script|iframe|img|link|source|embed|object|video|audio)\b([^>]*)>/gi;
const ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
const LINK_RELS = new Set(["stylesheet", "preload", "prefetch", "preconnect", "dns-prefetch", "modulepreload"]);

export function parseAttrs(s) {
  const out = {};
  let m;
  ATTR_RE.lastIndex = 0;
  while ((m = ATTR_RE.exec(s))) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
  return out;
}

export function walk(dir) {
  const files = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) files.push(...walk(p));
    else if (PAGE_EXT.has(extname(name).toLowerCase())) files.push(p);
  }
  return files;
}

/** One entry per tag that can load something: { file, tag, url, inline, attrs, blocked } */
export function scanHtml(html, file = "") {
  const found = [];
  const lower = html.toLowerCase();
  let m;
  TAG_RE.lastIndex = 0;
  while ((m = TAG_RE.exec(html))) {
    const tag = m[1].toLowerCase();
    const attrs = parseAttrs(m[2]);
    const url = attrs.src || attrs["data-src"] || (tag === "link" ? attrs.href : "") || "";
    if (tag === "link" && !LINK_RELS.has((attrs.rel || "").toLowerCase().split(/\s+/)[0])) continue;
    let inline = "";
    if (tag === "script") {
      const end = lower.indexOf("</script", TAG_RE.lastIndex);
      if (!attrs.src && end > 0) inline = html.slice(TAG_RE.lastIndex, end).slice(0, 20000);
    }
    if (!url && !inline) continue;
    const textPlain = (attrs.type || "").toLowerCase() === "text/plain" && "data-category" in attrs;
    const lazyFrame = tag !== "script" && !attrs.src && !!attrs["data-src"];
    found.push({ file, tag, url, inline, attrs, blocked: textPlain || lazyFrame });
  }
  return found;
}

export function scanDir(dir) {
  const all = [];
  for (const f of walk(dir)) all.push(...scanHtml(readFileSync(f, "utf8"), relative(dir, f)));
  return all;
}

export function hostOf(url) {
  const m = /^(?:https?:)?\/\/([^/?#:]+)/i.exec(url.trim());
  return m ? m[1].toLowerCase() : "";
}
