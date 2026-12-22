export type Category = "necessary" | "preferences" | "analytics" | "marketing" | "embedded-media";

export interface CookieInfo { name: string; duration?: string }

export interface Service {
  id: string;
  name: string;
  provider: string;
  category: Category;
  /** Parts of an address ("host/path"). "*" is any text without "/", and only an entry with "?" looks at the query. */
  domains: string[];
  /** Regular expressions for the text of inline scripts; "name(" means a call of that function. */
  fingerprints: string[];
  /** Functions the service's snippet creates, when no fingerprint names them. */
  calls?: string[];
  /** Objects that the service's own file creates, for example "google.maps": code that uses them has to wait too. */
  globals?: string[];
  cookies: CookieInfo[];
  purpose: string;
  policyUrl: string;
  /** Platform names in the Open Cookie Database that belong to this service. */
  ocdb?: string[];
  /** Take only these cookies from those platforms: the database groups by company, so it also has login and account cookies. */
  ocdbCookies?: string[];
  /** Where the provider is based, then its parent company when that is elsewhere (two-letter codes). */
  country?: string[];
  note?: string;
  /** Google asks for a certified consent tool before it shows personalised ads with it. */
  personalisedAds?: boolean;
  /** Why the owner has to choose the category: often called necessary, but regulators or lawyers may disagree. */
  decide?: string;
  /** The category to use when the owner decides that it needs consent. Default: "preferences". */
  otherwise?: Category;
  /** Addresses of this service that are often plain links. In JavaScript they only count when the code around them loads them. */
  links?: string[];
}

export interface Resource {
  file: string;
  /** The tag, "css" for something a stylesheet loads, or "js" for an address in one of the site's JavaScript files. */
  tag: string;
  url: string;
  inline: string;
  attrs: Record<string, string>;
  blocked: boolean;
  /** Consent categories the tag waits for (data-category or whenAllowed). */
  categories: string[];
  /** An address written in an inline script. */
  fromCode?: boolean;
  /** An address in JavaScript that nothing around it seems to load: it counts only for services that are never just a link. */
  mentioned?: boolean;
  /** Written in the site's own JavaScript (a file or an inline script), whatever `tag` it makes: when it runs can only be seen in the browser. */
  inFile?: boolean;
  /** A .js file that uses another consent manager: the name it uses. */
  oldEvent?: string;
}

export interface HostInfo { name?: string; provider?: string; category: Category; purpose?: string; policyUrl?: string; /** Two-letter code or name, or several. */ country?: string | string[]; cookies?: CookieInfo[]; /** List it even if the static scan cannot see it (loaded by JavaScript). */ include?: boolean }

export interface ServiceOverride { category?: Category; enabled?: boolean; purpose?: string; /** Who runs it on this site, e.g. your own organisation for self-hosted Matomo. */ provider?: string; /** Its country, when provider is not the built-in one: two-letter code or name, or several. */ country?: string | string[]; /** List the service even if the static scan cannot see it (loaded by JavaScript, found by the runtime scan). */ include?: boolean }

export interface ConsentLog {
  /** Each choice is sent to this address (see templates/consent-log). With `php` it is "/consent-log.php", with `cloudflare` "/consent-log", unless set. */
  endpoint: string;
  /** Traditional hosting: the check after the build adds consent-log.php to the build folder. */
  php?: boolean;
  /** Cloudflare Pages: consent:build writes functions/consent-log.js, to commit. */
  cloudflare?: boolean;
  /** How long the records are kept, named in the policy; the scripts for PHP and Cloudflare delete older ones. 0 keeps everything. With those it is 36 unless set. */
  keepMonths?: number;
  /** PHP behind a CDN: the header with the visitor's address, e.g. "CF-Connecting-IP". The rate limit needs it. */
  ipHeader?: string;
}

