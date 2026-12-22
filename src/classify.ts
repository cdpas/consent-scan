import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDataOnly, OLD_EVENTS, withoutNavigation } from "./js.js";
import { PKG_ROOT } from "./paths.js";
import { hostOf, isIgnored, isOwnHost } from "./scan.js";
import { escapeRegExp } from "./text.js";
import type { Category, Config, Detected, HostInfo, Resource, Result, Service, ServiceOverride } from "./types.js";

export const SERVICES: Service[] = JSON.parse(readFileSync(join(PKG_ROOT, "data", "services.json"), "utf8"));
export const CATEGORIES: Category[] = ["necessary", "preferences", "analytics", "marketing", "embedded-media"];

/** An address or fingerprint must not start or end in the middle of a longer word ("IMG-1234567" is not "G-1234567"). */
const START = "(?<![\\w$-])";
const DOMAINS = SERVICES.flatMap((svc) => svc.domains.map((d) => ({
  svc, query: d.includes("?"), length: d.length,
  re: new RegExp((/^\w/.test(d) && !/^[\w.-]+\.js$/.test(d) ? START : "") + escapeRegExp(d).replace(/\\\*/g, "[^\\s\"'`/]*") + (/\w$/.test(d) ? "(?!\\w)" : ""), "g"),
})));
const FINGERPRINTS = SERVICES.map((svc) => ({ svc, res: svc.fingerprints.map((f) => new RegExp((/^\w/.test(f) ? START : "") + f.replace(/\($/, "\\("))) }));

/** Every service address in a text. Where two overlap, the longer (more specific) one counts. */
function addressesIn(text: string, domains = DOMAINS): Service[] {
  const hits = domains.flatMap(({ svc, re, length }) => [...text.matchAll(re)].map((m) => ({ svc, length, from: m.index, to: m.index + m[0].length })));
  return hits.filter((h) => !hits.some((o) => o.svc !== h.svc && o.length > h.length && o.from < h.to && h.from < o.to))
    .sort((a, b) => b.length - a.length).map((h) => h.svc);
}

/** The service an address belongs to. A query string counts only for entries that ask for it (gtag/js?id=AW-...). */
export function serviceForUrl(address: string): Service | undefined {
  const url = address.replace(/^(?:https?:)?\/\//i, "");
  const path = url.split(/[?#]/)[0]!;
  return addressesIn(url, DOMAINS.filter((d) => d.query))[0] ?? addressesIn(path)[0];
}

const HOSTS = SERVICES.flatMap((svc) => svc.domains.filter((d) => !d.includes("*")).map((d) => ({ svc, host: d.split("/")[0]!.replace(/^www\./, "") })).filter((d) => !/\.js$/.test(d.host)));

/** The service that uses this host, when the address says no more than that. */
export function serviceForHost(host: string): Service | undefined {
  const name = host.replace(/^www\./, "");
  return HOSTS.find((d) => d.host === name)?.svc ?? HOSTS.find((d) => name.endsWith("." + d.host))?.svc;
}

const isHint = (r: Resource): boolean => r.tag === "link" && /(?:^|\s)(?:preconnect|dns-prefetch)(?:\s|$)/i.test(r.attrs["rel"] ?? "");

/**
 * All services a tag belongs to. `loads`: the tag mentions the provider's address, so it can load something.
 * A fingerprint-only match (e.g. `fbq("track", ...)`) just configures a tag. One inline script can hold several providers.
 */
function matchServices(res: Resource): { svc: Service; loads: boolean }[] {
  if (!res.inline) {
    const svc = serviceForUrl(res.url) ?? (res.tag === "script" && !res.fromCode ? googleTag(res.url) : undefined);
    if (svc && res.fromCode) return []; // the entry of the script itself has it
    if (svc && res.mentioned && (res.url === svc.policyUrl || svc.links?.some((l) => res.url.includes(l)))) return [];
    return svc ? [{ svc, loads: true }] : [];
  }
  const loading = new Set(isDataOnly(res.inline) ? [] : addressesIn(withoutNavigation(res.inline)));
  if (OWN_GTM.test(res.inline)) loading.add(SERVICES.find((s) => s.id === "gtm")!);
  return [
    ...SERVICES.filter((svc) => loading.has(svc)).map((svc) => ({ svc, loads: true })),
    ...FINGERPRINTS.filter(({ svc, res: l }) => !loading.has(svc) && l.some((f) => f.test(res.inline))).map(({ svc }) => ({ svc, loads: false })),
  ];
}

const countries = (c?: string | string[]) => (c === undefined ? undefined : [c].flat());

/** A service with the owner's changes from the config ("services"). */
function detected(svc: Service, o: ServiceOverride = {}): Detected {
  // Another provider (self-hosted, your own organisation) is not where the built-in one is.
  const service = o.provider || o.country ? { ...svc, provider: o.provider || svc.provider, country: countries(o.country) ?? (o.provider ? [] : svc.country) } : svc;
  return { service, category: o.category || svc.category, purpose: o.purpose || svc.purpose, items: [] };
}

/** The Tag Manager snippet with any address in it, for example one on your own domain. */
const OWN_GTM = /gtm\.start[\s\S]*\.src\s*=/;

/** Google's tag served from another address (your own domain, a tag server) still has its id: /metrics/js?id=G-... */
function googleTag(url: string): Service | undefined {
  const id = /[?&]id=(G|GT|GTM|AW|DC)-[A-Z0-9]{4,}(?:&|$)/.exec(url)?.[1];
  return id && SERVICES.find((s) => s.id === (id === "GTM" ? "gtm" : id === "AW" || id === "DC" ? "google-ads" : "ga4")) || undefined;
}

/** Other consent managers. */
export const OLD_MANAGERS = new Set(["iubenda", "cookiebot", "onetrust", "usercentrics", "cookieyes"]);

/** The functions and objects that a service creates, for example "fbq" and "google.maps": code that uses them needs the service. */
export function namesOf(service: Service): string[] {
  return [...service.calls ?? [], ...service.globals ?? [], ...service.fingerprints.flatMap((f) => /^([A-Za-z_$][\w$]*)\($/.exec(f)?.[1] ?? [])];
}

/** Hosts that libraries name in error messages and as XML namespaces. */
const DOCS = /(?:^|\.)(?:w3\.org|react\.dev|reactjs\.org|vuejs\.org|svelte\.dev|angular\.(?:io|dev)|nuxt\.com|nextjs\.org|astro\.build|vite\.dev|github\.com|developer\.mozilla\.org|schema\.org|mui\.com|fb\.me|example\.(?:com|org))$/;

/** A host the owner described in the config ("hosts"). */
function ownService(host: string, h: HostInfo): Detected {
  return { service: { id: "host:" + host, name: h.name || host, provider: h.provider || host, cookies: h.cookies || [], purpose: h.purpose || "", policyUrl: h.policyUrl || "", country: countries(h.country) }, category: h.category, purpose: h.purpose || "", items: [] };
}

export function classify(resources: Resource[], config: Partial<Config> = {}): Result {
  const siteHost = hostOf(config.siteUrl || "");
  const ignore = config.ignore || [];
  const byService = new Map<string, Detected>();
  const unknown = new Map<string, { host: string; items: Resource[] }>();
  const configOnly = new Map<Resource, Set<string>>();
  const mentioned = new Set<string>();
  const hints: { svc: Service; host: string; item: Resource }[] = [];
  const turnedOff = new Map<string, Result["turnedOff"][number]>();
  for (const r of resources) {
    const host = hostOf(r.url);
    const external = !!host && (!isOwnHost(host, siteHost) || !!config.hosts?.[host]); // your own subdomain can hold a tracker: say so in "hosts"
    if (external && isHint(r)) {
      const svc = serviceForUrl(r.url) ?? serviceForHost(host);
      if (svc && !config.hosts?.[host]) { hints.push({ svc, host, item: r }); continue; }
    }
    const matches = matchServices(r);
    const item = r.inFile && r.tag === "img" ? { ...r, tag: "js" } : r; // a known service that code asks for a picture, like the tiles of a map: the code can wait
    if (!matches.length && external && r.mentioned && !r.blocked && !serviceForUrl(r.url) && !config.hosts?.[host] && !DOCS.test(host) && !serviceForHost(host) && !isIgnored(r.url, ignore)) mentioned.add(host);
    if (!matches.length && (!external || r.mentioned || (r.fromCode && serviceForUrl(r.url)))) continue;
    if (!matches.length && isIgnored(r.url, ignore)) continue; // a known service has its own settings
    for (const { svc, loads } of matches) {
      const o = config.services?.[svc.id] ?? {};
      if (o.enabled === false) {
        if (loads && !r.blocked && (r.inline || external)) turnedOff.set(svc.id, { service: svc, items: [...(turnedOff.get(svc.id)?.items ?? []), r] });
        continue;
      }
      if (!loads) configOnly.set(item, (configOnly.get(item) ?? new Set()).add(svc.id));
      const e = byService.get(svc.id) ?? detected(svc, o);
      e.items.push(item);
      byService.set(svc.id, e);
    }
    if (!matches.length) {
      const known = config.hosts?.[host];
      if (known) {
        const key = "host:" + host;
        const e = byService.get(key) ?? ownService(host, known);
        e.items.push(item);
        byService.set(key, e);
      } else {
        const e = unknown.get(host) ?? { host, items: [] };
        e.items.push(r);
        unknown.set(host, e);
      }
    }
  }
  // Services the owner declared (seen only at runtime, e.g. embeds rendered by Vue/React).
  for (const [id, o] of Object.entries(config.services ?? {})) {
    const svc = SERVICES.find((s) => s.id === id);
    if (o.include && o.enabled !== false && svc && !byService.has(id)) byService.set(id, detected(svc, o));
  }
  for (const [host, h] of Object.entries(config.hosts ?? {})) if (h.include && !byService.has("host:" + host)) byService.set("host:" + host, ownService(host, h));
  const services = [...byService.values()];
  const all = [...unknown.values()];
  const images = config.imageHosts === "fail" ? [] : all.filter((u) => u.items.every((i) => i.tag === "img" && !isTrackingPixel(i)));
  const unclassified = all.filter((u) => !images.includes(u));
  const external = externalBlocker(resources, config.blocking ?? "detect");
  // Every tag of a service that needs consent (tags that only configure it load nothing).
  const toCheck = external ? [] : services.filter((s) => s.category !== "necessary")
    .flatMap(({ service, category, items }) => items.filter((i) => !configOnly.get(i)?.has(service.id)).map((item) => ({ service, category, item })));
  // Code in the site's own files can wait in ways that cannot be read here. The owner says that it does with "include": true.
  const declared = (id: string) => (id.startsWith("host:") ? config.hosts?.[id.slice(5)] : config.services?.[id])?.include === true;
  const unblocked = toCheck.filter(({ item, service }) => !item.blocked && !(item.tag === "js" && declared(service.id))).map(({ service, item }) => ({ service, item }));
  const mismatched = toCheck.filter(({ item, category }) => item.blocked && item.categories.length && !item.categories.includes(category));
  // Tags of another consent manager (or a forgotten data-category): nothing starts them.
  const neverRuns = external || services.some((s) => OLD_MANAGERS.has(s.service.id)) ? [] : resources.filter((r) => r.tag === "script" && r.inline && !r.fromCode && (r.attrs["type"] ?? "").trim().toLowerCase() === "text/plain" && !("data-category" in r.attrs)
    && ("data-cookieconsent" in r.attrs || /_iub_cs_activate/.test(r.attrs["class"] ?? "") || matchServices(r).length > 0));
  // Fine for a service that needs no consent, or when the owner says so. One host can serve several services.
  const early = external ? [] : hints.filter(({ svc, host, item }) => {
    return (config.services?.[svc.id]?.category ?? svc.category) !== "necessary" && config.services?.[svc.id]?.enabled !== false && !services.some((s) => s.category === "necessary" && HOSTS.some((h) => h.svc.id === s.service.id && isOwnHost(host, h.host))) && !(isIgnored(item.url, ignore) && !services.some((s) => s.service.id === svc.id));
  }).map(({ svc, host, item }) => ({ service: svc.name, host, item }));
  // Code that waits for an event of a consent manager that is gone.
  const oldEvents = external || services.some((s) => OLD_MANAGERS.has(s.service.id)) ? [] : resources.filter((r) => r.oldEvent || (r.tag === "script" && r.inline && OLD_EVENTS.test(r.inline)));
  const undecided = services.flatMap(({ service: { id, name } }) => {
    const reason = SERVICES.find((s) => s.id === id)?.decide;
    return reason && !config.services?.[id]?.category ? [{ id, name, reason, otherwise: SERVICES.find((s) => s.id === id)!.otherwise ?? "preferences" }] : [];
  });
  const configured = services.filter((s) => s.category !== "necessary" && s.items.length && s.items.every((i) => !i.blocked && configOnly.get(i)?.has(s.service.id))).map((s) => s.service.name);
  return { services, unclassified, images, mentioned: [...mentioned].filter((h) => !unknown.has(h)).sort(), configured, undecided, turnedOff: [...turnedOff.values()], unblocked, mismatched, neverRuns, oldEvents, hints: early, ...(external ? { externalBlocking: external } : {}) };
}

/** Addresses that count visits, whatever the picture looks like. */
export const PIXEL_ADDRESS = /[/.](?:pixel|track(?:ing|er)?|collect|beacon|impression|1x1)(?:[./?]|$)/i;

/** An invisible picture, or one with an address that counts visits. */
function isTrackingPixel(r: Resource): boolean {
  const tiny = (v?: string) => /^\s*[0-3](?:px)?\s*$/.test(v ?? "");
  return (tiny(r.attrs["width"]) && tiny(r.attrs["height"])) || "hidden" in r.attrs || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(r.attrs["style"] ?? "") || PIXEL_ADDRESS.test(r.url.split(/[?#]/)[0]!);
}

/** A consent manager that blocks third-party scripts in the browser (so the static HTML shows them unblocked). */
function externalBlocker(resources: Resource[], mode: "detect" | "manual" | "external"): string {
  if (mode === "manual") return "";
  if (mode === "external") return "an external consent manager";
  for (const r of resources) {
    if (r.url.includes("iubenda.com/autoblocking")) return "iubenda auto-blocking";
    if (r.tag === "script" && r.url.includes("consent.cookiebot.com") && (r.attrs["data-blockingmode"] || "").toLowerCase() === "auto") return "Cookiebot automatic blocking";
  }
  return "";
}
