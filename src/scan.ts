import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, extname } from "node:path";
import type { Resource } from "./types.js";
import { blankHtmlComments, isDataScript } from "./tags.js";

const PAGE_EXT = new Set([".html", ".htm"]);
const TAG_RE = /<(script|iframe|img|link|source|embed|object|video|audio)\b([^>]*)>/gi;
const ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
const LINK_RELS = new Set(["stylesheet", "preload", "prefetch", "preconnect", "dns-prefetch", "modulepreload"]);

export function parseAttrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(ATTR_RE)) out[m[1]!.toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
  return out;
}

export function walk(dir: string): string[] {
  const files: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files.push(...walk(p));
    else if (PAGE_EXT.has(extname(name).toLowerCase())) files.push(p);
  }
  return files;
}

/** One entry per tag that can load something from somewhere. */
export function scanHtml(html: string, file = ""): Resource[] {
  const found: Resource[] = [];
  // Commented-out markup loads nothing: blank it out (same length, so positions stay valid).
  html = blankHtmlComments(html);
  const lower = html.toLowerCase();
  const re = new RegExp(TAG_RE.source, "gi");
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const tag = m[1]!.toLowerCase();
    const attrs = parseAttrs(m[2] ?? "");
    const url = attrs["src"] || attrs["data-src"] || (tag === "link" ? attrs["href"] : "") || "";
    if (tag === "link" && !LINK_RELS.has((attrs["rel"] || "").toLowerCase().split(/\s+/)[0] ?? "")) continue;
    let inline = "";
    if (tag === "script" && isDataScript(attrs["type"])) { // JSON-LD, templates: data, never run
      re.lastIndex = Math.max(re.lastIndex, lower.indexOf("</script", re.lastIndex));
      continue;
    }
    if (tag === "script" && !attrs["src"]) {
      const end = lower.indexOf("</script", re.lastIndex);
      if (end > 0) inline = html.slice(re.lastIndex, end).slice(0, 20000);
    }
    if (!url && !inline) continue;
    const textPlain = ((attrs["type"] || "").toLowerCase() === "text/plain" && "data-category" in attrs) || /consentScan\s*\.\s*whenAllowed\s*\(/.test(inline);
    const lazyFrame = tag !== "script" && !attrs["src"] && !!attrs["data-src"];
    // The consent categories this tag waits for: data-category, or whenAllowed("category", ...) calls inside it.
    const categories = [...new Set([...(attrs["data-category"] ? [attrs["data-category"]] : []), ...[...inline.matchAll(/consentScan\s*\.\s*whenAllowed\s*\(\s*["'`]([\w-]+)["'`]/g)].map((x) => x[1]!)])];
    if (lazyFrame && !categories.length) categories.push("embedded-media");
    found.push({ file, tag, url, inline, attrs, blocked: textPlain || lazyFrame, categories });
  }
  return found;
}

export function scanDir(dir: string): Resource[] {
  return walk(dir).flatMap((f) => scanHtml(readFileSync(f, "utf8"), relative(dir, f)));
}

export function hostOf(url: string): string {
  const m = /^(?:https?:)?\/\/([^/?#:]+)/i.exec(url.trim());
  return m ? m[1]!.toLowerCase() : "";
}
