/** consent-scan check: reads the build folder, then opens the pages in a browser when there is one. */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { SERVICES } from "../classify.js";
import { CONFIG_FILE, isExampleController } from "../config.js";
import { outputState } from "../generate.js";
import { addPhpLog, CLOUDFLARE_LOG_FILE, cloudflareLogState, PHP_LOG_FILE } from "../consent-log.js";
import { NoBrowser, pageOf, runtimeScan, type PageResult } from "../runtime.js";
import { basePathOf } from "../runtime/serve.js";
import { isIgnored, walk } from "../scan.js";
import { groupBy } from "../text.js";
import type { Config, Out, Result } from "../types.js";
import { read } from "./build.js";
import { reportNotOpened, reportPagesWithoutBanner, reportProblems, reportUnlisted, reportUnreliable, tested } from "./runtime.js";

function howToBlock(tag: string, id: string): string {
  const key = id.startsWith("host:") ? `"${id.slice(5)}" under "hosts"` : `"${id}" under "services"`;
  if (tag === "script") return `Block it until consent: add type="text/plain" data-category="...".`;
  if (tag === "iframe") return `Block it until consent: use data-src instead of src (without a lazy-loading class).`;
  if (tag === "js") return `Start it inside consentScan.whenAllowed("...", () => { ... }). If it already waits, say so with "include": true for ${key} in ${CONFIG_FILE}, and let "consent-scan runtime" confirm it in a browser.`;
  if (tag === "css" || tag === "link") return `Host these files on your own site (for Google Fonts: Fontsource, or download them). Or set the category of ${key} to "necessary" in ${CONFIG_FILE} if you accept that.`;
  if (tag === "img") return `An image cannot wait for consent: remove it (the script version records the same visit), or add it from consentScan.whenAllowed("...", ...).`;
  return `Load it from your own site, or add it from consentScan.whenAllowed("...", ...).`;
}

/** What the browser says about services that the site's own JavaScript starts. */
async function inBrowser(cfg: Config, dir: string, cwd: string, out: Out, wanted: boolean, result: Result): Promise<{ bad: number; tested: string; all: boolean; waits: Set<string>; loaded: Set<string>; wrong: Set<string>; unsure: string; onClick: Set<string>; /** This page was opened, or another one with the same scripts. */ covers: (file: string) => boolean } | undefined> {
  let pages: PageResult[], covered: Set<string>, total: number, notOpened: { path: string; why: string }[];
  try { ({ pages, covered, total, notOpened } = await runtimeScan(dir, cfg)); } catch (e) {
    if (!(e instanceof NoBrowser) || wanted) throw e;
    return undefined;
  }
  reportUnreliable(pages, out);
  let bad = reportNotOpened(notOpened, out) + reportProblems(pages, join(cwd, cfg.outDir, "banner.config.js"), out) + reportPagesWithoutBanner(pages, out);
  if (pages.some((p) => p.banner)) bad += reportUnlisted(pages, new Set(result.services.map((s) => s.service.id)), out);
  const images = [...new Set(pages.flatMap((p) => p.imageHosts))].filter((h) => !result.images.some((i) => i.host === h) && !isIgnored(`//${h}`, cfg.ignore));
  if (images.length) out.log(`consent-scan: note: the browser also loaded images from ${images.join(", ")}. They see the visitor IP address and can be tracking pixels. If one is, add it to "hosts" in ${CONFIG_FILE}; if it is your own, to "ignore".`);
  const needsBanner = result.services.some((s) => s.category !== "necessary" && !result.configured.includes(s.service.name));
  if (needsBanner && pages.every((p) => !p.banner && !p.missing.length)) {
    out.error(`consent-scan: no page shows the banner, so visitors can never allow anything. Load ${cfg.outDir}/init.js on every page (see docs/frameworks.md), or set runtime.acceptSelector and runtime.rejectSelector if you use another banner.`);
    bad++;
  }
  const loaded = new Set(pages.flatMap((p) => p.findings.servicesAfterAccept));
  const early = new Set(pages.flatMap((p) => [...p.findings.beforeConsent, ...p.findings.afterReject, ...p.findings.afterWithdrawal]).flatMap((h) => h.service ?? []));
  const wrong = new Set(pages.flatMap((p) => p.findings.wrongCategory.map((w) => w.name)));
  // A service that did not load is only unused code when the pages really ran.
  const broken = pages.find((p) => p.missing.length || p.scriptError);
  const unsure = !broken ? "" : broken.missing.length ? `${broken.missing[0]} did not load on ${broken.path}` : `a script stopped on ${broken.path}: ${broken.scriptError}`;
  return { bad, wrong, unsure, covers: (file) => covered.has(pageOf(file)), onClick: new Set(pages.flatMap((p) => p.onClick)), tested: tested(pages, total), all: !notOpened.length && pages.length >= total, loaded: new Set([...loaded, ...early, ...pages.flatMap((p) => p.findings.turnedOff)]), waits: new Set([...loaded].filter((s) => !early.has(s))) };
}

