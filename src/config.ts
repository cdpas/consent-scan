import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { PHP_LOG_FILE } from "./php-log.js";
import type { Config, ConsentLog } from "./types.js";

export const CONFIG_FILE = "consent.config.json";

export const DEFAULT_CONFIG: Config = {
  siteUrl: "https://example.com",
  buildDir: "",
  languages: ["en"],
  i18nDir: "",
  outDir: "consent",
  controller: { name: "Your company", address: "Your address", email: "privacy@example.com" },
  ignore: [],
  hosts: {},
  services: {},
  googleConsentMode: "auto",
  globalPrivacyControl: true,
  floatingButton: true,
  policyUrl: "",
  theme: {},
  imageHosts: "warn",
  runtime: { check: true, acceptSelector: '.cm__btn[data-role="all"]', rejectSelector: '.cm__btn[data-role="necessary"]', pages: [], maxPages: 6, wait: 3000, necessaryStorage: [] },
  blocking: "detect",
  cookieDatabaseUrl: "https://raw.githubusercontent.com/jkwakman/Open-Cookie-Database/master/open-cookie-database.csv",
  maxCookiesPerService: 15
};

/** Fills in what "php": true implies, and refuses values that would end up wrong in the script or the policy. */
function consentLog(log: Partial<ConsentLog>): ConsentLog {
  const full = { ...(log.php ? { endpoint: `/${PHP_LOG_FILE}`, keepMonths: 36 } : { endpoint: "" }), ...log };
  if (full.keepMonths !== undefined && !(Number.isInteger(full.keepMonths) && full.keepMonths >= 0)) throw new Error(`${CONFIG_FILE}: "keepMonths" must be a whole number of months, or 0 to keep everything.`);
  if (full.ipHeader && !/^[A-Za-z][A-Za-z-]*$/.test(full.ipHeader)) throw new Error(`${CONFIG_FILE}: "ipHeader" must be the name of a header, such as "CF-Connecting-IP".`);
  return full;
}

/** The "controller" of a new config: the policy must not go online with it. */
export const isExampleController = (c: Config["controller"]): boolean => c?.name === DEFAULT_CONFIG.controller.name || c?.email === DEFAULT_CONFIG.controller.email;

export function loadConfig(cwd = process.cwd()): Config {
  const p = join(cwd, CONFIG_FILE);
  if (!existsSync(p)) return { ...DEFAULT_CONFIG };
  let user: Partial<Config>;
  try { user = JSON.parse(readFileSync(p, "utf8")); } catch (e) { throw new Error(`${CONFIG_FILE} is not valid JSON: ${(e as Error).message}`); }
  return {
    ...DEFAULT_CONFIG, ...user,
    runtime: { ...DEFAULT_CONFIG.runtime, ...(user.runtime ?? {}) },
    ...(user.consentLog ? { consentLog: consentLog(user.consentLog) } : {}),
  };
}

export function saveConfig(cfg: Config, cwd = process.cwd()): void {
  writeFileSync(join(cwd, CONFIG_FILE), JSON.stringify(cfg, null, 2) + "\n");
}

export function findBuildDir(cfg: Config, cwd = process.cwd()): string {
  if (cfg.buildDir) return resolve(cwd, cfg.buildDir);
  for (const d of ["dist", "build", "out", "public", "_site"]) if (existsSync(join(cwd, d))) return join(cwd, d);
  return "";
}
