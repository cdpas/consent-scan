/** consent-scan check: reads the build folder, then opens the pages in a browser when there is one. */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { serviceForHost, SERVICES } from "../classify.js";
import { CONFIG_FILE, isExampleController } from "../config.js";
import { addPhpLog, CLOUDFLARE_LOG_FILE, cloudflareLogState, PHP_LOG_FILE } from "../consent-log.js";
import { outputState } from "../generate.js";
import { basePathOf } from "../runtime/serve.js";
import { walk } from "../scan.js";
import { groupBy } from "../text.js";
import type { Category, Config, Out, Resource, Result } from "../types.js";
import { read } from "./build.js";
import { inBrowser, type Seen } from "./check-browser.js";

/** Prints the lines of the check and counts the problems. */
class Report {
  bad = 0;
  constructor(private out: Out) {}
  error(text: string): void { this.out.error(`consent-scan: ${text}`); this.bad++; }
  warning(text: string): void { this.out.log(`consent-scan: warning: ${text}`); }
  note(text: string): void { this.out.log(`consent-scan: note: ${text}`); }
}

/** The problem of something that the site's own code starts. The files cannot show when it starts, a browser can. */
interface InCode { id: string; problem: string; category?: Category; /** The pages with this inline script. Without it: code in a .js file, which any page can load. */ files?: string[] }

const isUnknown = (id: string, result: Result): boolean => result.unclassified.some((u) => `host:${u.host}` === id);

/** "in index.html", or the number of pages with an example. */
function where(items: Resource[]): string {
  const files = [...new Set(items.map((i) => i.file))];
  return files.length > 1 ? `on ${files.length} pages, e.g. ${files[0]}` : `in ${files[0]}`;
}

function howToBlock(tag: string, id: string, category: string): string {
  const key = id.startsWith("host:") ? `"${id.slice(5)}" under "hosts"` : `"${id}" under "services"`;
  if (tag === "script") return `Block it until consent: add type="text/plain" data-category="${category}".`;
  if (tag === "iframe") return `Block it until consent: use data-src instead of src (without a lazy-loading class)${category === "embedded-media" ? "" : ` and add data-category="${category}"`}.`;
  if (tag === "js") return `Start it inside consentScan.whenAllowed("${category}", () => { ... }). If it already waits, say so with "include": true for ${key} in ${CONFIG_FILE}, and let "consent-scan runtime" confirm it in a browser.`;
  if (tag === "css" || tag === "link") return `Host these files on your own site (for Google Fonts: Fontsource, or download them). Or set the category of ${key} to "necessary" in ${CONFIG_FILE} if you accept that.`;
  if (tag === "img") return `An image cannot wait for consent: remove it (the script version records the same visit), or add it from consentScan.whenAllowed("${category}", ...).`;
  return `Load it from your own site, or add it from consentScan.whenAllowed("${category}", ...).`;
}

/** Hosts and services that the owner has to know about or decide on. */
function checkServices(result: Result, report: Report): InCode[] {
  const inCode: InCode[] = [];
  for (const { host, items } of result.unclassified) {
    const known = serviceForHost(host);
    const problem = `unclassified third-party host ${host} (${items[0]?.tag} in ${items[0]?.file}). ${known ? `It belongs to ${known.provider}: if this is ${known.name}, add "${known.id}": {"include": true} under "services" in ${CONFIG_FILE} and let it wait for consent. Otherwise add the host` : "Add it"} to "hosts" with a category${known ? "." : ` in ${CONFIG_FILE}, or to "ignore" if it is your own server.`}`;
    if (!items.every((i) => i.tag === "js" || i.inFile)) report.error(problem);
    else inCode.push({ id: `host:${host}`, problem, ...(items.some((i) => i.tag === "js") ? {} : { files: items.map((i) => i.file) }) });
  }
  if (result.images.length) report.note(`${result.images.length} host(s) only serve images (${result.images.map((i) => i.host).join(", ")}). They see the visitor IP address and could set cookies. If you do not know one of them, add it to "hosts". "imageHosts": "fail" in ${CONFIG_FILE} makes that required.`);
  if (result.mentioned.length) report.note(`your JavaScript also names ${result.mentioned.length} host(s) that the check does not know: ${result.mentioned.slice(0, 12).join(", ")}${result.mentioned.length > 12 ? ", ..." : ""}. Links are fine: add those to "ignore" in ${CONFIG_FILE}. A tracker must wait for consent and belongs in "hosts". "consent-scan runtime" shows which ones the pages contact.`);
  if (result.configured.length) report.warning(`the site has settings for ${result.configured.join(", ")}, but the check did not find what loads it (a tag manager, or a copy on your own domain?), so it cannot say that it waits for consent. Check it with "consent-scan runtime".`);
  for (const u of result.undecided) report.error(`${u.name} needs your decision: ${u.reason}. Under "services" in ${CONFIG_FILE}, set "${u.id}": {"category": "${u.otherwise}"} and load it after consent, or {"category": "necessary"} if you have checked that your site may use it without.`);
  const ads = result.services.filter((s) => SERVICES.find((x) => x.id === s.service.id)?.personalisedAds && s.category !== "necessary");
  if (ads.length) report.note(`the site shows ads (${ads.map((s) => s.service.name).join(", ")}). For personalised ads in the EEA, the UK and Switzerland, Google asks for a consent tool that it has certified (IAB TCF), and this banner is not one. What to do: https://github.com/cdpas/consent-scan/blob/main/docs/ads.md`);
  return inCode;
}

