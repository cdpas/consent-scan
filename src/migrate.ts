/**
 * `consent-scan migrate`: find the places in the *source* code (not the build) that load a third-party
 * service before consent, say how to change each one, and change the simple ones with --fix.
 *
 * Markup (HTML, Astro, Vue, Svelte, JSX, Markdown, templates): <script>, <iframe> and the rest, the same tags
 * the build scan reads. Code (JS/TS, and the code blocks of Vue/Svelte/Astro files): tracker URLs and
 * analytics packages that start a service from JavaScript. Also tags marked for iubenda or Cookiebot.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { extname, join, relative, resolve, sep } from "node:path";
import { SERVICES, classify } from "./classify.js";
import { hostOf } from "./scan.js";
import { TagEdit, attrMap, blankHtmlComments, isDataScript, readTag } from "./tags.js";
import type { Category, Config, Resource } from "./types.js";

export type FindingKind =
  | "script" | "iframe" | "pixel" | "font" | "media" | "category" | "unknown-host"
  | "code" | "head-config" | "package" | "shortcode" | "old-manager";

export interface Finding {
  file: string;
  line: number;
  col: number;
  kind: FindingKind;
  /** Service name, or the host when it is not a known service. */
  service: string;
  category?: Category;
  /** What is wrong and what to do, in one or two sentences. */
  message: string;
  /** The tag as it is now and as it should be (markup only). */
  before?: string;
  after?: string;
  /** --fix can make this change by itself. */
  fixable: boolean;
  /** Package findings: this file starts the package (initialize, init, app.use). Internal. */
  starts?: boolean;
  /** Inline scripts: the globals this script creates, for the shared-code check. Internal. */
  defines?: string[];
  /** Where the change goes (offsets in the file). Internal: used by --fix. */
  start?: number;
  end?: number;
}

const MARKUP = new Set([".html", ".htm", ".astro", ".vue", ".svelte", ".jsx", ".tsx", ".md", ".mdx", ".njk", ".liquid", ".hbs", ".handlebars", ".php", ".erb", ".twig", ".ejs", ".cshtml"]);
const CODE = new Set([".js", ".mjs", ".cjs", ".ts", ".mts", ".cts", ".jsx", ".tsx"]);
/** Files where a tag can be a component (<Script>) or close itself (<script ... />). */
const COMPONENTS = new Set([".jsx", ".tsx", ".astro", ".vue", ".svelte", ".mdx"]);
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "out", "_site", "coverage", "vendor", "bower_components"]);
const TAG_RE = /<(script|iframe|img|link|source|embed|object|video|audio)(?=[\s/>])/gi;

/**
 * Packages that start a service from JavaScript. The build scan cannot see them (they are bundled),
 * so each one has to wait for consent in code and be listed with "include": true.
 */
export const PACKAGES: Record<string, string> = {
  "react-ga4": "ga4", "react-ga": "ga4", "vue-gtag": "ga4", "vue-gtag-next": "ga4", "nuxt-gtag": "ga4",
  "@nuxtjs/google-analytics": "ga4", "@nuxtjs/google-gtag": "ga4", "ga-gtag": "ga4",
  "react-gtm-module": "gtm", "@gtm-support/vue-gtm": "gtm", "@gtm-support/vue2-gtm": "gtm", "@nuxtjs/gtm": "gtm",
  "@next/third-parties/google": "gtm",
  "react-facebook-pixel": "meta-pixel", "@bettercart/react-facebook-pixel": "meta-pixel", "vue-facebook-pixel": "meta-pixel",
  "react-hotjar": "hotjar", "@hotjar/browser": "hotjar", "vue-hotjar": "hotjar",
  "@microsoft/clarity": "clarity", "react-microsoft-clarity": "clarity",
  "posthog-js": "posthog", "mixpanel-browser": "mixpanel", "@amplitude/analytics-browser": "amplitude", "amplitude-js": "amplitude",
  "@segment/analytics-next": "segment", "analytics.js-segment": "segment", "@fullstory/browser": "fullstory",
  "react-yandex-metrika": "yandex-metrica", "vue-yandex-metrika": "yandex-metrica",
  "@intercom/messenger-js-sdk": "intercom", "react-use-intercom": "intercom", "crisp-sdk-web": "crisp",
  "react-youtube": "youtube", "vue-youtube": "youtube", "youtube-player": "youtube", "@vimeo/player": "vimeo",
  "@react-google-maps/api": "google-maps", "@googlemaps/js-api-loader": "google-maps", "vue3-google-map": "google-maps", "@fawmi/vue-google-maps": "google-maps",
  "react-tiktok-pixel": "tiktok-pixel", "@calcom/embed-react": "calendly", "react-calendly": "calendly", "disqus-react": "disqus", "vue-disqus": "disqus",
};

