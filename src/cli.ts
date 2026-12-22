import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CONFIG_FILE, DEFAULT_CONFIG, findBuildDir, loadConfig, saveConfig } from "./config.js";
import { scanDir } from "./scan.js";
import { classify } from "./classify.js";
import { manifest, writeOutputs } from "./generate.js";
import { enrich, loadDb, updateDb } from "./ocdb.js";
import { runtimeScan } from "./runtime.js";
import { migrate } from "./migrate.js";
import type { Config, Out, Result } from "./types.js";

const HELP = `consent-scan: find third-party scripts in your built site and generate consent config + policy.

  consent-scan init       create ${CONFIG_FILE} and add scripts to package.json
  consent-scan scan       list what the build loads from third parties
  consent-scan generate   write banner config, cookie table and policy (see outDir)
  consent-scan update-db  download the Open Cookie Database into consent/ (cookie names, durations); then run generate
  consent-scan runtime    load the built pages in a browser: nothing before consent, nothing after reject, find injected scripts (needs playwright-core)
  consent-scan migrate    find the places in your source files that load a service before consent and say how to change each one; --fix changes the simple ones (scripts, iframes)
  consent-scan check      for postbuild/CI: exit 1 on unclassified or unblocked resources, or when the generated files are out of date

Options: --dir <build folder>   --json   --file <csv> (update-db, offline)   --pages /a,/b   --max <n>   --live (runtime: let third-party requests through; default blocks and records them)   --url <https://site> (runtime: scan a deployed site)   --src <folders> (migrate: where to look, default: the whole project)   --fix (migrate)`;

