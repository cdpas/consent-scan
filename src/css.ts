/** What a stylesheet loads from other addresses. */
import { blank } from "./text.js";

export interface CssUrl { url: string; /** Offset in the text. */ index: number; /** A picture, not an import or a font. */ image: boolean }

const IMPORT = /@import\s+(?:url\(\s*)?["']?((?:https?:)?\/\/[^"')\s;]+)/gi;
const IMAGE_SET = /image-set\(\s*["']((?:https?:)?\/\/[^"'\s]+)/gi;
const URL_RE = /url\(\s*["']?((?:https?:)?\/\/[^"')\s]+)/gi;
export const FONT = /\.(?:woff2?|ttf|otf|eot)(?:[?#]|$)/i;

export function cssUrls(text: string): CssUrl[] {
  const css = text.replace(/\/\*[\s\S]*?\*\/|^[ \t]*\/\/.*/gm, blank); // also the line comments of SCSS and Less
  const imports = [...css.matchAll(IMPORT)].map((m) => ({ url: m[1]!, index: m.index, image: false }));
  const rest = css.replace(IMPORT, blank);
  // Inside @font-face everything is a font, also addresses without a file extension.
  const faces = [...rest.matchAll(/@font-face\s*\{[^}]*\}/gi)].map((m) => [m.index, m.index + m[0].length] as const);
  const others = [...rest.matchAll(URL_RE)].map((m) => ({ url: m[1]!, index: m.index, image: !FONT.test(m[1]!) && !faces.some(([a, b]) => m.index > a && m.index < b) }));
  return [...imports, ...others, ...[...rest.matchAll(IMAGE_SET)].map((m) => ({ url: m[1]!, index: m.index, image: true }))];
}
