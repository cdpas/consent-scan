/** `consent-scan runtime`: loads the pages in a browser and records what happens before, after accept and after reject. */
import { existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { PIXEL_ADDRESS } from "./classify.js";
import { analyze, serviceOf, type Observation, type RuntimeFindings } from "./runtime/analyze.js";
import { serve } from "./runtime/serve.js";
import { hostOf, isOwnHost, walk } from "./scan.js";
import { slashes } from "./text.js";
import type { Config } from "./types.js";

export function pagePaths(dir: string, max: number): string[] {
  const paths = walk(dir)
    .filter((f) => !existsSync(join(dirname(f), "banner.config.js"))) // consent/ itself, published with the site
    .map((f) => slashes(relative(dir, f)))
    .filter((f) => !/^(200|404|500)(\.html?|\/index\.html?)$/i.test(f)) // app shells and error pages
    .map((f) => "/" + f.replace(/index\.html?$/, ""))
    .sort((a, b) => a.length - b.length);
  return [...new Set(paths)].slice(0, max);
}

const LATE = 2000;

/** A picture that reports the visit: a known kind of address, an invisible GIF with data, or the address of this page in it. */
export function countsVisits(url: string, site: string[]): boolean {
  const [address = "", query = ""] = url.split(/[?#]/);
  if (PIXEL_ADDRESS.test(address) || (query && /\.gif$/i.test(address))) return true;
  let data = query;
  try { data = decodeURIComponent(query); } catch { /* not encoded text */ }
  return site.some((h) => h !== "" && data.includes(h));
}

export interface RuntimeOptions { allowNetwork?: boolean; pages?: string[]; maxPages?: number; wait?: number; log?: (s: string) => void }

/** There is nothing to run the scan with. */
export class NoBrowser extends Error {}

export async function loadPlaywright(): Promise<any> {
  for (const name of ["playwright-core", "playwright"]) {
    try { return await import(name); } catch { /* try next */ }
  }
  throw new NoBrowser('The runtime scan needs a browser driver. Install it once with: npm i -D playwright-core (and have Chrome/Chromium installed, or set CHROME_PATH).');
}

export async function launch(pw: any, args: string[] = []): Promise<any> {
  const candidates = [process.env["CHROME_PATH"], undefined, "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].filter((x, i) => i === 1 || (x && existsSync(x)));
  let last: unknown;
  for (const exe of candidates) {
    try { return await pw.chromium.launch({ args, ...(exe ? { executablePath: exe } : {}) }); } catch (e) { last = e; }
  }
  throw new NoBrowser("No browser found: " + (last instanceof Error ? last.message.split("\n")[0] : String(last)));
}

/** Some trackers stay away from browsers without a window: say what a normal Chrome says. */
async function normalUserAgent(browser: any): Promise<string> {
  const page = await browser.newPage();
  const ua: string = await page.evaluate(() => navigator.userAgent);
  await page.close();
  return ua.replace("HeadlessChrome", "Chrome");
}

/** Opens one page and makes one choice. External requests are recorded and blocked unless allowNetwork. */
async function observe(browser: any, userAgent: string, base: string, path: string, action: "none" | "accept" | "reject", cfg: Config, opt: RuntimeOptions, firstParty: string[] = [], withdraw = false): Promise<Observation> {
  const ctx = await browser.newContext({ userAgent, viewport: { width: 1280, height: 800 }, serviceWorkers: "block" }); // a service worker would hide requests from us
  // Banner libraries hide the banner from automated browsers by default; present as a normal one.
  await ctx.addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => false }));
  // Trackers that start late ("after 10 seconds") start after two seconds here.
  await ctx.addInitScript((max: number) => {
    const real = globalThis.setTimeout;
    (globalThis as any).setTimeout = (f: any, ms?: number, ...rest: any[]) => real(f, ms !== undefined && ms > max && ms <= 60000 ? max : ms, ...rest);
    const repeat = globalThis.setInterval;
    (globalThis as any).setInterval = (f: any, ms?: number, ...rest: any[]) => repeat(f, ms !== undefined && ms > max && ms <= 60000 ? max : ms, ...rest);
  }, LATE);
  const page = await ctx.newPage();
  const requests: string[] = [];
  const images: string[] = [];
  const siteHost = hostOf(base);
  const own = (h: string) => h === siteHost || !cfg.hosts[h] && firstParty.some((f) => isOwnHost(h, f));
  await page.route("**/*", (route: any) => {
    const url: string = route.request().url();
    if (/^https?:/i.test(url)) {
      const h = hostOf(url);
      if (!own(h)) {
        const service = serviceOf(url, cfg);
        // Plain images (no tracker domain, no address that counts visits) only reveal the IP address: listed apart, like the static scan does.
        const picture = route.request().resourceType() === "image" && !service && cfg.imageHosts !== "fail" && !countsVisits(url, [siteHost, hostOf(cfg.siteUrl)]);
        if (picture) images.push(h);
        else requests.push(url);
        // Necessary services (consent managers, captchas, payments) must run, or the page cannot ask for consent at all.
        return opt.allowNetwork || service?.category === "necessary" ? route.continue() : route.abort();
      }
    }
    return route.continue();
  });
  page.on("websocket", (ws: any) => { // chat widgets, live analytics
    const url = String(ws.url()).replace(/^ws/i, "http");
    if (!own(hostOf(url))) requests.push(url);
  });
  // The site's own scripts and styles that do not load: the page is not running as it does online.
  const missing: string[] = [];
  page.on("response", (r: any) => {
    if (r.status() >= 400 && hostOf(r.url()) === siteHost && ["script", "stylesheet"].includes(r.request().resourceType())) missing.push(new URL(r.url()).pathname);
  });
  const answer = await page.goto(base + path, { waitUntil: "load" }).catch(() => undefined);
  const notFound = answer?.status() === 404;
  await page.waitForTimeout(1500);
  if (action !== "none") {
    const sel = action === "accept" ? cfg.runtime.acceptSelector : cfg.runtime.rejectSelector;
    try { await page.click(sel, { timeout: 5000 }); } catch {
      await ctx.close();
      return { requests, cookies: [], bannerMissing: true, images };
    }
  }
  // Delayed tags usually wait for the first user action, lazy embeds for the moment they come into view.
  const use = async () => {
    await page.mouse.move(120, 120);
    await page.keyboard.press("Tab");
    for (let i = 0; i < 30; i++) {
      await page.mouse.wheel(0, 700);
      await page.waitForTimeout(60);
      if (await page.evaluate(() => innerHeight + scrollY >= document.documentElement.scrollHeight - 2).catch(() => true)) break;
    }
    await page.waitForTimeout(opt.wait ?? cfg.runtime.wait);
  };
  const cookieNames = async (): Promise<string[]> => (await ctx.cookies()).map((c: any) => c.name as string);
  const storageKeys = (): Promise<string[]> => page.evaluate(() => {
    const keys = (s: Storage, p: string) => { const o: string[] = []; for (let i = 0; i < s.length; i++) o.push(p + s.key(i)); return o; };
    try { return [...keys(localStorage, "local:"), ...keys(sessionStorage, "session:")]; } catch { return []; }
  }).catch(() => []);
  await use();
  const cookies = await cookieNames();
  const storage = await storageKeys();
  // Categories that tags and embeds on the page wait for (they must exist in the banner, or nobody can allow them).
  const inCode: string[] = await page.evaluate(() => (globalThis as any).consentScan?.waitingFor?.() ?? []).catch(() => []);
  const waitingCategories: string[] = await page.$$eval('iframe[data-src]:not([src]), script[type="text/plain"][data-category]',
    (els: any[]) => els.map((e) => e.getAttribute("data-category") || "embedded-media")).catch(() => []);
  // Same-site links, to find more pages (single-page apps have only one HTML file).
  const links: string[] = await page.$$eval("a[href]", (as: any[]) => as.map((a) => a.href)).catch(() => []);
  const withdrawn = withdraw ? await takeBack(page, requests, use, async () => ({ cookies: await cookieNames(), storage: await storageKeys() })) : undefined;
  await ctx.close();
  const ownLinks = links.filter((l) => hostOf(l) === siteHost).map((l) => l.replace(/^https?:\/\/[^/]+/, "").split(/[?#]/)[0] || "/");
  return { requests, cookies, storage, links: [...new Set(ownLinks)], images: [...new Set(images)], waitingCategories: [...new Set([...waitingCategories, ...inCode])], missing: [...new Set(missing)], notFound, ...(withdrawn ? { requests: withdrawn.before, withdrawn: withdrawn.after } : {}) };
}

/** Rejects everything in the settings of our own banner and looks again. Other banners: undefined. */
async function takeBack(page: any, requests: string[], use: () => Promise<void>, left: () => Promise<{ cookies: string[]; storage: string[] }>): Promise<{ before: string[]; after: Observation } | undefined> {
  let from = requests.length;
  try {
    if (!await page.evaluate(() => { const c = (globalThis as any).consentScan; c?.showPreferences?.(); return !!c?.showPreferences; })) return undefined;
    // Trackers that already run may still send something while the page closes. What counts is the page that opens then.
    const reload = page.waitForEvent("framenavigated", { predicate: (f: any) => f === page.mainFrame(), timeout: 4000 }).then(() => { from = requests.length; }, () => undefined);
    await page.click('.pm__btn[data-role="necessary"]', { timeout: 3000 });
    await reload;
    await use();
  } catch { return undefined; }
  return { before: requests.slice(0, from), after: { requests: requests.slice(from), ...await left() } };
}

/** "/about", "/about/" and "/about.html" are one page. */
const samePage = (p: string): string => p.replace(/\.html?$/i, "").replace(/(?<=.)\/$/, "");

export interface PageResult { path: string; banner: boolean; /** Withdrawing consent was tested here. */ withdrawn: boolean; findings: RuntimeFindings; imageHosts: string[]; waitingCategories: string[]; /** Own scripts and styles that did not load. */ missing: string[] }

/** Scan the build folder (served locally) or, with `url`, a deployed site. */
export async function runtimeScan(buildDir: string, cfg: Config, opt: RuntimeOptions & { url?: string } = {}): Promise<{ pages: PageResult[]; /** How many pages are known: in the build, or linked from an opened one. */ total: number }> {
  const browser = await launch(await loadPlaywright());
  const userAgent = await normalUserAgent(browser);
  const srv = opt.url ? { url: new URL(opt.url).origin, close: () => undefined } : await serve(buildDir);
  const firstParty = [hostOf(cfg.siteUrl), opt.url ? hostOf(opt.url) : ""].filter(Boolean);
  try {
    const fixed = opt.pages?.length ? opt.pages : cfg.runtime.pages;
    const max = opt.maxPages ?? cfg.runtime.maxPages;
    const queue = fixed.length ? [...fixed] : opt.url ? [new URL(opt.url).pathname || "/"] : pagePaths(buildDir, Infinity);
    const done = new Set<string>();
    const out: PageResult[] = [];
    let withdrawalTested = false, gone = 0;
    /** The next address that was not seen yet. */
    const next = (): string | undefined => {
      while (queue.length && done.size < (fixed.length || max)) {
        const p = queue.shift()!;
        const page = samePage(p);
        if (!done.has(page)) { done.add(page); return p; }
      }
      return undefined;
    };
    const visit = async (p: string) => {
      opt.log?.(`  ${p}`);
      const look = (action: "none" | "accept" | "reject") => observe(browser, userAgent, srv.url, p, action, cfg, opt, firstParty, action === "accept" && !withdrawalTested);
      const [before, accepted, afterReject] = await Promise.all([look("none"), look("accept"), look("reject")]);
      if (before.notFound && out.length) { gone++; return; } // a broken link is not a page of the site
      const banner = !accepted.bannerMissing;
      withdrawalTested ||= !!accepted.withdrawn; // it is the same banner on every page
      // No banner: what loads without any choice is all there is.
      const rejected = banner ? afterReject : before;
      out.push({ path: p, banner, withdrawn: !!accepted.withdrawn, waitingCategories: before.waitingCategories ?? [], missing: before.missing ?? [], imageHosts: [...new Set([...(before.images ?? []), ...(accepted.images ?? [])])], findings: analyze(before, banner ? accepted : before, rejected, firstParty, { ...cfg, necessaryStorage: cfg.runtime.necessaryStorage }) });
      if (!fixed.length) for (const l of before.links ?? []) if (!/\.(?!html?$)[a-z0-9]{1,5}$/i.test(l)) queue.push(l);
    };
    for (let p = next(); p !== undefined; p = next()) {
      const second = done.size > 1 ? next() : undefined; // two at a time, after the first page (it gives the links and tests withdrawing)
      await Promise.all([visit(p), ...(second === undefined ? [] : [visit(second)])]);
    }
    return { pages: out, total: new Set([...done, ...(fixed.length && !opt.url ? pagePaths(buildDir, Infinity) : queue).map(samePage)]).size - gone };
  } finally {
    await browser.close();
    srv.close();
  }
}
