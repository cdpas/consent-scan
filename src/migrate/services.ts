import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SERVICES } from "../classify.js";
import { PKG_ROOT } from "../paths.js";
import type { Category, Config, Service } from "../types.js";

/**
 * Packages that start a service from JavaScript, by service id. The build check often cannot see that they wait (they are bundled),
 * so each one has to wait for consent in code and be listed with "include": true.
 */
export const PACKAGES: Record<string, string> = JSON.parse(readFileSync(join(PKG_ROOT, "data", "packages.json"), "utf8"));

export const serviceById = (id: string): Service | undefined => SERVICES.find((s) => s.id === id);

/** The category of a service on this site, or undefined when the config turns the service off. */
export function categoryFor(id: string, cfg: Config): Category | undefined {
  const o = cfg.services?.[id];
  return o?.enabled === false ? undefined : o?.category || serviceById(id)?.category;
}