/** Hugo shortcodes that render an iframe or script of a known service. */
const SHORTCODES: Record<string, string> = { youtube: "youtube", vimeo: "vimeo", tweet: "x-embed", x: "x-embed", instagram: "instagram-embed", gist: "" };

/** Old consent managers (their own tagging is converted, their script removed). */
const OLD_MANAGERS = new Set(["iubenda", "cookiebot", "onetrust", "usercentrics", "cookieyes"]);

export interface MigrateOptions {
  /** Folders or files to read, relative to cwd. Default: the project (cwd). */
  paths?: string[];
  /** The build folder, which is skipped (it is checked by "check"). */
  buildDir?: string;
}

export function sourceFiles(cwd: string, cfg: Config, opts: MigrateOptions = {}): string[] {
  const skip = new Set([resolve(cwd, cfg.outDir), ...(opts.buildDir ? [resolve(opts.buildDir)] : []), ...(cfg.buildDir ? [resolve(cwd, cfg.buildDir)] : [])]);
  const out: string[] = [];
  const root = realpathSync(cwd);
  const seen = new Set<string>();
  const visit = (p: string, top: boolean) => {
    const name = p.split(sep).pop() ?? "";
    let st, real;
    try { st = statSync(p); real = realpathSync(p); } catch { return; } // broken link, no permission
    // A link can lead back to a parent folder or out of the project: read each place once, and only inside it.
    if (seen.has(real) || (!top && real !== root && !real.startsWith(root + sep))) return;
    seen.add(real);
    if (st.isDirectory()) {
      if (!top && (name.startsWith(".") || SKIP_DIRS.has(name) || skip.has(p))) return;
      let names: string[] = [];
      try { names = readdirSync(p).sort(); } catch { return; }
      for (const n of names) visit(join(p, n), false);
      return;
    }
    const ext = extname(name).toLowerCase();
    if (!(MARKUP.has(ext) || CODE.has(ext)) || /\.min\.js$|\.d\.ts$|\.config\.(?:test|spec)\./.test(name) || st.size > 2_000_000) return;
    if (/\.(test|spec|e2e|cy)\.[cm]?[jt]sx?$/.test(name) || /^(readme|changelog|contributing|license|code_of_conduct|security)\b/i.test(name)) return;
    out.push(p);
  };
  for (const p of opts.paths?.length ? opts.paths : ["."]) visit(resolve(cwd, p), true);
  return [...new Set(out)];
}

function lineCol(text: string, i: number): { line: number; col: number } {
  let line = 1, last = -1;
  for (let k = text.indexOf("\n"); k >= 0 && k < i; k = text.indexOf("\n", k + 1)) { line++; last = k; }
  return { line, col: i - last };
}

function blankJsComments(s: string): string {
  return s
    .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (c, pre: string) => pre + " ".repeat(c.length - pre.length));
}

/** The URL a tag loads, including the attributes other consent managers use to hold it back. */
const HELD = ["suppressedsrc", "data-suppressedsrc", "data-cookieblock-src", "data-iub-src"];
function tagUrl(tag: string, a: Record<string, string>): string {
  const held = HELD.map((k) => a[k]).find(Boolean);
  return held || a["src"] || a["data-src"] || (tag === "link" ? a["href"] ?? "" : "");
}
/** iubenda/Cookiebot keep the real URL in their own attribute (and a placeholder in src): move it to data-src. */
function moveHeldUrl(t: TagEdit): boolean {
  const held = HELD.find((k) => t.get(k)?.value);
  if (!held) return false;
  t.remove("src");
  t.rename(held, "data-src");
  return true;
}

/** Code blocks of single-file components: Vue/Svelte <script> without src, Astro <script> without is:inline, Astro frontmatter. */
function isComponentCode(ext: string, attrs: Record<string, string>): boolean {
  if (attrs["src"]) return false;
  if (ext === ".vue" || ext === ".svelte") return true;
  if (ext === ".astro") return !("is:inline" in attrs) && Object.keys(attrs).every((k) => k === "lang" || k === "define:vars" || k === "hoist");
  return false;
}

interface Block { start: number; text: string }

function serviceById(id: string) { return SERVICES.find((s) => s.id === id); }

function categoryFor(id: string, cfg: Config): Category | undefined {
  const s = serviceById(id);
  if (!s || cfg.services?.[id]?.enabled === false) return undefined;
  return cfg.services?.[id]?.category || s.category;
}

/** The file already starts this category from code only after consent. */
function waitsInCode(code: string, cat: string): boolean {
  const q = `["'\`]${cat}["'\`]`;
  return new RegExp(`whenAllowed\\s*\\(\\s*${q}|acceptedCategory\\s*\\(\\s*${q}|acceptedService\\s*\\(`).test(code);
}

