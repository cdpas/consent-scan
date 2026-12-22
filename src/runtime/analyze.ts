/** What the browser scenarios mean: pure functions, testable without a browser. */
import { SERVICES, serviceForHost, serviceForUrl } from "../classify.js";
import { hostOf, isIgnored, isOwnHost } from "../scan.js";
import { globRegExp } from "../text.js";
import type { Category, Config } from "../types.js";

/** The owner's decisions that count here: own hosts, changed or disabled services, ignored addresses, necessary storage. */
export type Rules = Partial<Pick<Config, "hosts" | "services" | "ignore">> & { necessaryStorage?: string[] };

/** What the browser did in one scenario (nothing chosen, accepted all, rejected all). */
export interface Observation { requests: string[]; cookies: string[]; links?: string[]; bannerMissing?: boolean; images?: string[]; storage?: string[]; waitingCategories?: string[]; missing?: string[]; notFound?: boolean; tooEarly?: boolean; scriptError?: string; /** Storage entries that look like the number of a visitor, with their value. */ visitorIds?: Record<string, string>; /** Requests after buttons were pressed and forms sent, without a choice. */ clicked?: string[]; /** Why the page did not open. */ failed?: string; /** Optional categories of our banner. */ categories?: string[]; /** The same, on a phone. */ phone?: Observation; /** The same page after the visitor took the consent back. */ withdrawn?: Observation }

export interface HostInfoRt { host: string; service?: string; category?: Category; url?: string; /** Seen on the phone screen only. */ phone?: boolean; /** Seen after a click or a sent form. */ click?: boolean }
export interface RuntimeFindings {
  /** Non-necessary third parties contacted before the visitor chose anything. */
  beforeConsent: HostInfoRt[];
  /** Non-necessary third parties still contacted after "reject all". */
  afterReject: HostInfoRt[];
  /** Non-necessary third parties contacted after the visitor withdrew consent. */
  afterWithdrawal: HostInfoRt[];
  /** Third parties and tracker cookies that start although the visitor did not allow their category, only others. */
  wrongCategory: { name: string; category: string }[];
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
  /** Storage with an unknown name that came with the consent and stays after withdrawing. */
  storageLeft: string[];
  servicesAfterAccept: string[];
  /** localStorage/sessionStorage keys of known non-necessary services before consent or after reject (violation, like cookies). */
  trackerStorage: string[];
  /** Storage with a number that is another one for each visitor, before a choice. */
  visitorIds: string[];
  /** Other storage keys present before consent: fine only if strictly necessary (ePrivacy covers storage, not only cookies). */
  storageToReview: string[];
}

/** Known cookie names (built-in list and the config), with the category that counts on this site. */
function cookieRules(rules: Rules): { re: RegExp; category: Category; necessary: boolean }[] {
  const known = [
    ...SERVICES.map((s) => ({ cookies: s.cookies, category: rules.services?.[s.id]?.category || s.category })),
    ...Object.values(rules.hosts ?? {}).map((h) => ({ cookies: h.cookies ?? [], category: h.category })),
    { cookies: [{ name: "cc_cookie" }], category: "necessary" as const },
  ];
  return known.flatMap((k) => k.cookies.map((c) => ({ re: globRegExp(c.name), category: k.category, necessary: k.category === "necessary" })));
}

/** Who a request goes to: the service and the category the owner gave it, or undefined when nobody classified it. */
export function serviceOf(url: string, rules: Rules = {}): { service: string; category: Category } | undefined {
  const s = serviceForUrl(url) ?? (/^https?:\/\/[^/]+\/?$/.test(url) ? serviceForHost(hostOf(url)) : undefined); // only a host: an early connection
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
    const s = serviceOf(url, rules);
    if (!s && isIgnored(url, rules.ignore)) continue;
    if (s && rules.services?.[s.service]?.enabled === false) continue;
    const key = host + "|" + (s?.service ?? "");
    if (!seen.has(key)) seen.set(key, { host, url: url.slice(0, 120), ...s }); // one host can serve several services (googletagmanager.com: gtag and gtm)
  }
  return [...seen.values()];
}

/** Storage of the page itself: routers and frameworks, and the banner's own cookie. */
const FRAMEWORK_STORAGE = ["vue-router:*", "nuxt*", "__nuxt*", "astro:*", "cc_cookie"];
/** Sessions, form protection and language: what a server sets so that the site works. */
const USUAL = /^(?:PHPSESSID|JSESSIONID|ASP\.NET_SessionId|connect\.sid|laravel_session|(?:X-)?XSRF-TOKEN|csrf-?token|_csrf|__Host-csrf.*|lang(?:uage)?|locale|NEXT_LOCALE|i18n_redirected|pll_language|wordpress_test_cookie)$/i;
const TRACKER_STORAGE = /^(_hj|_cl[ks]|_ga|_fb|_tt|_pin|_uet|amplitude|mp_|ajs_)/i;

const needConsent = (l: HostInfoRt[]) => l.filter((h) => h.category !== undefined && h.category !== "necessary");
const key = (k: string) => k.replace(/^(local|session):/, "");

/** The categories of the known services and cookies in one observation. */
export function categoriesSeen(o: Observation, firstParty: string[], rules: Rules = {}): string[] {
  const cookies = cookieRules(rules);
  const names = [...o.cookies, ...(o.storage ?? []).map(key)];
  return unique([...needConsent(thirdParties(o.requests, firstParty, rules)).map((h) => h.category!), ...cookies.filter((c) => !c.necessary && names.some((n) => c.re.test(n))).map((c) => c.category)]);
}