/** The path without %20 and the like. A stray "%" stays as it is. */
function decoded(path: string): string {
  try { return decodeURI(path); } catch { return path; }
}

/** Settings that would put something wrong online. */
function checkSettings(cfg: Config, dir: string, report: Report): void {
  if (isExampleController(cfg.controller)) report.warning(`"controller" in ${CONFIG_FILE} still has the example name or email address, and the policy shows it. Write who runs the site.`);
  const base = basePathOf(dir);
  const log = cfg.consentLog?.php ? cfg.consentLog.endpoint : "";
  if (base && log === `/${PHP_LOG_FILE}`) report.error(`the site is built for the folder ${base}, but the banner sends the choices to ${log}. Write the folder in "siteUrl" too (https://your-site.com${base}), then run "npm run consent:build".`);
  for (const url of new Set(typeof cfg.policyUrl === "string" ? [cfg.policyUrl] : Object.values(cfg.policyUrl))) {
    const full = url.startsWith("/") && !url.startsWith("//") ? decoded(url.split(/[?#]/)[0]!) : "/";
    const path = base && full.startsWith(base + "/") ? full.slice(base.length) : full;
    if (![path, `${path}.html`, `${path}/index.html`].some((p) => existsSync(join(dir, p)))) report.warning(`"policyUrl" in ${CONFIG_FILE} is ${url}, but the build has no such page. The banner links to it.`);
  }
}

/** Tags that load before consent or wait for another category: one line per service and problem. */
function checkMarkup(result: Result, report: Report): InCode[] {
  const inCode: InCode[] = [];
  for (const group of groupBy(result.unblocked, (b) => b.service.id + b.item.tag + !!b.item.inFile).values()) {
    const { service, item } = group[0]!;
    const category = result.services.find((s) => s.service.id === service.id)!.category;
    const items = group.map((g) => g.item);
    const js = item.tag === "js";
    const problem = `${service.name} ${js ? "is started by your own JavaScript, and the check cannot see that it waits for consent" : "loads before consent"} (${item.tag} ${where(items)}). ${howToBlock(item.tag, service.id, category)}${item.inFile && !js ? " If it only runs after a click, the check with a browser sees that and lets it pass." : ""}`;
    if (js) inCode.push({ id: service.id, problem, category });
    else if (item.inFile) inCode.push({ id: service.id, problem, category, files: items.map((i) => i.file) });
    else report.error(problem);
  }
  for (const group of groupBy(result.mismatched, (m) => m.service.id + m.item.categories.join()).values()) {
    const { service, category, item } = group[0]!;
    report.error(`${service.name} is listed as "${category}" but waits for "${item.categories.join(", ")}" consent (${item.tag} ${where(group.map((g) => g.item))}). Use the same category in the page, or change it under "services" in ${CONFIG_FILE}.`);
  }
  for (const group of groupBy(result.hints, (h) => h.host).values()) report.error(`an early connection to ${group[0]!.host} (${group[0]!.service}) shows the visitor's address before consent (${where(group.map((g) => g.item))}). Remove this <link rel="${group[0]!.item.attrs["rel"]}">: the tag connects by itself after consent.`);
  if (result.neverRuns.length) report.error(`a script waits for consent but has no category, so it never runs (${where(result.neverRuns)}). Add data-category="analytics" or another category next to type="text/plain". "npx consent-scan migrate" finds the tags of another consent manager.`);
  const files = result.oldEvents.filter((r) => r.oldEvent), scripts = result.oldEvents.filter((r) => !r.oldEvent);
  if (files.length) report.warning(`your JavaScript uses "${files[0]!.oldEvent}" of another consent manager that the site does not load (${where(files)}). What waits for it never runs. Use window.consentScan.whenAllowed("analytics", () => { ... }) with its category instead. A library that only supports several consent managers is fine.`);
  if (scripts.length) report.error(`a script waits for another consent manager that the site does not load (${where(scripts)}), so it never runs. Use window.consentScan.whenAllowed("analytics", () => { ... }) with its category instead.`);
  return inCode;
}

/** The files of consent:build must belong to this build. */
function checkGenerated(cfg: Config, cwd: string, result: Result, report: Report): void {
  const state = report.bad ? "current" : outputState(result, cfg, cwd);
  if (state === "stale") report.error(`${cfg.outDir}/ is missing or out of date (the site now loads different services, or a language is new). Run "npm run consent:build" and commit ${cfg.outDir}/.`);
  if (state === "differs") report.note(`${cfg.outDir}/ was generated with other settings or another version. Run "npm run consent:build" to refresh the banner and the policy.`);
  const log = cloudflareLogState(cfg, cwd);
  if (log === "missing") report.error(`${CLOUDFLARE_LOG_FILE} is missing, so no choice would be recorded. Run "npm run consent:build" and commit it.`);
  if (log === "differs") report.note(`${CLOUDFLARE_LOG_FILE} comes from other settings or another version. Run "npm run consent:build" to refresh it.`);
}

/** Lets the browser decide about code. Returns the services that no page started, or only a click. */
function decide(inCode: InCode[], seen: Seen | undefined, result: Result, report: Report): { unused: Set<string>; onClick: Set<string> } {
  const unused = new Set<string>(), onClick = new Set<string>();
  for (const { id, problem, files, category } of inCode) {
    const opened = !!seen && (seen.all || (files !== undefined && files.every((f) => seen.covers(f))));
    const unknown = isUnknown(id, result);
    if (seen?.wrong.has(id) || (opened && seen.waits.has(id)) || (unknown && seen?.loaded.has(id))) continue; // reported with its reason, or fine
    if (opened && !unknown && !seen.loaded.has(id) && seen.onClick.has(id)) {
      if (!onClick.has(id)) report.note(`${id} starts only when the visitor presses a button, for example "play". It is in the policy. To ask for consent as well, put it inside whenAllowed.`);
      onClick.add(id);
    } else if (opened && files && !seen.loaded.has(id) && (category === "analytics" || category === "marketing")) {
      report.error(`${problem} No page loaded it in the test, so it starts only for some visitors, or later. Nothing in the page makes it wait for consent.`);
    } else if (opened && !seen.unsure && !seen.loaded.has(id) && !seen.onClick.has(id)) { // a library can hold addresses that it never uses
      const never = unknown ? `it needs nothing; add it to "ignore" in ${CONFIG_FILE} to hide this note`
        : `${id.startsWith("host:") ? `remove "${id.slice(5)}" from "hosts"` : `set "${id}": {"enabled": false} under "services"`} in ${CONFIG_FILE}, so that the policy does not list it`;
      const say = category === "analytics" || category === "marketing" ? report.warning : report.note; // a tracker may start for other visitors
      if (!unused.has(id)) say.call(report, `${unknown ? id.slice(5) : id} is in your JavaScript, but no page loaded it, also not after pressing its buttons. If something else starts it, ${unknown ? `add it to "hosts" with a category and ` : ""}put it inside whenAllowed. If your site never uses it, ${never}.`);
      unused.add(id);
    } else {
      // Seen on some pages only: another page can still start it at once.
      const why = seen?.waits.has(id) ? ` The browser saw it wait, but did not open every page: raise runtime.maxPages in ${CONFIG_FILE} to let it decide.`
        : seen?.unsure ? ` The browser cannot tell either, because the pages did not run as they do online (${seen.unsure}).` : "";
      report.error(problem + why);
    }
  }
  return { unused, onClick };
}

/** The last line when nothing is wrong. */
function summary(result: Result, seen: Seen | undefined, unused: Set<string>, onClick: Set<string>): string {
  const count = (test: (s: Result["services"][number]) => boolean) => result.services.filter(test).length;
  const never = count((s) => unused.has(s.service.id));
  const necessary = count((s) => s.category === "necessary");
  const waiting = result.services.length - necessary - result.configured.length - never - onClick.size;
  const byWord = count((s) => s.category !== "necessary" && !unused.has(s.service.id) && !onClick.has(s.service.id) && !(seen?.all && seen.waits.has(s.service.id)) && s.items.some((i) => i.tag === "js" && !i.blocked));
  const s = (n: number) => (n === 1 ? "s" : "");
  const parts = [
    waiting && `${waiting} wait${s(waiting)} for consent${byWord ? ` (${byWord} by your word, "include": true)` : ""}`,
    necessary && `${necessary} necessary, load${s(necessary)} without consent`,
    result.configured.length && `${result.configured.length} not verified, see the warning`,
    onClick.size && `${onClick.size} start${s(onClick.size)} by a click`,
    seen?.notStarted.length && `${seen.notStarted.length} did not start after "accept all", see the warning`,
    never && `${never} not started by any page, see the note`,
  ].filter(Boolean);
  const found = result.services.length ? `ok (${result.services.length} service(s) classified: ${parts.join(", ")})`
    : result.turnedOff.length ? "ok, apart from the services turned off in the config (see the warning above)"
    : result.mentioned.length ? "ok (no known third-party services found, see the note about other hosts)" : "ok (no third-party services found)";
  return `consent-scan: ${found}${seen ? `. Tested in a browser: ${seen.tested}` : ". Files only, not opened in a browser"}`;
}

export async function check(args: string[], cwd: string, out: Out): Promise<number> {
  const report = new Report(out);
  if (!existsSync(join(cwd, CONFIG_FILE))) {
    report.error(`no ${CONFIG_FILE} in ${cwd}. Create it once with "npx consent-scan init", then run "npm run consent:build" and commit both.`);
    return 1;
  }
  const { cfg, dir, result } = read(args, cwd);
  if (!walk(dir).length) {
    report.error(`no HTML pages in ${dir}, so there is nothing to check. Build the site first, or set buildDir in ${CONFIG_FILE} to the folder with the built pages.`);
    return 1;
  }
  if (addPhpLog(cfg, dir)) out.log(`consent-scan: added ${PHP_LOG_FILE} (consent log) to the build.`);
  const php = walk(dir, [".php"]).filter((f) => !f.endsWith(PHP_LOG_FILE)).length;
  if (php) report.note(`${php} .php page(s) in the build are not read, because the server makes them. Check them on the deployed site: consent-scan runtime --url https://...`);

  const inCode = checkServices(result, report);
  checkSettings(cfg, dir, report);
  inCode.push(...checkMarkup(result, report));
  checkGenerated(cfg, cwd, result, report);
  if (result.externalBlocking) report.note(`blocking is done by ${result.externalBlocking} in the browser. It cannot be verified in the static HTML, so "loads before consent" is not reported. Set "blocking": "manual" in ${CONFIG_FILE} to check the markup instead.`);

  const wanted = args.includes("--browser");
  const useBrowser = wanted || (cfg.runtime.check && !args.includes("--no-browser") && !result.externalBlocking);
  const seen = !report.bad && useBrowser ? await inBrowser(cfg, dir, cwd, out, wanted, result) : undefined;
  report.bad += seen?.bad ?? 0;
  for (const { service, items } of result.turnedOff) {
    if (seen?.all && !seen.loaded.has(service.id) && items.every((i) => i.tag === "js")) continue; // really not used
    report.warning(`the site loads ${service.name} without consent (${items[0]!.tag} in ${items[0]!.file}), but "enabled": false in ${CONFIG_FILE} hides it from this check, the banner and the policy. Use that only for something that is not this service.`);
  }
  for (const { id, file } of seen?.notStarted ?? []) report.warning(`${id} waits for consent in ${file}, but did not start after "accept all". Accept on that page and look if it works. It is fine when it starts only after a click, or for some visitors.`);
  const { unused, onClick } = decide(inCode, seen, result, report);
  if (report.bad) return 1;
  if (useBrowser && !seen) report.note(`only the files were checked. With "npm i -D playwright-core" and Chrome, this check also opens the pages and tests the banner.`);
  out.log(summary(result, seen, unused, onClick));
  return 0;
}