/** Change the opening tag of a script so it waits for `cat`. */
export function blockScript(open: string, cat: string, astro: boolean): string {
  const t = new TagEdit(open);
  moveHeldUrl(t);
  const marked = t.has("data-category");
  if (marked) t.set("data-category", cat);
  const type = (t.get("type")?.value ?? "").trim();
  if (type.toLowerCase() === "text/plain") {
    if (!marked) t.add(`data-category="${cat}"`);
    return t.text;
  }
  // The original type moves to data-type (vanilla-cookieconsent restores it), "text/javascript" is the default.
  const keep = type.toLowerCase() === "module" || /[{<]/.test(type);
  if (keep) t.rename("type", "data-type"); else t.remove("type");
  t.add(`${astro && !t.has("is:inline") ? "is:inline " : ""}type="text/plain"${marked ? "" : ` data-category="${cat}"`}`);
  return t.text;
}

/** Change the opening tag of an iframe so it loads only after consent (src, or another manager's attribute, becomes data-src). */
export function blockIframe(open: string): string {
  const t = new TagEdit(open);
  if (!moveHeldUrl(t)) t.rename("src", "data-src");
  return t.text;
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

/** Same length, without comments and quoted strings, so names in text do not count as code. */
function codeOnly(js: string): string {
  return blankJsComments(js).replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, (c) => c[0] + " ".repeat(Math.max(0, c.length - 2)) + c[0]);
}

/** Globals an inline script creates: window.x = ..., and top-level var/let/const/function/class. */
export function globalsOf(inline: string): string[] {
  const code = codeOnly(inline);
  const names = new Set([...code.matchAll(/\b(?:window|globalThis|self)\s*\.\s*([A-Za-z_$][\w$]*)\s*=(?!=)/g)].map((m) => m[1]!));
  const depth = new Int32Array(code.length + 1);
  for (let i = 0, d = 0; i < code.length; i++) {
    if ("{([".includes(code[i]!)) d++;
    else if ("})]".includes(code[i]!)) d--;
    depth[i + 1] = d;
  }
  for (const m of code.matchAll(/(?<![\w$.])(?:var|let|const|class|(?:async\s+)?function\s*\*?)\s+([A-Za-z_$][\w$]*)/g)) if (depth[m.index!] === 0) names.add(m[1]!);
  return [...names];
}

/** The functions a tracker snippet creates (fbq, gtag, ...), known from the "name(" fingerprints. */
function trackerCalls(ids: string[]): string[] {
  return ids.flatMap((id) => serviceById(id)?.fingerprints ?? []).map((f) => /^([A-Za-z_$][\w$]*)\($/.exec(f)?.[1] ?? "").filter(Boolean);
}

/** Page behaviour next to the tracker (menus, storage, content): waiting for consent would stop it too. */
const OTHER_WORK = /\.classList\b|\.querySelector(?:All)?\s*\(|\.innerHTML\b|\.textContent\b|\.style\s*[.[]|\blocalStorage\b/;

interface Region { file: string; start: number; code: string; /** Categories the code waits for. */ waits: string[]; /** Part of a complete HTML page, so other complete pages never share its globals. */ page?: boolean }

const isPage = (file: string, text: string) => /\.html?$/i.test(file) && /<html\b/i.test(text);

/** The parts of a file that run in the browser and could use a global of an inline script. */
function browserCode(file: string, text: string): Region[] {
  const ext = extname(file).toLowerCase();
  if (CODE.has(ext)) return [{ file, start: 0, code: codeOnly(text), waits: [] }];
  const s = blankHtmlComments(text);
  const page = isPage(file, text);
  const out: Region[] = [];
  const lower = s.toLowerCase();
  for (let i = lower.indexOf("<script"); i >= 0;) {
    const t = readTag(s, i);
    const close = t ? lower.indexOf("</script", t.end) : -1;
    if (t && close >= 0 && s[t.end - 2] !== "/") {
      const a = attrMap(t.attrs);
      if (!isDataScript(a["type"])) out.push({ file, start: t.end, code: codeOnly(s.slice(t.end, close)), waits: a["data-category"] ? [a["data-category"]] : [], page });
      i = lower.indexOf("<script", close);
    } else i = lower.indexOf("<script", t?.end ?? i + 7);
  }
  for (const m of s.matchAll(/\son[a-z]+\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const v = m[1] ?? m[2] ?? "";
    out.push({ file, start: m.index! + m[0].length - v.length - 1, code: codeOnly(v), waits: [], page });
  }
  return out;
}

/** Offset of the first use of a global that would fail when the global does not exist, or -1. */
function unguardedUse(code: string, name: string): number {
  if (!code.includes(name)) return -1;
  const n = name.replace(/\$/g, "\\$&");
  const declared = new RegExp(`(?<![\\w$.])(?:var|let|const|class|function|import)\\b[^;=()]*(?<![\\w$])${n}(?![\\w$])`).test(code)
    || new RegExp(`(?<![\\w$.])${n}\\s*=>|,\\s*${n}\\s*=(?!=)|\\([^()]*(?<![\\w$.])${n}(?![\\w$])[^()]*\\)\\s*(?:=>|\\{)`).test(code.replace(/\b(?:if|while|for|switch)\s*\(/g, "[")); // a parameter
  const guard = new RegExp(`typeof\\s+(?:window\\s*\\.\\s*)?${n}(?![\\w$])|(?:!|\\(|&&|\\|\\|)\\s*window\\s*\\.\\s*${n}\\s*(?:\\)|&&|\\|\\||\\?)|window\\s*\\.\\s*${n}\\s*&&|["'\`]\\s*in\\s+window`);
  for (const m of code.matchAll(new RegExp(`(\\b(?:window|globalThis|self)\\s*\\.\\s*)?(?<![\\w$])${n}(?![\\w$])`, "g"))) {
    const before = code.slice(Math.max(0, m.index! - 300), m.index!);
    if (!m[1] && (declared || name.length < 3 || /\.\s*$/.test(before))) continue; // a local name or a property
    const after = code.slice(m.index! + m[0].length, m.index! + m[0].length + 40);
    if (/^\s*(?:=(?!=)|:(?!:))/.test(after)) continue; // set here, or an object key
    if (m[1] && /^\s*(?:\?\.|&&|\|\||\?\?)/.test(after)) continue; // checked (without "window." the check itself would fail)
    if (/typeof\s+$/.test(before) || (m[1] && /(?:!|if\s*\()\s*$/.test(before))) continue;
    if (guard.test(before + m[0] + after.slice(0, 5))) continue;
    return m.index!;
  }
  return -1;
}

/**
 * A script that waits for consent takes everything it creates with it. When other code needs one of its globals
 * without that consent, --fix must not touch it: report where it is used instead.
 */
function keepSharedScripts(findings: Finding[], texts: Map<string, string>): void {
  const candidates = findings.filter((f) => f.fixable && f.defines?.length);
  if (!candidates.length) return;
  const regions = [...texts].flatMap(([file, text]) => browserCode(file, text));
  const scripts = new Map(findings.filter((x) => x.kind === "script" && x.end !== undefined).map((x) => [`${x.file}:${x.end}`, x]));
  const pages = new Set([...texts].filter(([file, text]) => isPage(file, text)).map(([file]) => file));
  // Repeat until nothing changes: a script that --fix leaves alone may itself use a global of an earlier one.
  for (let changed = true; changed;) {
    changed = false;
    for (const f of candidates) if (f.fixable) for (const r of regions) {
      if (r.file === f.file ? r.start === f.end : r.page && pages.has(f.file)) continue; // the script itself, or another page
      // Code that waits for the same category (now, or after this --fix) runs only when the global exists.
      const other = scripts.get(`${r.file}:${r.start}`);
      if (r.waits.includes(f.category!) || (other?.fixable && other.category === f.category)) continue;
      const hit = f.defines!.map((name) => ({ name, i: unguardedUse(r.code, name) })).find((h) => h.i >= 0);
      if (!hit) continue;
      const { line } = lineCol(texts.get(r.file)!, r.start + hit.i);
      f.fixable = false;
      delete f.after;
      f.message += ` Not changed by --fix: ${r.file}:${line} uses "${hit.name}" from this script and would fail without that consent. Move shared code into its own script that always runs, or check there that it exists (if (window.${hit.name}) ...), then run --fix again.`;
      changed = true;
      break;
    }
  }
}

export function findInFile(file: string, text: string, cfg: Config): Finding[] {
  const ext = extname(file).toLowerCase();
  const findings: Finding[] = [];
  const at = (i: number) => lineCol(text, i);
  const markup = MARKUP.has(ext);
  const codeBlocks: Block[] = [];
  const mcfg: Partial<Config> = { ...cfg, blocking: "manual" };
  const siteHost = hostOf(cfg.siteUrl || "");

  if (markup) {
    let s = blankHtmlComments(text);
    // JSX comments and Astro/MDX frontmatter
    if (ext === ".jsx" || ext === ".tsx" || ext === ".mdx" || ext === ".astro") s = s.replace(/\{\/\*[\s\S]*?\*\/\}/g, (c) => c.replace(/[^\n]/g, " "));
    // Markdown: code samples in fences and `inline code` are text, not markup.
    if (ext === ".md" || ext === ".mdx") {
      s = s.replace(/^( {0,3})(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n {0,3}\2[^\n]*|$)/gm, (c) => c.replace(/[^\n]/g, " "))
        .replace(/`[^`\n]+`/g, (c) => " ".repeat(c.length));
    }
    if (ext === ".astro" || ext === ".md" || ext === ".mdx") {
      const fm = /^---\r?\n[\s\S]*?\r?\n---/.exec(s);
      if (fm) {
        if (ext === ".astro") codeBlocks.push({ start: 0, text: fm[0] });
        s = fm[0].replace(/[^\n]/g, " ") + s.slice(fm[0].length);
      }
    }
    const tagRanges: [number, number][] = [];
    const lower = s.toLowerCase();
    const re = new RegExp(TAG_RE.source, "gi");
    let m: RegExpExecArray | null;
    while ((m = re.exec(s))) {
      const tag = m[1]!.toLowerCase();
      const read = readTag(s, m.index);
      if (!read) continue; // never closed: browsers drop it too
      const tagEnd = read.end;
      re.lastIndex = tagEnd;
      const attrs = attrMap(read.attrs);
      const selfClosing = COMPONENTS.has(ext) && s[tagEnd - 2] === "/";
      let inline = "";
      let closeAt = -1;
      if (tag === "script") {
        closeAt = selfClosing ? -1 : lower.indexOf("</script", tagEnd);
        if (!attrs["src"] && closeAt > 0) inline = s.slice(tagEnd, closeAt);
        // Code given as an attribute: dangerouslySetInnerHTML (React), set:html (Astro)
        if (!attrs["src"] && !inline.trim()) inline = attrs["dangerouslysetinnerhtml"] ?? attrs["set:html"] ?? inline;
        if (isDataScript(attrs["type"])) { re.lastIndex = Math.max(tagEnd, closeAt); continue; }
        if (isComponentCode(ext, attrs)) {
          codeBlocks.push({ start: re.lastIndex, text: inline });
          re.lastIndex = Math.max(re.lastIndex, closeAt);
          continue;
        }
      }
      const url = tagUrl(tag, attrs);
      if (tag === "link" && !/^(stylesheet|preload|prefetch|preconnect|dns-prefetch|modulepreload)$/i.test((attrs["rel"] || "").split(/\s+/)[0] ?? "")) continue;
      if (!url && !inline) continue;
      if (tag === "script" && inline && closeAt > 0) re.lastIndex = closeAt;
      tagRanges.push([m.index, tag === "script" && closeAt > 0 ? closeAt : tagEnd]);
      const open = text.slice(m.index, tagEnd);
      const component = COMPONENTS.has(ext) && /^[A-Z]/.test(m[1]!); // <Script> (Next.js), <Iframe>: a component, not the HTML tag
      const { line, col } = at(m.index);
      const iub = /\b_iub_cs_activate\b/.test(attrs["class"] ?? "") || "data-iub-purposes" in attrs;
      const cb = "data-cookieconsent" in attrs || "data-cookieblock-src" in attrs;
      const textPlain = (attrs["type"] || "").toLowerCase() === "text/plain" && "data-category" in attrs;
      const lazy = tag !== "script" && !attrs["src"] && !!attrs["data-src"];
      const whenAllowed = /consentScan\s*\.\s*whenAllowed\s*\(/.test(inline);
      const cats = [...new Set([...(attrs["data-category"] ? [attrs["data-category"]] : []), ...[...inline.matchAll(/consentScan\s*\.\s*whenAllowed\s*\(\s*["'`]([\w-]+)["'`]/g)].map((x) => x[1]!)])];
      if (lazy && !cats.length) cats.push("embedded-media");
      const res: Resource = { file, tag, url, inline: inline.slice(0, 20000), attrs, blocked: textPlain || lazy || whenAllowed, categories: cats };
      const r = classify([res], mcfg);
      const base = { file, line, col, start: m.index, end: tagEnd };

      if (tag === "script" && /\b_iub\s*(?:=|\.\s*csConfiguration)/.test(inline)) {
        findings.push({ ...base, kind: "old-manager", service: "iubenda (consent manager)", fixable: false,
          message: "iubenda settings: remove this script together with the iubenda loader." });
      }
      for (const d of r.services) {
        const id = d.service.id;
        if (OLD_MANAGERS.has(id)) {
          findings.push({ ...base, kind: "old-manager", service: d.service.name, fixable: false,
            message: `${d.service.name} loader: remove it once the consent-scan banner is in place (the two banners would both show). Its tagging elsewhere is converted by --fix.` });
        }
      }
      const noscript = s.lastIndexOf("<noscript", m.index) > s.lastIndexOf("</noscript", m.index);
      // One script can hold several services, but it can wait for only one category.
      const held = [...new Set(r.services.map((d) => d.category))];
      const mixed = tag === "script" && held.length > 1;
      const split = `One script loads services of different categories (${r.services.map((d) => `${d.service.name}: ${d.category}`).join(", ")}). Split it into one script per category, then run --fix again.`;
      if (tag === "script" && !component && r.unblocked.length) {
        const list = [...new Map(r.unblocked.map((u) => [u.service.id, u.service.name])).values()];
        const cat = r.services.find((d) => d.service.id === r.unblocked[0]!.service.id)!.category;
        const quoted = !mixed && inCodeString(ext, s, m.index, open);
        const other = !mixed && !quoted && OTHER_WORK.test(codeOnly(inline));
        const from = iub ? " (tagged for iubenda)" : cb ? " (tagged for Cookiebot)" : "";
        findings.push({ ...base, kind: "script", service: list.join(", "), before: open, fixable: !mixed && !quoted && !other,
          ...(mixed ? {} : { category: cat }), ...(mixed || quoted || other ? {} : { after: blockScript(open, cat, ext === ".astro"), defines: inline ? [...new Set([...globalsOf(inline), ...trackerCalls(r.unblocked.map((u) => u.service.id))])] : [] }),
          message: `${list.join(" and ")} script runs before consent${from}. ` + (mixed ? split : `It should wait for "${cat}".`
            + (quoted ? ` Not changed by --fix: the tag is written inside program code. Add type="text/plain" data-category="${cat}" there by hand.` : "")
            + (other ? ` Not changed by --fix: it also does other work on the page (content, styles or storage), which would stop until consent. Move the tracker into its own script, then run --fix again.` : "")) });
      }
      for (const u of r.unblocked) {
        if (tag === "script" && !component) continue;
        const cat = r.services.find((d) => d.service.id === u.service.id)!.category;
        const name = u.service.name;
        const from = iub ? " (tagged for iubenda)" : cb ? " (tagged for Cookiebot)" : "";
        if (component) {
          findings.push({ ...base, kind: tag === "script" ? "script" : "iframe", service: name, category: cat, fixable: false,
            message: `${name} is loaded by the <${m[1]}> component before consent${from}. Render it only after consent (e.g. from state set in consentScan.whenAllowed("${cat}", ...)), or use a plain <script type="text/plain" data-category="${cat}"> in the document head.` });
        } else if (tag === "iframe" && noscript) {
          findings.push({ ...base, kind: "pixel", service: name, category: cat, fixable: false,
            message: `${name} iframe inside <noscript> loads without JavaScript, so it can never wait for consent. Remove it.` });
        } else if (tag === "iframe") {
          const after = blockIframe(open);
          const ok = after !== open && cat === "embedded-media"; // no new quotes, so also safe inside a string
          findings.push({ ...base, kind: "iframe", service: name, category: cat, before: open, ...(ok ? { after } : {}), fixable: ok,
            message: ok ? `${name}${/embed$/i.test(name) ? "" : " embed"} loads before consent${from}. Use data-src instead of src: it loads after "embedded-media" is accepted.`
              : `${name} iframe loads before consent${from}. Use data-src instead of src${cat !== "embedded-media" ? ` and add data-category="${cat}"` : ""}.` });
        } else if (tag === "img") {
          findings.push({ ...base, kind: "pixel", service: name, category: cat, fixable: false,
            message: `${name} pixel image (usually inside <noscript>) tracks visitors without JavaScript, so it can never wait for consent. Remove it; the script version records the same visit after consent.` });
        } else if (tag === "link") {
          findings.push({ ...base, kind: "font", service: name, category: cat, fixable: false,
            message: `${name} stylesheet/preconnect sends the visitor IP address before consent. Self-host the files (for Google Fonts: Fontsource, or download them) or mark ${name} as necessary in consent.config.json if you accept that.` });
        } else {
          findings.push({ ...base, kind: "media", service: name, category: cat, fixable: false,
            message: `${name} ${tag} loads before consent. Load it from your own site, or add it from a script that waits with consentScan.whenAllowed("${cat}", ...).` });
        }
      }
      for (const mm of r.mismatched) {
        if (tag !== "script" || component) continue;
        const after = blockScript(open, mm.category, ext === ".astro");
        const fixable = !mixed && !inCodeString(ext, s, m.index, open) && "data-category" in attrs && after !== open;
        findings.push({ ...base, kind: "category", service: mm.service.name, category: mm.category, before: open, ...(fixable ? { after } : {}), fixable,
          message: `${mm.service.name} waits for "${mm.item.categories.join(", ")}" but belongs to "${mm.category}" in the policy. ${mixed ? split : `Use data-category="${mm.category}" (or change it under "services" in consent.config.json).`}` });
      }
      for (const u of r.unclassified) {
        if (u.host === siteHost || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(u.host)) continue; // a URL built in code, not a real host
        findings.push({ ...base, kind: "unknown-host", service: u.host, fixable: false,
          message: `${tag} from ${u.host}, which consent-scan does not know. If it sets cookies or tracks, classify it under "hosts" in consent.config.json and block it like the others; if not, add it to "ignore".` });
      }
    }
    if (ext === ".jsx" || ext === ".tsx") {
      let js = s;
      for (const [a, b] of tagRanges) js = js.slice(0, a) + js.slice(a, b).replace(/[^\n]/g, " ") + js.slice(b);
      codeBlocks.push({ start: 0, text: js });
    }
    for (const am of s.matchAll(/<a\b[^>]*\bhref\s*=\s*["'][^"']*\biubenda\.com\/(?:privacy-policy|terms-and-conditions)[^>]*>/gi)) {
      findings.push({ file, ...at(am.index!), kind: "old-manager", service: "iubenda (consent manager)", fixable: false,
        message: "Link to a policy hosted by iubenda: it needs a replacement on your own site before you leave iubenda. consent-scan generates the cookie part (consent/policy.<lang>.html), not the full privacy policy." });
    }
    // Hugo shortcodes ({{< youtube ID >}}) render an iframe that loads at once.
    if (ext === ".md" || ext === ".html") {
      for (const sm of s.matchAll(/\{\{[<%]\s*(youtube|vimeo|tweet|x|instagram)\b[^}]*[>%]\}\}/g)) {
        const id = SHORTCODES[sm[1]!]!;
        const svc = serviceById(id);
        if (!svc) continue;
        findings.push({ file, ...at(sm.index!), kind: "shortcode", service: svc.name, category: categoryFor(id, cfg) ?? svc.category, fixable: false,
          message: `Hugo "${sm[1]}" shortcode renders a ${svc.name} embed that loads before consent. Override it with your own layouts/shortcodes/${sm[1]}.html that writes the iframe with data-src instead of src.` });
      }
    }
  } else if (CODE.has(ext)) {
    codeBlocks.push({ start: 0, text });
  }

  // Code: tracker URLs and analytics packages used from JavaScript.
  for (const b of codeBlocks) {
    const code = blankJsComments(b.text);
    const seen = new Set<string>();
    for (const [pkg, id] of Object.entries(PACKAGES)) {
      const esc = pkg.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
      const pm = new RegExp(`(?:from\\s*|import\\s*\\(\\s*|require\\s*\\(\\s*|import\\s+)["'\`]${esc}(?:/[^"'\`]*)?["'\`]|modules\\s*:\\s*\\[[^\\]]*["'\`]${esc}["'\`]`).exec(code);
      if (!pm) continue;
      const cat = categoryFor(id, cfg);
      if (!cat || cat === "necessary" || waitsInCode(code, cat)) continue;
      const svc = serviceById(id)!;
      seen.add(id);
      const listed = cfg.services?.[id]?.include ? "" : ` Then list it in consent.config.json: "services": {"${id}": {"include": true}}, because the build scan cannot see bundled code.`;
      findings.push({ file, ...at(b.start + pm.index), kind: "package", service: svc.name, category: cat, fixable: false,
        starts: /\binitiali[sz]e\s*\(|\binit\s*\(|\.use\s*\(|\bcreateGtm\s*\(|\bload\s*\(/.test(code),
        message: `${pkg} starts ${svc.name} from code, before consent. Start it inside consentScan.whenAllowed("${cat}", () => { ... }) (most of these packages have an option to not start on load).${listed}` });
    }
    // A tracker URL in code: a script added by JavaScript, or a head config (useHead, nuxt.config app.head).
    const lines = code.split("\n");
    let offset = b.start;
    for (const ln of lines) {
      for (const sm of ln.matchAll(/["'`]((?:https?:)?\/\/[^"'`\s]+)["'`]/g)) {
        const url = sm[1]!;
        const svc = SERVICES.filter((s) => s.domains.some((d) => url.includes(d))).sort((x, y) => Math.max(...y.domains.filter((d) => url.includes(d)).map((d) => d.length)) - Math.max(...x.domains.filter((d) => url.includes(d)).map((d) => d.length)))[0];
        if (!svc || seen.has(svc.id)) continue;
        const cat = categoryFor(svc.id, cfg);
        if (!cat || cat === "necessary" || waitsInCode(code, cat)) continue;
        const pos = at(offset + (sm.index ?? 0));
        const local = offset - b.start + (sm.index ?? 0);
        const obj = code.slice(code.lastIndexOf("{", local) + 1, Math.max(code.indexOf("}", local), local));
        const objCat = /["']?data-category["']?\s*:\s*["'`]([\w-]+)["'`]/.exec(obj)?.[1];
        if (/\btype\s*:\s*["'`]text\/plain["'`]/.test(obj) && objCat === cat) continue;
        seen.add(svc.id);
        if (/\bhref\s*:/.test(obj) && !/\bsrc\s*:/.test(obj)) {
          findings.push({ file, ...pos, kind: "font", service: svc.name, category: cat, fixable: false,
            message: `${svc.name} stylesheet in a head config sends the visitor IP address before consent. Self-host the files (for Google Fonts: Fontsource, or download them) or mark ${svc.name} as necessary in consent.config.json if you accept that.` });
        } else if (/\bsrc\s*:/.test(obj) && /\bscript\s*:\s*\[/.test(code)) {
          findings.push({ file, ...pos, kind: "head-config", service: svc.name, category: cat, fixable: false,
            message: `${svc.name} script is added through a head config (useHead, app.head, ...). Add type: "text/plain" and "data-category": "${cat}" to that script object, so the banner starts it after consent.` });
        } else if (cat === "embedded-media") {
          findings.push({ file, ...pos, kind: "code", service: svc.name, category: cat, fixable: false,
            message: `${svc.name} URL in code. Where it ends up in an iframe, bind it to data-src instead of src (e.g. :data-src in Vue, data-src={url} in JSX), so it loads after "embedded-media" is accepted.` });
        } else {
          findings.push({ file, ...pos, kind: "code", service: svc.name, category: cat, fixable: false,
            message: `${svc.name} is loaded from JavaScript. Wrap the code that loads it in consentScan.whenAllowed("${cat}", () => { ... }).` });
        }
      }
      offset += ln.length + 1;
    }
  }
  return findings.sort((x, y) => x.line - y.line || x.col - y.col);
}

/** Apply the fixable findings to the text (from the end, so earlier offsets stay valid). */
export function applyFixes(text: string, findings: Finding[]): string {
  const byStart = new Map<number, Finding>();
  for (const f of findings) if (f.fixable && f.after !== undefined && f.start !== undefined && !byStart.has(f.start)) byStart.set(f.start, f);
  for (const f of [...byStart.values()].sort((a, b) => b.start! - a.start!)) {
    if (text.slice(f.start!, f.end!) !== f.before) continue;
    text = text.slice(0, f.start!) + f.after + text.slice(f.end!);
  }
  return text;
}

/** The text of a file, or null when it is not UTF-8 (writing it back would damage it) or cannot be read. */
function readText(p: string): string | null {
  try {
    const b = readFileSync(p);
    const t = b.toString("utf8");
    return b.includes(0) || !Buffer.from(t, "utf8").equals(b) ? null : t;
  } catch { return null; }
}

export interface MigrateResult {
  findings: Finding[];
  fixedFiles: string[];
  /** Files that were not read or not changed, and why. */
  skipped: { file: string; reason: string }[];
}

export function migrate(cwd: string, cfg: Config, opts: MigrateOptions & { fix?: boolean } = {}): MigrateResult {
  const fixedFiles: string[] = [];
  const skipped: MigrateResult["skipped"] = [];
  for (const p of opts.paths ?? []) if (!existsSync(resolve(cwd, p))) throw new Error(`--src: "${p}" does not exist.`);
  const read = (o: MigrateOptions, note: boolean) => {
    const out = new Map<string, string>();
    for (const p of sourceFiles(cwd, cfg, o)) {
      const rel = relative(cwd, p) || p;
      const t = readText(p);
      if (t !== null) out.set(rel, t);
      else if (note) skipped.push({ file: rel, reason: "not readable as UTF-8 text; save it as UTF-8 and run migrate again" });
    }
    return out;
  };
  const texts = read(opts, true);
  // Shared code can be used from anywhere in the project, also outside the folders given with --src.
  const context = opts.paths?.length ? new Map([...read({ ...opts, paths: [] }, false), ...texts]) : texts;
  const find = () => {
    const f = [...texts].flatMap(([rel, text]) => findInFile(rel, text, cfg));
    keepSharedScripts(f, context);
    return f;
  };
  let all = find();
  if (opts.fix) {
    for (const [rel, text] of texts) {
      const next = applyFixes(text, all.filter((f) => f.file === rel));
      if (next === text) continue;
      try { writeFileSync(resolve(cwd, rel), next); }
      catch (e) { skipped.push({ file: rel, reason: `could not be written (${(e as NodeJS.ErrnoException).code ?? "error"})` }); continue; }
      texts.set(rel, next);
      context.set(rel, next);
      fixedFiles.push(rel);
    }
    if (fixedFiles.length) all = find();
  }
  // One line per package: the place to change is where it starts, the other imports only use it.
  const pkgs = new Map<string, Finding[]>();
  for (const f of all) if (f.kind === "package") pkgs.set(f.service + f.message.split(" ")[0], [...(pkgs.get(f.service + f.message.split(" ")[0]) ?? []), f]);
  const drop = new Set<Finding>();
  for (const list of pkgs.values()) if (list.length > 1) {
    list.sort((a, b) => Number(!!b.starts) - Number(!!a.starts));
    list.slice(1).forEach((f) => drop.add(f));
    list[0]!.message += ` (Also imported in ${list.length - 1} other file(s): ${list.slice(1, 4).map((f) => f.file).join(", ")}${list.length > 4 ? ", ..." : ""}. Change only the place where it starts.)`;
  }
  return { findings: all.filter((f) => !drop.has(f)).sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.col - b.col), fixedFiles, skipped };
}
