import { existsSync } from "node:fs";
import { parseArgs, type Options } from "./args.ts";
import { DataError, UsageError } from "./errors.ts";
import { openLineStream, readAllText } from "./input.ts";
import { parseJsonDocument, type JsonValue } from "./json.ts";
import { forEachJsonLine } from "./jsonl.ts";
import { formatFailure, parsePath, resolvePath, type Match, type PathSegment } from "./path.ts";
import {
  CsvCollector,
  emptyTypeSummary,
  formatKeys,
  formatMatches,
  formatTypeSummary,
  KeySchema,
  lengthOf,
  summarizeTypes,
  type TypeSummary,
} from "./output.ts";
import { StatsAccumulator } from "./stats.ts";

export const VERSION = "0.1.0";

export const HELP = `jsonpeek - query and explore JSON from the terminal

Usage:
  jsonpeek <file> [path] [options]
  jsonpeek - [path] [options] < data.json
  cat data.json | jsonpeek [path] [options]

Path syntax:
  a.b            object key a, then key b
  a[0].b         key a, array index 0, then key b
  [*].name       wildcard over an array (or object), then key name
  a[*]           every item of array a
  *              every value at the current level

Options:
  --keys         list the keys and their types at the path
  --types        summarize value types in the document
  --length       print the length of each match
  --stats        stream statistics: documents, matches, numeric min/max/avg, key frequency
  --paths        print the path of each match instead of its value
  --csv          print matches as CSV (object keys become columns, arrays expand)
  --limit <n>    print at most n matches per document (rows with --csv)
  --compact      print JSON on a single line
  --raw          print strings without quotes
  --jsonl        treat the input as JSONL/NDJSON (one document per line)
  -h, --help     show this help
  -v, --version  print the version

Files ending in .jsonl or .ndjson are streamed as JSONL automatically.

Exit codes:
  0  success
  1  invalid JSON, unreadable file or path not found
  2  bad usage`;

function writeOut(text: string): void {
  process.stdout.write(text);
}

export async function main(argv: string[]): Promise<number> {
  try {
    const options = parseArgs(argv);
    if (options.help) {
      writeOut(`${HELP}\n`);
      return 0;
    }
    if (options.version) {
      writeOut(`jsonpeek ${VERSION}\n`);
      return 0;
    }
    await run(options);
    return 0;
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`jsonpeek: ${error.message}\n`);
      return 2;
    }
    if (error instanceof DataError) {
      process.stderr.write(`jsonpeek: ${error.message}\n`);
      return 1;
    }
    const message = error instanceof Error ? error.stack ?? error.message : String(error);
    process.stderr.write(`jsonpeek: unexpected error: ${message}\n`);
    return 1;
  }
}

async function run(options: Options): Promise<void> {
  const modes = [options.keys, options.types, options.length, options.stats].filter(Boolean).length;
  if (modes > 1) {
    throw new UsageError("choose only one of --keys, --types, --length, --stats");
  }
  if (options.csv && (options.keys || options.types || options.length || options.stats || options.paths || options.raw || options.compact)) {
    throw new UsageError("--csv cannot be combined with --keys, --types, --length, --stats, --paths, --raw or --compact");
  }

  let file = options.file;
  let path = options.path;

  // With piped stdin, `cat data.json | jsonpeek a.b` means a.b is a path, not a file.
  // Existing files, JSON file extensions and anything with a path separator stay files.
  const loneArgumentIsPath =
    file !== undefined &&
    file !== "-" &&
    path === undefined &&
    !existsSync(file) &&
    !/\.(json|jsonl|ndjson)$/i.test(file) &&
    !file.includes("/") &&
    !file.includes("\\") &&
    !process.stdin.isTTY;
  if (loneArgumentIsPath) {
    path = file;
    file = undefined;
  }
  if (file === undefined && process.stdin.isTTY) {
    throw new UsageError("no input: pass a file, or pipe JSON through stdin");
  }

  const segments = path === undefined || path === "" ? [] : parsePath(path);
  const jsonl = options.jsonl || (file !== undefined && file !== "-" && /\.(jsonl|ndjson)$/i.test(file));

  if (jsonl) {
    await runStream(file, path, segments, options);
  } else {
    await runDocument(file, path, segments, options);
  }
}

function resolveOrThrow(
  document: JsonValue,
  segments: PathSegment[],
  path: string | undefined,
  line?: number,
): Match[] {
  const result = resolvePath(document, segments);
  if (result.failure) {
    const prefix = line !== undefined ? `line ${line}: ` : "";
    throw new DataError(`${prefix}${formatFailure(path ?? "", result.failure)}`);
  }
  return result.matches;
}

