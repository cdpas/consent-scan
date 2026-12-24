/** `consent-scan runtime`: loads the pages in a browser and records what happens before, after accept and after reject. */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { PIXEL_ADDRESS } from "./classify.js";
import { DEFAULT_CONFIG } from "./config.js";
import { analyze, categoriesSeen, serviceOf, type Observation, type RuntimeFindings } from "./runtime/analyze.js";
import { basePathOf, staticHost, type Answer } from "./runtime/serve.js";
import { hostOf, isIgnored, isOwnHost, scanHtml, walk } from "./scan.js";
import { slashes } from "./text.js";
import type { Config } from "./types.js";

/** The address of a file in the build: "blog/index.html" is "/blog/". */
export const pageOf = (file: string): string => "/" + file.replace(/index\.html?$/, "");

export function pagePaths(dir: string, max: number): string[] {
  const paths = walk(dir)
    .filter((f) => !existsSync(join(dirname(f), "banner.config.js"))) // consent/ itself, published with the site
    .map((f) => slashes(relative(dir, f)))
    .filter((f) => !/^(200|404|500)(\.html?|\/index\.html?)$/i.test(f)) // app shells and error pages
    .map(pageOf)
    .sort((a, b) => a.length - b.length);
  return [...new Set(paths)].slice(0, max);
}

/** The pages of the build, grouped by the scripts and embeds they have. */
function byScripts(dir: string, paths: string[]): string[][] {
  const groups = new Map<string, string[]>();
  for (const p of paths) {
    const file = join(dir, p.endsWith("/") ? p + "index.html" : p);
    const code = scanHtml(existsSync(file) ? readFileSync(file, "utf8") : "").filter((r) => ["script", "iframe", "js"].includes(r.tag)).map((r) => (r.tag === "iframe" ? hostOf(r.url) : r.url || r.inline));
    const key = [...new Set(code)].sort().join("\n");
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  return [...groups.values()];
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
  const at = (path: string | undefined) => (path && existsSync(path) ? [{ executablePath: path }] : []);
  // Playwright's own browser, then the installed one: "channel" knows where Windows, macOS and Linux keep it.
  const candidates = [...at(process.env["CHROME_PATH"]), {}, { channel: "chrome" }, ...at("/usr/bin/chromium"), ...at("/usr/bin/chromium-browser"), { channel: "msedge" }];
  let last: unknown;
  for (const browser of candidates) {
    try { return await pw.chromium.launch({ args, ...browser }); } catch (e) { last = e; }
  }
  throw new NoBrowser("No browser found (install Chrome, or set CHROME_PATH): " + (last instanceof Error ? last.message.split("\n")[0] : String(last)));
}

/** Some trackers stay away from browsers without a window: say what a normal Chrome says. */
async function normalUserAgent(browser: any): Promise<string> {
  const page = await browser.newPage();
  const ua: string = await page.evaluate(() => navigator.userAgent);
  await page.close();
  return ua.replace("HeadlessChrome", "Chrome");
}

/** What the visitor does with the banner. `allBut`: allows every category except one (only with our own banner). */
type Action = "none" | "accept" | "reject" | { allBut: string };

interface Visit { browser: any; userAgent: string; /** The address of the site, with the folder it is built for. */ base: string; /** Answers for the site from the build folder. Without it the deployed site is opened. */ local?: (address: string) => Answer; cfg: Config; opt: RuntimeOptions; /** The site's own hosts. */ firstParty: string[] }

const withoutWww = (h: string): string => h.replace(/^www\./, "");

/**
 * The address the build gets in the test browser: the real one, because some code starts trackers only there
 * (`if (location.hostname === "mysite.com")`). The browser never asks the live site for it, see `local`.
 */
function addressOf(dir: string, siteUrl: string): string {
  const real = URL.canParse(siteUrl) && hostOf(siteUrl) !== hostOf(DEFAULT_CONFIG.siteUrl) ? new URL(siteUrl) : undefined;
  if (!real || !/^https?:$/.test(real.protocol)) return "http://localhost" + basePathOf(dir);
  const folder = real.pathname.replace(/\/$/, "");
  const secure = real.hostname.includes(".") && !/^[\d.]+$/.test(real.hostname); // online that is https, whatever the config says
  return (secure ? `https://${real.host}` : real.origin) + (basePathOf(dir) || (/\./.test(folder) || existsSync(join(dir, folder)) ? "" : folder));
}

const DESKTOP = { viewport: { width: 1280, height: 800 } };
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
/** What advertising adds to the address: some code starts trackers only then. */
const FROM_AD = "?gclid=consent-scan&fbclid=consent-scan&utm_source=consent-scan&utm_medium=cpc";
const phoneAgent = (ua: string): string => ua.replace(/\([^)]*\)/, "(Linux; Android 10; K)").replace(" Safari/", " Mobile Safari/");

