/** consent-scan runtime: prints what the browser scan finds. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { classify, SERVICES } from "../classify.js";
import { CONFIG_FILE, loadConfig } from "../config.js";
import { runtimeScan, type PageResult } from "../runtime.js";
import type { RuntimeFindings } from "../runtime/analyze.js";
import { scanDir } from "../scan.js";
import { groupBy } from "../text.js";
import type { Config, Out } from "../types.js";
import { listOption, option } from "./args.js";
import { buildFolder } from "./folder.js";

export async function runtime(args: string[], cwd: string, out: Out): Promise<number> {
  const cfg = loadConfig(cwd);
  const url = option(args, "--url");
  if (url && !/^https?:\/\//i.test(url)) throw new Error("--url needs a full address, like https://example.com/");
  const dir = buildFolder(args, cfg, cwd);
  if (!url && !dir) throw new Error(`No build folder found. Build the site first, set buildDir in ${CONFIG_FILE}, or scan a deployed site with --url.`);
  const max = option(args, "--max");
  if (max && !(Number(max) > 0)) throw new Error("--max needs a number of pages, like --max 10");
  const live = args.includes("--live");
  out.log(`Runtime scan of ${url ?? dir} (banner accept/reject selectors from ${CONFIG_FILE}):`);
  const { pages, total, notOpened } = await runtimeScan(dir, cfg, {
    allowNetwork: live, pages: listOption(args, "--pages"), ...(url ? { url } : {}), ...(max ? { maxPages: Number(max) } : {}),
    log: (s) => out.log(s)
  });
  if (!pages.length) throw new Error(`The page did not open (${notOpened[0]?.why ?? "no pages"}), so nothing was tested.`);
  let bad = reportNotOpened(notOpened, out) + reportProblems(pages, join(cwd, cfg.outDir, "banner.config.js"), out) + reportPagesWithoutBanner(pages, out);
  // With --live, third-party scripts load their own helpers too: those are listed below, and count with --strict.
  const strict = args.includes("--strict");
  const listed = listedServices(dir, cfg, cwd);
  if (listed && (!live || strict) && pages.some((p) => p.banner)) bad += reportUnlisted(pages, listed, out);
  else if (strict) { out.error(`runtime: --strict compares the site with ${cfg.outDir}/init.js and the banner, and ${listed ? "no page shows the banner" : `there is no ${cfg.outDir}/init.js`}.`); bad++; }
  reportSummary(pages, live && !strict ? listed : undefined, cfg, out);
  if (!live) out.log("Note: third-party requests were recorded and blocked (no test hits in your analytics). Tags that third-party scripts load themselves are not seen; use --live for that on a staging copy.");
  const except = pages.some((p) => p.findings.turnedOff.length) ? ", apart from the services turned off in the config" : "";
  out.log(bad ? `consent-scan runtime: ${bad} problem(s)` : except ? `consent-scan runtime: ok (${pages.length} page(s))${except}` : pages.every((p) => !p.banner) ? `consent-scan runtime: ok (${pages.length} page(s), no tracking seen)` : `consent-scan runtime: ok (${tested(pages, total)})`);
  return bad ? 1 : 0;
}

/** The services that the banner and the policy know: from the build, or for a deployed site from the generated files. */
function listedServices(dir: string, cfg: Config, cwd: string): Set<string> | undefined {
  if (dir) return new Set(classify(scanDir(dir), cfg).services.map((s) => s.service.id));
  const init = join(cwd, cfg.outDir, "init.js");
  const list = existsSync(init) ? /^const SERVICES = (\[.*\]);$/m.exec(readFileSync(init, "utf8"))?.[1] : undefined;
  if (!list) return undefined;
  // init.js lists what needs consent. Necessary services are the owner's decision in the config, or in the built-in list.
  const necessary = SERVICES.filter((s) => (cfg.services[s.id]?.category ?? s.category) === "necessary").map((s) => s.id);
  const hosts = Object.entries(cfg.hosts).filter(([, h]) => h.category === "necessary").map(([h]) => `host:${h}`);
  return new Set([...(JSON.parse(list) as string[][]).map((s) => s[1]!), ...necessary, ...hosts]);
}

/** What an "ok" covers. */
export const tested = (pages: PageResult[], total: number): string => `${pages.length < total ? `${pages.length} of ${total}` : pages.length} page(s): nothing before consent${pages.some((p) => p.banner) ? pages.some((p) => p.withdrawn) ? ", after reject or after withdrawing" : " or after reject" : ", no banner seen"}${pages.some((p) => p.separate) ? "; each category on its own" : ""}`;

