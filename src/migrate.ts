/**
 * `consent-scan migrate`: find the places in the *source* code (not the build) that load a third-party
 * service before consent, say how to change each one, and change the simple ones with --fix.
 *
 * migrate/markup.ts reads tags, migrate/code.ts reads JavaScript, migrate/shared.ts keeps scripts that other
 * code depends on, migrate/fix.ts changes tags.
 */
import { existsSync, writeFileSync } from "node:fs";
import { extname, relative, resolve } from "node:path";
import { findInCode } from "./migrate/code.js";
import { findInCss } from "./migrate/css.js";
import { CODE, MARKUP, STYLES, readText, sourceFiles } from "./migrate/files.js";
import { applyFixes } from "./migrate/fix.js";
import { findInMarkup } from "./migrate/markup.js";
import { notesInFile } from "./migrate/notes.js";
import { keepSharedScripts } from "./migrate/shared.js";
import type { Finding, MigrateOptions, Note } from "./migrate/types.js";
import { groupBy, slashes } from "./text.js";
import type { Config } from "./types.js";

export type { Finding, FindingKind, MigrateOptions, Note } from "./migrate/types.js";

const byPlace = (a: Finding, b: Finding) => a.line - b.line || a.col - b.col;

export function findInFile(file: string, text: string, cfg: Config): Finding[] {
  const ext = extname(file).toLowerCase();
  if (STYLES.has(ext)) return findInCss(file, text, { start: 0, text }, cfg);
  const { findings, blocks } = MARKUP.has(ext) ? findInMarkup(file, ext, text, cfg)
    : { findings: [], blocks: CODE.has(ext) ? [{ start: 0, text }] : [] };
  return [...findings, ...blocks.flatMap((b) => findInCode(file, text, b, cfg))].sort(byPlace);
}

/** One line per package: the place to change is where it starts, the other imports only use it. */
function mergePackages(findings: Finding[]): Finding[] {
  const drop = new Set<Finding>();
  for (const list of groupBy(findings.filter((f) => f.package), (f) => f.package!).values()) {
    const [main, ...others] = list.sort((a, b) => Number(!!b.starts) - Number(!!a.starts));
    if (!main || !others.length) continue;
    others.forEach((f) => drop.add(f));
    main.message += ` (Also imported in ${others.length} other file(s): ${others.slice(0, 3).map((f) => f.file).join(", ")}${others.length > 3 ? ", ..." : ""}. Change only the place where it starts.)`;
  }
  return findings.filter((f) => !drop.has(f));
}

export interface MigrateResult {
  findings: Finding[];
  /** Form services, tag managers and browser storage: for the policy, not places to change. */
  notes: Note[];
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
      const rel = slashes(relative(cwd, p) || p);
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
  const notes = [...texts].flatMap(([rel, text]) => notesInFile(rel, text));
  return { findings: mergePackages(all).sort((a, b) => a.file.localeCompare(b.file) || byPlace(a, b)), notes, fixedFiles, skipped };
}
