/** Markup (HTML, components, templates): tags that load a service before consent. */
import { classify, OLD_MANAGERS } from "../classify.js";
import { hostOf, LAZY_LIBRARY, scriptResources, TAG_RE, tagUrls, toResource } from "../scan.js";
import { attrMap, blankHtmlComments, isDataScript, readTag } from "../tags.js";
import { blank, lineCol } from "../text.js";
import type { Category, Config, Result } from "../types.js";
import { findInCss } from "./css.js";
import { COMPONENTS } from "./files.js";
import { BOUND_SRC, HELD, blockIframe, blockScript, withCategory } from "./fix.js";
import { codeOnly, OLD_EVENTS } from "../js.js";
import { globalsOf } from "./js.js";
import { categoryFor, serviceById } from "./services.js";
import type { Block, Finding } from "./types.js";

/** Hugo shortcodes that render an iframe or script of a known service. */
const SHORTCODES: Record<string, string> = { youtube: "youtube", vimeo: "vimeo", tweet: "x-embed", x: "x-embed", instagram: "instagram-embed" };

const IUBENDA = "iubenda (consent manager)";

/** Page behaviour next to the tracker (menus, storage, content): waiting for consent would stop it too. */
const OTHER_WORK = /\.classList\b|\.querySelector(?:All)?\s*\(|\.innerHTML\b|\.textContent\b|\.style\s*[.[]|\blocalStorage\b/;

/** One tag that can load something, with what is needed to report and change it. */
interface Tag {
  file: string;
  ext: string;
  /** Name as written ("Script") and in lower case. */
  written: string;
  name: string;
  /** The opening tag as written, and its offsets in the file. */
  open: string;
  start: number;
  end: number;
  attrs: Record<string, string>;
  inline: string;
  url: string;
  /** <Script> (Next.js), <Iframe>: a component, not the HTML tag. */
  component: boolean;
  noscript: boolean;
  /** Written inside a string of program code. */
  quoted: boolean;
}

/** The URL a tag loads, including the attributes other consent managers use to hold it back. */
function tagUrl(tag: string, a: Record<string, string>): string {
  const held = HELD.map((k) => a[k]).find(Boolean);
  const bound = BOUND_SRC.map((k) => a[k]).find(Boolean); // :src="`https://www.youtube.com/embed/${id}`"
  return held || tagUrls(tag, a)[0] || /["'`]((?:https?:)?\/\/[^"'`]+)/.exec(bound ?? "")?.[1] || "";
}

/** Code blocks of single-file components: Vue/Svelte <script> without src, Astro <script> without is:inline. */
function isComponentCode(ext: string, attrs: Record<string, string>): boolean {
  if (attrs["src"]) return false;
  if (ext === ".vue" || ext === ".svelte") return true;
  if (ext === ".astro") return !("is:inline" in attrs) && Object.keys(attrs).every((k) => k === "lang" || k === "define:vars" || k === "hoist");
  return false;
}

/**
 * The tag is written inside a string of program code (PHP echo, a JS string): new attributes with quotes
 * could end that string, so --fix leaves it alone.
 */
function inCodeString(ext: string, s: string, i: number, open: string): boolean {
  if (/\\["']/.test(open)) return true;
  const php = Math.max(s.lastIndexOf("<?", i), s.lastIndexOf("<%", i));
  if (php >= 0 && Math.max(s.lastIndexOf("?>", i), s.lastIndexOf("%>", i)) < php) return true;
  if (ext !== ".jsx" && ext !== ".tsx" && ext !== ".astro" && ext !== ".mdx") return false;
  const line = s.slice(s.lastIndexOf("\n", i - 1) + 1, i).replace(/\\./g, "");
  return (line.split('"').length - 1) % 2 === 1 || (line.split("'").length - 1) % 2 === 1;
}

/** The functions a tracker snippet creates (fbq, gtag, ...), known from the "name(" fingerprints. */
function trackerCalls(ids: string[]): string[] {
  return ids.flatMap((id) => [...(serviceById(id)?.calls ?? []), ...(serviceById(id)?.fingerprints ?? []).map((f) => /^([A-Za-z_$][\w$]*)\($/.exec(f)?.[1] ?? "")]).filter(Boolean);
}

/** Markdown: lines with four spaces after an empty line are a code sample, except in a list. */
function blankIndentedCode(s: string): string {
  let empty = true, code = false, list = false;
  return s.split("\n").map((line) => {
    if (!line.trim()) { empty = true; return line; }
    const indented = /^(?: {4}|\t)/.test(line);
    if (!indented) list = /^ {0,3}(?:[-*+]|\d+[.)])\s/.test(line) || (list && /^ /.test(line));
    code = indented && !list && (code || empty);
    empty = false;
    return code ? blank(line) : line;
  }).join("\n");
}

/** Blanks out what is not markup (comments, Markdown code samples, frontmatter), keeping every offset. */
function markupOnly(ext: string, text: string): { s: string; frontmatter: string } {
  let s = blankHtmlComments(text);
  if (ext === ".jsx" || ext === ".tsx" || ext === ".mdx" || ext === ".astro") s = s.replace(/\{\/\*[\s\S]*?\*\/\}/g, blank);
  if (ext === ".md" || ext === ".mdx") s = s.replace(/^( {0,3})(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n {0,3}\2[^\n]*|$)/gm, blank).replace(/`[^`\n]+`/g, blank);
  if (ext === ".md") s = blankIndentedCode(s);
  const frontmatter = ext === ".astro" || ext === ".md" || ext === ".mdx" ? /^---\r?\n[\s\S]*?\r?\n---/.exec(s)?.[0] ?? "" : "";
  return { s: blank(frontmatter) + s.slice(frontmatter.length), frontmatter };
}

/** Every place in the markup of a file, and the code blocks found in it (for the code check). */
export function findInMarkup(file: string, ext: string, text: string, cfg: Config): { findings: Finding[]; blocks: Block[] } {
  const { s, frontmatter } = markupOnly(ext, text);
  const { tags, blocks, ranges } = readTags(file, ext, s, text);
  if (ext === ".astro" && frontmatter) blocks.unshift({ start: 0, text: frontmatter });
  if (ext === ".jsx" || ext === ".tsx") {
    let js = s;
    for (const [a, b] of ranges) js = js.slice(0, a) + blank(js.slice(a, b)) + js.slice(b);
    blocks.push({ start: 0, text: js });
  }
  const styles = [...s.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style/gi)].flatMap((m) => findInCss(file, text, { start: m.index + m[0].indexOf(">") + 1, text: m[1]! }, cfg));
  return { findings: [...tags.flatMap((t) => checkTag(t, text, cfg)), ...styles, ...policyLinks(file, s), ...settingsLinks(file, s), ...shortcodes(file, ext, s, cfg)], blocks };
}

function readTags(file: string, ext: string, s: string, text: string): { tags: Tag[]; blocks: Block[]; ranges: [number, number][] } {
  const tags: Tag[] = [], blocks: Block[] = [], ranges: [number, number][] = [];
  const lower = s.toLowerCase();
  const re = new RegExp(TAG_RE.source, "gi");
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const written = m[1]!, name = written.toLowerCase(), start = m.index;
    const read = readTag(s, start);
    if (!read) continue; // never closed: browsers drop it too
    const end = read.end;
    re.lastIndex = end;
    const attrs = attrMap(read.attrs);
    let inline = "";
    let closeAt = -1;
    if (name === "script") {
      const selfClosing = COMPONENTS.has(ext) && s[end - 2] === "/";
      closeAt = selfClosing ? -1 : lower.indexOf("</script", end);
      if (!attrs["src"] && closeAt > 0) inline = s.slice(end, closeAt);
      // Code given as an attribute: dangerouslySetInnerHTML (React), set:html (Astro)
      if (!attrs["src"] && !inline.trim()) inline = attrs["dangerouslysetinnerhtml"] ?? attrs["set:html"] ?? inline;
      const data = isDataScript(attrs["type"]);
      if (data || isComponentCode(ext, attrs)) {
        if (!data) blocks.push({ start: end, text: inline });
        re.lastIndex = Math.max(end, closeAt);
        continue;
      }
      if (inline && closeAt > 0) re.lastIndex = closeAt;
    }
    const url = tagUrl(name, attrs);
    if (!url && !inline) continue;
    ranges.push([start, closeAt > 0 ? closeAt : end]);
    const open = text.slice(start, end);
    tags.push({
      file, ext, written, name, open, start, end, attrs, inline, url,
      component: COMPONENTS.has(ext) && /^[A-Z]/.test(written),
      noscript: s.lastIndexOf("<noscript", start) > s.lastIndexOf("</noscript", start),
      quoted: inCodeString(ext, s, start, open),
    });
  }
  return { tags, blocks, ranges };
}

type Draft = Pick<Finding, "kind" | "service" | "message"> & Partial<Finding>;

function checkTag(t: Tag, text: string, cfg: Config): Finding[] {
  const r = classify(t.inline ? scriptResources(t.file, t.inline, t.attrs) : [toResource(t.file, t.name, t.url, "", t.attrs)], { ...cfg, blocking: "manual" });
  const old = oldTagging(t.attrs);
  const from = old ? ` (tagged for ${old.manager})` : "";
  const drafts = [
    ...oldManagers(t, r),
    ...(t.name === "script" && !t.component ? scriptFindings(t, r, from) : r.unblocked.map((u) => otherTag(t, u.service.name, categoryOf(r, u.service.id), from))),
    ...r.hints.map((h): Draft => ({ kind: "font", service: h.service, message: `Early connection to ${h.host} (${h.service}) shows the visitor's address before consent. Remove this <link rel="${t.attrs["rel"]}">: what loads after consent connects by itself.` })),
    ...unknownHosts(t, r),
  ];
  if (old && !drafts.some((d) => d.kind === "script" || d.kind === "iframe") && !t.component && !("data-category" in t.attrs)) drafts.push(...leftBehind(t, r, old));
  if (!drafts.length) return [];
  const at = { file: t.file, ...lineCol(text, t.start), start: t.start, end: t.end };
  return drafts.map((d) => ({ ...at, fixable: false, ...d }));
}

/** The categories of other consent managers. */
const COOKIEBOT: Record<string, Category> = { necessary: "necessary", preferences: "preferences", statistics: "analytics", marketing: "marketing" };
const IUBENDA_PURPOSES: Record<string, Category> = { "1": "necessary", "2": "preferences", "3": "embedded-media", "4": "analytics", "5": "marketing" };
/** A tag with several purposes waits for the one that most visitors refuse. */
const STRICTEST: Category[] = ["marketing", "analytics", "embedded-media", "preferences", "necessary"];

interface OldTagging { manager: string; category?: Category }

function oldTagging(attrs: Record<string, string>): OldTagging | undefined {
  const pick = (value: string | undefined, map: Record<string, Category>) => {
    const named = (value ?? "").toLowerCase().split(/[\s,]+/).map((v) => map[v]);
    return STRICTEST.find((c) => named.includes(c));
  };
  const of = (manager: string, category: Category | undefined): OldTagging => ({ manager, ...(category ? { category } : {}) });
  if (/(?:^|\s)_iub_cs_activate(?:-inline)?(?:\s|$)/.test(attrs["class"] ?? "") || "data-iub-purposes" in attrs) return of("iubenda", pick(attrs["data-iub-purposes"], IUBENDA_PURPOSES));
  if ("data-cookieconsent" in attrs || "data-cookieblock-src" in attrs) return of("Cookiebot", pick(attrs["data-cookieconsent"], COOKIEBOT));
  return undefined;
}

/** A tag that only the old manager would start: without it, it never runs. For example `gtag("config", ...)`, or a script of your own. */
function leftBehind(t: Tag, r: Result, old: OldTagging): Draft[] {
  const script = t.name === "script" && (t.attrs["type"] ?? "").trim().toLowerCase() === "text/plain";
  const iframe = t.name === "iframe" && HELD.some((k) => t.attrs[k]);
  if (!script && !iframe) return [];
  const categories = new Set(r.services.map((s) => s.category));
  const category = categories.size === 1 ? [...categories][0] : old.category;
  const service = r.services.map((s) => s.service.name).join(", ") || (hostOf(t.url) || "Your own code");
  const starts = `${script ? "script" : "iframe"} is started by ${old.manager}, so it never runs without it.`;
  const base = { kind: t.name as "script" | "iframe", service };
  if (!category) return [{ ...base, message: `${service}: this ${starts} Add data-category="..." with the category it belongs to.` }];
  if (t.quoted) return [{ ...base, category, message: `${service}: this ${starts} Not changed by --fix: the tag is written inside program code. Add data-category="${category}" there by hand.` }];
  const open = script ? blockScript(t.open, category, t.ext === ".astro") : withCategory(blockIframe(t.open), category);
  return [{ ...base, category, before: t.open, after: open, fixable: true, message: `${service}: this ${starts} It should wait for "${category}".` }];
}

const categoryOf = (r: Result, id: string): Category => r.services.find((d) => d.service.id === id)!.category;

function oldManagers(t: Tag, r: Result): Draft[] {
  const out: Draft[] = [];
  if (t.name === "script" && /\b_iub\s*(?:=|\.\s*csConfiguration)/.test(t.inline))
    out.push({ kind: "old-manager", service: IUBENDA, message: "iubenda settings: remove this script together with the iubenda loader." });
  for (const { service } of r.services) if (OLD_MANAGERS.has(service.id))
    out.push({ kind: "old-manager", service: service.name, message: `${service.name} loader: remove it once the consent-scan banner is in place (the two banners would both show). Its tagging elsewhere is converted by --fix.` });
  return out;
}

/** Plain <script> tags. One script can hold several services, but it can wait for only one category. */
function scriptFindings(t: Tag, r: Result, from: string): Draft[] {
  const out: Draft[] = [];
  const mixed = new Set(r.services.map((d) => d.category)).size > 1;
  const split = `One script loads services of different categories (${r.services.map((d) => `${d.service.name}: ${d.category}`).join(", ")}). Split it into one script per category, then run --fix again.`;
  const block = (cat: Category) => blockScript(t.open, cat, t.ext === ".astro");
  if (r.unblocked.length) {
    const services = new Map(r.unblocked.map((u) => [u.service.id, u.service.name]));
    const cat = categoryOf(r, r.unblocked[0]!.service.id);
    const draft: Draft = { kind: "script", service: [...services.values()].join(", "), before: t.open, message: `${[...services.values()].join(" and ")} script runs before consent${from}. ` };
    if (mixed) draft.message += split;
    else {
      draft.category = cat;
      draft.message += `It should wait for "${cat}".`;
      if (t.quoted) draft.message += ` Not changed by --fix: the tag is written inside program code. Add type="text/plain" data-category="${cat}" there by hand.`;
      else if (OLD_EVENTS.test(t.inline)) draft.message += " Not changed by --fix: it starts on an event of the old consent manager, which never comes without it. Take the tracker out of that event listener, then run --fix again.";
      else if (OTHER_WORK.test(codeOnly(t.inline))) draft.message += " Not changed by --fix: it also does other work on the page (content, styles or storage), which would stop until consent. Move the tracker into its own script, then run --fix again.";
      else {
        draft.fixable = true;
        draft.after = block(cat);
        draft.defines = t.inline ? [...new Set([...globalsOf(t.inline), ...trackerCalls([...services.keys()])])] : /[?&]callback=/.test(t.url) ? [] : [...services.keys()].flatMap((id) => serviceById(id)?.globals ?? []); // with a callback, the file starts the code that uses it
        draft.library = !t.inline;
      }
    }
    out.push(draft);
  }
  for (const mm of r.mismatched) {
    const after = block(mm.category);
    const fixable = !mixed && !t.quoted && "data-category" in t.attrs && after !== t.open;
    out.push({ kind: "category", service: mm.service.name, category: mm.category, before: t.open, ...(fixable ? { after } : {}), fixable,
      message: `${mm.service.name} waits for "${mm.item.categories.join(", ")}" but belongs to "${mm.category}" in the policy. ${mixed ? split : `Use data-category="${mm.category}" (or change it under "services" in consent.config.json).`}` });
  }
  return out;
}

/** Everything that is not a plain <script>: components, iframes, pixels, stylesheets, media. */
function otherTag(t: Tag, service: string, category: Category, from: string): Draft {
  const base = { service, category };
  if (t.component) return { ...base, kind: t.name === "script" ? "script" : "iframe",
    message: `${service} is loaded by the <${t.written}> component before consent${from}. Render it only after consent (e.g. from state set in consentScan.whenAllowed("${category}", ...)), or use a plain <script type="text/plain" data-category="${category}"> in the document head.` };
  if (t.name === "iframe" && t.noscript) return { ...base, kind: "pixel",
    message: `${service} iframe inside <noscript> loads without JavaScript, so it can never wait for consent. Remove it.` };
  if (t.name === "iframe" && !t.attrs["src"] && t.attrs["data-src"] && LAZY_LIBRARY.test(t.attrs["class"] || "")) return { ...base, kind: "iframe",
    message: `${service} iframe has data-src, but also the class of a lazy-loading library, which loads it without consent. Remove that class: the banner loads the iframe after "${category}" is accepted.` };
  if (t.name === "iframe") {
    const after = blockIframe(t.open);
    if (after !== t.open && category === "embedded-media") return { ...base, kind: "iframe", before: t.open, after, fixable: true, // no new quotes, so also safe inside a string
      message: `${service}${/embed$/i.test(service) ? "" : " embed"} loads before consent${from}. Use data-src instead of src: it loads after "embedded-media" is accepted.` };
    return { ...base, kind: "iframe", before: t.open,
      message: `${service} iframe loads before consent${from}. Use data-src instead of src${category !== "embedded-media" ? ` and add data-category="${category}"` : ""}.` };
  }
  if (t.name === "img") return { ...base, kind: "pixel",
    message: `${service} pixel image (usually inside <noscript>) tracks visitors without JavaScript, so it can never wait for consent. Remove it; the script version records the same visit after consent.` };
  if (t.name === "link") return { ...base, kind: "font",
    message: `${service} stylesheet/preconnect sends the visitor IP address before consent. Self-host the files (for Google Fonts: Fontsource, or download them) or mark ${service} as necessary in consent.config.json if you accept that.` };
  return { ...base, kind: "media",
    message: `${service} ${t.name} loads before consent. Load it from your own site, or add it from a script that waits with consentScan.whenAllowed("${category}", ...).` };
}

function unknownHosts(t: Tag, r: Result): Draft[] {
  return r.unclassified
    .filter((u) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(u.host)) // not a URL built in code
    .map((u) => ({ kind: "unknown-host", service: u.host,
      message: `${t.name} from ${u.host}, which consent-scan does not know. If it sets cookies or tracks, classify it under "hosts" in consent.config.json and block it like the others; if not, add it to "ignore".` }));
}

function policyLinks(file: string, s: string): Finding[] {
  return [...s.matchAll(/<a\b[^>]*\bhref\s*=\s*["'][^"']*\biubenda\.com\/(?:privacy-policy|terms-and-conditions)[^>]*>/gi)].map((m) => ({
    file, ...lineCol(s, m.index), kind: "old-manager", service: IUBENDA, fixable: false,
    message: "Link to a policy hosted by iubenda: it needs a replacement on your own site before you leave iubenda. consent-scan generates the cookie part (consent/policy.<lang>.html), not the full privacy policy." }));
}

/** Links and buttons that open the settings of the old manager. */
function settingsLinks(file: string, s: string): Finding[] {
  return [...s.matchAll(/<(?:a|button)\b[^>]*?(?:\bCookiebot\s*\.\s*(?:renew|show)\b|\biubenda-cs-preferences-link\b|\biubenda-cs-uspr-link\b|\bot-sdk-show-settings\b)[^>]*>/gi)].map((m) => ({
    file, ...lineCol(s, m.index), kind: "old-manager", service: /cookiebot/i.test(m[0]) ? "Cookiebot (consent manager)" : /iubenda/i.test(m[0]) ? IUBENDA : "OneTrust (consent manager)", fixable: false,
    message: 'This opens the settings of the old consent manager. Use <button type="button" data-cc="show-preferencesModal"> instead.' }));
}

/** Hugo shortcodes ({{< youtube ID >}}) render an iframe that loads at once. */
function shortcodes(file: string, ext: string, s: string, cfg: Config): Finding[] {
  if (ext !== ".md" && ext !== ".html") return [];
  return [...s.matchAll(/\{\{[<%]\s*(youtube|vimeo|tweet|x|instagram)\b[^}]*[>%]\}\}/g)].flatMap((m) => {
    const id = SHORTCODES[m[1]!]!;
    const svc = serviceById(id);
    const category = categoryFor(id, cfg);
    if (!svc || !category || category === "necessary") return [];
    return [{ file, ...lineCol(s, m.index), kind: "shortcode" as const, service: svc.name, category, fixable: false,
      message: `Hugo "${m[1]}" shortcode renders a ${svc.name} embed that loads before consent. Override it with your own layouts/shortcodes/${m[1]}.html that writes the iframe with data-src instead of src.` }];
  });
}
