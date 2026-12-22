/** Code (JS/TS, and the code blocks of component files): packages and URLs that start a service from JavaScript. */
import { serviceForUrl } from "../classify.js";
import { escapeRegExp, lineCol } from "../text.js";
import type { Category, Config } from "../types.js";
import { blankJsComments, OLD_EVENTS } from "../js.js";
import { PACKAGES, categoryFor, serviceById } from "./services.js";
import type { Block, Finding } from "./types.js";

/** Matches `import ... from "pkg"`, `import("pkg")`, `require("pkg")` and `modules: ["pkg"]`. */
const PACKAGE_RES = Object.entries(PACKAGES).map(([pkg, id]) => {
  const p = escapeRegExp(pkg);
  return { pkg, id, re: new RegExp(`(?:from\\s*|import\\s*\\(\\s*|require\\s*\\(\\s*|import\\s+)["'\`]${p}(?:/[^"'\`]*)?["'\`]|modules\\s*:\\s*\\[[^\\]]*["'\`]${p}["'\`]`) };
});
const STARTS = /\binitiali[sz]e\s*\(|\binit\s*\(|\.use\s*\(|\bcreateGtm\s*\(|\bload\s*\(/;

/** The category that still has to be waited for, or undefined when there is nothing to do. */
function pending(id: string, code: string, cfg: Config): Category | undefined {
  const cat = categoryFor(id, cfg);
  if (!cat || cat === "necessary") return undefined;
  const q = `["'\`]${cat}["'\`]`;
  return new RegExp(`whenAllowed\\s*\\(\\s*${q}|acceptedCategory\\s*\\(\\s*${q}|acceptedService\\s*\\(`).test(code) ? undefined : cat;
}

export function findInCode(file: string, text: string, block: Block, cfg: Config): Finding[] {
  const code = blankJsComments(block.text);
  const seen = new Set<string>(); // one finding per service and block
  const findings: Finding[] = [];
  const add = (i: number, f: Omit<Finding, "file" | "line" | "col" | "fixable">) => findings.push({ file, ...lineCol(text, block.start + i), fixable: false, ...f });

  for (const { pkg, id, re } of PACKAGE_RES) {
    const m = code.includes(pkg) ? re.exec(code) : null;
    const category = m && pending(id, code, cfg);
    if (!m || !category) continue;
    seen.add(id);
    const service = serviceById(id)!.name;
    const listed = cfg.services?.[id]?.include ? "" : ` Then list it in consent.config.json: "services": {"${id}": {"include": true}}, because the build check often cannot see that bundled code waits.`;
    add(m.index, { kind: "package", service, category, package: pkg, starts: STARTS.test(code),
      message: `${pkg} starts ${service} from code, before consent. Start it inside consentScan.whenAllowed("${category}", () => { ... }) (most of these packages have an option to not start on load).${listed}` });
  }

  const old = OLD_EVENTS.exec(code);
  if (old && !/whenAllowed/.test(code)) add(old.index, { kind: "old-manager", service: /ookiebot|CookieConsentDecl/.test(old[0]) ? "Cookiebot (consent manager)" : /iub/.test(old[0]) ? "iubenda (consent manager)" : "Old consent manager",
    message: `This code asks the old consent manager (${old[0].replace(/["'`]/g, "")}). Without it, it never runs or stops with an error. Use consentScan.whenAllowed("analytics", () => { ... }) with the category it belongs to.` });

  // An embed address in a variable that the template already binds to data-src.
  const bound = /<iframe\b[^>]*\s(?::|v-bind:)?data-src\s*=/i.test(text) && !/<iframe\b[^>]*\s(?::|v-bind:)?src\s*=/i.test(text);

  // A tracker URL in code: a script added by JavaScript, or a head config (useHead, nuxt.config app.head).
  for (const m of code.matchAll(/["'`]((?:https?:)?\/\/[^"'`\s]+)["'`]/g)) {
    const svc = serviceForUrl(m[1]!);
    const category = svc && !seen.has(svc.id) ? pending(svc.id, code, cfg) : undefined;
    if (!svc || !category || (bound && category === "embedded-media")) continue;
    const object = code.slice(code.lastIndexOf("{", m.index) + 1, Math.max(code.indexOf("}", m.index), m.index)); // { src: "...", type: "..." }
    if (/\btype\s*:\s*["'`]text\/plain["'`]/.test(object) && /["']?data-category["']?\s*:\s*["'`]([\w-]+)["'`]/.exec(object)?.[1] === category) continue;
    seen.add(svc.id);
    add(m.index, { service: svc.name, category, ...describeUrl(svc.name, category, object, code) });
  }
  return findings;
}

function describeUrl(service: string, category: Category, object: string, code: string): Pick<Finding, "kind" | "message"> {
  const src = /\bsrc\s*:/.test(object);
  if (/\bhref\s*:/.test(object) && !src) return { kind: "font",
    message: `${service} stylesheet in a head config sends the visitor IP address before consent. Self-host the files (for Google Fonts: Fontsource, or download them) or mark ${service} as necessary in consent.config.json if you accept that.` };
  if (src && /\bscript\s*:\s*\[/.test(code)) return { kind: "head-config",
    message: `${service} script is added through a head config (useHead, app.head, ...). Add type: "text/plain" and "data-category": "${category}" to that script object, so the banner starts it after consent.` };
  if (category === "embedded-media") return { kind: "code",
    message: `${service} URL in code. Where it ends up in an iframe, bind it to data-src instead of src (e.g. :data-src in Vue, data-src={url} in JSX), so it loads after "embedded-media" is accepted.` };
  return { kind: "code",
    message: `${service} is loaded from JavaScript. Wrap the code that loads it in consentScan.whenAllowed("${category}", () => { ... }).` };
}
