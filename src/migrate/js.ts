/** Reading JavaScript without a parser: comments and strings blanked out, names it creates and uses. */
import { blank } from "../text.js";

export function blankJsComments(s: string): string {
  return s
    .replace(/\/\*[\s\S]*?\*\//g, (c) => blank(c))
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (c, pre: string) => pre + " ".repeat(c.length - pre.length));
}

/** Same length, without comments and quoted strings, so names in text do not count as code. */
export function codeOnly(js: string): string {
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

/** Offset of the first use of a global that would fail when the global does not exist, or -1. */
export function unguardedUse(code: string, name: string): number {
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
