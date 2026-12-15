import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const CONFIG_FILE = "consent.config.json";

export const DEFAULT_CONFIG = {
  siteUrl: "https://example.com",
  buildDir: "",
  languages: ["en"],
  i18nDir: "",
  outDir: "consent",
  controller: { name: "Your company", address: "Your address", email: "privacy@example.com" },
  ignore: [],
  hosts: {},
  services: {}
};

export function loadConfig(cwd = process.cwd()) {
  const p = join(cwd, CONFIG_FILE);
  if (!existsSync(p)) return { ...DEFAULT_CONFIG, _missing: true };
  return { ...DEFAULT_CONFIG, ...JSON.parse(readFileSync(p, "utf8")) };
}

export function saveConfig(cfg, cwd = process.cwd()) {
  const { _missing, ...rest } = cfg;
  writeFileSync(join(cwd, CONFIG_FILE), JSON.stringify(rest, null, 2) + "\n");
}

export function findBuildDir(cfg, cwd = process.cwd()) {
  if (cfg.buildDir) return join(cwd, cfg.buildDir);
  for (const d of ["dist", "build", "out", "public", "_site"]) if (existsSync(join(cwd, d))) return join(cwd, d);
  return "";
}
