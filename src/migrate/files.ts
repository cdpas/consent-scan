/** Which source files `migrate` reads, and reading them without damaging anything. */
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import type { Config } from "../types.js";
import type { MigrateOptions } from "./types.js";

export const MARKUP = new Set([".html", ".htm", ".astro", ".vue", ".svelte", ".jsx", ".tsx", ".md", ".mdx", ".njk", ".liquid", ".hbs", ".handlebars", ".php", ".erb", ".twig", ".ejs", ".cshtml"]);
export const CODE = new Set([".js", ".mjs", ".cjs", ".ts", ".mts", ".cts", ".jsx", ".tsx"]);
export const STYLES = new Set([".css", ".scss", ".sass", ".less", ".pcss"]);
/** Files where a tag can be a component (<Script>) or close itself (<script ... />). */
export const COMPONENTS = new Set([".jsx", ".tsx", ".astro", ".vue", ".svelte", ".mdx"]);
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "out", "_site", "coverage", "vendor", "bower_components"]);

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
    if (!(MARKUP.has(ext) || CODE.has(ext) || STYLES.has(ext)) || /\.min\.(?:js|css)$|\.d\.ts$/.test(name) || st.size > 2_000_000) return;
    if (/\.(test|spec|e2e|cy)\.[cm]?[jt]sx?$/.test(name) || /^(readme|changelog|contributing|license|code_of_conduct|security)\b/i.test(name)) return;
    out.push(p);
  };
  for (const p of opts.paths?.length ? opts.paths : ["."]) visit(resolve(cwd, p), true);
  return [...new Set(out)];
}

/** The text of a file, or null when it is not UTF-8 (writing it back would damage it) or cannot be read. */
export function readText(p: string): string | null {
  try {
    const b = readFileSync(p);
    const t = b.toString("utf8");
    return b.includes(0) || !Buffer.from(t, "utf8").equals(b) ? null : t;
  } catch { return null; }
}
