/**
 * Code shared between scripts: a script that waits for consent takes its globals with it, so --fix must
 * leave it alone when other code needs them.
 */
import { extname } from "node:path";
import { attrMap, blankHtmlComments, isDataScript, readTag } from "../tags.js";
import { lineCol } from "../text.js";
import { CODE, STYLES } from "./files.js";
import { codeOnly } from "../js.js";
import { unguardedUse } from "./js.js";
import type { Finding } from "./types.js";

interface Region { file: string; start: number; code: string; /** Categories the code waits for. */ waits: string[]; /** Part of a complete HTML page, so other complete pages never share its globals. */ page?: boolean }

const isPage = (file: string, text: string) => /\.html?$/i.test(file) && /<html\b/i.test(text);

/** The parts of a file that run in the browser and could use a global of an inline script. */
export function browserCode(file: string, text: string): Region[] {
  const ext = extname(file).toLowerCase();
  if (STYLES.has(ext)) return [];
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

/**
 * A script that waits for consent takes everything it creates with it. When other code needs one of its globals
 * without that consent, --fix must not touch it: report where it is used instead.
 */
export function keepSharedScripts(findings: Finding[], texts: Map<string, string>): void {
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
      if (f.library) f.message += ` Not changed by --fix: ${r.file}:${line} uses "${hit.name}" from it and has to wait too. Add type="text/plain" data-category="${f.category}" to that script (for a click: check if (window.${hit.name.split(".")[0]}) first), then run --fix again.`;
      else f.message += ` Not changed by --fix: ${r.file}:${line} uses "${hit.name}" from this script and would fail without that consent. Move shared code into its own script that always runs, or check there that it exists (if (window.${hit.name}) ...), then run --fix again.`;
      changed = true;
      break;
    }
  }
}
