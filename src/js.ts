/**
 * Reading JavaScript without a parser: comments and strings blanked out, the parts that wait for consent,
 * and the addresses that code loads.
 */
import { FONT } from "./css.js";
import { blank, escapeRegExp } from "./text.js";

export function blankJsComments(s: string): string {
  return s
    .replace(/\/\*[\s\S]*?\*\//g, (c) => blank(c))
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (c, pre: string) => pre + " ".repeat(c.length - pre.length));
}

/** Same length, without comments and quoted strings, so names in text do not count as code. */
export function codeOnly(js: string): string {
  return blankJsComments(js).replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, (c) => c[0] + " ".repeat(Math.max(0, c.length - 2)) + c[0]);
}

const BEFORE_REGEXP = /(?:^|[(,=:[!&|?{};+\-*%<>~^]|(?<![\w$.])(?:return|typeof|case|in|of|do|else|void|delete))\s*$/;

/** The end of the text at i (comment, string, template, regular expression), or i when code goes on there. */
function skipText(s: string, i: number): number {
  const c = s[i]!;
  if (c === "/" && s[i + 1] === "/") { const e = s.indexOf("\n", i); return e < 0 ? s.length - 1 : e; }
  if (c === "/" && s[i + 1] === "*") { const e = s.indexOf("*/", i + 2); return e < 0 ? i : e + 1; }
  if (c === '"' || c === "'" || (c === "/" && BEFORE_REGEXP.test(s.slice(Math.max(0, i - 12), i)))) return endOfText(s, i);
  return c === "`" ? endOfTemplate(s, i) : i;
}

/** Offset just after the bracket that closes the one at i, or -1. */
export function closingBracket(s: string, i: number): number {
  for (let depth = 0; i < s.length; i++) {
    i = skipText(s, i);
    const c = s[i]!;
    if (c === "(" || c === "[" || c === "{") depth++;
    else if ((c === ")" || c === "]" || c === "}") && !--depth) return i + 1;
  }
  return -1;
}

/** Offset of the "}" that ends the block around i, or -1 at the top level. */
function blockEnd(s: string, i: number): number {
  for (let depth = 0; i < s.length; i++) {
    i = skipText(s, i);
    if (s[i] === "{") depth++;
    else if (s[i] === "}" && !depth--) return i;
  }
  return -1;
}

/** The code with its comments blanked out, and also with its strings blanked out. Works on minified files. */
function readCode(js: string): { code: string; names: string } {
  const code: string[] = [], names: string[] = [];
  let from = 0;
  for (let i = 0; i < js.length; i++) {
    const c = js[i];
    if (c !== "/" && c !== '"' && c !== "'" && c !== "`") continue;
    const end = skipText(js, i);
    if (end === i) continue;
    const plain = js.slice(from, i), text = js.slice(i, end + 1);
    const comment = c === "/" && (js[i + 1] === "/" || js[i + 1] === "*");
    code.push(plain, comment ? blank(text) : text);
    names.push(plain, c === "`" ? text : blank(text)); // a template can hold code
    from = end + 1;
    i = end;
  }
  return { code: code.join("") + js.slice(from), names: names.join("") + js.slice(from) };
}

/** The end of a string or regular expression that starts at i. */
function endOfText(s: string, i: number): number {
  const q = s[i]!;
  for (let set = false, k = i + 1; k < s.length && s[k] !== "\n"; k++) {
    if (s[k] === "\\") k++;
    else if (q === "/" && s[k] === "[") set = true;
    else if (q === "/" && s[k] === "]") set = false;
    else if (s[k] === q && !set) return k;
  }
  return i; // no end on this line: not a string
}

function endOfTemplate(s: string, i: number): number {
  for (let k = i + 1; k < s.length; k++) {
    if (s[k] === "\\") k++;
    else if (s[k] === "`") return k;
    else if (s[k] === "$" && s[k + 1] === "{") { k = closingBracket(s, k + 1) - 1; if (k < 0) return i; }
  }
  return i;
}

type Range = readonly [from: number, to: number];
const inside = (i: number, ranges: Range[]): boolean => ranges.some(([a, b]) => i >= a && i < b);
const NAME = /(?<![\w$.])[A-Za-z_$][\w$]*/g;
/** if (consentScan.allowed("analytics")) { ... } */
const IF_ALLOWED = /\bif\s*\(\s*(?:(?:window\s*\.\s*)?consentScan\s*&&\s*)?(?:window\s*\.\s*)?consentScan\s*(?:\?\s*)?\.\s*allowed\s*(?:\?\s*\.\s*)?\(\s*["'`]([\w-]+)["'`]\s*\)\s*\)\s*\{/g;
/** if (!consentScan.allowed("analytics")) return; : the rest of the function waits. */
const UNLESS_ALLOWED = /\bif\s*\(\s*(?:!\s*(?:window\s*\.\s*)?consentScan\s*\|\|\s*)?!\s*(?:window\s*\.\s*)?consentScan\s*(?:\?\s*)?\.\s*allowed\s*(?:\?\s*\.\s*)?\(\s*["'`]([\w-]+)["'`]\s*\)\s*\)\s*(?:return\b[^;{}\n]*[;\n]|\{\s*return\b[^;{}]*;?\s*\})/g;
/** consentScan.whenAllowed(...), also after `const cs = consentScan` or `const { whenAllowed } = consentScan`. */
const WAITS = /(?<![\w$])whenAllowed\s*(?:\?\s*\.\s*)?\(/g;

/** The function called `name`, from its declaration to its end. */
function functionRange(code: string, name: string): Range | undefined {
  const n = escapeRegExp(name);
  const m = new RegExp(`(?<![\\w$.])(?:async\\s+)?function\\s*\\*?\\s*${n}\\s*\\(|(?<![\\w$.])(?:var|let|const)\\s+${n}\\s*=\\s*(?:async\\s*)?(?:function\\b[^(]*\\(|\\([^()]*\\)\\s*=>|[\\w$]+\\s*=>)`).exec(code);
  if (!m) return undefined;
  const params = m[0].endsWith("(") ? closingBracket(code, m.index + m[0].length - 1) : m.index + m[0].length;
  const body = params < 0 ? -1 : code.indexOf("{", params);
  if (body < 0 || code.slice(params, body).trim()) return undefined;
  const end = closingBracket(code, body);
  return end < 0 ? undefined : [m.index, end];
}

/** Functions that are called where they are written, with the ranges of their body and arguments. */
function calledAtOnce(code: string): { params: string[]; body: Range; args: Range[] }[] {
  return [...code.matchAll(/(?:\bfunction\s*[\w$]*\s*\(([^()]*)\)|\(([^()]*)\)\s*=>)\s*\{/g)].flatMap((m) => {
    const start = m.index + m[0].length - 1;
    const end = closingBracket(code, start);
    const call = end < 0 ? null : /^\s*\)?\s*\(/.exec(code.slice(end));
    if (!call) return [];
    const open = end + call[0].length - 1;
    const close = closingBracket(code, open);
    if (close < 0) return [];
    const args: Range[] = [];
    for (let i = open + 1, from = i, depth = 0; i < close; i++) {
      const c = code[i]!;
      if (/["'`]/.test(c)) i = endOfText(code, i);
      else if (/[([{]/.test(c)) depth++;
      else if (/[)\]}]/.test(c)) depth--;
      if ((c === "," && depth === 0) || i >= close - 1) { args.push([from, c === "," && depth === 0 ? i : close - 1]); from = i + 1; }
    }
    return [{ params: (m[1] ?? m[2] ?? "").split(",").map((p) => p.trim()), body: [start, end] as Range, args }];
  });
}

/** "analytics", (function () { ... })() : the function runs before whenAllowed gets anything, unless it returns the function that waits. */
function runsAtOnce(args: string): boolean {
  // "analytics", load(url) : a call, unless it gets a function: debounce(() => { ... }) gives one back.
  const call = /^\s*["'`][^"'`]*["'`]\s*,\s*[\w$.]+\s*(?=\()/.exec(args);
  if (call) {
    const end = closingBracket(args, call[0].length);
    return end > 0 && !args.slice(end).trim() && !/=>|\bfunction\b/.test(args) && !/\.\s*bind\s*$/.test(call[0]);
  }
  const m = /^\s*["'`][^"'`]*["'`]\s*,\s*[(!]?\s*(?:async\s*)?(?:function\s*[\w$]*\s*\([^()]*\)|\([^()]*\)\s*=>)\s*\{/.exec(args);
  const end = m ? closingBracket(args, m[0].length - 1) : -1;
  return end > 0 && /^\s*\)?\s*\(/.test(args.slice(end)) && !/\breturn\b/.test(args.slice(m![0].length, end));
}

/**
 * Splits code into what runs at once (`rest`, with the other parts blanked out) and what waits: each
 * consentScan.whenAllowed("category", ...) call and if (consentScan.allowed("category")) block, with the functions that are used only there.
 */
export function splitWaiting(js: string): { rest: string; waiting: { text: string; category: string }[] } {
  if (!/whenAllowed|consentScan/.test(js)) return { rest: js, waiting: [] };
  const { code, names } = readCode(js);
  const calls: { range: Range; category: string }[] = [...code.matchAll(WAITS)].flatMap((m) => {
    const end = closingBracket(code, m.index + m[0].length - 1);
    // whenAllowed("analytics", load()): load runs at once, and nothing waits.
    if (end < 0 || runsAtOnce(code.slice(m.index + m[0].length, end - 1))) return [];
    return [{ range: [m.index, end] as Range, category: /^\s*["'`]([\w-]+)["'`]/.exec(code.slice(m.index + m[0].length, end))?.[1] ?? "" }];
  });
  for (const m of code.matchAll(IF_ALLOWED)) {
    const end = closingBracket(code, m.index + m[0].length - 1);
    if (end > 0) calls.push({ range: [m.index, end], category: m[1]! });
  }
  for (const m of code.matchAll(UNLESS_ALLOWED)) {
    const from = m.index + m[0].length, end = blockEnd(code, from);
    if (end > 0) calls.push({ range: [from, end], category: m[1]! });
  }
  if (!calls.length) return { rest: js, waiting: [] };
  const ranges: Range[] = calls.map((c) => c.range);
  const parts = calls.map((c) => ({ category: c.category, ranges: [c.range] }));
  // A function counts as waiting when every use of its name is in a part that waits. Repeat for the functions it uses.
  for (const part of parts) for (let i = 0; i < part.ranges.length; i++) {
    const [a, b] = part.ranges[i]!;
    for (const name of new Set(names.slice(a, b).match(NAME))) {
      const f = functionRange(code, name);
      if (!f || part.ranges.some((r) => r[0] === f[0])) continue;
      const uses = [...names.matchAll(new RegExp(`(?<![\\w$])${escapeRegExp(name)}(?![\\w$])`, "g"))].map((m) => m.index);
      if (uses.some((u) => !inside(u, [...ranges, f]))) continue;
      part.ranges.push(f);
      ranges.push(f);
    }
  }
  // (function (w, src) { ... })(window, "https://...") : the text belongs to where its parameter is used.
  for (const { params, body, args } of calledAtOnce(code)) args.forEach((arg, i) => {
    const name = params[i];
    if (!name || !/^\s*["'`]/.test(code.slice(...arg))) return;
    const uses = [...names.slice(...body).matchAll(new RegExp(`(?<![\\w$.])${escapeRegExp(name)}(?![\\w$])`, "g"))].map((m) => m.index + body[0]);
    if (inside(arg[0], ranges) || !uses.length || !uses.every((u) => inside(u, ranges))) return;
    for (const part of parts) if (uses.some((u) => inside(u, part.ranges))) part.ranges.push(arg);
    ranges.push(arg);
  });
  const rest = ranges.reduce((s, [a, b]) => s.slice(0, a) + blank(s.slice(a, b)) + s.slice(b), js);
  return { rest, waiting: parts.map((p) => ({ category: p.category, text: p.ranges.map(([a, b]) => js.slice(a, b)).join("\n") })) };
}

/** Data written as a script (Next.js, Nuxt, window.X = {...}): it calls nothing, so the addresses in it load nothing. */
export function isDataOnly(js: string): boolean {
  const code = readCode(js).names.replace(/\(?\s*(?:self|window)\.__next_f\s*(?:=[^;()]*)?\)?\s*\.\s*push\s*\(/g, "[").replace(/\b(?:JSON\.parse|Object\.freeze)\s*\(/g, "[");
  return !/[\w$)\]]\s*\(|`/.test(code) && !/(?:^|[;}\n])\s*(?:import|export)\b/.test(code) && !/\.\s*(?:src|href|innerHTML)\s*=/.test(code);
}

/** Going to another page is not loading from it: location = "...", window.open("..."). */
export const withoutNavigation = (js: string): string =>
  js.replace(/(?:\blocation(?:\s*\.\s*href)?\s*=(?!=)|\blocation\s*\.\s*(?:assign|replace)\s*\(|\bopen\s*\()\s*(["'`])(?:(?!\1)[^\\\n])*\1/g, blank);

export interface CodeUrl {
  url: string;
  /** The code loads this address, as far as the text around it shows. */
  loads: boolean;
  /** The code adds it as a stylesheet. */
  css?: boolean;
  /** An embed with data-src: consent/init.js starts it after consent. */
  waits?: boolean;
}

/** A host can start with a part that code fills in: "https://{s}.tile.example.org", `https://${region}.example.com`. */
const FILLED_IN = /\/\/(?:\$?\{[^{}"'`\s]{1,60}\}[.-]?)+/;
const URL_TEXT = /(["'`])((?:(?:https?|wss?):)?\/\/(?:[^"'`\s/@]{1,80}@)?(?:\$?\{[^{}"'`\s]{1,60}\}[.-]?)*[\w-]+(?:\.[\w-]+)+(?::\d+)?(?:[/?#][^"'`\s\\<>]*)?|\.?(?:[\w-]+\.)+[a-z]{2,}(?:\/[^"'`\s\\<>]*)?)/gi;
/** Unquoted, in styles written in code: @import url(https://...). */
const STYLE_URL = /(?:(@import)\s+)?\burl\(\s*((?:https?:)?\/\/[^"'`()\s\\$]+)\s*\)/gi;
/** Markup in a string or a compiled template: '<iframe src="...' */
const MARKUP_BEFORE = /<(?:iframe|script|embed)\b[^<>]*\bsrc\s*=\s*\\?$/i;
const LOADS_BEFORE = /(?:\.src\s*=[^;]{0,120}|["']?\bsrc["']?\s*[:,]\s*|\b(?:import|importScripts|getScript|loadScript|sendBeacon|WebSocket|EventSource)\s*\(\s*|\b(?:from|import)\s*)$/;
/** Names, not addresses: createElementNS("http://www.w3.org/2000/svg", ...). */
const NAMESPACE = /https?:\/\/www\.w3\.org\/(?:1998|1999|2000)\/[\w/-]*/g;
const LINK_BEFORE = /href["']?\s*(?:[:,]|=(?!=))\s*\\?$/i;
/** Inside escaped markup, as in a code sample: &lt;script src="..."&gt; */
const SAMPLE_BEFORE = /&lt;[a-z](?:(?!&gt;)[^<>]){0,150}$/i;
const PLACEHOLDER = /[?&]id=(?:G|GT|GTM|AW|UA|DC)-X+(?:-X+)?(?:&|$)/;
const CREATES = /createElement(?:NS)?\s*\(/;
const FRAME_OR_SCRIPT = /["'`](?:script|iframe)["'`]/i;

/** The addresses written in code. `whole`: a short script, where a loader and its address can be far apart. */
export function codeUrls(js: string, whole: boolean): CodeUrl[] {
  // "https://pi" + ".vendor.com": one address in two texts.
  const code = withoutNavigation(readCode(js).code).replace(/(["'`])\s*\+\s*\1/g, "").replace(NAMESPACE, "");
  const loader = (s: string) => CREATES.test(s) && FRAME_OR_SCRIPT.test(s) && /\bsrc\b/.test(s);
  const all = whole && loader(code);
  const styles = [...code.matchAll(STYLE_URL)].filter((m) => m[1] || FONT.test(m[2]!)).map((m): CodeUrl => ({ url: m[2]!, loads: true, css: true }));
  return [...styles, ...[...code.matchAll(URL_TEXT)].flatMap((m) => {
    const before = code.slice(Math.max(0, m.index - 160), m.index);
    const stylesheet = () => /["'`]stylesheet["'`]/.test(code.slice(Math.max(0, m.index - 200), m.index + m[0].length + 200));
    if (LINK_BEFORE.test(before)) return stylesheet() ? [{ url: m[2]!, loads: true, css: true }] : [];
    if (/\bdata-src["'`]?\s*[:,]\s*$/.test(before)) return [{ url: m[2]!, loads: true, waits: true }];
    if (SAMPLE_BEFORE.test(before) || PLACEHOLDER.test(m[2]!)) return []; // shown to the reader, not run
    const near = () => /\.m?js(?:[?#]|$)/i.test(m[2]!) && loader(code.slice(Math.max(0, m.index - 800), m.index + 800));
    // An address without "//" ("cdn.x.com/t.js" after a protocol): only when it cannot be a file name.
    const url = whole && /^\.?[\w-]+(?:\.[\w-]+)+\/\S*\.js(?:[?#]|$)/i.test(m[2]!) && !/^[^/]+\.(?:m?js|css|html?|json|php)\//i.test(m[2]!) ? `//${m[2]!.replace(/^\./, "")}` : m[2]!.replace(/\/\/[^/@]*@/, "//").replace(FILLED_IN, "//").replace(/^ws(?=s?:)/i, "http"); // Sentry's address starts with a key
    return [{ url, loads: LOADS_BEFORE.test(before) || MARKUP_BEFORE.test(code.slice(Math.max(0, m.index - 600), m.index)) || all || near() }];
  })];
}

/** Code that waits for an event of another consent manager. Without that manager it never runs. */
export const OLD_EVENTS = /["'`](?:CookiebotOn\w+|CookieConsentDeclaration|OneTrustGroupsUpdated|UC_UI_INITIALIZED|iubenda_\w+)["'`]|\bCookiebotCallback_\w+|\bOptanonWrapper\b|\bCookiebot\s*\??\.\s*consent\b|\b_iub\s*\??\.\s*cs\s*\??\.\s*consent\b/;
