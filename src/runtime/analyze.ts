/** What the browser scenarios mean: pure functions, testable without a browser. */
import { SERVICES, serviceForUrl } from "../classify.js";
import { hostOf, isIgnored, isOwnHost } from "../scan.js";
import { globRegExp } from "../text.js";
import type { Category, Config } from "../types.js";

/** The owner's decisions that count here: own hosts, changed or disabled services, ignored addresses, necessary storage. */
export type Rules = Partial<Pick<Config, "hosts" | "services" | "ignore">> & { necessaryStorage?: string[] };

/** What the browser did in one scenario (nothing chosen, accepted all, rejected all). */
export interface Observation { requests: string[]; cookies: string[]; links?: string[]; bannerMissing?: boolean; images?: string[]; storage?: string[]; waitingCategories?: string[]; missing?: string[]; notFound?: boolean; /** The same page after the visitor took the consent back. */ withdrawn?: Observation }

export interface HostInfoRt { host: string; service?: string; category?: Category; url?: string }
export interface RuntimeFindings {
  /** Non-necessary third parties contacted before the visitor chose anything. */
  beforeConsent: HostInfoRt[];
  /** Non-necessary third parties still contacted after "reject all". */
  afterReject: HostInfoRt[];
  /** Non-necessary third parties contacted after the visitor withdrew consent. */
  afterWithdrawal: HostInfoRt[];
  /** Hosts nobody classified yet, contacted before a choice or after reject. Nobody can say that they need no consent, so they count as problems. */
  unknownBeforeConsent: string[];
  unknownAfterReject: string[];
  /** Hosts seen after "accept all" that the service list does not know. */
  unknownAfterAccept: string[];
  /** Services with "enabled": false in the config that did load without a choice. */
  turnedOff: string[];
  /** Cookies seen after accept that no known service explains. */
  unknownCookies: string[];
  /** Cookies present before a choice that are not strictly necessary. */
  cookiesBeforeConsent: string[];
  /** Cookies that remain after reject. */
  cookiesAfterReject: string[];
  /** Cookies and storage of trackers that remain after withdrawing. */
  leftAfterWithdrawal: string[];
  servicesAfterAccept: string[];
  /** localStorage/sessionStorage keys of known non-necessary services before consent or after reject (violation, like cookies). */
  trackerStorage: string[];
  /** Other storage keys present before consent: fine only if strictly necessary (ePrivacy covers storage, not only cookies). */
  storageToReview: string[];
}

/** Known cookie names (built-in list and the config), with the category that counts on this site. */
function cookieRules(rules: Rules): { re: RegExp; necessary: boolean }[] {
  const known = [
    ...SERVICES.map((s) => ({ cookies: s.cookies, category: rules.services?.[s.id]?.category || s.category })),
    ...Object.values(rules.hosts ?? {}).map((h) => ({ cookies: h.cookies ?? [], category: h.category })),
    { cookies: [{ name: "cc_cookie" }], category: "necessary" },
  ];
  return known.flatMap((k) => k.cookies.map((c) => ({ re: globRegExp(c.name), necessary: k.category === "necessary" })));
}

/** Who a request goes to: the service and the category the owner gave it, or undefined when nobody classified it. */
export function serviceOf(url: string, rules: Rules = {}): { service: string; category: Category } | undefined {
  const s = serviceForUrl(url);
  if (s) return { service: s.id, category: rules.services?.[s.id]?.category || s.category };
  const host = hostOf(url);
  const own = rules.hosts?.[host];
  return own && { service: "host:" + host, category: own.category };
}

/** Third-party hosts in a request list. `firstParty` are the site's own hosts (subdomains count). */
export function thirdParties(requests: string[], firstParty: string[], rules: Rules = {}): HostInfoRt[] {
  const seen = new Map<string, HostInfoRt>();
  for (const url of requests) {
    const host = hostOf(url);
    if (!host || host === "127.0.0.1" || host === "localhost" || (!rules.hosts?.[host] && firstParty.some((f) => isOwnHost(host, f)))) continue;
    if (isIgnored(url, rules.ignore)) continue;
    const s = serviceOf(url, rules);
    if (s && rules.services?.[s.service]?.enabled === false) continue;
    const key = host + "|" + (s?.service ?? "");
    if (!seen.has(key)) seen.set(key, { host, url: url.slice(0, 120), ...s }); // one host can serve several services (googletagmanager.com: gtag and gtm)
  }
  return [...seen.values()];
}

