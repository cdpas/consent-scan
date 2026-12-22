/** Reads the built site: every tag and stylesheet rule that can load something from somewhere. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { cssUrls } from "./css.js";
import { attrMap, blankHtmlComments, decodeEntities, isDataScript, readTag } from "./tags.js";
import { slashes } from "./text.js";
import type { Resource } from "./types.js";

const PAGES = [".html", ".htm"];
export const TAG_RE = /<(script|iframe|img|link|source|embed|object|video|audio)(?=[\s/>])/gi;
const LINK_RELS = new Set(["stylesheet", "preload", "prefetch", "preconnect", "dns-prefetch", "modulepreload"]);
/** Class names of lazy-loading libraries: they load a data-src by themselves, without asking for consent. */
export const LAZY_LIBRARY = /(?:^|\s)(?:lazyload|lozad|b-lazy|lazyloaded)(?:\s|$)/i;

/** The files of a folder with one of these extensions (default: HTML pages). */
export function walk(dir: string, extensions = PAGES): string[] {
  const files: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    const st = statSync(p, { throwIfNoEntry: false }); // undefined: a broken link
    if (st?.isDirectory()) files.push(...walk(p, extensions));
    else if (st && extensions.includes(extname(name).toLowerCase())) files.push(p);
  }
  return files;
}

/** The addresses a tag loads: the main one first, then the images of srcset and poster. */
export function tagUrls(tag: string, a: Record<string, string>): string[] {
  if (tag === "link") return LINK_RELS.has((a["rel"] || "").toLowerCase().trim().split(/\s+/)[0] ?? "") && a["href"] ? [a["href"]] : [];
  const srcset = [a["srcset"], a["data-srcset"]].filter(Boolean).flatMap((s) => s!.split(/,\s+|\s+[\d.]+[wx]\s*,?\s*/)).map((u) => u.trim());
  return [...new Set([a["src"] || a["data-src"], tag === "object" ? a["data"] : "", ...srcset, a["poster"]].filter((u): u is string => !!u))];
}

/** Describes one tag: does it wait for consent, and for which categories (data-category or whenAllowed calls)? */
export function toResource(file: string, tag: string, url: string, inline: string, attrs: Record<string, string>): Resource {
  const marked = tag === "script" && (attrs["type"] || "").trim().toLowerCase() === "text/plain" && "data-category" in attrs;
  // consent/init.js starts iframes with data-src after consent. On any other tag, data-src belongs to a lazy-loading library.
  const lazy = tag === "iframe" && !attrs["src"] && !!attrs["data-src"] && !LAZY_LIBRARY.test(attrs["class"] || "");
  const gated = /consentScan\s*\.\s*whenAllowed\s*\(/.test(inline);
  const categories = new Set(attrs["data-category"] ? [attrs["data-category"]] : []);
  for (const m of inline.matchAll(/consentScan\s*\.\s*whenAllowed\s*\(\s*["'`]([\w-]+)["'`]/g)) categories.add(m[1]!);
  if (lazy && !categories.size) categories.add("embedded-media");
  return { file, tag, url, inline, attrs, blocked: marked || lazy || gated, categories: [...categories] };
}

/** One entry per address a tag loads, and one per inline script. */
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
    if (inline) { found.push(toResource(file, tag, "", inline, attrs)); continue; }
    // A page written inside the tag: <iframe srcdoc="..."> wins over src.
    if (tag === "iframe" && attrs["srcdoc"]) { found.push(...scanHtml(decodeEntities(attrs["srcdoc"]), file)); continue; }
    tagUrls(tag, attrs).forEach((url, i) => found.push(toResource(file, i ? "img" : tag, decodeEntities(url), "", attrs)));
  }
  for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style/gi)) found.push(...scanCss(m[1]!, file));
  return found;
}

/** What a stylesheet loads. Pictures count as images, everything else (imports, fonts) as "css". */
export function scanCss(css: string, file = ""): Resource[] {
  return cssUrls(css).map((u) => toResource(file, u.image ? "img" : "css", u.url, "", {}));
}

export function scanDir(dir: string): Resource[] {
  const read = (files: string[], scan: typeof scanHtml) => files.flatMap((f) => scan(readFileSync(f, "utf8"), slashes(relative(dir, f))));
  return [...read(walk(dir), scanHtml), ...read(walk(dir, [".css"]), scanCss)];
}

export function hostOf(url: string): string {
  const m = /^(?:https?:)?\/\/([^/?#:]+)/i.exec(url.trim());
  return m ? m[1]!.toLowerCase() : "";
}

/** The site's own domain and its subdomains, with or without "www.". `site` is a host name. */
export function isOwnHost(host: string, site: string): boolean {
  const own = site.replace(/^www\./, "");
  return !!own && (host === own || host.endsWith("." + own));
}