/** Cap the matches of one document at --limit, when given. */
function limitMatches(matches: Match[], limit: number | undefined): Match[] {
  return limit !== undefined && matches.length > limit ? matches.slice(0, limit) : matches;
}

function formatPaths(matches: Match[]): string {
  return matches.map((match) => match.path || "<root>").join("\n");
}

function rootOrMatches(document: JsonValue, segments: PathSegment[], path: string | undefined): Match[] {
  if (segments.length === 0) return [{ value: document, path: "" }];
  return resolveOrThrow(document, segments, path);
}

async function runDocument(
  file: string | undefined,
  path: string | undefined,
  segments: PathSegment[],
  options: Options,
): Promise<void> {
  const { text, label } = await readAllText(file);
  const document = parseJsonDocument(text, label);

  if (options.stats) {
    const stats = new StatsAccumulator();
    stats.addDocument();
    if (segments.length === 0) {
      stats.addMatch(document);
    } else {
      const result = resolvePath(document, segments);
      if (result.failure) stats.addMissing();
      else for (const match of limitMatches(result.matches, options.limit)) stats.addMatch(match.value);
    }
    writeOut(`${stats.format()}\n`);
    return;
  }

  if (options.types) {
    const summary = emptyTypeSummary();
    if (segments.length === 0) {
      summarizeTypes(document, summary);
    } else {
      for (const match of limitMatches(resolveOrThrow(document, segments, path), options.limit)) {
        summarizeTypes(match.value, summary);
      }
    }
    writeOut(`${formatTypeSummary(summary)}\n`);
    return;
  }

  if (options.keys) {
    const output = formatKeys(limitMatches(rootOrMatches(document, segments, path), options.limit));
    if (output !== "") writeOut(`${output}\n`);
    return;
  }

  if (options.length) {
    for (const match of limitMatches(rootOrMatches(document, segments, path), options.limit)) {
      writeOut(`${lengthOf(match.value)}\n`);
    }
    return;
  }

  const matches = limitMatches(rootOrMatches(document, segments, path), options.limit);
  if (options.csv) {
    const collector = new CsvCollector();
    collector.addMatches(matches, options.limit);
    const csv = collector.format();
    if (csv !== "") writeOut(csv);
  } else if (options.paths) {
    if (matches.length > 0) writeOut(`${formatPaths(matches)}\n`);
  } else if (matches.length > 0) {
    writeOut(`${formatMatches(matches, options)}\n`);
  }
}

async function runStream(
  file: string | undefined,
  path: string | undefined,
  segments: PathSegment[],
  options: Options,
): Promise<void> {
  const { stream, label } = await openLineStream(file);

  const stats = options.stats ? new StatsAccumulator() : undefined;
  const summary: TypeSummary | undefined = options.types ? emptyTypeSummary() : undefined;
  const schema = options.keys ? new KeySchema() : undefined;
  const csv = options.csv ? new CsvCollector() : undefined;

  const documents = await forEachJsonLine(stream, label, (document, line) => {
    if (stats) {
      stats.addDocument();
      if (segments.length === 0) {
        stats.addMatch(document);
      } else {
        const result = resolvePath(document, segments);
        if (result.failure) stats.addMissing();
        else for (const match of limitMatches(result.matches, options.limit)) stats.addMatch(match.value);
      }
      return;
    }

    if (summary) {
      if (segments.length === 0) summarizeTypes(document, summary);
      else {
        for (const match of limitMatches(resolveOrThrow(document, segments, path, line), options.limit)) {
          summarizeTypes(match.value, summary);
        }
      }
      return;
    }

    if (schema) {
      if (segments.length === 0) schema.add(document);
      else {
        for (const match of limitMatches(resolveOrThrow(document, segments, path, line), options.limit)) {
          schema.add(match.value);
        }
      }
      return;
    }

    const matches = limitMatches(
      segments.length === 0 ? [{ value: document, path: "" }] : resolveOrThrow(document, segments, path, line),
      options.limit,
    );
    if (options.length) {
      for (const match of matches) writeOut(`${lengthOf(match.value)}\n`);
    } else if (csv) {
      csv.addMatches(matches, options.limit);
    } else if (options.paths) {
      if (matches.length > 0) writeOut(`${formatPaths(matches)}\n`);
    } else if (matches.length > 0) {
      writeOut(`${formatMatches(matches, options)}\n`);
    }
  });

  if (stats) writeOut(`${stats.format()}\n`);
  if (summary) writeOut(`${formatTypeSummary(summary, documents)}\n`);
  if (schema) {
    const output = schema.format();
    if (output !== "") writeOut(`${output}\n`);
  }
  if (csv) {
    const output = csv.format();
    if (output !== "") writeOut(output);
  }
}
