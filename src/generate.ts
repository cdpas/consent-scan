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

export function writeOutputs(result: Result, cfg: Config, cwd = process.cwd()): string {
  const out = join(cwd, cfg.outDir);
  mkdirSync(out, { recursive: true });
  const strings: Record<string, Strings> = {};
  for (const l of cfg.languages) strings[l] = loadStrings(l, cfg, cwd);
  for (const l of cfg.languages) {
    const p = policy(result, strings[l]!, cfg);
    writeFileSync(join(out, `policy.${l}.md`), p.md);
    writeFileSync(join(out, `policy.${l}.html`), p.html);
  }
  const banner = serialize(bannerConfig(result, strings, cfg));
  const bannerVersion = createHash("sha256").update(banner).digest("hex").slice(0, 12);
  writeFileSync(join(out, "banner.config.js"), banner);
  writeFileSync(join(out, "head.html"), headSnippet(result, cfg));
  const labels = strings[cfg.languages[0]!]?.banner;
  writeFileSync(join(out, "init.js"), initModule(result, cfg, labels?.settingsLabel, labels?.embedPlaceholder, bannerVersion, labels?.consentIdLabel));
  writeFileSync(join(out, "theme.css"), themeCss(cfg));
  writeFileSync(join(out, "cookies.json"), manifest(result));
  return out;
}

/** Stable summary of what was found. `check` compares it with the committed copy to catch a stale policy. */
export function manifest(result: Result): string {
  const list = result.services
    .map((s) => ({ id: s.service.id, name: s.service.name, category: s.category, provider: s.service.provider, cookies: s.service.cookies, pages: [...new Set(s.items.map((i) => i.file))].sort() }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return JSON.stringify(list, null, 2) + "\n";
}

/** Is the committed manifest the one this build gives? Git may have changed its line endings on Windows. */
export function manifestIsCurrent(result: Result, cfg: Config, cwd: string): boolean {
  const file = join(cwd, cfg.outDir, "cookies.json");
  return existsSync(file) && readFileSync(file, "utf8").replace(/\r\n/g, "\n") === manifest(result);
}
