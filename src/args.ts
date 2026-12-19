import { UsageError } from "./errors.ts";

export interface Options {
  file?: string;
  path?: string;
  keys: boolean;
  types: boolean;
  length: boolean;
  stats: boolean;
  compact: boolean;
  raw: boolean;
  jsonl: boolean;
  help: boolean;
  version: boolean;
}

type BoolFlag = "keys" | "types" | "length" | "stats" | "compact" | "raw" | "jsonl" | "help" | "version";

const FLAGS: Record<string, BoolFlag> = {
  "--keys": "keys",
  "--types": "types",
  "--length": "length",
  "--stats": "stats",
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
    compact: false,
    raw: false,
    jsonl: false,
    help: false,
    version: false,
  };
  const positional: string[] = [];
  let flagsDone = false;

  for (const argument of argv) {
    if (!flagsDone && argument === "--") {
      flagsDone = true;
      continue;
    }
    if (!flagsDone && argument.startsWith("-") && argument !== "-") {
      const flag = FLAGS[argument];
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
