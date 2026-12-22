/** Writes the generated files (banner, policy, cookie list) into consent/. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { bannerConfig, headSnippet, initModule, serialize, themeCss } from "./banner.js";
import { PKG_ROOT } from "./paths.js";
import { policy } from "./policy.js";
import type { Config, Result, Strings } from "./types.js";

export function loadStrings(lang: string, cfg: Config, cwd: string): Strings {
  const custom = cfg.i18nDir ? join(resolve(cwd, cfg.i18nDir), `${lang}.json`) : "";
  const file = custom && existsSync(custom) ? custom : join(PKG_ROOT, "i18n", `${lang}.json`);
  if (!existsSync(file)) throw new Error(`No translation file for "${lang}". See docs/adding-a-language.md`);
  return JSON.parse(readFileSync(file, "utf8"));
}

/** Every generated file and its content. */
export function outputs(result: Result, cfg: Config, cwd: string): Record<string, string> {
  const strings = Object.fromEntries(cfg.languages.map((l) => [l, loadStrings(l, cfg, cwd)]));
  const files: Record<string, string> = {};
  for (const [l, t] of Object.entries(strings)) {
    const p = policy(result, t, cfg);
    files[`policy.${l}.md`] = p.md;
    files[`policy.${l}.html`] = p.html;
  }
  const banner = serialize(bannerConfig(result, strings, cfg));
  const bannerVersion = createHash("sha256").update(banner).digest("hex").slice(0, 12);
  return {
    ...files,
    "banner.config.js": banner,
    "head.html": headSnippet(result, cfg),
    "init.js": initModule(result, cfg, strings, bannerVersion),
    "theme.css": themeCss(cfg),
    "cookies.json": manifest(result),
  };
}

/** Writes the generated files; with `onlyMissing`, the ones that exist stay as they are. */
export function writeOutputs(result: Result, cfg: Config, cwd = process.cwd(), onlyMissing = false): string {
  const out = join(cwd, cfg.outDir);
  mkdirSync(out, { recursive: true });
  for (const [name, content] of Object.entries(outputs(result, cfg, cwd))) {
    const file = join(out, name);
    if (!onlyMissing || !existsSync(file)) writeFileSync(file, content);
  }
  return out;
}

/** What was found, for people and for `check`. Stylesheets are left out of "pages": their names change with every build. */
export function manifest(result: Result): string {
  const list = result.services
    .map((s) => ({ id: s.service.id, name: s.service.name, category: s.category, provider: s.service.provider, cookies: s.service.cookies, pages: [...new Set(s.items.map((i) => i.file))].filter((f) => !f.endsWith(".css")).sort() }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  return JSON.stringify(list, null, 2) + "\n";
}

/**
 * Compares consent/ with what this build gives. "stale": other services or cookies, or no policy for a language.
 * "differs": same services, but made with other settings or another version of consent-scan. A page more or less changes nothing.
 */
export function outputState(result: Result, cfg: Config, cwd: string): "current" | "differs" | "stale" {
  const read = (name: string) => { // Git may have changed the line endings on Windows
    const file = join(cwd, cfg.outDir, name);
    return existsSync(file) ? readFileSync(file, "utf8").replace(/\r\n/g, "\n") : undefined;
  };
  const services = (json: string | undefined) => {
    try { return JSON.stringify(JSON.parse(json ?? "").map(({ pages: _, ...s }: { pages: string[] }) => s)); } catch { return ""; }
  };
  if (services(read("cookies.json")) !== services(manifest(result))) return "stale";
  if (cfg.languages.some((l) => read(`policy.${l}.html`) === undefined && read(`policy.${l}.md`) === undefined)) return "stale";
  const undated = (s: string) => s.replace(/\d{4}-\d{2}-\d{2}/g, "");
  const same = Object.entries(outputs(result, cfg, cwd)).every(([name, content]) => {
    const now = read(name);
    return now === undefined || name === "cookies.json" || undated(now) === undated(content);
  });
  return same ? "current" : "differs";
}