function run(cwd: string, args: string[]): { cfg: Config; dir: string; result: Result } {
  const cfg = loadConfig(cwd);
  const di = args.indexOf("--dir");
  const dir = di >= 0 ? resolve(cwd, args[di + 1] ?? "") : findBuildDir(cfg, cwd);
  if (!dir || !existsSync(dir)) throw new Error("No build folder found. Build the site first or set buildDir in " + CONFIG_FILE + " (or use --dir).");
  return { cfg, dir, result: enrich(classify(scanDir(dir), cfg), loadDb(cfg, cwd)) };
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
    const hadConfig = existsSync(join(cwd, CONFIG_FILE));
    const pj = join(cwd, "package.json");
    const j: { scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> } =
      existsSync(pj) ? JSON.parse(readFileSync(pj, "utf8")) : {};
    const nuxt = Boolean(j.dependencies?.["nuxt"] || j.devDependencies?.["nuxt"]);
    const astro = Boolean(j.dependencies?.["astro"] || j.devDependencies?.["astro"]);
    if (!hadConfig) saveConfig(nuxt ? { ...DEFAULT_CONFIG, buildDir: ".output/public" } : DEFAULT_CONFIG, cwd);
    let hook = "postbuild";
    if (existsSync(pj)) {
      const sc = (j.scripts ||= {});
      // Nuxt static sites are built with "nuxt generate": hook the check there
      if (nuxt && sc["generate"]) hook = "postgenerate";
      sc["consent:scan"] ||= "consent-scan scan";
      sc["consent:build"] ||= "consent-scan generate";
      sc["consent:update"] ||= "consent-scan update-db";
      // Astro: the integration runs the check after "astro build" (see the hint below)
      if (!astro) sc[hook] ||= "consent-scan check";
      writeFileSync(pj, JSON.stringify(j, null, 2) + "\n");
    }
    const cfg = loadConfig(cwd);
    if (!existsSync(join(cwd, cfg.outDir, "banner.config.js"))) writeOutputs(classify([], cfg), cfg, cwd); // starter files, so imports work before the first scan
    out.log(`${hadConfig ? "Kept your" : "Created"} ${CONFIG_FILE}${hadConfig ? "" : " (edit siteUrl and controller)"}, starter files in ${cfg.outDir}/, scripts in package.json${astro ? "" : ` (check runs as "${hook}")`}.`);
    if (astro) out.log(`Astro: add the integration to astro.config.mjs. It puts the banner on every page and runs the check after each build:\n  import consentScan from "consent-scan/astro";\n  export default defineConfig({ integrations: [consentScan()] });`);
    return 0;
  }
  if (cmd === "update-db") {
    const fi = args.indexOf("--file");
    const r = await updateDb(loadConfig(cwd), cwd, fi >= 0 ? args[fi + 1] : undefined);
    out.log(`Open Cookie Database: ${r.cookies} cookies for ${r.platforms} platforms written to ${r.path}. Now run "npm run consent:build" and commit consent/.`);
    return 0;
  }
  if (cmd === "runtime") {
    const cfg0 = loadConfig(cwd);
    const di = args.indexOf("--dir");
    const ui = args.indexOf("--url");
    const url = ui >= 0 ? args[ui + 1] : undefined;
    if (url && !/^https?:\/\//i.test(url)) throw new Error("--url needs a full address, like https://example.com/");
    const dir0 = di >= 0 ? join(cwd, args[di + 1] ?? "") : findBuildDir(cfg0, cwd);
    if (!url && (!dir0 || !existsSync(dir0))) throw new Error("No build folder found. Build the site first, set buildDir in " + CONFIG_FILE + ", or scan a deployed site with --url.");
    const pi = args.indexOf("--pages"), mi = args.indexOf("--max");
    out.log(`Runtime scan of ${url ?? dir0} (banner accept/reject selectors from ${CONFIG_FILE}):`);
    const pages = await runtimeScan(dir0, cfg0, {
      allowNetwork: args.includes("--live"),
      ...(url ? { url } : {}),
      ...(pi >= 0 ? { pages: (args[pi + 1] ?? "").split(",").filter(Boolean) } : {}),
      ...(mi >= 0 ? { maxPages: Number(args[mi + 1]) || 6 } : {}),
      log: (s) => out.log(s)
    });
    let bad = 0;
    const unknownHosts = new Set<string>(), unknownCookies = new Set<string>(), services = new Set<string>();
    for (const p of pages) {
      const f = p.findings;
      for (const h of f.beforeConsent) { out.error(`runtime: ${p.path}: ${h.service ?? h.host} contacted BEFORE consent (${h.url})`); bad++; }
      for (const h of f.afterReject) { out.error(`runtime: ${p.path}: ${h.service ?? h.host} still contacted AFTER reject (${h.url})`); bad++; }
      for (const c of f.cookiesBeforeConsent) { out.error(`runtime: ${p.path}: cookie ${c} set BEFORE consent`); bad++; }
      for (const c of f.cookiesAfterReject) { out.error(`runtime: ${p.path}: cookie ${c} present AFTER reject`); bad++; }
      for (const k of f.trackerStorage) { out.error(`runtime: ${p.path}: tracker storage ${k} set before consent or kept after reject`); bad++; }
      for (const k of f.storageToReview) out.log(`runtime warning: ${p.path}: storage ${k} set before consent. Fine only if strictly necessary; list it under runtime.necessaryStorage in ${CONFIG_FILE}.`);
      for (const h of f.unknownBeforeConsent) out.log(`runtime warning: ${p.path}: unclassified host ${h} contacted before consent (your own service? add it under "hosts")`);
      for (const h of f.unknownAfterReject) out.log(`runtime warning: ${p.path}: unclassified host ${h} contacted after reject`);
      f.unknownAfterAccept.forEach((h) => unknownHosts.add(h));
      f.unknownCookies.forEach((c) => unknownCookies.add(c));
      f.servicesAfterAccept.forEach((s) => services.add(s));
    }
    // Every category a tag or embed waits for must exist in the banner, or visitors can never allow it.
    const bannerFile = join(cwd, cfg0.outDir, "banner.config.js");
    const bannerCats = existsSync(bannerFile) ? [...readFileSync(bannerFile, "utf8").matchAll(/^    "([\w-]+)": \{/gm)].map((m) => m[1]!) : [];
    if (bannerCats.length) for (const p of pages) for (const c of p.waitingCategories) if (!bannerCats.includes(c)) {
      out.error(`runtime: ${p.path}: something waits for "${c}" consent, but the banner has no "${c}" category, so visitors can never allow it. List the service under "services" with "include": true (e.g. "youtube": {"include": true}) and run consent:build.`);
      bad++;
    }
    const imgHosts = [...new Set(pages.flatMap((p) => p.imageHosts))];
    if (imgHosts.length) out.log(`Image-only hosts (they see the visitor IP address, set no cookies): ${imgHosts.join(", ")}`);
    const noBanner = pages.filter((p) => !p.banner).map((p) => p.path);
    const anyTracking = services.size > 0 || unknownHosts.size > 0 || pages.some((p) => p.findings.cookiesBeforeConsent.length || p.findings.unknownBeforeConsent.length);
    if (noBanner.length === pages.length) {
      out.log(anyTracking
        ? `No consent banner found (looked for ${cfg0.runtime.acceptSelector}). Everything below loads without any choice.`
        : `No consent banner found, and none seems needed: no third-party services and no non-necessary cookies were seen on ${pages.length} page(s).`);
    } else if (noBanner.length) out.log(`No consent banner on: ${noBanner.join(", ")}`);
    out.log(`After "accept all": services seen: ${[...services].join(", ") || "none"}`);
    const static0 = new Set(dir0 && existsSync(dir0) ? classify(scanDir(dir0), cfg0).services.map((s) => s.service.id) : []);
    const injected = [...services].filter((s) => !static0.has(s));
    if (injected.length) out.log(`Found only at runtime (not in the static scan): ${injected.join(", ")}. Add each under "services" with "include": true, e.g. "${injected[0]}": {"include": true}, so the banner and the policy list it.`);
    if (unknownHosts.size) out.log(`Unknown hosts after accept: ${[...unknownHosts].join(", ")}. Add them under "hosts" in ${CONFIG_FILE}.`);
    if (unknownCookies.size) out.log(`Cookies not explained by any known service: ${[...unknownCookies].join(", ")}`);
    if (!args.includes("--live")) out.log("Note: third-party requests were recorded and blocked (no test hits in your analytics). Tags that third-party scripts load themselves are not seen; use --live for that on a staging copy.");
    out.log(bad ? `consent-scan runtime: ${bad} problem(s)` : pages.every((p) => !p.banner) ? `consent-scan runtime: ok (${pages.length} page(s), no tracking seen)` : `consent-scan runtime: ok (${pages.length} page(s): nothing before consent, nothing after reject)`);
    return bad ? 1 : 0;
  }
  if (cmd === "migrate") {
    const cfg = loadConfig(cwd);
    const si = args.indexOf("--src");
    const paths = si >= 0 ? (args[si + 1] ?? "").split(",").filter(Boolean) : [];
    if (si >= 0 && (!paths.length || paths[0]!.startsWith("--"))) throw new Error("--src needs one or more folders, like --src src,content");
    const fix = args.includes("--fix");
    const { findings, fixedFiles, skipped } = migrate(cwd, cfg, { paths, buildDir: findBuildDir(cfg, cwd) || undefined, fix });
    if (args.includes("--json")) {
      out.log(JSON.stringify({ fixedFiles, skipped, findings: findings.map(({ start, end, starts, defines, ...f }) => f) }, null, 2));
      return 0;
    }
    if (fixedFiles.length) out.log(`Changed ${fixedFiles.length} file(s): ${fixedFiles.join(", ")}\n`);
    let file = "";
    const unknown = findings.filter((f) => f.kind === "unknown-host");
    for (const f of findings.filter((x) => x.kind !== "unknown-host")) {
      if (f.file !== file) { file = f.file; out.log(file); }
      out.log(`  ${f.line}:${f.col}  ${f.message}${f.fixable ? "  [--fix]" : ""}`);
      if (f.after) out.log(`      now:    ${f.before!.replace(/\s+/g, " ")}\n      change: ${f.after.replace(/\s+/g, " ")}`);
    }
    if (unknown.length) {
      const hosts = new Map<string, typeof unknown>();
      for (const f of unknown) hosts.set(f.service, [...(hosts.get(f.service) ?? []), f]);
      out.log(`\nHosts consent-scan does not know (CDNs and your own services are usually fine: add them to "ignore" in ${CONFIG_FILE}; anything that tracks or sets cookies goes under "hosts" with a category, then block it like the others):`);
      for (const [h, l] of hosts) out.log(`  ${h}  ${l.length} place(s), e.g. ${l[0]!.file}:${l[0]!.line}`);
    }
    if (skipped.length) out.log(`\nNot checked or not changed:\n${skipped.map((x) => `  ${x.file}: ${x.reason}`).join("\n")}`);
    const auto = findings.filter((f) => f.fixable).length;
    if (!findings.length) out.log(fixedFiles.length ? "Nothing left to change by hand." : "Nothing found: no script, embed or tracker code in the source files loads a service before consent.");
    else out.log(`\n${findings.length} place(s) to change${auto ? `, ${auto} of them with "npx consent-scan migrate --fix"` : ""}${fixedFiles.length && !auto ? " (by hand)" : ""}.`);
    if (findings.length || fixedFiles.length) out.log(`Then build, run "npm run consent:build" and "consent-scan check". Guide: https://github.com/cdpas/consent-scan/blob/main/docs/migration.md`);
    return 0;
  }
  if (cmd === "check" && !existsSync(join(cwd, CONFIG_FILE))) {
    out.error(`consent-scan: no ${CONFIG_FILE} in ${cwd}. Create it once with "npx consent-scan init", then run "npm run consent:build" and commit both.`);
    return 1;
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
    // One line per service and problem, with the number of pages and an example.
    const group = <T,>(list: T[], key: (x: T) => string) => {
      const m = new Map<string, T[]>();
      for (const x of list) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
      return [...m.values()];
    };
    const where = (files: string[]) => { const u = [...new Set(files)]; return u.length > 1 ? `on ${u.length} pages, e.g. ${u[0]}` : `in ${u[0]}`; };
    for (const g of group(result.unblocked, (b) => b.service.id + b.item.tag)) {
      const b = g[0]!;
      out.error(`consent-scan: ${b.service.name} loads before consent (${b.item.tag} ${where(g.map((x) => x.item.file))}). Block it until consent: scripts need type="text/plain" data-category="...", iframes need data-src instead of src. Or set "enabled": false for it in ${CONFIG_FILE}.`);
      bad++;
    }
    for (const g of group(result.mismatched, (m) => m.service.id + m.item.categories.join())) {
      const m = g[0]!;
      out.error(`consent-scan: ${m.service.name} is listed as "${m.category}" but waits for "${m.item.categories.join(", ")}" consent (${m.item.tag} ${where(g.map((x) => x.item.file))}). Use the same category in the page, or change it under "services" in ${CONFIG_FILE}.`);
      bad++;
    }
    const mf = join(cwd, cfg.outDir, "cookies.json");
    if (!bad && (!existsSync(mf) || readFileSync(mf, "utf8") !== manifest(result))) {
      out.error(`consent-scan: ${cfg.outDir}/ is missing or out of date (the site now loads different services). Run "npm run consent:build" and commit ${cfg.outDir}/.`);
      bad++;
    }
    if (result.externalBlocking) out.log(`consent-scan: note: blocking is done by ${result.externalBlocking} in the browser. It cannot be verified in the static HTML, so "loads before consent" is not reported. Set "blocking": "manual" in ${CONFIG_FILE} to check the markup instead.`);
    const nec = result.services.filter((s) => s.category === "necessary").length;
    const waiting = result.services.length - nec;
    const parts = [waiting ? `${waiting} wait${waiting === 1 ? "s" : ""} for consent` : "", nec ? `${nec} necessary, load${nec === 1 ? "s" : ""} without consent` : ""].filter(Boolean);
    if (!bad) out.log(result.services.length
      ? `consent-scan: ok (${result.services.length} service(s) classified: ${parts.join(", ")})`
      : "consent-scan: ok (no third-party services found)");
    return bad ? 1 : 0;
  }
  out.error(`Unknown command: ${cmd}\n`); out.log(HELP);
  return 2;
}
