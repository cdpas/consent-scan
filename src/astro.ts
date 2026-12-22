/**
 * Astro integration: `import consentScan from "consent-scan/astro"` and add `consentScan()` to `integrations`.
 *
 * - Puts the banner on every page: consent/head.html first thing in <head> (Consent Mode defaults and the
 *   consentScan queue, before any other script), then vanilla-cookieconsent, its CSS, the theme and consent/init.js.
 * - After `astro build`, runs `consent-scan check` on the output and stops the build when a third-party
 *   service loads without consent or consent/ is out of date.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { main } from "./cli.js";
import { CONFIG_FILE, loadConfig } from "./config.js";
import { addPhpLog } from "./consent-log.js";
import { walk } from "./scan.js";

export interface ConsentScanAstroOptions {
  /** Add the banner to every page (default true). Set false if you wire consent/init.js yourself. */
  banner?: boolean;
  /** After the build: "error" stops the build on problems (default), "warn" only reports, false skips. */
  check?: "error" | "warn" | false;
}

/** The parts of Astro's integration API used here (no dependency on the astro package). */
interface Logger { info(m: string): void; warn(m: string): void; error(m: string): void }
interface AstroIntegration {
  name: string;
  hooks: {
    "astro:config:setup"?: (o: {
      config: { root: URL; output?: string }; command: string; logger: Logger;
      injectScript: (stage: "page" | "page-ssr", content: string) => void;
      addMiddleware: (m: { entrypoint: string | URL; order: "pre" | "post" }) => void;
      updateConfig: (c: { vite: { plugins: unknown[] } }) => void;
    }) => void;
    "astro:build:done"?: (o: { dir: URL; logger: Logger }) => Promise<void>;
  };
}

export default function consentScan(options: ConsentScanAstroOptions = {}): AstroIntegration {
  const banner = options.banner ?? true;
  const check = options.check ?? "error";
  let root = process.cwd();
  let output = "static";

  return {
    name: "consent-scan",
    hooks: {
      "astro:config:setup": ({ config, injectScript, addMiddleware, updateConfig, logger }) => {
        root = fileURLToPath(config.root);
        output = config.output ?? "static";
        if (!existsSync(join(root, CONFIG_FILE))) {
          logger.warn(`No ${CONFIG_FILE} yet. Run "npx consent-scan init" once (it also creates the starter files in consent/).`);
          return;
        }
        if (!banner) return;
        const out = join(root, loadConfig(root).outDir);
        const file = (name: string) => join(out, name);
        if (!existsSync(file("init.js"))) {
          logger.warn(`No ${file("init.js")}. Run "npx consent-scan generate" (after a build) to create the banner files.`);
          return;
        }
        // consent/head.html must run before any other script (Consent Mode defaults, the consentScan queue):
        // a middleware puts it right after <head>. Astro's own "head-inline" would put it at the end of <head>.
        const head = existsSync(file("head.html")) ? readFileSync(file("head.html"), "utf8").trim() : "";
        if (head) {
          updateConfig({ vite: { plugins: [{
            name: "consent-scan-head",
            resolveId: (id: string) => (id === "virtual:consent-scan/head" ? "\0virtual:consent-scan/head" : undefined),
            load: (id: string) => (id === "\0virtual:consent-scan/head" ? `export default ${JSON.stringify(head)};` : undefined),
          }] } });
          addMiddleware({ entrypoint: new URL("./astro-middleware.js", import.meta.url), order: "pre" });
        }
        const css = existsSync(file("theme.css")) ? `import ${JSON.stringify(file("theme.css"))};\n` : "";
        // CSS goes in "page-ssr": Astro drops CSS imported from "page" scripts in the build (it only works in dev).
        injectScript("page-ssr", `import "vanilla-cookieconsent/dist/cookieconsent.css";\n${css}`);
        injectScript("page", `import ${JSON.stringify(file("init.js"))};\n`);
      },
      "astro:build:done": async ({ dir, logger }) => {
        if (!existsSync(join(root, CONFIG_FILE))) return; // already warned at setup
        if (check === false) { addPhpLog(loadConfig(root), fileURLToPath(dir)); return; } // otherwise the check adds it
        if (output === "server") logger.info("output: \"server\": only prerendered pages are in the build. Check the deployed site too: npx consent-scan runtime --url https://your-site/");
        if (!walk(fileURLToPath(dir)).length) { logger.warn("No prerendered pages in the build, so nothing was checked."); return; }
        const code = await main(["check", "--dir", fileURLToPath(dir)], root, {
          log: (m: string) => { logger.info(m); },
          error: (m: string) => { if (check === "error") logger.error(m); else logger.warn(m); },
        });
        if (code !== 0 && check === "error") {
          const e = new Error("consent-scan check failed (see above). Set check: \"warn\" in consentScan() to report without stopping the build.");
          e.stack = e.message; // the lines of our code say nothing about the site
          throw e;
        }
      },
    },
  };
}
