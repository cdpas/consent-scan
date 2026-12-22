/**
 * Reading and changing one opening tag, in HTML as people write it: template code inside the tag
 * (PHP, ERB, EJS, Liquid, JSX), ">" inside a value, missing or single quotes, repeated attributes.
 */
import { blank } from "./text.js";

export interface Attr {
  /** Lower-case name. */
  name: string;
  value: string;
  /** Offsets in the tag: the whole attribute, its name, and its value without quotes (-1 when it has none). */
  start: number; end: number; nameEnd: number; valueStart: number; valueEnd: number;
}

const SPACE = /\s/;

/** End of a balanced {...} (JSX, Liquid, Blade), or -1. Quotes and template strings inside are skipped. */
function braces(s: string, i: number, limit: number): number {
  let depth = 0;
  for (; i < limit; i++) {
    const c = s[i]!;
    if (c === "{") depth++;
    else if (c === "}") { if (!--depth) return i + 1; }
    else if (c === '"' || c === "'" || c === "`") {
      let k = i + 1;
      while (k < limit && s[k] !== c && (c === "`" || s[k] !== "\n")) k += s[k] === "\\" ? 2 : 1;
      if (s[k] === c) i = k; // an apostrophe without its pair is just text
    }
  }
  return -1;
}

/** End of template code starting at i (<?...?>, <%...%>, {...}), or -1 when there is none. */
function template(s: string, i: number, limit: number): number {
  const close = s.startsWith("<?", i) ? "?>" : s.startsWith("<%", i) ? "%>" : "";
  if (close) { const e = s.indexOf(close, i + 2); return e >= 0 && e < limit ? e + 2 : -1; }
  return s[i] === "{" ? braces(s, i, limit) : -1;
}

/** Reads the opening tag at i ("<script ..."). `end` is just after its ">". Null when it never closes. */
export function readTag(s: string, i: number): { attrs: Attr[]; end: number } | null {
  const limit = Math.min(s.length, i + 50_000);
  const attrs: Attr[] = [];
  let p = i + 1;
  while (p < limit && /[\w:-]/.test(s[p]!)) p++;
  while (p < limit) {
    const c = s[p]!;
    if (c === ">") return { attrs, end: p + 1 };
    if (SPACE.test(c) || c === "/") { p++; continue; }
    const t = template(s, p, limit);
    if (t > 0) { p = t; continue; }
    if (c === "<" || c === '"' || c === "'" || c === "=") { p++; continue; } // stray character
    const start = p;
    while (p < limit && !SPACE.test(s[p]!) && !"=>/\"'<{".includes(s[p]!)) p++;
    if (p === start) { p++; continue; }
    const nameEnd = p;
    const a: Attr = { name: s.slice(start, p).toLowerCase(), value: "", start, end: p, nameEnd, valueStart: -1, valueEnd: -1 };
    let q = p;
    while (q < limit && SPACE.test(s[q]!)) q++;
    if (s[q] === "=") {
      q++;
      while (q < limit && SPACE.test(s[q]!)) q++;
      const quote = s[q];
      if (quote === '"' || quote === "'") {
        // Template code inside the value may contain the same quote: src="<?= f("x") ?>"
        let e = q + 1;
        while (e < limit && s[e] !== quote) { const k = s[e] === "<" ? template(s, e, limit) : -1; e = k > 0 ? k : e + 1; }
        if (e >= limit) return null;
        a.valueStart = q + 1; a.valueEnd = e; p = e + 1;
      } else {
        let e = q;
        while (e < limit && !SPACE.test(s[e]!) && s[e] !== ">") { const k = template(s, e, limit); e = k > 0 ? k : e + 1; }
        a.valueStart = q; a.valueEnd = e; p = e;
      }
      a.value = s.slice(a.valueStart, a.valueEnd);
      a.end = p;
    }
    attrs.push(a);
  }
  return null;
}

/** The entities people use in addresses and in srcdoc. */
export function decodeEntities(s: string): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", sol: "/", colon: ":", period: "." };
  return s.replace(/&(?:#(\d{1,6})|#x([\da-f]{1,5})|(\w+));/gi, (all, dec?: string, hex?: string, name?: string) =>
    name ? named[name.toLowerCase()] ?? all : String.fromCodePoint(Math.min(0x10ffff, dec ? Number(dec) : parseInt(hex!, 16))));
}

/** Name to value; like browsers, the first of repeated attributes counts. */
export function attrMap(attrs: Attr[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of attrs) if (!(a.name in out)) out[a.name] = a.value;
  return out;
}

/** Edits one opening tag by attribute, keeping everything else as it is written. */
export class TagEdit {
  constructor(public text: string) {}
  private attrs(): Attr[] { return readTag(this.text, 0)?.attrs ?? []; }
  get(name: string): Attr | undefined { return this.attrs().find((a) => a.name === name); }
  has(name: string): boolean { return !!this.get(name); }
  private splice(a: number, b: number, by: string): void { this.text = this.text.slice(0, a) + by + this.text.slice(b); }
  /** Adds attributes right after the tag name. */
  add(code: string): void { this.text = this.text.replace(/^<[\w:-]+/, (m) => `${m} ${code}`); }
  rename(name: string, to: string): void { const a = this.get(name); if (a) this.splice(a.start, a.nameEnd, to); }
  set(name: string, value: string): void {
    const a = this.get(name);
    if (a && a.valueStart >= 0) this.splice(a.valueStart, a.valueEnd, value);
    else if (a) this.splice(a.start, a.end, `${name}="${value}"`);
  }
  /** Removes every copy, with the space before it. */
  remove(name: string): void {
    for (let a = this.get(name); a; a = this.get(name)) {
      let s = a.start;
      while (s > 0 && SPACE.test(this.text[s - 1]!)) s--;
      this.splice(s, a.end, SPACE.test(this.text[a.end] ?? " ") || ">/".includes(this.text[a.end]!) ? "" : " ");
    }
  }
}

/** Data blocks (JSON-LD, import maps, templates) are never run, so they load nothing and must keep their type. Partytown runs its scripts, in a worker. */
export function isDataScript(type: string | undefined): boolean {
  const t = (type ?? "").trim().toLowerCase().split(";")[0]!;
  return !!t && t !== "module" && t !== "text/plain" && t !== "text/partytown" && !/^(?:text|application)\/(?:x-)?(?:java|ecma|live|j)script[\d.]*$/.test(t) && !/[{<]/.test(t);
}

/**
 * Commented-out markup loads nothing: blank it out, keeping every offset. Inside <script>, "<!--" is an old way
 * to hide code from very old browsers and the code does run, so script contents are left alone.
 */
export function blankHtmlComments(s: string): string {
  return s.replace(/<script\b[^>]*\/>|<script\b[\s\S]*?<\/script|<!--[\s\S]*?-->/gi, (c) => (c.startsWith("<!--") ? blank(c) : c));
}
