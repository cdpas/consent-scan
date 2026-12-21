/**
 * `consent-scan migrate`: find the places in the *source* code (not the build) that load a third-party
 * service before consent, say how to change each one, and change the simple ones with --fix.
 *
 * Markup (HTML, Astro, Vue, Svelte, JSX, Markdown, templates): <script>, <iframe> and the rest, the same tags
 * the build scan reads. Code (JS/TS, and the code blocks of Vue/Svelte/Astro files): tracker URLs and
 * analytics packages that start a service from JavaScript. Also tags marked for iubenda or Cookiebot.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, relative, resolve, sep } from "node:path";
import { SERVICES, classify } from "./classify.js";
import { hostOf, parseAttrs } from "./scan.js";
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
  /** Where the change goes (offsets in the file). Internal: used by --fix. */
  start?: number;
  end?: number;
}

const MARKUP = new Set([".html", ".htm", ".astro", ".vue", ".svelte", ".jsx", ".tsx", ".md", ".mdx", ".njk", ".liquid", ".hbs", ".handlebars", ".php", ".erb", ".twig", ".ejs", ".cshtml"]);
const CODE = new Set([".js", ".mjs", ".cjs", ".ts", ".mts", ".cts", ".jsx", ".tsx"]);
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "out", "_site", "coverage", "vendor", "bower_components"]);
const TAG_RE = /<(script|iframe|img|link|source|embed|object|video|audio)\b((?:[^>"'{]|"[^"]*"|'[^']*'|\{[^}]*\})*)>/gi;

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
  const visit = (p: string, top: boolean) => {
    const name = p.split(sep).pop() ?? "";
    let st;
    try { st = statSync(p); } catch { return; }
    if (st.isDirectory()) {
      if (!top && (name.startsWith(".") || SKIP_DIRS.has(name) || skip.has(p))) return;
      for (const n of readdirSync(p).sort()) visit(join(p, n), false);
      return;
    }
    const ext = extname(name).toLowerCase();
    if (!(MARKUP.has(ext) || CODE.has(ext)) || /\.min\.js$|\.d\.ts$|\.config\.(?:test|spec)\./.test(name) || st.size > 2_000_000) return;
    if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(name) || /^(readme|changelog|contributing|license|code_of_conduct|security)\b/i.test(name)) return;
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

/** Comments load nothing: blank them out, keeping every offset. */
function blankHtmlComments(s: string): string {
  return s.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, " "));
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
const attrRe = (name: string) => new RegExp(`\\s${name.replace(/-/g, "\\-")}\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+)`, "i");
/** iubenda/Cookiebot keep the real URL in their own attribute (and a placeholder in src): move it to data-src. */
function moveHeldUrl(open: string, a: Record<string, string>): string {
  const held = HELD.find((k) => a[k]);
  if (!held) return open;
  if ("src" in a) open = open.replace(attrRe("src"), "");
  return open.replace(new RegExp(`(\\s)${held}(\\s*=)`, "i"), "$1data-src$2");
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
  const a = parseAttrs(open.replace(/^<script\b/i, "").replace(/>$/, ""));
  let s = moveHeldUrl(open, a);
  const type = (a["type"] ?? "").toLowerCase();
  if ("data-category" in a) s = s.replace(/(\sdata-category\s*=\s*)(["'])[^"']*\2/i, `$1$2${cat}$2`);
  if (type === "text/plain") {
    if (!("data-category" in a)) s = s.replace(/^<script\b/i, `<script data-category="${cat}"`);
    return s;
  }
  // The original type moves to data-type (vanilla-cookieconsent restores it), "text/javascript" is the default.
  if ("type" in a) {
    const keep = type && type !== "text/javascript" && type !== "application/javascript";
    s = s.replace(/\s+type\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, keep ? ` data-type="${a["type"]}"` : "");
  }
  const inline = astro && !("is:inline" in a) ? " is:inline" : "";
  return s.replace(/^<script\b/i, `<script${inline} type="text/plain"${"data-category" in a ? "" : ` data-category="${cat}"`}`);
}

/** Change the opening tag of an iframe so it loads only after consent (src, or another manager's attribute, becomes data-src). */
export function blockIframe(open: string): string {
  const a = parseAttrs(open.replace(/^<iframe\b/i, "").replace(/>$/, ""));
  if (HELD.some((k) => a[k])) return moveHeldUrl(open, a);
  return open.replace(/(\s)src(\s*=)/i, "$1data-src$2");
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
      const attrs = parseAttrs(m[2] ?? "");
      let inline = "";
      let closeAt = -1;
      if (tag === "script") {
        closeAt = lower.indexOf("</script", re.lastIndex);
        if (!attrs["src"] && closeAt > 0) inline = s.slice(re.lastIndex, closeAt);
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
      tagRanges.push([m.index, tag === "script" && closeAt > 0 ? closeAt : m.index + m[0].length]);
      const open = text.slice(m.index, m.index + m[0].length);
      const component = m[1]![0] !== m[1]![0]!.toLowerCase(); // <Script> (Next.js), <Iframe>: a component, not the HTML tag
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
      const base = { file, line, col, start: m.index, end: m.index + m[0].length };

      for (const d of r.services) {
        const id = d.service.id;
        if (OLD_MANAGERS.has(id)) {
          findings.push({ ...base, kind: "old-manager", service: d.service.name, fixable: false,
            message: `${d.service.name} loader: remove it once the consent-scan banner is in place (the two banners would both show). Its tagging elsewhere is converted by --fix.` });
        }
      }
      for (const u of r.unblocked) {
        const cat = r.services.find((d) => d.service.id === u.service.id)!.category;
        const name = u.service.name;
        const from = iub ? " (tagged for iubenda)" : cb ? " (tagged for Cookiebot)" : "";
        if (component) {
          findings.push({ ...base, kind: tag === "script" ? "script" : "iframe", service: name, category: cat, fixable: false,
            message: `${name} is loaded by the <${m[1]}> component before consent${from}. Render it only after consent (e.g. from state set in consentScan.whenAllowed("${cat}", ...)), or use a plain <script type="text/plain" data-category="${cat}"> in the document head.` });
        } else if (tag === "script") {
          const after = blockScript(open, cat, ext === ".astro");
          findings.push({ ...base, kind: "script", service: name, category: cat, before: open, after, fixable: true,
            message: `${name} script runs before consent${from}. It should wait for "${cat}".` });
        } else if (tag === "iframe") {
          const after = blockIframe(open);
          const ok = after !== open && cat === "embedded-media";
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
        const fixable = "data-category" in attrs && after !== open;
        findings.push({ ...base, kind: "category", service: mm.service.name, category: mm.category, before: open, ...(fixable ? { after } : {}), fixable,
          message: `${mm.service.name} waits for "${mm.item.categories.join(", ")}" but belongs to "${mm.category}" in the policy. Use data-category="${mm.category}" (or change it under "services" in consent.config.json).` });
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

export function migrate(cwd: string, cfg: Config, opts: MigrateOptions & { fix?: boolean } = {}): { findings: Finding[]; fixedFiles: string[] } {
  const all: Finding[] = [];
  const fixedFiles: string[] = [];
  for (const p of sourceFiles(cwd, cfg, opts)) {
    const text = readFileSync(p, "utf8");
    const rel = relative(cwd, p) || p;
    let f = findInFile(rel, text, cfg);
    if (opts.fix && f.some((x) => x.fixable)) {
      const next = applyFixes(text, f);
      if (next !== text) {
        writeFileSync(p, next);
        fixedFiles.push(rel);
        f = findInFile(rel, next, cfg);
      }
    }
    all.push(...f);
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
  return { findings: all.filter((f) => !drop.has(f)).sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.col - b.col), fixedFiles };
}