/** Opens one page and makes one choice. External requests are recorded and blocked unless allowNetwork. */
async function observe({ browser, userAgent, base, local, cfg, opt, firstParty }: Visit, path: string, action: Action, { phone = false, withdraw = false, fromAd = false } = {}): Promise<Observation> {
  const ctx = await browser.newContext({ ...(phone ? PHONE : DESKTOP), userAgent: phone ? phoneAgent(userAgent) : userAgent, serviceWorkers: "block" }); // a service worker would hide requests from us
  // For Chrome our pages come from an unknown network, which may not load a script from this computer without asking. Older browsers do not know this permission.
  if (local) await ctx.grantPermissions(["local-network-access"]).catch(() => undefined);
  // Banner libraries hide the banner from automated browsers by default; present as a normal one.
  await ctx.addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => false }));
  // Trackers that start late ("after 10 seconds") start after two seconds here.
  await ctx.addInitScript((max: number) => {
    const real = globalThis.setTimeout;
    (globalThis as any).setTimeout = (f: any, ms?: number, ...rest: any[]) => real(f, ms !== undefined && ms > max && ms <= 60000 ? max : ms, ...rest);
    const repeat = globalThis.setInterval;
    (globalThis as any).setInterval = (f: any, ms?: number, ...rest: any[]) => repeat(f, ms !== undefined && ms > max && ms <= 60000 ? max : ms, ...rest);
  }, LATE);
  // What a page sends while it really closes cannot be recorded or blocked, so nothing goes out then. Before that, sendBeacon and keepalive are normal requests.
  await ctx.addInitScript(() => {
    const send = globalThis.fetch;
    let closing = false;
    addEventListener("pagehide", (e) => { closing ||= e.isTrusted; }, true);
    globalThis.fetch = (input: any, init?: any) => (closing ? new Promise(() => undefined) : send(input, init?.keepalive ? { ...init, keepalive: false } : init));
    navigator.sendBeacon = (url, body) => { if (!closing) send(url, { method: "POST", body: body ?? null, mode: "no-cors", credentials: "include" }).catch(() => undefined); return true; };
  });
  const page = await ctx.newPage();
  const requests: string[] = [];
  const images: string[] = [];
  const siteHost = hostOf(base);
  const own = (h: string) => h === siteHost || !cfg.hosts[h] && firstParty.some((f) => isOwnHost(h, f));
  const endpoint = cfg.consentLog?.endpoint ?? "";
  const consentLog = endpoint && URL.canParse(endpoint, base) ? new URL(endpoint, base).href : "";
  await ctx.route("**/*", (route: any) => {
    const url: string = route.request().url();
    if (url === consentLog && route.request().method() === "POST") return route.fulfill({ status: 204 }); // the choices of this scan are not a visitor's
    if (/^https?:/i.test(url)) {
      const h = hostOf(url);
      if (local && withoutWww(h) === withoutWww(siteHost)) { // the build under its real address: nothing of it comes from the live site
        const { status, type, body } = local(url.replace(/^https?:\/\/[^/?#]+/i, "") || "/");
        return route.fulfill({ status, contentType: type, body });
      }
      if (local && own(h) && route.request().method() !== "GET") return route.fulfill({ status: 204 }); // a form of the test must not reach the real server
      if (!own(h)) {
        const service = serviceOf(url, cfg);
        // Plain images (no tracker domain, no address that counts visits) only reveal the IP address: listed apart, like the static scan does.
        const picture = route.request().resourceType() === "image" && !service && cfg.imageHosts !== "fail" && !countsVisits(url, [siteHost, hostOf(cfg.siteUrl)]);
        if (picture) images.push(h);
        else requests.push(url);
        // Necessary services (consent managers, captchas, payments) must run, or the page cannot ask for consent at all.
        // So must what the owner ignores: jQuery from a CDN, for example.
        const ownersWord = !service && isIgnored(url, cfg.ignore) && route.request().method() === "GET";
        return opt.allowNetwork || ownersWord || service?.category === "necessary" ? route.continue() : route.abort();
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
    if (r.status() >= 400 && hostOf(r.url()) === siteHost && !/\/(?:_vercel|cdn-cgi|\.netlify)\//.test(r.url()) && ["script", "stylesheet"].includes(r.request().resourceType())) missing.push(new URL(r.url()).pathname);
  });
  let failed = "";
  let tooEarly = false, scriptError = "";
  page.on("pageerror", (e: Error) => { scriptError ||= e.message.split("\n")[0]!; tooEarly ||= /consentScan is not defined|(?:undefined|null) \(reading '(?:whenAllowed|allowed)'\)/.test(e.message); });
  const answer = await page.goto(base + (fromAd && !/[?#]/.test(path) ? path + FROM_AD : path), { waitUntil: "load" }).catch((e: Error) => { failed = e.message.split("\n")[0]!.replace(/^page\.goto: /, ""); });
  const status: number = answer?.status() ?? 0;
  // A page that opened but never finishes loading is still a page.
  if (status >= 400) failed = `the server answered ${status}`;
  else if (/^https?:/.test(page.url())) failed = "";
  if (failed) {
    await ctx.close();
    return { requests: [], cookies: [], failed, notFound: status === 404 };
  }
  await page.waitForTimeout(1500);
  if (typeof action === "object") {
    if (!await allowAllBut(page, action.allBut)) {
      await ctx.close();
      return { requests: [], cookies: [], bannerMissing: true };
    }
  } else if (action !== "none") {
    const sel = action === "accept" ? cfg.runtime.acceptSelector : cfg.runtime.rejectSelector;
    try { await page.click(sel, { timeout: 5000 }); } catch {
      await ctx.close();
      return { requests, cookies: [], bannerMissing: true, images };
    }
  }
  // Delayed tags usually wait for the first user action, lazy embeds for the moment they come into view.
  const use = async () => {
    await page.mouse.move(120, 120);
    if (phone) await page.evaluate(() => { for (const t of ["touchstart", "touchend"]) document.body.dispatchEvent(new TouchEvent(t, { bubbles: true })); }).catch(() => undefined); // a real tap could follow a link
    await page.keyboard.press("Tab");
    await page.evaluate(() => { // the mouse leaves the window: "before you go" popups
      for (const t of ["mouseout", "mouseleave"]) for (const el of [document.documentElement, document]) el.dispatchEvent(new MouseEvent(t, { bubbles: t === "mouseout" && el !== document, clientX: 300, clientY: -5, relatedTarget: null }));
    }).catch(() => undefined);
    for (let i = 0; i < 30; i++) {
      await page.mouse.wheel(0, 700);
      await page.waitForTimeout(60);
      if (await page.evaluate(() => innerHeight + scrollY >= document.documentElement.scrollHeight - 2).catch(() => true)) break;
    }
    await page.waitForTimeout(opt.wait ?? cfg.runtime.wait);
  };
  const cookieNames = async (): Promise<string[]> => (await ctx.cookies()).map((c: any) => c.name as string);
  /** Entries whose value looks like the number of a visitor: long and not a date. */
  const ids = (): Promise<Record<string, string>> => page.evaluate(() => {
    const found: Record<string, string> = {};
    const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
    /** Letters mixed with digits, or a random number. Also as a value inside JSON. Dates and times are not. */
    const random = (part: string) => /^0\.\d{8,}$|^\d{10,}\.\d{6,}$/.test(part) || (/\d/.test(part) && /[a-z]/i.test(part) && !/^\d{4}-\d\d-/.test(part));
    for (const [s, p] of [[localStorage, "local:"], [sessionStorage, "session:"]] as const) for (const k of Object.keys(s)) {
      const v = (s.getItem(k) ?? "").replace(/^"|"$/g, "");
      const id = uuid.exec(v)?.[0] ?? v.slice(0, 5000).match(/[\w.-]{8,64}/g)?.find(random) ?? "";
      if (id) found[p + k] = id;
    }
    return found;
  }).catch(() => ({}));
  const storageKeys = (): Promise<string[]> => page.evaluate(() => {
    const keys = (s: Storage, p: string) => { const o: string[] = []; for (let i = 0; i < s.length; i++) o.push(p + s.key(i)); return o; };
    try { return [...keys(localStorage, "local:"), ...keys(sessionStorage, "session:")]; } catch { return []; }
  }).catch(() => []);
  await use();
  // An early connection shows the visitor's address too, and is not a request.
  const connected: string[] = await page.$$eval("link[rel~=preconnect][href], link[rel~=dns-prefetch][href]", (all: any[]) => all.map((l) => l.href)).catch(() => []);
  if (action === "none" || action === "reject") requests.push(...connected.filter((u) => /^https?:/.test(u) && !own(hostOf(u))));
  const cookies = await cookieNames();
  const storage = await storageKeys();
  const visitorIds = action === "none" ? await ids() : {};
  // Categories that tags and embeds on the page wait for (they must exist in the banner, or nobody can allow them).
  const inCode: string[] = await page.evaluate(() => (globalThis as any).consentScan?.waitingFor?.() ?? []).catch(() => []);
  const waitingCategories: string[] = await page.$$eval('iframe[data-src]:not([src]), script[type="text/plain"][data-category]',
    (els: any[]) => els.map((e) => e.getAttribute("data-category") || "embedded-media")).catch(() => []);
  // Same-site links, to find more pages (single-page apps have only one HTML file).
  const links: string[] = await page.$$eval("a[href]", (as: any[]) => as.map((a) => a.href)).catch(() => []);
  const categories = action === "accept" ? allowedCategories(await ctx.cookies()) : [];
  const something = requests.length > 0 || storage.length > 0 || cookies.some((c) => c !== BANNER_COOKIE);
  const withdrawn = withdraw || (action === "accept" && something) ? await takeBack(page, requests, use, async () => ({ cookies: await cookieNames(), storage: await storageKeys() })) : undefined;
  // Trackers of a form or a button: what an analytics or marketing service does then needs consent too.
  let clicked: string[] = [];
  const stopped = scriptError; // before the clicks
  if (action === "none" && local) {
    const from = requests.length;
    page.on("framenavigated", (f: any) => { if (f === page.mainFrame()) links.push(f.url()); }); // a page that a button opens
    await page.evaluate(pressEverything).catch(() => undefined);
    await page.waitForTimeout(500);
    clicked = requests.splice(from);
  }
  if (!withdrawn) await page.evaluate(() => { // some trackers report when the visitor leaves
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    dispatchEvent(new PageTransitionEvent("pagehide"));
  }).then(() => page.waitForTimeout(200)).catch(() => undefined);
  await ctx.close();
  const ownLinks = links.filter((l) => l === base || l.startsWith(base + "/")).map((l) => pathOf(l.slice(base.length)));
  return { requests, cookies, storage, links: [...new Set(ownLinks)], images: [...new Set(images)], waitingCategories: [...new Set([...waitingCategories, ...inCode])], missing: [...new Set(missing)], tooEarly, scriptError: stopped, clicked, visitorIds, categories, ...(withdrawn ? { requests: withdrawn.before, withdrawn: withdrawn.after } : {}) };
}

/** Runs in the page: every button and form once, without leaving the page. */
function pressEverything(): void {
  globalThis.open = () => null; // no new windows
  addEventListener("submit", (e) => e.preventDefault());
  addEventListener("click", (e) => { if ((e.target as Element).closest?.("a[href]")) e.preventDefault(); });
  const mine = (el: Element) => !el.closest("#cc-main, .consent-scan-embed, [data-cc]");
  for (const f of [...document.querySelectorAll("form")].slice(0, 20)) f.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }));
  // What looks like something to press: a preview picture of a video, for example.
  const looksPressable = [...document.querySelectorAll<HTMLElement>("body div, body span, body img, body figure, body li, body svg")]
    .filter((el) => getComputedStyle(el).cursor === "pointer" && getComputedStyle(el.parentElement!).cursor !== "pointer" && !el.closest("a, button, label, summary"));
  const press = (el: Element) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
  for (const el of looksPressable.filter(mine).slice(0, 40)) press(el);
  for (const b of [...document.querySelectorAll<HTMLElement>("button, a[onclick], a[href^='tel:'], a[href^='mailto:'], a[href='#'], [role=button], input[type=submit], input[type=button]")].filter(mine).slice(0, 60)) {
    try { b.click(); } catch { /* the page's own error */ }
  }
}

const BANNER_COOKIE = "cc_cookie";

/** The optional categories in the stored choice of our banner. */
function allowedCategories(cookies: { name: string; value: string }[]): string[] {
  try {
    const { categories } = JSON.parse(decodeURIComponent(cookies.find((c) => c.name === BANNER_COOKIE)!.value));
    return categories.filter((c: string) => c !== "necessary");
  } catch { return []; }
}

/** Switches on every category except one in the settings of our own banner, and saves. False when that did not work. */
async function allowAllBut(page: any, category: string): Promise<boolean> {
  try {
    if (!await page.evaluate(() => { const c = (globalThis as any).consentScan; c?.showPreferences?.(); return !!c?.showPreferences; })) return false;
    await page.waitForSelector('.pm__btn[data-role="save"]', { timeout: 3000 });
    await page.$$eval("#cc-main .section__toggle", (all: any[], off: string) => { for (const t of all) if (!t.disabled && t.checked !== (t.value !== off)) t.click(); }, category);
    await page.click('.pm__btn[data-role="save"]', { timeout: 3000 });
    const allowed = allowedCategories(await page.context().cookies());
    return allowed.length > 0 && !allowed.includes(category);
  } catch { return false; }
}

/** The page of a link on the site, without anchor and what else follows. Some single-page apps keep the page after "#/". */
const pathOf = (link: string): string => {
  const [address = "", hash = ""] = link.split("#");
  const [path, query = ""] = address.split("?");
  // Some servers choose the page by the query: /?p=2, /index.php?page=about
  const chosen = query.split("&").filter((q) => /^(?:p|page|page_id|id|cat|content|site|view)=[\w/.-]+$/i.test(q)).join("&");
  return (path || "/") + (chosen ? "?" + chosen : "") + (/^!?\//.test(hash) ? "#" + hash.split("?")[0] : "");
};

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

export interface PageResult { path: string; banner: boolean; /** Allowing every category but one was tested here. */ separate: boolean; /** Withdrawing consent was tested here. */ withdrawn: boolean; findings: RuntimeFindings; imageHosts: string[]; waitingCategories: string[]; /** Own scripts and styles that did not load. */ missing: string[]; /** Code used window.consentScan before it was there. */ tooEarly: boolean; /** The first error of the page's own scripts. */ scriptError: string; /** Services that start when a button is pressed or a form is sent; "host:..." for a host that is not described. */ onClick: string[] }

/** Scan the build folder (served locally) or, with `url`, a deployed site. */
export async function runtimeScan(buildDir: string, cfg: Config, opt: RuntimeOptions & { url?: string } = {}): Promise<{ pages: PageResult[]; /** How many pages are known: in the build, or linked from an opened one. */ total: number; /** Pages of the build that were opened, or have the same scripts as one that was. */ covered: Set<string>; notOpened: { path: string; why: string }[] }> {
  const base = opt.url ? new URL(opt.url).origin : addressOf(buildDir, cfg.siteUrl);
  const name = withoutWww(hostOf(base));
  // Not even a connection to the live site while its build is tested.
  const browser = await launch(await loadPlaywright(), opt.url || name === "localhost" ? [] : [`--host-resolver-rules=MAP ${name} ~NOTFOUND, MAP www.${name} ~NOTFOUND`]);
  const userAgent = await normalUserAgent(browser);
  const firstParty = [hostOf(cfg.siteUrl), opt.url ? hostOf(opt.url) : ""].filter(Boolean);
  const site: Visit = { browser, userAgent, base, ...(opt.url ? {} : { local: staticHost(buildDir, new URL(base).pathname.replace(/\/$/, "")) }), cfg, opt, firstParty };
  try {
    const fixed = opt.pages?.length ? opt.pages : cfg.runtime.pages;
    const max = opt.maxPages ?? cfg.runtime.maxPages;
    const groups = opt.url ? [] : byScripts(buildDir, pagePaths(buildDir, Infinity));
    let queue = fixed.length ? [...fixed] : opt.url ? [new URL(opt.url).pathname || "/"] : [...groups.map((g) => g[0]!), ...groups.flatMap((g) => g.slice(1))]; // one page of each kind first: it tells more than ten posts with the same template
    const later: string[] = []; // addresses with a query: often the same page again
    const done = new Set<string>();
    const out: PageResult[] = [];
    const notOpened: { path: string; why: string }[] = [];
    const rules = { ...cfg, necessaryStorage: cfg.runtime.necessaryStorage };
    const checked = new Set<string>();
    let gone = 0;
    /** The next address that was not seen yet. */
    const next = (): string | undefined => {
      while ((queue.length || (queue = later.splice(0)).length) && done.size < (fixed.length || max)) {
        const p = queue.shift()!;
        const page = samePage(p);
        if (!done.has(page)) { done.add(page); return p; }
      }
      return undefined;
    };
    const visit = async (p: string) => {
      opt.log?.(`  ${p}`);
      const look = async (action: Action, how = {}) => {
        const seen = await observe(site, p, action, how);
        return seen.failed && !seen.notFound ? observe(site, p, action, how) : seen; // once more: a deployed site can have a short problem
      };
      const [desktop, phone, accepted, afterReject] = await Promise.all([look("none"), look("none", { phone: true, fromAd: true }), look("accept", { withdraw: !out.length }), look("reject")]);
      if (desktop.notFound && out.length && !fixed.length) { gone++; return; } // a broken link is not a page of the site
      const failed = [desktop, phone, accepted, afterReject].find((o) => o.failed)?.failed;
      if (failed) { notOpened.push({ path: p, why: failed }); return; }
      const before: Observation = { ...desktop, phone };
      const banner = !accepted.bannerMissing;
      // No banner: what loads without any choice is all there is.
      const [all, rejected] = banner ? [accepted, afterReject] : [before, before];
      // A tag that waits for the wrong category starts although the visitor did not allow its own.
      const withoutOne: Record<string, Observation> = {};
      const optional = accepted.categories ?? [];
      const same = JSON.stringify([all.requests.map((u) => u.split(/[?#]/)[0]), all.cookies, all.storage].map((l) => [...new Set(l)].sort()));
      const isNew = !checked.has(same); // the same tags did the same on another page
      checked.add(same);
      if (isNew && optional.length > 1) await Promise.all(categoriesSeen(all, firstParty, rules).filter((c) => optional.includes(c)).map(async (c) => {
        const seen = await look({ allBut: c });
        if (!seen.bannerMissing && !seen.failed) withoutOne[c] = seen;
      }));
      const seen = [desktop, phone, all];
      out.push({ path: p, banner, separate: Object.keys(withoutOne).length > 0, withdrawn: !!accepted.withdrawn, waitingCategories: desktop.waitingCategories ?? [], missing: desktop.missing ?? [], tooEarly: !!desktop.tooEarly, scriptError: desktop.scriptError ?? "", onClick: [...new Set((desktop.clicked ?? []).map((u) => serviceOf(u, rules)?.service ?? `host:${hostOf(u)}`))], imageHosts: [...new Set(seen.flatMap((o) => o.images ?? []))], findings: analyze(before, all, rejected, firstParty, rules, withoutOne) });
      if (!fixed.length) for (const l of [...desktop.links ?? [], ...phone.links ?? []]) if (!/\.(?!(?:html?|php|aspx?|jsp|cfm)$)[a-z0-9]{1,5}$/i.test(l.split(/[?#]/)[0]!)) (l.includes("?") ? later : queue).push(l);
    };
    for (let p = next(); p !== undefined; p = next()) {
      const more = done.size > 1 ? [next(), next()].filter((x) => x !== undefined) : []; // three at a time, after the first page (it gives the links)
      await Promise.all([p, ...more].map(visit));
    }
    const opened = new Set(out.map((p) => samePage(p.path)));
    return { pages: out, covered: new Set(groups.filter((g) => g.some((p) => opened.has(samePage(p)))).flat()), total: new Set([...done, ...(fixed.length && !opt.url ? pagePaths(buildDir, Infinity) : queue).map(samePage)]).size - gone, notOpened };
  } finally {
    await browser.close();
  }
}
