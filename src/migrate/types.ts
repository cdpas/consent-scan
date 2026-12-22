import type { Category } from "../types.js";

export type FindingKind =
  | "script" | "iframe" | "pixel" | "font" | "media" | "category" | "unknown-host"
  | "code" | "head-config" | "package" | "shortcode" | "old-manager";

export interface Finding {
  file: string;
  line: number;
  col: number;
  kind: FindingKind;
  /** Service name, or the host when it is not a known service. */
  service: string;
  category?: Category;
  /** What is wrong and what to do, in one or two sentences. */
  message: string;
  /** The tag as it is now and as it should be (markup only). */
  before?: string;
  after?: string;
  /** --fix can make this change by itself. */
  fixable: boolean;
  /** Package findings: the npm package, and whether this file starts it (initialize, init, app.use). Internal. */
  package?: string;
  starts?: boolean;
  /** Inline scripts: the globals this script creates, for the shared-code check. Internal. */
  defines?: string[];
  /** `defines` are the objects of a service's own file (`google.maps`). */
  library?: boolean;
  /** Where the change goes (offsets in the file). Internal: used by --fix. */
  start?: number;
  end?: number;
}

/** Something to check that is not a place to change: see notes.ts. */
export interface Note {
  kind: "form" | "tag-manager" | "storage";
  /** The form service, the container id, or the storage key ("" when the code computes it). */
  name: string;
  file: string;
  line: number;
}

export interface MigrateOptions {
  /** Folders or files to read, relative to cwd. Default: the project (cwd). */
  paths?: string[];
  /** The build folder, which is skipped (it is checked by "check"). */
  buildDir?: string;
}

/** A piece of JavaScript inside a file, and where it starts. */
export interface Block { start: number; text: string }
