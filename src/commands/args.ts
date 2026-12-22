/** Command line options, read the same way by every command. */

/** The value after "--name", or undefined when the option is not used. */
export function option(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const value = args[i + 1];
  if (!value || value.startsWith("--")) throw new Error(`${name} needs a value.`);
  return value;
}

/** A comma-separated option, like --pages /a,/b. */
export const listOption = (args: string[], name: string): string[] => (option(args, name) ?? "").split(",").map((x) => x.trim()).filter(Boolean);