/** Storage of the page itself: routers and frameworks, and the banner's own cookie. */
const FRAMEWORK_STORAGE = ["vue-router:*", "nuxt*", "__nuxt*", "astro:*", "cc_cookie"];
const TRACKER_STORAGE = /^(_hj|_cl[ks]|_ga|_fb|_tt|_pin|_uet|amplitude|mp_|ajs_)/i;

export function analyze(before: Observation, accepted: Observation, rejected: Observation, firstParty: string[], rules: Rules = {}): RuntimeFindings {
  const cookies = cookieRules(rules);
  const known = (name: string) => cookies.some((c) => c.re.test(name));
  const okOwn = (rules.necessaryStorage ?? []).map(globRegExp);
  const okStorage = [...okOwn, ...FRAMEWORK_STORAGE.map(globRegExp)];
  const necessary = (name: string) => cookies.some((c) => c.necessary && c.re.test(name)) || okOwn.some((re) => re.test(name));
  const key = (k: string) => k.replace(/^(local|session):/, "");
  // Known services (Hotjar, Clarity, GA, ...) also keep their ids in storage, under the cookie's name.
  const tracker = (name: string) => cookies.some((c) => !c.necessary && c.re.test(name)) || (TRACKER_STORAGE.test(name) && !necessary(name));

  const [b, a, r] = [before, accepted, rejected].map((o) => thirdParties(o.requests, firstParty, rules)) as [HostInfoRt[], HostInfoRt[], HostInfoRt[]];
  const needsConsent = (l: HostInfoRt[]) => l.filter((h) => h.category !== undefined && h.category !== "necessary");
  const unknown = (l: HostInfoRt[]) => unique(l.filter((h) => h.category === undefined).map((h) => h.host));
  return {
    beforeConsent: needsConsent(b),
    afterReject: needsConsent(r),
    afterWithdrawal: needsConsent(thirdParties(accepted.withdrawn?.requests ?? [], firstParty, rules)),
    leftAfterWithdrawal: unique([...(accepted.withdrawn?.cookies ?? []).filter((c) => !necessary(c) && !before.cookies.includes(c)), ...(accepted.withdrawn?.storage ?? []).filter((k) => tracker(key(k)) && !before.storage?.includes(k))]),
    unknownBeforeConsent: unknown(b),
    unknownAfterReject: unknown(r),
    unknownAfterAccept: unknown(a),
    turnedOff: unique(before.requests.flatMap((u) => { const s = isOwnHost(hostOf(u), firstParty[0] ?? "") ? undefined : serviceOf(u, rules)?.service; return s && rules.services?.[s]?.enabled === false ? [s] : []; })),
    unknownCookies: unique(accepted.cookies.filter((c) => !known(c))),
    cookiesBeforeConsent: unique(before.cookies.filter((c) => !necessary(c))),
    cookiesAfterReject: unique(rejected.cookies.filter((c) => !necessary(c) && !before.cookies.includes(c))),
    servicesAfterAccept: unique(a.flatMap((h) => (h.service ? [h.service] : []))),
    trackerStorage: unique([...(before.storage ?? []), ...(rejected.storage ?? [])].filter((k) => tracker(key(k)))),
    storageToReview: unique((before.storage ?? []).filter((k) => !tracker(key(k)) && !okStorage.some((re) => re.test(key(k))))),
  };
}

const unique = (l: string[]): string[] => [...new Set(l)];

export function hasViolations(f: RuntimeFindings): boolean {
  return f.beforeConsent.length > 0 || f.afterReject.length > 0 || f.cookiesBeforeConsent.length > 0 || f.cookiesAfterReject.length > 0 || f.trackerStorage.length > 0 || f.afterWithdrawal.length > 0 || f.leftAfterWithdrawal.length > 0 || f.unknownBeforeConsent.length > 0 || f.unknownAfterReject.length > 0;
}
