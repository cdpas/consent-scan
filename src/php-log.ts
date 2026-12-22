/** The consent log for PHP hosting: "consentLog": {"php": true} puts one PHP file into the build folder. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PKG_ROOT } from "./paths.js";
import type { Config } from "./types.js";

export const PHP_LOG_FILE = "consent-log.php";
const TEMPLATE = join(PKG_ROOT, "templates", "consent-log", "php", PHP_LOG_FILE);

/** Copies the script next to the built pages, with the owner's settings. False when the config does not ask for it. */
export function addPhpLog(cfg: Config, buildDir: string): boolean {
  if (!cfg.consentLog?.php) return false;
  const code = readFileSync(TEMPLATE, "utf8")
    .replace(/(const KEEP_MONTHS = )\d+/, `$1${cfg.consentLog.keepMonths}`)
    .replace(/(const IP_HEADER = ')/, `$1${cfg.consentLog.ipHeader ?? ""}`);
  writeFileSync(join(buildDir, PHP_LOG_FILE), code);
  return true;
}