/** Pages that did not open were not tested. */
export function reportNotOpened(list: { path: string; why: string }[], out: Out): number {
  for (const { path, why } of list) out.error(`runtime: ${path} did not open (${why}), so it was not tested.`);
  return list.length;
}

/** How to put something that only the browser saw in the banner and the policy. */
const include = (service: string): string => `Add ${service.startsWith("host:") ? `"include": true to "${service.slice(5)}" under "hosts"` : `"${service}": {"include": true} under "services"`} in ${CONFIG_FILE}`;

/** Prints every problem and returns how many there are. */
export function reportProblems(pages: PageResult[], bannerFile: string, out: Out): number {
  const early = pages.filter((p) => p.tooEarly).map((p) => p.path);
  if (early.length) out.error(`runtime: ${early.join(", ")}: a script uses window.consentScan before it exists, so it stops with an error and nothing in it can start. Put the content of consent/head.html first in <head>.`);
  return early.length + pages.reduce((n, p) => n + reportPage(p, out), 0) + reportMissingCategories(pages, bannerFile, out);
}

/** What loads after "accept all" must be in the banner and the policy, or nobody agreed to it. */
export function reportUnlisted(pages: PageResult[], listed: Set<string>, out: Out): number {
  const all = (pick: (f: RuntimeFindings) => string[]) => [...new Set(pages.flatMap((p) => pick(p.findings)))];
  const services = all((f) => f.servicesAfterAccept).filter((s) => !listed.has(s));
  const hosts = all((f) => f.unknownAfterAccept).filter((h) => !all((f) => [...f.unknownBeforeConsent, ...f.unknownAfterReject]).includes(h));
  for (const s of services) out.error(`runtime: ${s} loads after "accept all", but the banner and the policy do not list it. ${include(s)}, check that it waits for the category it has there, and run consent:build.`);
  for (const h of hosts) out.error(`runtime: unknown host ${h} is contacted after "accept all", but the banner and the policy do not list it. Add it under "hosts" in ${CONFIG_FILE} with a category, a purpose and "include": true.`);
  return services.length + hosts.length;
}

/** Pages where visitors have no banner although other pages do. */
export function reportPagesWithoutBanner(pages: PageResult[], out: Out): number {
  const without = pages.filter((p) => !p.banner);
  if (without.length === pages.length) return 0;
  const stuck = without.filter((p) => p.waitingCategories.length);
  for (const p of stuck) out.error(`runtime: ${p.path}: something waits for consent, but this page has no banner, so it can never start for visitors who come here first. Load the banner on this page too.`);
  const rest = without.filter((p) => !stuck.includes(p)).map((p) => p.path);
  if (rest.length) out.log(`runtime warning: no banner on ${rest.join(", ")}. Visitors cannot choose or change their choice there.`);
  return stuck.length;
}

/** The site's own files did not load: the page is not running as it does online. */
export function reportUnreliable(pages: PageResult[], out: Out): void {
  const missing = [...new Set(pages.flatMap((p) => p.missing))];
  for (const [error, on] of groupBy(pages.filter((p) => p.scriptError && !p.tooEarly), (p) => p.scriptError)) out.log(`runtime warning: ${on.map((p) => p.path).slice(0, 5).join(", ")}: a script stops with an error before the visitor chooses: ${error}. If it uses something that waits for consent, it has to wait too.`);
  if (missing.length) out.log(`runtime warning: ${missing.length} of the site's own script/style file(s) did not load, e.g. ${missing[0]}, so this result is not reliable. If the site is built for a subfolder, build it with the base path "/" for this scan, or scan the deployed site with --url.`);
}

const CLASSIFY = `Add it under "hosts" in ${CONFIG_FILE}: "category": "necessary" and "include": true if the page cannot work without it, or make it wait for consent.`;

