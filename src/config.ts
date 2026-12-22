import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CATEGORIES, SERVICES } from "./classify.js";
import { CLOUDFLARE_LOG_ADDRESS, PHP_LOG_FILE } from "./consent-log.js";
import type { Config, ConsentLog } from "./types.js";

export const CONFIG_FILE = "consent.config.json";

export const DEFAULT_CONFIG: Config = {
  siteUrl: "https://example.com",
  buildDir: "",
  languages: ["en"],
  bannerLanguage: "browser",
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
  runtime: { check: true, acceptSelector: '.cm__btn[data-role="all"]', rejectSelector: '.cm__btn[data-role="necessary"]', pages: [], maxPages: 10, wait: 3000, necessaryStorage: [] },
  blocking: "detect",
  cookieDatabaseUrl: "https://raw.githubusercontent.com/jkwakman/Open-Cookie-Database/master/open-cookie-database.csv",
  maxCookiesPerService: 15
};

/** Fills in what "php": true or "cloudflare": true implies, and refuses values that would end up wrong in the script or the policy. */
function consentLog(log: Partial<ConsentLog>, siteUrl = ""): ConsentLog {
  if (log.php && log.cloudflare) throw new Error(`${CONFIG_FILE}: "consentLog" can have "php" or "cloudflare", not both.`);
  const folder = URL.canParse(siteUrl) ? new URL(siteUrl).pathname.replace(/\/$/, "") : ""; // a site in https://my-site.com/shop
  const own = log.php ? `${folder}/${PHP_LOG_FILE}` : log.cloudflare ? CLOUDFLARE_LOG_ADDRESS : undefined;
  const full = { ...(own ? { endpoint: own, keepMonths: 36 } : { endpoint: "" }), ...log };
  if (full.keepMonths !== undefined && !(Number.isInteger(full.keepMonths) && full.keepMonths >= 0)) throw new Error(`${CONFIG_FILE}: "keepMonths" must be a whole number of months, or 0 to keep everything.`);
  if (full.ipHeader && !/^[A-Za-z][A-Za-z-]*$/.test(full.ipHeader)) throw new Error(`${CONFIG_FILE}: "ipHeader" must be the name of a header, such as "CF-Connecting-IP".`);
  return full;
}

/** The "controller" of a new config: the policy must not go online with it. */
export const isExampleController = (c: Config["controller"]): boolean => c?.name === DEFAULT_CONFIG.controller.name || c?.email === DEFAULT_CONFIG.controller.email;

/** Names that nothing reads: a typing mistake there would silently change what is checked. Keys that start with "$" or "_" are yours. */
function configMistakes(user: Partial<Config>): string[] {
  const unknown = (o: object | undefined, known: string[], where: string) => Object.keys(o ?? {}).filter((k) => !/^[$_]/.test(k) && !known.includes(k)).map((k) => `"${k}"${where} is not a setting (${known.join(", ")}).`);
  const categories = (where: string, o: Record<string, { category?: string }> = {}, required: boolean) => Object.entries(o)
    .filter(([k, v]) => !/^[$_]/.test(k) && (v?.category === undefined ? required : !(CATEGORIES as string[]).includes(v.category)))
    .map(([k, v]) => `"${k}" under "${where}" has ${v?.category === undefined ? "no category" : `the category "${v.category}"`}. Use one of: ${CATEGORIES.join(", ")}.`);
  return [
    ...(["browser", "page", undefined].includes(user.bannerLanguage) ? [] : ['"bannerLanguage" can be "browser" or "page".']),
    ...unknown(user, [...Object.keys(DEFAULT_CONFIG), "consentLog"], ""),
    ...unknown(user.runtime, Object.keys(DEFAULT_CONFIG.runtime), ' under "runtime"'),
    ...unknown(user.consentLog, ["endpoint", "php", "cloudflare", "keepMonths", "ipHeader"], ' under "consentLog"'),
    ...Object.keys(user.services ?? {}).filter((id) => !/^[$_]/.test(id) && !SERVICES.some((s) => s.id === id)).map((id) => `"${id}" under "services" is not a known service. Ids: https://github.com/cdpas/consent-scan/blob/main/data/services.json. Other companies go under "hosts".`),
    ...categories("hosts", user.hosts, true), ...categories("services", user.services, false),
  ];
}

export function loadConfig(cwd = process.cwd()): Config {
  const p = join(cwd, CONFIG_FILE);
  if (!existsSync(p)) return { ...DEFAULT_CONFIG };
  let user: Partial<Config>;
  try { user = JSON.parse(readFileSync(p, "utf8")); } catch (e) { throw new Error(`${CONFIG_FILE} is not valid JSON: ${(e as Error).message}`); }
  const mistakes = configMistakes(user);
  if (mistakes.length) throw new Error(`${CONFIG_FILE}: ${mistakes.join(" ")}`);
  return {
    ...DEFAULT_CONFIG, ...user,
    runtime: { ...DEFAULT_CONFIG.runtime, ...(user.runtime ?? {}) },
    ...(user.consentLog ? { consentLog: consentLog(user.consentLog, user.siteUrl) } : {}),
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
