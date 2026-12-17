import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CATEGORIES } from "./classify.js";
import { PKG_ROOT } from "./paths.js";
import type { Category, Config, Result, Strings } from "./types.js";

export function loadStrings(lang: string, cfg: Config, cwd: string): Strings {
  const custom = cfg.i18nDir ? join(resolve(cwd, cfg.i18nDir), `${lang}.json`) : "";
  const file = custom && existsSync(custom) ? custom : join(PKG_ROOT, "i18n", `${lang}.json`);
  if (!existsSync(file)) throw new Error(`No translation file for "${lang}". See docs/adding-a-language.md`);
  return JSON.parse(readFileSync(file, "utf8"));
}

const esc = (s: string) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? "");

/** "2 years" -> "2 anni" when the language file has units; anything else stays as it is. */
export function duration(d: string, t: Strings): string {
  const u = t.units;
  const v = d.trim();
  if (/^session$/i.test(v)) return u?.session ?? "session";
  // Database values vary: "2 year", "90 Days", "10 years from set/ update". Keep the number and unit, in the right form.
  const m = /^(\d+)\s*(second|minute|hour|day|week|month|year)s?\b/i.exec(v);
  if (!m) return d;
  const unit = m[2]!.toLowerCase() as "year";
  const forms = u?.[unit] ?? [unit, unit + "s"];
  return `${m[1]} ${m[1] === "1" ? forms[0] : forms[1]}`;
}

export function policy(result: Result, t: Strings, cfg: Config, today = new Date().toISOString().slice(0, 10)) {
  const p = t.policy;
  const rows: { cat: string; name: string; provider: string; purpose: string; cookies: string; url: string }[] = [];
  for (const cat of CATEGORIES) {
    for (const s of result.services.filter((x) => x.category === cat)) {
      const max = cfg.maxCookiesPerService || 15;
      const list = s.service.cookies.slice(0, max).map((c) => `${c.name} (${duration(c.duration, t)})`);
      if (s.service.cookies.length > max) list.push(fill(p.more, { n: String(s.service.cookies.length - max) }));
      const cookies = s.service.cookies.length ? list.join(", ") : p.none;
      rows.push({ cat: t.categories[cat].title, name: s.service.name, provider: s.service.provider, purpose: s.purpose && s.purpose !== s.service.purpose ? s.purpose : t.services?.[s.service.id] || s.purpose || s.service.purpose, cookies, url: s.service.policyUrl });
    }
  }
  // The banner's own cookie: always present, necessary. Name and duration follow vanilla-cookieconsent's defaults.
  rows.unshift({ cat: t.categories.necessary.title, name: p.consentName, provider: cfg.controller?.name || "", purpose: p.consentPurpose, cookies: `cc_cookie (${duration("6 months", t)})`, url: "" });
  const ctl = fill(p.controller, cfg.controller || {}).replace(/,\s*([.,])/g, "$1").replace(/\s+\./g, ".");
  const note = fill(p.generated, { date: today });
  const md = [`## ${p.heading}`, "", p.intro, "", ctl, ""];
  if (!result.services.length) md.push(p.noServices, "");
  {
    md.push(`| ${p.category} | ${p.service} | ${p.provider} | ${p.purpose} | ${p.cookies} |`, "|---|---|---|---|---|");
    const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
    for (const r of rows) md.push(`| ${cell(r.cat)} | ${r.url ? `[${cell(r.name)}](${r.url})` : cell(r.name)} | ${cell(r.provider)} | ${cell(r.purpose)} | ${cell(r.cookies)} |`);
    md.push("");
  }
  md.push(`_${note}_`, "");
  const html = [`<section class="consent-policy">`, `<h2>${esc(p.heading)}</h2>`, `<p>${esc(p.intro)}</p>`, `<p>${esc(ctl)}</p>`];
  if (!result.services.length) html.push(`<p>${esc(p.noServices)}</p>`);
  {
    html.push("<table>", `<thead><tr><th>${esc(p.category)}</th><th>${esc(p.service)}</th><th>${esc(p.provider)}</th><th>${esc(p.purpose)}</th><th>${esc(p.cookies)}</th></tr></thead>`, "<tbody>");
    for (const r of rows) html.push(`<tr><td>${esc(r.cat)}</td><td>${r.url ? `<a href="${esc(r.url)}" rel="noopener">${esc(r.name)}</a>` : esc(r.name)}</td><td>${esc(r.provider)}</td><td>${esc(r.purpose)}</td><td>${esc(r.cookies)}</td></tr>`);
    html.push("</tbody>", "</table>");
  }
  html.push(`<p><small>${esc(note)}</small></p>`, "</section>", "");
  return { md: md.join("\n"), html: html.join("\n") };
}

