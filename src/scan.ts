/** Reads the built site: every tag and stylesheet rule that can load something from somewhere. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { cssUrls } from "./css.js";
import { blankJsComments, codeUrls, isDataOnly, OLD_EVENTS, splitWaiting } from "./js.js";
import { attrMap, blankHtmlComments, decodeEntities, isDataScript, readTag } from "./tags.js";
import { blank, slashes } from "./text.js";
import type { Resource } from "./types.js";

const PAGES = [".html", ".htm"];
export const TAG_RE = /<(script|iframe|img|link|source|embed|object|video|audio|track|input|image|use|frame)(?=[\s/>])/gi;
const PICTURE = /\.(?:png|jpe?g|gif|webp|avif|svg|ico)(?:[?#]|$)/i;
const LINK_RELS = new Set(["stylesheet", "preload", "prefetch", "preconnect", "dns-prefetch", "modulepreload", "manifest", "icon", "apple-touch-icon", "mask-icon"]);
const relsOf = (a: Record<string, string>): string[] => (a["rel"] || "").toLowerCase().trim().split(/\s+/);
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
  if (tag === "input" && (a["type"] || "").trim().toLowerCase() !== "image") return [];
  if (tag === "image" || tag === "use") return [a["href"] || a["xlink:href"]].filter((u): u is string => !!u); // in an SVG
  if (tag === "link") return relsOf(a).some((r) => LINK_RELS.has(r)) && a["href"] ? [a["href"]] : [];
  const srcset = [a["srcset"], a["data-srcset"]].filter(Boolean).flatMap((s) => s!.split(/,\s+|\s+[\d.]+[wx]\s*,?\s*/)).map((u) => u.trim());
  const src = /^\s*(?:about:blank|data:)/i.test(a["src"] || "") ? "" : a["src"]; // a placeholder of a lazy-loading library
  return [...new Set([src || a["data-src"] || a["data-lazy-src"] || a["src"], tag === "object" ? a["data"] : "", ...srcset, a["poster"]].filter((u): u is string => !!u))];
}

/** Describes one tag: does it wait for consent, and for which category? */
export function toResource(file: string, tag: string, url: string, inline: string, attrs: Record<string, string>): Resource {
  const marked = tag === "script" && (attrs["type"] || "").trim().toLowerCase() === "text/plain" && "data-category" in attrs;
  // consent/init.js starts iframes with data-src after consent. On any other tag, data-src belongs to a lazy-loading library.
  const lazy = tag === "iframe" && !attrs["src"] && !!attrs["data-src"] && !LAZY_LIBRARY.test(attrs["class"] || "");
  const categories = new Set(attrs["data-category"] ? [attrs["data-category"]] : []);
  if (lazy && !categories.size) categories.add("embedded-media");
  if (tag === "link" && relsOf(attrs).some((r) => r.endsWith("icon"))) tag = "img";
  return { file, tag, url, inline, attrs, blocked: marked || lazy, categories: [...categories] };
}

/**
 * An inline script: one entry for what runs at once and one for each whenAllowed call, each followed by the
 * addresses it loads. Known services are found in the text, so classify() skips their addresses.
 */
export function scriptResources(file: string, inline: string, attrs: Record<string, string>): Resource[] {
  const { rest, waiting } = splitWaiting(inline);
  const whole = toResource(file, "script", "", rest, attrs);
  whole.inFile = true;
  const parts = [...(rest.trim() ? [whole] : []), ...waiting.map((w) => ({ ...whole, inline: w.text, blocked: true, categories: w.category ? [w.category] : [] }))];
  return parts.flatMap((p) => [p, ...(isDataOnly(p.inline) ? [] : codeUrls(p.inline, true)).map((u): Resource => ({ ...p, tag: PICTURE.test(u.url) ? "img" : "script", url: u.url, inline: "", fromCode: true, blocked: p.blocked || !!u.waits, ...(u.loads ? {} : { mentioned: true }) }))]);
}

