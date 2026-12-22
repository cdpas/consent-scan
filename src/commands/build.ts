/** The commands that read the build folder and list or write: scan and generate. */
import { classify } from "../classify.js";
import { CONFIG_FILE, loadConfig } from "../config.js";
import { CLOUDFLARE_LOG_FILE, writeCloudflareLog } from "../consent-log.js";
import { missingTexts, writeOutputs } from "../generate.js";
import { enrich, loadDb } from "../ocdb.js";
import { scanDir } from "../scan.js";
import type { Config, Out, Result } from "../types.js";
import { buildFolder } from "./folder.js";

export function read(args: string[], cwd: string): { cfg: Config; dir: string; result: Result } {
  const cfg = loadConfig(cwd);
  const dir = buildFolder(args, cfg, cwd);
  if (!dir) throw new Error(`No build folder found. Build the site first or set buildDir in ${CONFIG_FILE} (or use --dir).`);
  return { cfg, dir, result: enrich(classify(scanDir(dir), cfg), loadDb(cfg, cwd)) };
}

export function scan(args: string[], cwd: string, out: Out): number {
  const { dir, result } = read(args, cwd);
  if (args.includes("--json")) {
    out.log(JSON.stringify({ services: result.services.map((s) => ({ id: s.service.id, category: s.category })), unclassified: result.unclassified.map((u) => u.host) }, null, 2));
    return 0;
  }
  out.log(`Scanned ${dir}`);
  for (const s of result.services) out.log(`  [${s.category}] ${s.service.name}  (${new Set(s.items.map((i) => i.file)).size} page(s))`);
  for (const u of result.images) out.log(`  [image host] ${u.host}  (${u.items.length} image(s))`);
  for (const u of result.unclassified) out.log(`  [UNCLASSIFIED] ${u.host}  e.g. ${u.items[0]?.tag} on ${u.items[0]?.file}`);
  if (!result.services.length && !result.unclassified.length) out.log("  no third-party resources found");
  return 0;
}

export function generate(args: string[], cwd: string, out: Out): number {
  const { cfg, result } = read(args, cwd);
  out.log(`Wrote ${writeOutputs(result, cfg, cwd)}`);
  if (writeCloudflareLog(cfg, cwd)) out.log(`Wrote ${CLOUDFLARE_LOG_FILE}: the consent log for Cloudflare. It needs a D1 database once, see docs/consent-log.md.`);
  if (!loadDb(cfg, cwd)) out.log(`Note: using the short built-in cookie list. Run "npx consent-scan update-db" to fill cookie names and durations from the Open Cookie Database.`);
  if (!cfg.policyUrl) out.log(`Note: set "policyUrl" in ${CONFIG_FILE} to the address of your privacy or cookie page, and the banner links to it.`);
  for (const l of cfg.languages) {
    const missing = missingTexts(l, cfg, cwd);
    if (missing.length) out.log(`Note: ${cfg.i18nDir}/${l}.json does not have ${missing.join(", ")}: shown in English.`);
  }
  out.log("Read the policy before you publish it: it lists what the build shows, not what happens on your server or in your forms.");
  if (result.unclassified.length) out.log(`Warning: ${result.unclassified.length} unclassified host(s); add them to "hosts" in ${CONFIG_FILE}.`);
  return 0;
}
