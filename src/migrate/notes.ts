/**
 * What the build cannot show and the owner has to check: form services that receive visitor data, what is inside
 * Google Tag Manager, and code that saves data in the browser. These are notes: nothing here is wrong by itself.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PKG_ROOT } from "../paths.js";
import { blankHtmlComments } from "../tags.js";
import { escapeRegExp, lineCol } from "../text.js";
import { blankJsComments, codeOnly } from "../js.js";
import { browserCode } from "./shared.js";
import type { Note } from "./types.js";

const FORMS = (JSON.parse(readFileSync(join(PKG_ROOT, "data", "forms.json"), "utf8")) as { name: string; match: string[] }[])
  .map(({ name, match }) => ({ name, re: new RegExp(match.map((m) => (/^\w/.test(m) ? "(?<![\\w-])" : "") + escapeRegExp(m)).join("|")) }));
const GTM_ID = /(?<![\w-])GTM-[A-Z0-9]{4,}(?![\w-])/g;

/** Code that writes to browser storage. The first group is the key, when it is written there as text. */
const STORAGE = [
  /\b(?:localStorage|sessionStorage)\s*\.\s*setItem\s*\(\s*(?:["'`]([^"'`]*)["'`])?/g,
  /\b(?:localStorage|sessionStorage)\s*\[\s*(?:["'`]([^"'`]*)["'`]|[\w$.]+)\s*\]\s*=(?!=)/g,
  /\b(?:localStorage|sessionStorage)\s*\.\s*(?!setItem|getItem|removeItem|clear|key|length)([A-Za-z_$][\w$]*)\s*=(?!=)/g,
  /\bdocument\s*\.\s*cookie\s*=(?!=)\s*(?:["'`]([\w.-]+)=)?/g,
  /\bCookies\s*\.\s*set\s*\(\s*(?:["'`]([^"'`]*)["'`])?/g,
  /\b(?:useCookie|useLocalStorage|useSessionStorage|useStorage)\s*(?:<[^()]*>)?\s*\(\s*(?:["'`]([^"'`]*)["'`])?/g,
];

/** The parts of the code that run only after consent: the arguments of whenAllowed(...). */
function waitingRanges(code: string): [number, number][] {
  const plain = codeOnly(code);
  return [...plain.matchAll(/\bwhenAllowed\s*\(/g)].map((m) => {
    let i = m.index! + m[0].length;
    for (let depth = 1; i < plain.length && depth; i++) depth += plain[i] === "(" ? 1 : plain[i] === ")" ? -1 : 0;
    return [m.index!, i];
  });
}

export function notesInFile(file: string, text: string): Note[] {
  const visible = blankJsComments(blankHtmlComments(text));
  const notes: Note[] = [];
  const add = (kind: Note["kind"], name: string, i: number) => {
    if (!notes.some((n) => n.kind === kind && n.name === name)) notes.push({ kind, name, file, line: lineCol(text, i).line });
  };
  for (const { name, re } of FORMS) {
    const m = re.exec(visible);
    if (m) add("form", name, m.index);
  }
  for (const m of visible.matchAll(GTM_ID)) add("tag-manager", m[0], m.index!);
  for (const { start, code, waits } of browserCode(file, text)) {
    if (waits.length) continue;
    const js = blankJsComments(text.slice(start, start + code.length));
    if (!/[sS]torage|cookie|Cookies/.test(js)) continue;
    const waiting = waitingRanges(js);
    for (const re of STORAGE) for (const m of js.matchAll(re))
      if (!waiting.some(([a, b]) => m.index! > a && m.index! < b)) add("storage", m[1] ?? "", start + m.index!);
  }
  return notes;
}
