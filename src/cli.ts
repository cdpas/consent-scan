import { generate, scan } from "./commands/build.js";
import { option } from "./commands/args.js";
import { check } from "./commands/check.js";
import { init } from "./commands/init.js";
import { migrateCommand } from "./commands/migrate.js";
import { runtime } from "./commands/runtime.js";
import { stats } from "./commands/stats.js";
import { CONFIG_FILE, loadConfig } from "./config.js";
import { updateDb } from "./ocdb.js";
import type { Out } from "./types.js";

const HELP = `consent-scan: find third-party scripts in your built site and generate consent config + policy.

  consent-scan init       create ${CONFIG_FILE} and add scripts to package.json
  consent-scan scan       list what the build loads from third parties
  consent-scan generate   write banner config, cookie table and policy (see outDir)
  consent-scan update-db  download the Open Cookie Database into consent/ (cookie names, durations); then run generate
  consent-scan runtime    load the built pages in a browser: nothing before consent, after reject or after withdrawing, find injected scripts (needs playwright-core)
  consent-scan migrate    find the places in your source files that load a service before consent and say how to change each one; --fix changes the simple ones (scripts, iframes)
  consent-scan stats <files>  how many visitors accept or reject, from the files of the consent log
  consent-scan check      for postbuild/CI: exit 1 on unclassified or unblocked resources, or when the generated files are out of date; also tests the pages in a browser when playwright-core and Chrome are there (--no-browser: never, --browser: always)

Options: --dir <build folder>   --json   --file <csv> (update-db, offline)   --pages /a,/b   --max <n>   --live (runtime: let third-party requests through; default blocks and records them)   --url <https://site> (runtime: scan a deployed site)   --strict (runtime: with --live, also fail for services and hosts that are not in the banner and the policy)   --src <folders> (migrate: where to look, default: the whole project)   --fix (migrate)`;

export async function main(args: string[], cwd = process.cwd(), out: Out = console): Promise<number> {
  const cmd = args.includes("--help") || args.includes("-h") ? "help" : args[0];
  switch (cmd) {
    case undefined: case "help": out.log(HELP); return 0;
    case "init": return init(cwd, out);
    case "scan": return scan(args, cwd, out);
    case "generate": return generate(args, cwd, out);
    case "check": return check(args, cwd, out);
    case "runtime": return runtime(args, cwd, out);
    case "migrate": return migrateCommand(args, cwd, out);
    case "stats": return stats(args, out);
    case "update-db": {
      const r = await updateDb(loadConfig(cwd), cwd, option(args, "--file"));
      out.log(`Open Cookie Database: ${r.cookies} cookies for ${r.platforms} platforms written to ${r.path}. Now run "npm run consent:build" and commit consent/.`);
      return 0;
    }
    default: out.error(`Unknown command: ${cmd}\n`); out.log(HELP); return 2;
  }
}