export async function check(args: string[], cwd: string, out: Out): Promise<number> {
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
  const php = walk(dir, [".php"]).filter((f) => !f.endsWith(PHP_LOG_FILE)).length;
  if (php) out.log(`consent-scan: note: ${php} .php page(s) in the build are not read, because the server makes them. Check them on the deployed site: consent-scan runtime --url https://...`);
  let bad = 0;
  for (const u of result.unclassified) { out.error(`consent-scan: unclassified third-party host ${u.host} (${u.items[0]?.tag} in ${u.items[0]?.file}). Add it to "hosts" with a category in ${CONFIG_FILE}, or to "ignore" if it is your own server.`); bad++; }
  if (result.images.length) out.log(`consent-scan: note: ${result.images.length} host(s) only serve images (${result.images.map((i) => i.host).join(", ")}). They see the visitor IP address and could set cookies. If you do not know one of them, add it to "hosts". "imageHosts": "fail" in ${CONFIG_FILE} makes that required.`);
  if (result.mentioned.length) out.log(`consent-scan: note: your JavaScript also names ${result.mentioned.length} host(s) that the check does not know: ${result.mentioned.slice(0, 12).join(", ")}${result.mentioned.length > 12 ? ", ..." : ""}. Links are fine: add those to "ignore" in ${CONFIG_FILE}. A tracker must wait for consent and belongs in "hosts". "consent-scan runtime" shows which ones the pages contact.`);
  if (result.configured.length) out.log(`consent-scan: warning: the site has settings for ${result.configured.join(", ")}, but the check did not find what loads it (a tag manager, or a copy on your own domain?), so it cannot say that it waits for consent. Check it with "consent-scan runtime".`);
  for (const u of result.undecided) { out.error(`consent-scan: ${u.name} needs your decision: ${u.reason}. Under "services" in ${CONFIG_FILE}, set "${u.id}": {"category": "preferences"} and load it after consent, or {"category": "necessary"} if you have checked that your site may use it without.`); bad++; }
  const ads = result.services.filter((s) => SERVICES.find((x) => x.id === s.service.id)?.personalisedAds && s.category !== "necessary");
  if (ads.length) out.log(`consent-scan: note: the site shows ads (${ads.map((s) => s.service.name).join(", ")}). For personalised ads in the EEA, the UK and Switzerland, Google asks for a consent tool that it has certified (IAB TCF), and this banner is not one. What to do: https://github.com/cdpas/consent-scan/blob/main/docs/ads.md`);
  if (isExampleController(cfg.controller)) out.log(`consent-scan: warning: "controller" in ${CONFIG_FILE} still has the example name or email address, and the policy shows it. Write who runs the site.`);
  const base = basePathOf(dir);
  for (const url of new Set(typeof cfg.policyUrl === "string" ? [cfg.policyUrl] : Object.values(cfg.policyUrl))) {
    const full = url.startsWith("/") && !url.startsWith("//") ? decodeURI(url.split(/[?#]/)[0]!) : "/";
    const path = base && full.startsWith(base + "/") ? full.slice(base.length) : full;
    if (![path, `${path}.html`, `${path}/index.html`].some((p) => existsSync(join(dir, p)))) out.log(`consent-scan: warning: "policyUrl" in ${CONFIG_FILE} is ${url}, but the build has no such page. The banner links to it.`);
  }
  // One line per service and problem, with the number of pages and an example.
  const where = (files: string[]) => { const u = [...new Set(files)]; return u.length > 1 ? `on ${u.length} pages, e.g. ${u[0]}` : `in ${u[0]}`; };
  const inCode: { id: string; problem: string; files?: string[] }[] = [];
  for (const g of groupBy(result.unblocked, (b) => b.service.id + b.item.tag + !!b.item.inFile).values()) {
    const b = g[0]!;
    const js = b.item.tag === "js";
    const problem = `consent-scan: ${b.service.name} ${js ? "is started by your own JavaScript, and the check cannot see that it waits for consent" : "loads before consent"} (${b.item.tag} ${where(g.map((x) => x.item.file))}). ${howToBlock(b.item.tag, b.service.id)}${b.item.inFile && !js ? " If it only runs after a click, the check with a browser sees that and lets it pass." : ""}`;
    if (js) { inCode.push({ id: b.service.id, problem }); continue; } // the browser can show it
    if (b.item.inFile) { inCode.push({ id: b.service.id, problem, files: g.map((x) => x.item.file) }); continue; } // so it can for an inline script
    out.error(problem);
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
  const log = cloudflareLogState(cfg, cwd);
  if (log === "missing") {
    out.error(`consent-scan: ${CLOUDFLARE_LOG_FILE} is missing, so no choice would be recorded. Run "npm run consent:build" and commit it.`);
    bad++;
  } else if (log === "differs") out.log(`consent-scan: note: ${CLOUDFLARE_LOG_FILE} comes from other settings or another version. Run "npm run consent:build" to refresh it.`);
  if (state === "differs") out.log(`consent-scan: note: ${cfg.outDir}/ was generated with other settings or another version. Run "npm run consent:build" to refresh the banner and the policy.`);
  if (result.externalBlocking) out.log(`consent-scan: note: blocking is done by ${result.externalBlocking} in the browser. It cannot be verified in the static HTML, so "loads before consent" is not reported. Set "blocking": "manual" in ${CONFIG_FILE} to check the markup instead.`);
  const useBrowser = args.includes("--browser") || (cfg.runtime.check && !args.includes("--no-browser") && !result.externalBlocking);
  const seen = !bad && useBrowser ? await inBrowser(cfg, dir, cwd, out, args.includes("--browser"), result) : undefined;
  bad += seen?.bad ?? 0;
  for (const t of result.turnedOff) if (!(seen?.all && !seen.loaded.has(t.service.id) && t.items.every((i) => i.tag === "js"))) out.log(`consent-scan: warning: the site loads ${t.service.name} without consent (${t.items[0]!.tag} in ${t.items[0]!.file}), but "enabled": false in ${CONFIG_FILE} hides it from this check, the banner and the policy. Use that only for something that is not this service.`);
  const unused = new Set<string>(), onClick = new Set<string>();
  for (const { id, problem, files } of inCode) {
    const all = seen?.all || (files !== undefined && !!seen && files.every((f) => seen.covers(f)));
    if (seen?.wrong.has(id) || (all && seen?.waits.has(id))) continue; // reported with its reason, or fine
    if (seen && all && !seen.loaded.has(id) && seen.onClick.has(id)) {
      out.log(`consent-scan: note: ${id} starts only when the visitor presses a button, for example "play". It is in the policy. To ask for consent as well, put it inside whenAllowed.`);
      onClick.add(id);
      continue;
    }
    if (seen && all && !seen.unsure && !seen.loaded.has(id)) { // a library can hold addresses that it never uses
      out.log(`consent-scan: note: ${id} is in your JavaScript, but no page loaded it, also not after pressing its buttons. If something else starts it, put it inside whenAllowed. If your site never uses it, set "${id}": {"enabled": false} under "services" in ${CONFIG_FILE}, so that the policy does not list it.`);
      unused.add(id);
      continue;
    }
    // Seen on some pages only: another page can still start it at once.
    out.error(problem + (seen?.waits.has(id) ? ` The browser saw it wait, but did not open every page: raise runtime.maxPages in ${CONFIG_FILE} to let it decide.` : seen?.unsure ? ` The browser cannot tell either, because the pages did not run as they do online (${seen.unsure}).` : ""));
    bad++;
  }
  if (!bad && useBrowser && !seen) out.log(`consent-scan: note: only the files were checked. With "npm i -D playwright-core" and Chrome, this check also opens the pages and tests the banner.`);
  const nec = result.services.filter((s) => s.category === "necessary").length;
  const open = result.configured.length;
  const waiting = result.services.length - nec - open - unused.size - onClick.size;
  const word = result.services.filter((s) => !unused.has(s.service.id) && !onClick.has(s.service.id) && !(seen?.all && seen.waits.has(s.service.id)) && s.items.some((i) => i.tag === "js" && !i.blocked) && s.category !== "necessary").length;
  const parts = [waiting ? `${waiting} wait${waiting === 1 ? "s" : ""} for consent${word ? ` (${word} by your word, "include": true)` : ""}` : "", nec ? `${nec} necessary, load${nec === 1 ? "s" : ""} without consent` : "", open ? `${open} not verified, see the warning` : "", onClick.size ? `${onClick.size} start${onClick.size === 1 ? "s" : ""} by a click` : "", unused.size ? `${unused.size} not started by any page, see the note` : ""].filter(Boolean);
  const tested = seen ? `. Tested in a browser: ${seen.tested}` : ". Files only, not opened in a browser";
  if (!bad) out.log((result.services.length
    ? `consent-scan: ok (${result.services.length} service(s) classified: ${parts.join(", ")})`
    : result.turnedOff.length ? "consent-scan: ok, apart from the services turned off in the config (see the warning above)" : result.mentioned.length ? "consent-scan: ok (no known third-party services found, see the note about other hosts)" : "consent-scan: ok (no third-party services found)") + tested);
  return bad ? 1 : 0;
}
