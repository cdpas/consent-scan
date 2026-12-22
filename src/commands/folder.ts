import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { findBuildDir } from "../config.js";
import type { Config } from "../types.js";
import { option } from "./args.js";

/** The build folder: --dir (relative or absolute), the config, or the usual names. "" when it does not exist. */
export function buildFolder(args: string[], cfg: Config, cwd: string): string {
  const given = option(args, "--dir");
  const dir = given ? resolve(cwd, given) : findBuildDir(cfg, cwd);
  return dir && existsSync(dir) ? dir : "";
}