/** The addresses in one of the site's own JavaScript files. */
export function scanJs(js: string, file = ""): Resource[] {
  const { rest, waiting } = splitWaiting(js);
  const read = (text: string, blocked: boolean, categories: string[]) => codeUrls(text, false).map((u): Resource =>
    ({ file, tag: PICTURE.test(u.url) ? "img" : u.css ? "css" : "js", url: u.url, inline: "", attrs: {}, blocked: blocked || !!u.waits, categories, inFile: true, ...(u.loads ? {} : { mentioned: true }) }));
  const old = OLD_EVENTS.exec(blankJsComments(js))?.[0];
  const manager: Resource[] = old ? [{ file, tag: "js", url: "", inline: "", attrs: {}, blocked: false, categories: [], oldEvent: old.replace(/["'`]/g, "") }] : [];
  return [...manager, ...read(rest, false, []), ...waiting.flatMap((w) => read(w.text, true, w.category ? [w.category] : []))];
}

/** Where <template> contents are: they load nothing until code copies them into the page. Only a declarative shadow root is shown at once. */
function templates(html: string): [number, number][] {
  const out: [number, number][] = [], open: { at: number; inert: boolean }[] = [];
  for (const m of html.matchAll(/<(\/?)template\b([^>]*)>/gi)) {
    if (!m[1]) { open.push({ at: m.index, inert: !/\bshadowrootmode\b/i.test(m[2]!) }); continue; }
    const t = open.pop();
    if (t?.inert) out.push([t.at, m.index]);
  }
  return out;
}

/** One entry per address a tag loads, and those of inline scripts. */
export function scanHtml(html: string, file = ""): Resource[] {
  const found: Resource[] = [];
  html = blankHtmlComments(html).replace(/(<textarea\b[^>]*>)([\s\S]*?)(?=<\/textarea)/gi, (_, open: string, text: string) => open + blank(text)); // comments and text fields load nothing
  const lower = html.toLowerCase();
  const base = decodeEntities(/<base\s[^>]*?href\s*=\s*["']?((?:https?:)?\/\/[^"'\s>]+)/i.exec(html)?.[1] ?? "").replace(/^\/\//, "https://");
  const fromBase = (url: string) => (base && URL.canParse(url, base) ? new URL(url, base).href : url);
  const inert = templates(html);
  const add = (at: number, items: Resource[]) => found.push(...(inert.some(([from, to]) => at >= from && at < to) ? items.map((r) => ({ ...r, inFile: true })) : items));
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
      if (close >= 0) re.lastIndex = close;
      if ((attrs["type"] || "").trim().toLowerCase() === "importmap") found.push(...scanJs(html.slice(read.end, close < 0 ? undefined : close), file));
      if (data) continue;
    }
    if (inline) {
      const parts = scriptResources(file, inline, attrs);
      add(m.index, parts);
      // Tags inside running code count too (document.write("<iframe ...")), unless the code waits.
      for (const p of parts) if (p.inline && !p.blocked && !isDataOnly(p.inline)) found.push(...scanHtml(p.inline, file).map((r) => ({ ...r, inFile: true })));
      continue;
    }
    // A page written inside the tag: <iframe srcdoc="..."> wins over src.
    if (tag === "iframe" && attrs["srcdoc"]) { add(m.index, scanHtml(decodeEntities(attrs["srcdoc"]), file)); continue; }
    const at = m.index;
    add(at, tagUrls(tag, attrs).map((url, i) => toResource(file, i || tag === "input" || tag === "image" || tag === "use" ? "img" : tag, fromBase(decodeEntities(url)), "", attrs)));
  }
  for (const m of html.matchAll(/<[a-z][^<>]*?\sstyle\s*=\s*(?:"([^"]*url\([^"]*)"|'([^']*url\([^']*)')/gi)) found.push(...scanCss(decodeEntities(m[1] ?? m[2]!), file));
  for (const m of html.matchAll(/<(?:body|table|t[dhr])\s[^<>]*?\bbackground\s*=\s*["']?((?:https?:)?\/\/[^"'\s>]+)/gi)) found.push(toResource(file, "img", decodeEntities(m[1]!), "", {}));
  // Runs without a click. Other event attributes run when the visitor does something.
  for (const m of html.matchAll(/<[a-z][^<>]*?\s(?:onload|onerror|x-init)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi)) found.push(...scriptResources(file, decodeEntities(m[1] ?? m[2]!), {}));
  for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style/gi)) found.push(...scanCss(m[1]!, file));
  return found;
}

/** What a stylesheet loads. Pictures count as images, everything else (imports, fonts) as "css". */
export function scanCss(css: string, file = ""): Resource[] {
  return cssUrls(css).map((u) => toResource(file, u.image ? "img" : "css", u.url, "", {}));
}

export function scanDir(dir: string): Resource[] {
  const read = (files: string[], scan: typeof scanHtml) => files.flatMap((f) => scan(readFileSync(f, "utf8"), slashes(relative(dir, f))));
  return [...read(walk(dir), scanHtml), ...read(walk(dir, [".css"]), scanCss), ...read(walk(dir, [".js", ".mjs", ".cjs"]), scanJs)];
}

/** The owner's "ignore" list: a host (with its subdomains), or the start of an address. */
export function isIgnored(url: string, ignore: string[] = []): boolean {
  const plain = (s: string) => s.trim().replace(/^(?:https?:)?\/\//i, "").toLowerCase();
  const address = plain(url), host = hostOf(url);
  return ignore.map(plain).some((i) => i !== "" && (i.includes("/") ? address.startsWith(i) : !!host && isOwnHost(host, i)));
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
