/** The commands that read the build folder: scan, generate and check. */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { classify } from "../classify.js";
import { CONFIG_FILE, isExampleController, loadConfig } from "../config.js";
import { missingTexts, outputState, writeOutputs } from "../generate.js";
import { enrich, loadDb } from "../ocdb.js";
import { addPhpLog, PHP_LOG_FILE } from "../php-log.js";
import { scanDir, walk } from "../scan.js";
import { groupBy } from "../text.js";
import type { Config, Out, Result } from "../types.js";
import { buildFolder } from "./folder.js";

function read(args: string[], cwd: string): { cfg: Config; dir: string; result: Result } {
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

function howToBlock(tag: string, id: string): string {
  const key = id.startsWith("host:") ? `"${id.slice(5)}" under "hosts"` : `"${id}" under "services"`;
  if (tag === "script") return `Block it until consent: add type="text/plain" data-category="...".`;
  if (tag === "iframe") return `Block it until consent: use data-src instead of src (without a lazy-loading class).`;
  if (tag === "js") return `Start it inside consentScan.whenAllowed("...", () => { ... }). If it already waits, say so with "include": true for ${key} in ${CONFIG_FILE}, and let "consent-scan runtime" confirm it in a browser.`;
  if (tag === "css" || tag === "link") return `Host these files on your own site (for Google Fonts: Fontsource, or download them). Or set the category of ${key} to "necessary" in ${CONFIG_FILE} if you accept that.`;
  if (tag === "img") return `An image cannot wait for consent: remove it (the script version records the same visit), or add it from consentScan.whenAllowed("...", ...).`;
  return `Load it from your own site, or add it from consentScan.whenAllowed("...", ...).`;
}

export function check(args: string[], cwd: string, out: Out): number {
  if (!existsSync(join(cwd, CONFIG_FILE))) {
    out.error(`consent-scan: no ${CONFIG_FILE} in ${cwd}. Create it once with "npx consent-scan init", then run "npm run consent:build" and commit both.`);
    return 1;
  }
  const { cfg, dir, result } = read(args, cwd);
  if (!walk(dir).length) {
    out.error(`consent-scan: no HTML pages in ${dir}, so there is nothing to check. Build the site first, or set buildDir in ${CONFIG_FILE} to the folder with the built pages.`);
    return 1;
  }
  if (addPhpLog(cfg, dir)) out.log(`consent-scan: added ${PHP_LOG_FILE} (consent log) to the build.`);
  let bad = 0;
  for (const u of result.unclassified) { out.error(`consent-scan: unclassified third-party host ${u.host} (${u.items[0]?.tag} in ${u.items[0]?.file}). Add it to "hosts" with a category in ${CONFIG_FILE}, or to "ignore" if it is your own server.`); bad++; }
  if (result.images.length) out.log(`consent-scan: note: ${result.images.length} host(s) only serve images (${result.images.map((i) => i.host).join(", ")}). They see the visitor IP address and could set cookies. If you do not know one of them, add it to "hosts". "imageHosts": "fail" in ${CONFIG_FILE} makes that required.`);
  if (result.mentioned.length) out.log(`consent-scan: note: your JavaScript also names ${result.mentioned.length} host(s) that the check does not know: ${result.mentioned.slice(0, 12).join(", ")}${result.mentioned.length > 12 ? ", ..." : ""}. Links are fine: add those to "ignore" in ${CONFIG_FILE}. A tracker must wait for consent and belongs in "hosts". "consent-scan runtime" shows which ones the pages contact.`);
  if (result.configured.length) out.log(`consent-scan: warning: the site has settings for ${result.configured.join(", ")}, but the check did not find what loads it (a tag manager, or a copy on your own domain?), so it cannot say that it waits for consent. Check it with "consent-scan runtime".`);
  for (const u of result.undecided) { out.error(`consent-scan: ${u.name} needs your decision: ${u.reason}. Under "services" in ${CONFIG_FILE}, set "${u.id}": {"category": "preferences"} and load it after consent, or {"category": "necessary"} if you have checked that your site may use it without.`); bad++; }
  for (const t of result.turnedOff) out.log(`consent-scan: warning: the site loads ${t.service.name} without consent (${t.items[0]!.tag} in ${t.items[0]!.file}), but "enabled": false in ${CONFIG_FILE} hides it from this check, the banner and the policy. Use that only for something that is not this service.`);
  if (isExampleController(cfg.controller)) out.log(`consent-scan: warning: "controller" in ${CONFIG_FILE} still has the example name or address, and the policy shows it.`);
  // One line per service and problem, with the number of pages and an example.
  const where = (files: string[]) => { const u = [...new Set(files)]; return u.length > 1 ? `on ${u.length} pages, e.g. ${u[0]}` : `in ${u[0]}`; };
  for (const g of groupBy(result.unblocked, (b) => b.service.id + b.item.tag).values()) {
    const b = g[0]!;
    out.error(`consent-scan: ${b.service.name} ${b.item.tag === "js" ? "is started by your own JavaScript, and the check cannot see that it waits for consent" : "loads before consent"} (${b.item.tag} ${where(g.map((x) => x.item.file))}). ${howToBlock(b.item.tag, b.service.id)}`);
    bad++;
  }
  for (const g of groupBy(result.mismatched, (m) => m.service.id + m.item.categories.join()).values()) {
    const m = g[0]!;
    out.error(`consent-scan: ${m.service.name} is listed as "${m.category}" but waits for "${m.item.categories.join(", ")}" consent (${m.item.tag} ${where(g.map((x) => x.item.file))}). Use the same category in the page, or change it under "services" in ${CONFIG_FILE}.`);
    bad++;
  }
  const state = bad ? "current" : outputState(result, cfg, cwd);
  if (state === "stale") {
    out.error(`consent-scan: ${cfg.outDir}/ is missing or out of date (the site now loads different services, or a language is new). Run "npm run consent:build" and commit ${cfg.outDir}/.`);
    bad++;
  }
  if (state === "differs") out.log(`consent-scan: note: ${cfg.outDir}/ was generated with other settings or another version. Run "npm run consent:build" to refresh the banner and the policy.`);
  if (result.externalBlocking) out.log(`consent-scan: note: blocking is done by ${result.externalBlocking} in the browser. It cannot be verified in the static HTML, so "loads before consent" is not reported. Set "blocking": "manual" in ${CONFIG_FILE} to check the markup instead.`);
  const nec = result.services.filter((s) => s.category === "necessary").length;
  const open = result.configured.length;
  const waiting = result.services.length - nec - open;
  const word = result.services.filter((s) => s.items.some((i) => i.tag === "js" && !i.blocked) && s.category !== "necessary").length;
  const parts = [waiting ? `${waiting} wait${waiting === 1 ? "s" : ""} for consent${word ? ` (${word} by your word, "include": true)` : ""}` : "", nec ? `${nec} necessary, load${nec === 1 ? "s" : ""} without consent` : "", open ? `${open} not verified, see the warning` : ""].filter(Boolean);
  if (!bad) out.log(result.services.length
    ? `consent-scan: ok (${result.services.length} service(s) classified: ${parts.join(", ")})`
    : result.turnedOff.length ? "consent-scan: ok, apart from the services turned off in the config (see the warning above)" : result.mentioned.length ? "consent-scan: ok (no known third-party services found, see the note about other hosts)" : "consent-scan: ok (no third-party services found)");
  return bad ? 1 : 0;
}
