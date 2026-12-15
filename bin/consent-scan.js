#!/usr/bin/env node
import { main } from "../dist/src/cli.js";

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (e) {
  console.error("consent-scan: " + (e instanceof Error ? e.message : String(e)));
  process.exitCode = 2;
}