/** Problems (counted) and warnings of one page. */
function reportPage({ path, findings: f }: PageResult, out: Out): number {
  const problems = [
    ...f.beforeConsent.map((h) => `${h.service ?? h.host} contacted BEFORE consent${h.phone ? ", on a phone or for a visitor from an ad" : h.click ? ", when the visitor presses a button or sends a form" : ""} (${h.url})`),
    ...f.afterReject.map((h) => `${h.service ?? h.host} still contacted AFTER reject (${h.url})`),
    ...f.cookiesBeforeConsent.map((c) => `cookie ${c} set BEFORE consent. If the site cannot work without it, list it under runtime.necessaryStorage in ${CONFIG_FILE}`),
    ...f.cookiesAfterReject.map((c) => `cookie ${c} present AFTER reject`),
    ...f.afterWithdrawal.map((h) => `${h.service ?? h.host} still contacted after the visitor WITHDREW consent (${h.url})`),
    ...f.leftAfterWithdrawal.map((k) => `${k} is still in the browser after the visitor WITHDREW consent. Add its name to "cookies" of its service under "hosts", or clear it in your own code`),
    ...f.wrongCategory.map(({ name, category }) => `${name} starts although the visitor did not allow "${category}", only other categories. Make it wait for "${category}", or change its category in ${CONFIG_FILE}`),
    ...f.trackerStorage.map((k) => `tracker storage ${k} set before consent or kept after reject`),
    ...f.visitorIds.map((k) => `storage ${k} holds a number of its own for each visitor, set BEFORE consent. If the site cannot work without it, list it under runtime.necessaryStorage in ${CONFIG_FILE}`),
    ...f.unknownBeforeConsent.map((h) => `unknown host ${h} contacted BEFORE consent. ${CLASSIFY}`),
    ...f.unknownAfterReject.filter((h) => !f.unknownBeforeConsent.includes(h)).map((h) => `unknown host ${h} contacted AFTER reject. ${CLASSIFY}`),
  ];
  const warnings = [
    ...f.storageToReview.map((k) => `storage ${k} set before consent. Fine only if strictly necessary; list it under runtime.necessaryStorage in ${CONFIG_FILE}.`),
    ...f.storageLeft.map((k) => `storage ${k} came with the consent and stays after withdrawing. If a tracker made it, add its name to "cookies" of its service under "hosts"; if it is yours, list it under runtime.necessaryStorage in ${CONFIG_FILE}.`),
  ];
  for (const p of problems) out.error(`runtime: ${path}: ${p}`);
  for (const w of warnings) out.log(`runtime warning: ${path}: ${w}`);
  return problems.length;
}

/** Every category a tag or embed waits for must exist in the banner, or visitors can never allow it. */
function reportMissingCategories(pages: PageResult[], bannerFile: string, out: Out): number {
  if (!existsSync(bannerFile)) return 0;
  const inBanner = [...readFileSync(bannerFile, "utf8").matchAll(/^    "([\w-]+)": \{/gm)].map((m) => m[1]!);
  if (!inBanner.length) return 0;
  const missing = pages.flatMap((p) => p.waitingCategories.filter((c) => !inBanner.includes(c)).map((c) => ({ path: p.path, c })));
  for (const { path, c } of missing) out.error(`runtime: ${path}: something waits for "${c}" consent, but the banner has no "${c}" category, so visitors can never allow it. List the service under "services" with "include": true (e.g. "youtube": {"include": true}) and run consent:build.`);
  return missing.length;
}

/** `listed`: what the banner knows, when nothing has compared it with the pages yet. */
function reportSummary(pages: PageResult[], listed: Set<string> | undefined, cfg: Config, out: Out): void {
  const imgHosts = [...new Set(pages.flatMap((p) => p.imageHosts))];
  if (imgHosts.length) out.log(`Image-only hosts (they see the visitor IP address and could set cookies): ${imgHosts.join(", ")}`);
  reportUnreliable(pages, out);
  const noBanner = pages.filter((p) => !p.banner).map((p) => p.path);
  const all = (pick: (f: RuntimeFindings) => string[]) => [...new Set(pages.flatMap((p) => pick(p.findings)))];
  const services = all((f) => f.servicesAfterAccept), unknownHosts = all((f) => f.unknownAfterAccept), unknownCookies = all((f) => f.unknownCookies);
  const off = all((f) => f.turnedOff);
  if (off.length) out.log(`runtime warning: ${off.join(", ")} loaded without consent, but "enabled": false in ${CONFIG_FILE} hides it from the banner and the policy. Use that only for something that is not this service.`);
  const anyTracking = off.length > 0 || services.length > 0 || unknownHosts.length > 0 || pages.some((p) => p.findings.cookiesBeforeConsent.length || p.findings.unknownBeforeConsent.length);
  if (noBanner.length === pages.length) {
    out.log(anyTracking
      ? `No consent banner found (looked for ${cfg.runtime.acceptSelector}). Everything below loads without any choice.`
      : `No consent banner found, and none seems needed: no third-party services and no non-necessary cookies were seen on ${pages.length} page(s).`);
  }
  out.log(`After "accept all": services seen: ${services.join(", ") || "none"}`);
  const injected = listed ? services.filter((s) => !listed.has(s)) : [];
  if (injected.length) out.log(`Not in the banner and the policy: ${injected.join(", ")}. ${include(injected[0]!)}${injected.length > 1 ? ", and the same for the others" : ""}, then run consent:build.`);
  if (unknownHosts.length) out.log(`Unknown hosts after accept: ${unknownHosts.join(", ")}. Add them under "hosts" in ${CONFIG_FILE}.`);
  if (unknownCookies.length) out.log(`Cookies not explained by any known service: ${unknownCookies.join(", ")}`);
}
