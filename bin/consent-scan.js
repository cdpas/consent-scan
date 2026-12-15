#!/usr/bin/env node
import { main } from "../src/cli.js";

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  console.error("consent-scan: " + e.message);
  process.exitCode = 2;
}
