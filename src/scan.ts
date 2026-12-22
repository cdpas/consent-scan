/** Reads the built HTML pages: every tag that can load something from somewhere. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { attrMap, blankHtmlComments, isDataScript, readTag } from "./tags.js";
import { slashes } from "./text.js";
import type { Resource } from "./types.js";

const PAGE_EXT = new Set([".html", ".htm"]);
const TAG_RE = /<(script|iframe|img|link|source|embed|object|video|audio)(?=[\s/>])/gi;
const LINK_RELS = new Set(["stylesheet", "preload", "prefetch", "preconnect", "dns-prefetch", "modulepreload"]);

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

/** Describes one tag: does it wait for consent, and for which categories (data-category or whenAllowed calls)? */
export function toResource(file: string, tag: string, url: string, inline: string, attrs: Record<string, string>): Resource {
  const marked = (attrs["type"] || "").toLowerCase() === "text/plain" && "data-category" in attrs;
  const lazy = tag !== "script" && !attrs["src"] && !!attrs["data-src"];
  const gated = /consentScan\s*\.\s*whenAllowed\s*\(/.test(inline);
  const categories = new Set(attrs["data-category"] ? [attrs["data-category"]] : []);
  for (const m of inline.matchAll(/consentScan\s*\.\s*whenAllowed\s*\(\s*["'`]([\w-]+)["'`]/g)) categories.add(m[1]!);
  if (lazy && !categories.size) categories.add("embedded-media");
  return { file, tag, url, inline: inline.slice(0, 20000), attrs, blocked: marked || lazy || gated, categories: [...categories] };
}

/** One entry per tag that can load something. */
export function scanHtml(html: string, file = ""): Resource[] {
  const found: Resource[] = [];
  html = blankHtmlComments(html); // commented-out markup loads nothing
  const lower = html.toLowerCase();
  const re = new RegExp(TAG_RE.source, "gi");
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const tag = m[1]!.toLowerCase();
    const read = readTag(html, m.index);
    if (!read) continue; // never closed: browsers drop it too
    re.lastIndex = read.end;
    const attrs = attrMap(read.attrs);
    let inline = "";
    if (tag === "script") {
      const close = lower.indexOf("</script", read.end);
      const data = isDataScript(attrs["type"]); // JSON-LD, templates: never run
      if (!attrs["src"] && close >= 0) inline = html.slice(read.end, close);
      // Tags inside running code count too (document.write("<iframe ...")), unless the script itself waits.
      if (close >= 0 && (data || toResource(file, tag, "", inline, attrs).blocked)) re.lastIndex = close;
      if (data) continue;
    }
    if (tag === "link" && !LINK_RELS.has((attrs["rel"] || "").toLowerCase().split(/\s+/)[0] ?? "")) continue;
    const url = attrs["src"] || attrs["data-src"] || (tag === "link" ? attrs["href"] : "") || "";
    if (url || inline) found.push(toResource(file, tag, url, inline, attrs));
  }
  return found;
}

export function scanDir(dir: string): Resource[] {
  return walk(dir).flatMap((f) => scanHtml(readFileSync(f, "utf8"), slashes(relative(dir, f))));
}

export function hostOf(url: string): string {
  const m = /^(?:https?:)?\/\/([^/?#:]+)/i.exec(url.trim());
  return m ? m[1]!.toLowerCase() : "";
}
