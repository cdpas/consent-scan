export type Category = "necessary" | "preferences" | "analytics" | "marketing" | "embedded-media";

export interface CookieInfo { name: string; duration: string }

export interface Service {
  id: string;
  name: string;
  provider: string;
  category: Category;
  domains: string[];
  fingerprints: string[];
  cookies: CookieInfo[];
  purpose: string;
  policyUrl: string;
  note?: string;
}

export interface Resource {
  file: string;
  tag: string;
  url: string;
  inline: string;
  attrs: Record<string, string>;
  blocked: boolean;
}

export interface HostInfo { name?: string; provider?: string; category: Category; purpose?: string; policyUrl?: string; cookies?: CookieInfo[] }

export interface ServiceOverride { category?: Category; enabled?: boolean; purpose?: string }

export interface Config {
  siteUrl: string;
  buildDir: string;
  languages: string[];
  i18nDir: string;
  outDir: string;
  controller: { name: string; address: string; email: string };
  ignore: string[];
  hosts: Record<string, HostInfo>;
  services: Record<string, ServiceOverride>;
}

export interface Detected {
  service: Pick<Service, "id" | "name" | "provider" | "cookies" | "policyUrl" | "purpose">;
  category: Category;
  purpose: string;
  items: Resource[];
}

export interface Result {
  services: Detected[];
  unclassified: { host: string; items: Resource[] }[];
  unblocked: { service: Detected["service"]; item: Resource }[];
}

export interface Strings {
  language: string;
  banner: Record<"title" | "description" | "acceptAll" | "rejectAll" | "showPreferences", string>;
  preferences: Record<"title" | "intro" | "save" | "acceptAll" | "rejectAll" | "close", string>;
  categories: Record<Category, { title: string; description: string }>;
  policy: Record<"heading" | "intro" | "controller" | "category" | "service" | "provider" | "purpose" | "cookies" | "moreInfo" | "none" | "noServices" | "generated", string>;
}

export interface Out { log(s: string): void; error(s: string): void }
