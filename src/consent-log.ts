/** The consent log on the site's own hosting: "php": true puts one file into the build folder, "cloudflare": true one into functions/. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PKG_ROOT } from "./paths.js";
import type { Config } from "./types.js";

export const PHP_LOG_FILE = "consent-log.php";
const TEMPLATE = join(PKG_ROOT, "templates", "consent-log", "php", PHP_LOG_FILE);
/** Cloudflare Pages turns this file, in the root of the repository, into the address /consent-log. */
export const CLOUDFLARE_LOG_FILE = "functions/consent-log.js";
export const CLOUDFLARE_LOG_ADDRESS = "/consent-log";
const WORKER = join(PKG_ROOT, "templates", "consent-log", "cloudflare-worker", "worker.js");
const OURS = "// consent-scan consent log";

/** Copies the script next to the built pages, with the owner's settings. False when the config does not ask for it. */
export function addPhpLog(cfg: Config, buildDir: string): boolean {
  if (!cfg.consentLog?.php) return false;
  const code = readFileSync(TEMPLATE, "utf8")
    .replace(/(const KEEP_MONTHS = )\d+/, `$1${cfg.consentLog.keepMonths}`)
    .replace(/(const IP_HEADER = ')/, `$1${cfg.consentLog.ipHeader ?? ""}`);
  writeFileSync(join(buildDir, PHP_LOG_FILE), code);
  return true;
}

const cloudflareCode = (cfg: Config): string => readFileSync(WORKER, "utf8").replace(/(const KEEP_MONTHS = )\d+/, `$1${cfg.consentLog!.keepMonths}`);

/** Writes the function for Cloudflare. False when the config does not ask for it. */
export function writeCloudflareLog(cfg: Config, cwd: string): boolean {
  if (!cfg.consentLog?.cloudflare) return false;
  const file = join(cwd, CLOUDFLARE_LOG_FILE);
  if (existsSync(file) && !readFileSync(file, "utf8").startsWith(OURS)) throw new Error(`${CLOUDFLARE_LOG_FILE} is not from consent-scan, so it was not replaced. Rename your file, or remove "cloudflare" under "consentLog".`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, cloudflareCode(cfg));
  return true;
}

/** Is the committed function the one that this config and version give? */
export function cloudflareLogState(cfg: Config, cwd: string): "current" | "differs" | "missing" {
  if (!cfg.consentLog?.cloudflare) return "current";
  const file = join(cwd, CLOUDFLARE_LOG_FILE);
  if (!existsSync(file)) return "missing";
  return readFileSync(file, "utf8").replace(/\r\n/g, "\n") === cloudflareCode(cfg) ? "current" : "differs";
}
