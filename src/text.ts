/** Small text helpers shared by the scanners and generators. */

export const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** Pattern source for a cookie or storage name where "*" stands for any text. */
export const globSource = (name: string): string => name.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
export const globRegExp = (name: string): RegExp => new RegExp(`^${globSource(name)}$`);

/** Replaces text with spaces but keeps line breaks, so every offset and line number stays valid. */
export const blank = (s: string): string => s.replace(/[^\n]/g, " ");

/** Paths in output and generated files always use "/", so files made on Windows match a check on Linux. */
export const slashes = (path: string): string => path.replace(/\\/g, "/");

export function lineCol(text: string, i: number): { line: number; col: number } {
  let line = 1, last = -1;
  for (let k = text.indexOf("\n"); k >= 0 && k < i; k = text.indexOf("\n", k + 1)) { line++; last = k; }
  return { line, col: i - last };
}

/** Groups a list by key, keeping the order. */
export function groupBy<T>(list: Iterable<T>, key: (x: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const x of list) {
    const k = key(x);
    const g = out.get(k);
    if (g) g.push(x); else out.set(k, [x]);
  }
  return out;
}