/** `withoutOne`: what happened when the visitor allowed every category except the one it is listed under. */
export function analyze(before: Observation, accepted: Observation, rejected: Observation, firstParty: string[], rules: Rules = {}, withoutOne: Record<string, Observation> = {}): RuntimeFindings {
  const cookies = cookieRules(rules);
  const known = (name: string) => USUAL.test(name) || cookies.some((c) => c.re.test(name));
  const okOwn = (rules.necessaryStorage ?? []).map(globRegExp);
  const okStorage = [...okOwn, ...FRAMEWORK_STORAGE.map(globRegExp)];
  const necessary = (name: string) => USUAL.test(name) || cookies.some((c) => c.necessary && c.re.test(name)) || okOwn.some((re) => re.test(name));
  // Known services (Hotjar, Clarity, GA, ...) also keep their ids in storage, under the cookie's name.
  const tracker = (name: string) => cookies.some((c) => !c.necessary && c.re.test(name)) || (TRACKER_STORAGE.test(name) && !necessary(name));

  const [b, a, r] = [before, accepted, rejected].map((o) => thirdParties(o.requests, firstParty, rules)) as [HostInfoRt[], HostInfoRt[], HostInfoRt[]];
  const onPhone = thirdParties(before.phone?.requests ?? [], firstParty, rules).filter((h) => !b.some((x) => x.host === h.host && x.service === h.service));
  b.push(...onPhone.map((h) => ({ ...h, phone: true })));
  // A visitor who presses "play" or "chat" asks for it. Nobody asks for statistics and advertising.
  b.push(...thirdParties(before.clicked ?? [], firstParty, rules).filter((h) => (h.category === "analytics" || h.category === "marketing") && !b.some((x) => x.service === h.service)).map((h) => ({ ...h, click: true })));
  const early = { requests: [...before.requests, ...before.phone?.requests ?? []], cookies: unique([...before.cookies, ...before.phone?.cookies ?? []]), storage: unique([...before.storage ?? [], ...before.phone?.storage ?? []]) };
  // One name can belong to services of several categories.
  const onlyOf = (category: string, name: string) => { const rules = cookies.filter((c) => c.re.test(name)); return rules.length > 0 && rules.every((c) => c.category === category); };
  const numbers = Object.entries(before.visitorIds ?? {}).filter(([k, v]) => { const other = before.phone?.visitorIds?.[k]; return other !== undefined && other !== v && !tracker(key(k)) && !okStorage.some((re) => re.test(key(k))); }).map(([k]) => k);
  const wrong = Object.entries(withoutOne).flatMap(([category, o]) => {
    const alreadySeen = (h: HostInfoRt) => [...b, ...r].some((x) => x.service === h.service);
    const names = [...o.cookies, ...(o.storage ?? []).map(key)].filter((n) => onlyOf(category, n) && ![...early.cookies, ...early.storage.map(key)].includes(n));
    return unique([...thirdParties(o.requests, firstParty, rules).filter((h) => h.category === category && !alreadySeen(h)).map((h) => h.service!), ...names.map((n) => `"${n}"`)]).map((name) => ({ name, category }));
  });
  const unknown = (l: HostInfoRt[]) => unique(l.filter((h) => h.category === undefined).map((h) => h.host));
  return {
    beforeConsent: needConsent(b),
    afterReject: needConsent(r),
    afterWithdrawal: needConsent(thirdParties(accepted.withdrawn?.requests ?? [], firstParty, rules)),
    leftAfterWithdrawal: unique([...(accepted.withdrawn?.cookies ?? []).filter((c) => !necessary(c) && !early.cookies.includes(c)), ...(accepted.withdrawn?.storage ?? []).filter((k) => tracker(key(k)) && !early.storage.includes(k))]),
    wrongCategory: wrong,
    storageLeft: unique((accepted.withdrawn?.storage ?? []).filter((k) => !tracker(key(k)) && !okStorage.some((re) => re.test(key(k))) && ![...early.storage, ...rejected.storage ?? []].includes(k))),
    unknownBeforeConsent: unknown(b),
    unknownAfterReject: unknown(r),
    unknownAfterAccept: unknown(a),
    turnedOff: unique(early.requests.flatMap((u) => { const s = isOwnHost(hostOf(u), firstParty[0] ?? "") ? undefined : serviceOf(u, rules)?.service; return s && rules.services?.[s]?.enabled === false ? [s] : []; })),
    unknownCookies: unique(accepted.cookies.filter((c) => !known(c))),
    cookiesBeforeConsent: unique(early.cookies.filter((c) => !necessary(c))),
    cookiesAfterReject: unique(rejected.cookies.filter((c) => !necessary(c) && !early.cookies.includes(c))),
    servicesAfterAccept: unique(a.flatMap((h) => (h.service ? [h.service] : []))),
    trackerStorage: unique([...early.storage, ...(rejected.storage ?? [])].filter((k) => tracker(key(k)))),
    visitorIds: numbers,
    storageToReview: unique(early.storage.filter((k) => !numbers.includes(k) && !tracker(key(k)) && !okStorage.some((re) => re.test(key(k))))),
  };
}

const unique = (l: string[]): string[] => [...new Set(l)];

export function hasViolations(f: RuntimeFindings): boolean {
  return f.beforeConsent.length > 0 || f.afterReject.length > 0 || f.cookiesBeforeConsent.length > 0 || f.cookiesAfterReject.length > 0 || f.trackerStorage.length > 0 || f.visitorIds.length > 0 || f.afterWithdrawal.length > 0 || f.wrongCategory.length > 0 || f.leftAfterWithdrawal.length > 0 || f.unknownBeforeConsent.length > 0 || f.unknownAfterReject.length > 0;
}
