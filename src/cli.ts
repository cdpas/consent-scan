import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_FILE, DEFAULT_CONFIG, findBuildDir, loadConfig, saveConfig } from "./config.js";
import { scanDir } from "./scan.js";
import { classify } from "./classify.js";
import { manifest, writeOutputs } from "./generate.js";
import { enrich, loadDb, updateDb } from "./ocdb.js";
import type { Config, Out, Result } from "./types.js";

const HELP = `consent-scan: find third-party scripts in your built site and generate consent config + policy.

  consent-scan init       create ${CONFIG_FILE} and add scripts to package.json
  consent-scan scan       list what the build loads from third parties
  consent-scan generate   write banner config, cookie table and policy (see outDir)
  consent-scan update-db  download the Open Cookie Database into consent/ (cookie names, durations); then run generate
  consent-scan check      for postbuild/CI: exit 1 on unclassified or unblocked resources, or when the generated files are out of date

Options: --dir <build folder>   --json   --file <csv> (update-db, offline)`;

function run(cwd: string, args: string[]): { cfg: Config; dir: string; result: Result } {
  const cfg = loadConfig(cwd);
  const di = args.indexOf("--dir");
  const dir = di >= 0 ? join(cwd, args[di + 1] ?? "") : findBuildDir(cfg, cwd);
  if (!dir || !existsSync(dir)) throw new Error("No build folder found. Build the site first or set buildDir in " + CONFIG_FILE + " (or use --dir).");
  return { cfg, dir, result: enrich(classify(scanDir(dir), cfg), loadDb(cfg, cwd), cfg.maxCookiesPerService) };
}

function printResult(result: Result): void {
  for (const s of result.services) {
    console.log(`  [${s.category}] ${s.service.name}  (${new Set(s.items.map((i) => i.file)).size} page(s))`);
  }
  for (const u of result.images) console.log(`  [image host] ${u.host}  (${u.items.length} image(s))`);
  for (const u of result.unclassified) console.log(`  [UNCLASSIFIED] ${u.host}  e.g. ${u.items[0]?.tag} on ${u.items[0]?.file}`);
}

export async function main(args: string[], cwd = process.cwd(), out: Out = console): Promise<number> {
  const cmd = args[0];
  if (!cmd || cmd === "help" || cmd === "--help") { out.log(HELP); return 0; }
  if (cmd === "init") {
    if (!existsSync(join(cwd, CONFIG_FILE))) saveConfig(DEFAULT_CONFIG, cwd);
    const pj = join(cwd, "package.json");
    if (existsSync(pj)) {
      const j: { scripts?: Record<string, string> } = JSON.parse(readFileSync(pj, "utf8"));
      const sc = (j.scripts ||= {});
      sc["consent:scan"] ||= "consent-scan scan";
      sc["consent:build"] ||= "consent-scan generate";
      sc["consent:update"] ||= "consent-scan update-db";
      sc["postbuild"] ||= "consent-scan check";
      writeFileSync(pj, JSON.stringify(j, null, 2) + "\n");
    }
    const cfg = loadConfig(cwd);
    if (!existsSync(join(cwd, cfg.outDir, "banner.config.js"))) writeOutputs(classify([], cfg), cfg, cwd); // starter files, so imports work before the first scan
    out.log(`Created ${CONFIG_FILE} (edit siteUrl and controller), starter files in ${cfg.outDir}/ and scripts in package.json.`);
    return 0;
  }
  if (cmd === "update-db") {
    const fi = args.indexOf("--file");
    const r = await updateDb(loadConfig(cwd), cwd, fi >= 0 ? args[fi + 1] : undefined);
    out.log(`Open Cookie Database: ${r.cookies} cookies for ${r.platforms} platforms written to ${r.path}. Now run "npm run consent:build" and commit consent/.`);
    return 0;
  }
  const { cfg, dir, result } = run(cwd, args);
  if (args.includes("--json") && cmd === "scan") { out.log(JSON.stringify({ services: result.services.map((s) => ({ id: s.service.id, category: s.category })), unclassified: result.unclassified.map((u) => u.host) }, null, 2)); return 0; }
  if (cmd === "scan") { out.log(`Scanned ${dir}`); printResult(result); if (!result.services.length && !result.unclassified.length) out.log("  no third-party resources found"); return 0; }
  if (cmd === "generate") {
    const o = writeOutputs(result, cfg, cwd);
    out.log(`Wrote ${o}`);
    if (!loadDb(cfg, cwd)) out.log(`Note: using the short built-in cookie list. Run "npx consent-scan update-db" to fill cookie names and durations from the Open Cookie Database.`);
    if (result.unclassified.length) out.log(`Warning: ${result.unclassified.length} unclassified host(s); add them to "hosts" in ${CONFIG_FILE}.`);
    return 0;
  }
  if (cmd === "check") {
    let bad = 0;
    for (const u of result.unclassified) { out.error(`consent-scan: unclassified third-party host ${u.host} (${u.items[0]?.tag} in ${u.items[0]?.file}). Add it to "hosts" or "ignore" in ${CONFIG_FILE}.`); bad++; }
    if (result.images.length) out.log(`consent-scan: note: ${result.images.length} host(s) only serve images (${result.images.map((i) => i.host).join(", ")}). They see the visitor IP address but set no cookies. Set "imageHosts": "fail" in ${CONFIG_FILE} to treat them as unknown.`);
    const seen = new Set<string>();
    for (const b of result.unblocked) { const k = b.service.id + b.item.file + b.item.tag; if (seen.has(k)) continue; seen.add(k); out.error(`consent-scan: ${b.service.name} loads before consent (${b.item.tag} in ${b.item.file}). Block it until consent: scripts need type="text/plain" data-category="...", iframes need data-src instead of src. Or set "enabled": false for it in ${CONFIG_FILE}.`); bad++; }
    const mf = join(cwd, cfg.outDir, "cookies.json");
    if (!bad && (!existsSync(mf) || readFileSync(mf, "utf8") !== manifest(result))) {
      out.error(`consent-scan: ${cfg.outDir}/ is missing or out of date (the site now loads different services). Run "npm run consent:build" and commit ${cfg.outDir}/.`);
      bad++;
    }
    if (result.externalBlocking) out.log(`consent-scan: note: blocking is done by ${result.externalBlocking} in the browser. It cannot be verified in the static HTML, so "loads before consent" is not reported. Set "blocking": "manual" in ${CONFIG_FILE} to check the markup instead.`);
    if (!bad) out.log(`consent-scan: ok (${result.services.length} service(s) classified, all blocked until consent)`);
    return bad ? 1 : 0;
  }
  out.error(`Unknown command: ${cmd}\n`); out.log(HELP);
  return 2;
}
