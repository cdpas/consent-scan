/** consent-scan init: config file, starter files and package.json scripts. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { classify } from "../classify.js";
import { CONFIG_FILE, DEFAULT_CONFIG, loadConfig, saveConfig } from "../config.js";
import { writeOutputs } from "../generate.js";
import type { Out } from "../types.js";

export function init(cwd: string, out: Out): number {
  const hadConfig = existsSync(join(cwd, CONFIG_FILE));
  const pj = join(cwd, "package.json");
  const j: { scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> } =
    existsSync(pj) ? JSON.parse(readFileSync(pj, "utf8")) : {};
  const nuxt = Boolean(j.dependencies?.["nuxt"] || j.devDependencies?.["nuxt"]);
  const astro = Boolean(j.dependencies?.["astro"] || j.devDependencies?.["astro"]);
  if (!hadConfig) saveConfig(nuxt ? { ...DEFAULT_CONFIG, buildDir: ".output/public" } : DEFAULT_CONFIG, cwd);
  let hook = "postbuild";
  if (existsSync(pj)) {
    const sc = (j.scripts ||= {});
    // Nuxt static sites are built with "nuxt generate": hook the check there
    if (nuxt && sc["generate"]) hook = "postgenerate";
    sc["consent:scan"] ||= "consent-scan scan";
    sc["consent:build"] ||= "consent-scan generate";
    sc["consent:update"] ||= "consent-scan update-db";
    // Astro: the integration runs the check after "astro build" (see the hint below)
    if (!astro && !sc[hook]?.includes("consent-scan")) sc[hook] = sc[hook] ? `${sc[hook]} && consent-scan check` : "consent-scan check";
    writeFileSync(pj, JSON.stringify(j, null, 2) + "\n");
  }
  const cfg = loadConfig(cwd);
  writeOutputs(classify([], cfg), cfg, cwd, true); // starter files, so imports work before the first scan
  out.log(`${hadConfig ? "Kept your" : "Created"} ${CONFIG_FILE}${hadConfig ? "" : " (edit siteUrl and controller)"}, starter files in ${cfg.outDir}/, scripts in package.json${astro ? "" : ` (check runs as "${hook}")`}.`);
  if (astro && !usesIntegration(cwd)) out.log(`Astro: add the integration to astro.config.mjs. It puts the banner on every page and runs the check after each build:\n  import consentScan from "consent-scan/astro";\n  export default defineConfig({ integrations: [consentScan()] });`);
  return 0;
}

/** True when the Astro config already has the integration, for example after "npx astro add consent-scan". */
function usesIntegration(cwd: string): boolean {
  return ["mjs", "js", "ts", "mts"].map((x) => join(cwd, `astro.config.${x}`))
    .some((f) => existsSync(f) && /["']consent-scan(\/astro)?["']/.test(readFileSync(f, "utf8")));
}
