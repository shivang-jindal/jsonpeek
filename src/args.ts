import { UsageError } from "./errors.ts";

export interface Options {
  file?: string;
  path?: string;
  keys: boolean;
  types: boolean;
  length: boolean;
  stats: boolean;
  paths: boolean;
  csv: boolean;
  limit?: number;
  compact: boolean;
  raw: boolean;
  jsonl: boolean;
  help: boolean;
  version: boolean;
}

type BoolFlag = "keys" | "types" | "length" | "stats" | "paths" | "csv" | "compact" | "raw" | "jsonl" | "help" | "version";

const FLAGS: Record<string, BoolFlag> = {
  "--keys": "keys",
  "--types": "types",
  "--length": "length",
  "--stats": "stats",
  "--paths": "paths",
  "--csv": "csv",
  "--compact": "compact",
  "--raw": "raw",
  "--jsonl": "jsonl",
  "--help": "help",
  "-h": "help",
  "--version": "version",
  "-v": "version",
};

export function parseArgs(argv: string[]): Options {
  const options: Options = {
    keys: false,
    types: false,
    length: false,
    stats: false,
    paths: false,
    csv: false,
    compact: false,
    raw: false,
    jsonl: false,
    help: false,
    version: false,
  };
  const positional: string[] = [];
  let flagsDone = false;

  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index] as string;
    if (!flagsDone && argument === "--") {
      flagsDone = true;
      continue;
    }
    if (!flagsDone && argument.startsWith("-") && argument !== "-") {
      const equals = argument.indexOf("=");
      const name = equals === -1 ? argument : argument.slice(0, equals);
      const inline = equals === -1 ? undefined : argument.slice(equals + 1);

      if (name === "--limit") {
        let value = inline;
        if (value === undefined) {
          const next = argv[index + 1];
          // A following option is a forgotten value, not a value.
          if (next === undefined || next === "" || next.startsWith("--") || next === "-h" || next === "-v") {
            throw new UsageError("--limit requires a value");
          }
          value = next;
          index++;
        }
        if (!/^\d+$/.test(value) || Number(value) < 1) {
          throw new UsageError(`--limit must be a positive integer, got "${value}"`);
        }
        options.limit = Number(value);
        continue;
      }

      if (inline !== undefined) {
        throw new UsageError(`option "${name}" does not take a value`);
      }
      const flag = FLAGS[name];
      if (!flag) throw new UsageError(`unknown option "${argument}" (try --help)`);
      options[flag] = true;
      continue;
    }
    positional.push(argument);
  }

  if (positional.length > 2) {
    throw new UsageError(`too many arguments: expected [file] [path], got ${positional.length}`);
  }

  options.file = positional[0];
  options.path = positional[1];
  return options;
}
