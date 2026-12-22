/** The half of `consent-scan check` that opens the pages. */
import { join } from "node:path";
import { CONFIG_FILE } from "../config.js";
import { NoBrowser, pageOf, runtimeScan, type PageResult } from "../runtime.js";
import { isIgnored } from "../scan.js";
import type { Config, Out, Result } from "../types.js";
import { reportNotOpened, reportPagesWithoutBanner, reportProblems, reportUnlisted, reportUnreliable, tested } from "./runtime.js";

/** What the pages did. Services are ids; a host that nobody described is "host:" and its name. */
export interface Seen {
  /** Problems that were reported. */
  bad: number;
  /** For the last line of the check. */
  tested: string;
  /** Every page was opened. */
  all: boolean;
  loaded: Set<string>;
  /** Loaded, and only after consent. */
  waits: Set<string>;
  /** Started with the wrong category. */
  wrong: Set<string>;
  onClick: Set<string>;
  /** Why the pages did not run as they do online, or "". */
  unsure: string;
  /** This page was opened, or another one with the same scripts. */
  covers: (file: string) => boolean;
}

/** Opens the pages and reports what goes wrong there. Without a browser: undefined, or an error when it was asked for. */
export async function inBrowser(cfg: Config, dir: string, cwd: string, out: Out, wanted: boolean, result: Result): Promise<Seen | undefined> {
  let pages: PageResult[], covered: Set<string>, total: number, notOpened: { path: string; why: string }[];
  try { ({ pages, covered, total, notOpened } = await runtimeScan(dir, cfg)); } catch (e) {
    if (!(e instanceof NoBrowser) || wanted) throw e;
    return undefined;
  }
  reportUnreliable(pages, out);
  let bad = reportNotOpened(notOpened, out) + reportProblems(pages, join(cwd, cfg.outDir, "banner.config.js"), out) + reportPagesWithoutBanner(pages, out);
  if (pages.some((p) => p.banner)) bad += reportUnlisted(pages, new Set(result.services.map((s) => s.service.id)), out);
  const images = [...new Set(pages.flatMap((p) => p.imageHosts))].filter((h) => !result.images.some((i) => i.host === h) && !isIgnored(`//${h}`, cfg.ignore));
  if (images.length) out.log(`consent-scan: note: the browser also loaded images from ${images.join(", ")}. They see the visitor IP address and can be tracking pixels. If one is, add it to "hosts" in ${CONFIG_FILE}; if it is your own, to "ignore".`);
  const needsBanner = result.services.some((s) => s.category !== "necessary" && !result.configured.includes(s.service.name));
  if (needsBanner && pages.every((p) => !p.banner && !p.missing.length)) {
    out.error(`consent-scan: no page shows the banner, so visitors can never allow anything. Load ${cfg.outDir}/init.js on every page (see docs/frameworks.md), or set runtime.acceptSelector and runtime.rejectSelector if you use another banner.`);
    bad++;
  }
  const findings = pages.map((p) => p.findings);
  const unknown = (hosts: string[]) => hosts.map((h) => `host:${h}`);
  const early = new Set(findings.flatMap((f) => [
    ...[...f.beforeConsent, ...f.afterReject, ...f.afterWithdrawal].flatMap((h) => h.service ?? []),
    ...unknown([...f.unknownBeforeConsent, ...f.unknownAfterReject]),
  ]));
  const later = findings.flatMap((f) => [...f.servicesAfterAccept, ...unknown(f.unknownAfterAccept)]);
  // A service that did not load is only unused code when the pages really ran.
  const broken = pages.find((p) => p.missing.length || p.scriptError);
  return {
    bad,
    tested: tested(pages, total),
    all: !notOpened.length && pages.length >= total,
    loaded: new Set([...later, ...early, ...findings.flatMap((f) => f.turnedOff)]),
    waits: new Set(later.filter((s) => !early.has(s))),
    wrong: new Set(findings.flatMap((f) => f.wrongCategory.map((w) => w.name))),
    onClick: new Set(pages.flatMap((p) => p.onClick)),
    unsure: !broken ? "" : broken.missing.length ? `${broken.missing[0]} did not load on ${broken.path}` : `a script stopped on ${broken.path}: ${broken.scriptError}`,
    covers: (file) => covered.has(pageOf(file)),
  };
}
