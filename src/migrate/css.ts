/** Stylesheets: fonts and imports from a service (usually Google Fonts). */
import { classify } from "../classify.js";
import { cssUrls } from "../css.js";
import { toResource } from "../scan.js";
import { lineCol } from "../text.js";
import type { Config } from "../types.js";
import type { Block, Finding } from "./types.js";

export function findInCss(file: string, text: string, block: Block, cfg: Config): Finding[] {
  const seen = new Set<string>(); // one line per service or host, also for a list of a hundred fonts
  const isNew = (name: string) => !seen.has(name) && !!seen.add(name);
  return cssUrls(block.text).filter((u) => !u.image).flatMap((u) => {
    const r = classify([toResource(file, "css", u.url, "", {})], { ...cfg, blocking: "manual" });
    const at = { file, ...lineCol(text, block.start + u.index), fixable: false };
    return [
      ...r.unblocked.filter((x) => isNew(x.service.id)).map(({ service }): Finding => ({ ...at, kind: "font", service: service.name, category: r.services[0]!.category,
        message: `${service.name} is loaded by the stylesheet and sends the visitor IP address before consent. Self-host the files (for Google Fonts: Fontsource, or download them) or mark ${service.name} as necessary in consent.config.json if you accept that.` })),
      ...r.unclassified.filter((x) => isNew(x.host)).map((h): Finding => ({ ...at, kind: "unknown-host", service: h.host,
        message: `The stylesheet loads files from ${h.host}, which consent-scan does not know. Host them yourself, or classify the host under "hosts" (or "ignore") in consent.config.json.` })),
    ];
  });
}