/** Config for vanilla-cookieconsent v3 (https://github.com/orestbida/cookieconsent). */
export function bannerConfig(result: Result, strings: Record<string, Strings>, cfg?: Pick<Config, "maxCookiesPerService" | "controller">) {
  const used = new Set(["necessary", ...result.services.map((s) => s.category)]);
  const categories: Record<string, any> = {};
  for (const c of CATEGORIES) {
    if (!used.has(c)) continue;
    categories[c] = c === "necessary" ? { enabled: true, readOnly: true } : { enabled: false, readOnly: false };
    const cookies = result.services.filter((s) => s.category === c).flatMap((s) => s.service.cookies.map((k) => k.name));
    if (c !== "necessary" && cookies.length)
      categories[c].autoClear = { cookies: cookies.map((n) => ({ name: n.includes("*") ? new RegExp("^" + n.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")) : n })) };
  }
  const translations: Record<string, unknown> = {};
  for (const [lang, t] of Object.entries(strings)) {
    translations[lang] = {
      consentModal: { title: t.banner.title, description: t.banner.description, acceptAllBtn: t.banner.acceptAll, acceptNecessaryBtn: t.banner.rejectAll, showPreferencesBtn: t.banner.showPreferences },
      preferencesModal: {
        title: t.preferences.title, acceptAllBtn: t.preferences.acceptAll, acceptNecessaryBtn: t.preferences.rejectAll, savePreferencesBtn: t.preferences.save, closeIconLabel: t.preferences.close,
        sections: [{ description: t.preferences.intro }, ...(Object.keys(categories) as Category[]).map((c) => ({ title: t.categories[c].title, description: t.categories[c].description, linkedCategory: c, cookieTable: cookieTable(c, result, t, cfg) }))]
      }
    };
  }
  const langs = Object.keys(strings);
  return { categories, language: { default: langs[0], autoDetect: "browser", translations } };
}

/** The services of one category, shown inside its section of the preferences window: what it is and which cookies. */
function cookieTable(c: Category, result: Result, t: Strings, cfg?: Pick<Config, "maxCookiesPerService" | "controller">) {
  const p = t.policy;
  const max = cfg?.maxCookiesPerService || 15;
  const purpose = (s: Result["services"][number]) => (s.purpose && s.purpose !== s.service.purpose ? s.purpose : t.services?.[s.service.id] || s.purpose || s.service.purpose);
  const body = result.services.filter((s) => s.category === c).map((s) => {
    const list = s.service.cookies.slice(0, max).map((k) => `${k.name} (${duration(k.duration, t)})`);
    if (s.service.cookies.length > max) list.push(fill(p.more, { n: String(s.service.cookies.length - max) }));
    return { service: s.service.provider ? `${s.service.name} (${s.service.provider})` : s.service.name, purpose: purpose(s), cookies: list.length ? list.join(", ") : p.none };
  });
  if (c === "necessary") body.unshift({ service: p.consentName, purpose: p.consentPurpose, cookies: `cc_cookie (${duration("6 months", t)})` });
  return body.length ? { headers: { service: p.service, purpose: p.purpose, cookies: p.cookies }, body } : undefined;
}

export function serialize(cfg: unknown): string {
  const body = JSON.stringify(cfg, (_k, v) => (v instanceof RegExp ? `__RE__${v.source}` : v), 2).replace(/"__RE__(.*?)"/g, (_: string, s: string) => `/${s.replace(/\\\\/g, "\\")}/`);
  return `// Generated by consent-scan. Do not edit: change consent.config.json and run "consent-scan generate".\nexport default ${body};\n`;
}

const CONSENT_DEFAULT = `{ ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied", analytics_storage: "denied", functionality_storage: "denied", personalization_storage: "denied", security_storage: "granted", wait_for_update: 500 }`;

const GOOGLE_IDS = new Set(["ga4", "gtm", "google-ads"]);

export function usesConsentMode(result: Result, cfg: Config): boolean {
  return cfg.googleConsentMode === "auto" ? result.services.some((s) => GOOGLE_IDS.has(s.service.id)) : cfg.googleConsentMode;
}

/** Ready-to-import module: starts the banner, wires Google Consent Mode and gives pages `whenAllowed(category, fn)`. */
/** Inline snippet for the very start of <head>: queue for gated tags and Consent Mode defaults (must run before any Google tag). */
export function headSnippet(result: Result, cfg: Config): string {
  const mode = usesConsentMode(result, cfg);
  return `<script>
  // consent-scan: runs before any other tag. Generated, do not edit.
  window.consentScan = window.consentScan || { q: [], whenAllowed: function (c, f) { this.q.push([c, f]); } };
${mode ? `  window.dataLayer = window.dataLayer || [];
  function gtag() { dataLayer.push(arguments); }
  gtag("consent", "default", ${CONSENT_DEFAULT});
  window.__consentDefaultSet = true;
` : ""}</script>
`;
}

export function initModule(result: Result, cfg: Config, label = "Cookie settings", placeholder = "", bannerVersion = "", idLabel = "Consent ID"): string {
  const mode = usesConsentMode(result, cfg);
  return `// Generated by consent-scan. Do not edit: change consent.config.json and run "consent-scan generate".
import * as CookieConsent from "vanilla-cookieconsent";
import config from "./banner.config.js";

const MODE = ${mode};
const FLOATING_BUTTON = ${cfg.floatingButton};
const LOG_ENDPOINT = ${JSON.stringify(cfg.consentLog?.endpoint || "")};
const BANNER_VERSION = ${JSON.stringify(bannerVersion)};
const w = window;

// Tags that wait for consent. Inline scripts in <head> can register before this module has loaded:
//   window.consentScan = window.consentScan || { q: [], whenAllowed(c, f) { this.q.push([c, f]); } };
const waiting = [];
const early = (w.consentScan && w.consentScan.q) || [];

w.dataLayer = w.dataLayer || [];
function gtag() { w.dataLayer.push(arguments); }

if (MODE && !w.__consentDefaultSet) {
  // Normally head.html has done this already, before any Google tag. This is the fallback.
  gtag("consent", "default", ${CONSENT_DEFAULT});
}

function allowed(category) {
  return category === "necessary" || CookieConsent.acceptedCategory(category);
}

function applyConsentMode() {
  if (!MODE) return;
  const g = (c) => (allowed(c) ? "granted" : "denied");
  gtag("consent", "update", {
    analytics_storage: g("analytics"), ad_storage: g("marketing"), ad_user_data: g("marketing"), ad_personalization: g("marketing"),
    functionality_storage: g("preferences"), personalization_storage: g("preferences")
  });
}

function flush() {
  for (const item of waiting) {
    if (!item.done && allowed(item.category)) { item.done = true; try { item.fn(); } catch (e) { console.error(e); } }
  }
}

/** Run fn once the category is accepted (immediately if it already is). */
export function whenAllowed(category, fn) {
  waiting.push({ category, fn, done: false });
  flush();
}

w.consentScan = {
  whenAllowed,
  allowed,
  showPreferences: () => CookieConsent.showPreferences(),
  /** The visitor's anonymous consent id (the key of the consent log), "" before a choice. */
  consentId: () => CookieConsent.getCookie("consentId") || "",
  q: { push: ([c, f]) => whenAllowed(c, f) }
};
for (const [c, f] of early) whenAllowed(c, f);

// Embeds: <iframe data-src="..." data-category="embedded-media"> gets its src only after consent.
const PLACEHOLDER = ${JSON.stringify(placeholder)};
const SETTINGS_LABEL = ${JSON.stringify(label)};
function embeds() {
  document.querySelectorAll("iframe[data-src]:not([src])").forEach((f) => {
    const prev = f.previousElementSibling;
    const marked = prev && prev.classList.contains("consent-scan-embed");
    if (allowed(f.getAttribute("data-category") || "embedded-media")) {
      f.setAttribute("src", f.getAttribute("data-src"));
      if (marked) prev.remove();
    } else if (!marked) {
      const box = document.createElement("div");
      box.className = "consent-scan-embed";
      const p = document.createElement("p");
      p.textContent = PLACEHOLDER;
      const b = document.createElement("button");
      b.type = "button"; b.setAttribute("data-cc", "show-preferencesModal"); b.textContent = SETTINGS_LABEL;
      box.append(p, b);
      f.before(box);
    }
  });
}
let embedTimer = 0;
function scheduleEmbeds() { clearTimeout(embedTimer); embedTimer = setTimeout(embeds, 50); }
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", embeds); else embeds();
new MutationObserver(scheduleEmbeds).observe(document.documentElement, { childList: true, subtree: true });

function onChoice() { applyConsentMode(); flush(); embeds(); }

// Optional consent log: one small record per choice. No name, no email, no IP address in the record.
function logConsent(action) {
  if (!LOG_ENDPOINT) return;
  try {
    const c = CookieConsent.getCookie();
    const p = CookieConsent.getUserPreferences();
    const body = JSON.stringify({
      consentId: c.consentId, action, acceptType: p.acceptType,
      accepted: p.acceptedCategories, rejected: p.rejectedCategories,
      consentTimestamp: c.consentTimestamp, lastConsentTimestamp: c.lastConsentTimestamp,
      revision: c.revision, bannerVersion: BANNER_VERSION, language: document.documentElement.lang || "", page: location.origin + location.pathname,
    });
    const blob = new Blob([body], { type: "text/plain" }); // text/plain: no CORS preflight
    if (!(navigator.sendBeacon && navigator.sendBeacon(LOG_ENDPOINT, blob))) fetch(LOG_ENDPOINT, { method: "POST", body, keepalive: true, mode: "no-cors" });
  } catch (e) { /* logging must never break the site */ }
}

// Withdrawn consent: scripts that already run cannot be unloaded, so reload the page (cookies of the category are cleared first by autoClear).
function onChange(e) {
  const withdrawn = ((e && e.changedCategories) || []).some((c) => !allowed(c));
  logConsent("change");
  applyConsentMode();
  if (withdrawn) { location.reload(); return; }
  flush(); embeds();
}

// With a consent log, the preferences window shows the visitor's consent id, so they can quote it.
if (LOG_ENDPOINT) {
  w.addEventListener("cc:onModalShow", (e) => {
    const id = CookieConsent.getCookie("consentId");
    const body = document.querySelector("#cc-main .pm__body");
    if (!id || !body || (e.detail && e.detail.modalName !== "preferencesModal")) return;
    let p = body.querySelector(".consent-scan-id");
    if (!p) { p = document.createElement("p"); p.className = "consent-scan-id"; body.appendChild(p); }
    p.textContent = ${JSON.stringify(idLabel + ": ")} + id;
  });
}

if (FLOATING_BUTTON) {
  const add = () => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "consent-scan-fab"; b.setAttribute("data-cc", "show-preferencesModal");
    b.setAttribute("aria-label", ${JSON.stringify(label)}); b.textContent = "\u{1F36A}";
    document.body.appendChild(b);
  };
  if (document.body) add(); else document.addEventListener("DOMContentLoaded", add);
}

CookieConsent.run({ ...config, onFirstConsent: () => logConsent("first"), onConsent: onChoice, onChange });
`;
}

const DEFAULT_THEME: Record<string, string> = {};

/** The category arrow is drawn in --cc-btn-secondary-color on a --cc-toggle-readonly-bg circle: when a theme makes them equal, it disappears. */
export function arrowFix(theme: Record<string, string> = {}): string {
  const c = (k: string) => (theme[k] ?? "").trim().toLowerCase().replace(/\s+/g, "");
  const stroke = c("--cc-btn-secondary-color") || c("--cc-primary-color") || "#2c2f31";
  const circle = c("--cc-toggle-readonly-bg") || "#d5dee2";
  if (stroke !== circle) return "";
  return `#cc-main .pm__section--expandable .pm__section-arrow svg { stroke: var(--cc-toggle-readonly-knob-bg, var(--cc-bg, #fff)); } /* arrow and circle had the same colour */\n`;
}

export function themeCss(cfg: Config): string {
  const vars = Object.entries({ ...DEFAULT_THEME, ...cfg.theme }).map(([k, v]) => `  ${k}: ${v};`).join("\n");
  return `/* Generated by consent-scan from "theme" in consent.config.json. Import after vanilla-cookieconsent's own CSS. */
#cc-main {
${vars}
}
.consent-scan-fab {
  position: fixed; left: 16px; bottom: 16px; z-index: 2147483000; width: 44px; height: 44px; border-radius: 50%;
  border: 0; cursor: pointer; font-size: 22px; line-height: 44px; padding: 0;
  background: var(--cc-bg, #fff); color: var(--cc-primary-color, #2c2f31); box-shadow: 0 2px 10px rgba(0, 0, 0, .25);
}
iframe[data-src]:not([src]) { display: none; }
.consent-scan-embed { box-sizing: border-box; width: 100%; max-width: 640px; padding: 24px; text-align: center; border: 1px solid rgba(0,0,0,.15); border-radius: 12px; background: rgba(0,0,0,.04); }
.consent-scan-embed p { margin: 0 0 12px; }
.consent-scan-embed button { cursor: pointer; padding: 8px 16px; border-radius: 6px; border: 1px solid currentColor; background: transparent; color: inherit; }
html.show--consent .consent-scan-fab, html.show--preferences .consent-scan-fab { display: none; } /* not over the banner */
#cc-main .consent-scan-id { margin: 16px 0 0; font-size: 12px; opacity: .7; font-family: ui-monospace, Menlo, monospace; word-break: break-all; }
.consent-scan-fab:focus-visible { outline: 2px solid var(--cc-btn-primary-bg, #30363c); outline-offset: 2px; }
#cc-main .pm__table-td:before { flex: 0 0 36%; max-width: 36%; overflow: visible; text-overflow: clip; white-space: normal; } /* phones: label wraps, never "Cookies (duratio…" */
#cc-main .pm__table-td > div { flex: 1; min-width: 0; overflow-wrap: anywhere; }
${arrowFix(cfg.theme)}`;
}

export function writeOutputs(result: Result, cfg: Config, cwd = process.cwd()): string {
  const out = join(cwd, cfg.outDir);
  mkdirSync(out, { recursive: true });
  const strings: Record<string, Strings> = {};
  for (const l of cfg.languages) strings[l] = loadStrings(l, cfg, cwd);
  for (const l of cfg.languages) {
    const p = policy(result, strings[l]!, cfg);
    writeFileSync(join(out, `policy.${l}.md`), p.md);
    writeFileSync(join(out, `policy.${l}.html`), p.html);
  }
  const banner = serialize(bannerConfig(result, strings, cfg));
  const bannerVersion = createHash("sha256").update(banner).digest("hex").slice(0, 12);
  writeFileSync(join(out, "banner.config.js"), banner);
  writeFileSync(join(out, "head.html"), headSnippet(result, cfg));
  writeFileSync(join(out, "init.js"), initModule(result, cfg, strings[cfg.languages[0]!]?.banner.settingsLabel, strings[cfg.languages[0]!]?.banner.embedPlaceholder, bannerVersion, strings[cfg.languages[0]!]?.banner.consentIdLabel));
  writeFileSync(join(out, "theme.css"), themeCss(cfg));
  writeFileSync(join(out, "cookies.json"), manifest(result));
  return out;
}

/** Stable summary of what was found. `check` compares it with the committed copy to catch a stale policy. */
export function manifest(result: Result): string {
  const list = result.services
    .map((s) => ({ id: s.service.id, name: s.service.name, category: s.category, provider: s.service.provider, cookies: s.service.cookies, pages: [...new Set(s.items.map((i) => i.file))].sort() }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return JSON.stringify(list, null, 2) + "\n";
}