export interface Config {
  siteUrl: string;
  buildDir: string;
  languages: string[];
  /** Which language the banner shows: the one of the visitor's browser, or the one of the page (<html lang>). */
  bannerLanguage: "browser" | "page";
  i18nDir: string;
  outDir: string;
  controller: { name: string; address: string; email: string };
  ignore: string[];
  hosts: Record<string, HostInfo>;
  services: Record<string, ServiceOverride>;
  /** Google Consent Mode v2: "auto" turns it on when Google tags are detected. */
  googleConsentMode: "auto" | boolean;
  /** Browser signal "do not sell or share my data" (Global Privacy Control): marketing stays off unless the visitor turns it on. */
  globalPrivacyControl: boolean;
  floatingButton: boolean;
  /** Address of your privacy or cookie page, linked in the banner: one for all languages, or one per language. */
  policyUrl: string | Record<string, string>;
  /** Optional consent log. Off when not set. */
  consentLog?: ConsentLog;
  /** CSS variables of vanilla-cookieconsent, e.g. {"--cc-bg": "#fff", "--cc-btn-primary-bg": "#252a34"}. */
  theme: Record<string, string>;
  /** Unknown hosts that only serve <img>: "warn" lists them without failing the check, "fail" treats them like any unknown host. */
  imageHosts: "warn" | "fail";
  /** The browser scan. `check`: "consent-scan check" runs it too when a browser is there. */
  runtime: { check: boolean; acceptSelector: string; rejectSelector: string; pages: string[]; maxPages: number; wait: number; necessaryStorage: string[] };
  /** detect: notice a consent manager that blocks at runtime (iubenda, Cookiebot auto mode); manual: always require markup; external: blocking is handled elsewhere. */
  blocking: "detect" | "manual" | "external";
  cookieDatabaseUrl: string;
  maxCookiesPerService: number;
}

export interface Detected {
  service: Pick<Service, "id" | "name" | "provider" | "cookies" | "policyUrl" | "purpose" | "ocdb" | "ocdbCookies" | "country">;
  category: Category;
  purpose: string;
  items: Resource[];
}

export interface Result {
  services: Detected[];
  /** Turned off in the config ("enabled": false), but the site does load them. */
  turnedOff: { service: Detected["service"]; items: Resource[] }[];
  /** Listed as necessary, but only the owner can decide that ("decide" in data/services.json). */
  undecided: { id: string; name: string; reason: string; otherwise: Category }[];
  /** Inline scripts with type="text/plain" and no category: nothing starts them. */
  neverRuns: Resource[];
  /** Early connections (preconnect, dns-prefetch) to a service that waits for consent. */
  hints: { service: string; host: string; item: Resource }[];
  /** Inline scripts that wait for an event of a consent manager that the site does not have. */
  oldEvents: Resource[];
  unclassified: { host: string; items: Resource[] }[];
  /** Unknown hosts written in JavaScript that nothing around them seems to load: often links, sometimes trackers. */
  mentioned: string[];
  /** Services the site only configures: the check did not find what loads them. */
  configured: string[];
  unblocked: { service: Detected["service"]; item: Resource }[];
  /** Blocked, but waiting for a different category than the policy lists (e.g. a marketing tag released by analytics consent). */
  mismatched: { service: Detected["service"]; category: Category; item: Resource }[];
  /** Set when something else blocks scripts at runtime, so `unblocked` is not reported. */
  externalBlocking?: string;
  /** Hosts that only serve images (they see the visitor IP address but set no cookies). */
  images: { host: string; items: Resource[] }[];
}

export interface Strings {
  language: string;
  banner: Record<"title" | "description" | "onlyNecessary" | "policyLink" | "acceptAll" | "rejectAll" | "showPreferences" | "settingsLabel" | "embedPlaceholder" | "embedAllow" | "consentIdLabel" | "changed" | "privacySignal", string>;
  preferences: Record<"title" | "intro" | "save" | "acceptAll" | "rejectAll" | "close", string>;
  categories: Record<Category, { title: string; description: string }>;
  policy: Record<"heading" | "intro" | "controller" | "category" | "service" | "provider" | "purpose" | "country" | "countryNote" | "cookies" | "moreInfo" | "none" | "noServices" | "privacySignal" | "consentLog" | "consentLogKept" | "consentName" | "consentPurpose" | "more", string>;
  /** Optional: cookie durations ("2 years", "session") in this language: [singular, plural] per unit. */
  units?: { session?: string } & Partial<Record<"second" | "minute" | "hour" | "day" | "week" | "month" | "year", [string, string]>>;
  /** Optional: each service's purpose in this language, by service id. English is the fallback. */
  services?: Record<string, string>;
}

export interface Out { log(s: string): void; error(s: string): void }

export interface DbCookie { name: string; wildcard: boolean; domain: string; description: string; retention: string; category: string; controller: string }
export interface CookieDb { source: string; license: string; fetched: string; platforms: Record<string, DbCookie[]> }
