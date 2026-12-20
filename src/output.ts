import { DataError } from "./errors.ts";
import { isObject, TYPE_NAMES, typeName, type JsonValue, type TypeName } from "./json.ts";
import type { Match } from "./path.ts";

export interface FormatOptions {
  compact: boolean;
  raw: boolean;
}

export function formatValue(value: JsonValue, options: FormatOptions): string {
  if (options.raw && typeof value === "string") return value;
  return options.compact ? JSON.stringify(value) : JSON.stringify(value, null, 2);
}

export function formatMatches(matches: Match[], options: FormatOptions): string {
  return matches.map((match) => formatValue(match.value, options)).join("\n");
}

/** A cell for CSV: scalars as text, null/undefined as empty, structures as JSON. */
export function csvCell(value: JsonValue | undefined): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

/** RFC 4180 quoting: only when the cell contains a comma, quote or line break. */
export function csvEscape(cell: string): string {
  return /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}

/**
 * Turns matches into CSV rows. An array match expands to its elements, so
 * `jsonpeek data.json users --csv` gives one row per user. Object keys become
 * columns in first-appearance order; scalar rows use a "value" column.
 *
 * Rows are buffered because the header (the union of every key) is only known
 * once every row has been seen - that also makes it work across a JSONL stream.
 */
export class CsvCollector {
  private readonly rows: JsonValue[] = [];

  addMatches(matches: Match[], limit?: number): void {
    let added = 0;
    const push = (row: JsonValue): boolean => {
      if (limit !== undefined && added >= limit) return false;
      this.rows.push(row);
      added++;
      return true;
    };
    for (const match of matches) {
      if (Array.isArray(match.value)) {
        for (const row of match.value) if (!push(row)) return;
      } else if (!push(match.value)) {
        return;
      }
    }
  }

  get size(): number {
    return this.rows.length;
  }

  format(): string {
    if (this.rows.length === 0) return "";
    const columns: string[] = [];
    let hasScalar = false;
    for (const row of this.rows) {
      if (isObject(row)) {
        for (const key of Object.keys(row)) if (!columns.includes(key)) columns.push(key);
      } else {
        hasScalar = true;
      }
    }
    if (hasScalar && !columns.includes("value")) columns.push("value");
    if (columns.length === 0) return "";

    const lines = [columns.map(csvEscape).join(",")];
    for (const row of this.rows) {
      const cells = columns.map((column) => {
        if (isObject(row)) return csvEscape(csvCell(row[column]));
        return column === "value" ? csvEscape(csvCell(row)) : "";
      });
      lines.push(cells.join(","));
    }
    return `${lines.join("\n")}\n`;
  }
}

/** jq-compatible length: array/object entries, string characters, |number|, 0 for null. */
export function lengthOf(value: JsonValue): number {
  if (Array.isArray(value)) return value.length;
  if (typeof value === "string") return value.length;
  if (isObject(value)) return Object.keys(value).length;
  if (value === null) return 0;
  if (typeof value === "number") return Math.abs(value);
  throw new DataError(`cannot take the length of a ${typeName(value)}`);
}

export function listKeys(value: JsonValue): string[] {
  if (isObject(value)) {
    return Object.entries(value).map(([key, child]) => `${key}: ${typeName(child)}`);
  }
  if (Array.isArray(value)) {
    return value.map((child, index) => `[${index}]: ${typeName(child)}`);
  }
  return [`(${typeName(value)})`];
}

export function formatKeys(matches: Match[]): string {
  if (matches.length === 0) return "";
  if (matches.length === 1) return listKeys(matches[0].value).join("\n");
  return matches
    .map((match) => {
      const header = `${match.path || "<root>"}:`;
      const lines = listKeys(match.value).map((line) => `  ${line}`);
      return [header, ...lines].join("\n");
    })
    .join("\n\n");
}

export interface TypeSummary {
  counts: Record<TypeName, number>;
  total: number;
  depth: number;
}

export function emptyTypeSummary(): TypeSummary {
  return {
    counts: { object: 0, array: 0, string: 0, number: 0, boolean: 0, null: 0 },
    total: 0,
    depth: 0,
  };
}

/** Recursively count every node in `value`, tracking the deepest nesting level. */
export function summarizeTypes(value: JsonValue, summary: TypeSummary = emptyTypeSummary(), depth = 1): TypeSummary {
  summary.counts[typeName(value)]++;
  summary.total++;
  if (depth > summary.depth) summary.depth = depth;

  if (Array.isArray(value)) {
    for (const child of value) summarizeTypes(child, summary, depth + 1);
  } else if (isObject(value)) {
    for (const child of Object.values(value)) summarizeTypes(child, summary, depth + 1);
  }
  return summary;
}

export function mergeTypeSummaries(target: TypeSummary, source: TypeSummary): TypeSummary {
  for (const name of TYPE_NAMES) target.counts[name] += source.counts[name];
  target.total += source.total;
  if (source.depth > target.depth) target.depth = source.depth;
  return target;
}

export function formatTypeSummary(summary: TypeSummary, documents?: number): string {
  const lines: string[] = [];
  if (documents !== undefined) lines.push(`documents: ${documents}`);
  for (const name of TYPE_NAMES) lines.push(`${name}: ${summary.counts[name]}`);
  lines.push(`total: ${summary.total}`);
  lines.push(`max depth: ${summary.depth}`);
  return lines.join("\n");
}

/**
 * Aggregates keys and their types across many documents, the shape of a JSONL
 * stream. Object keys are listed as-is, array entries as [0], [1], ... and a
 * scalar document under <root>.
 */
export class KeySchema {
  private entries = new Map<string, Set<TypeName>>();

  add(value: JsonValue): void {
    if (isObject(value)) {
      for (const [key, child] of Object.entries(value)) this.addEntry(key, typeName(child));
    } else if (Array.isArray(value)) {
      value.forEach((child, index) => this.addEntry(`[${index}]`, typeName(child)));
    } else {
      this.addEntry("<root>", typeName(value));
    }
  }

  private addEntry(key: string, type: TypeName): void {
    let types = this.entries.get(key);
    if (!types) {
      types = new Set();
      this.entries.set(key, types);
    }
    types.add(type);
  }

  format(): string {
    return [...this.entries.keys()]
      .sort(compareKeyNames)
      .map((key) => {
        const types = [...this.entries.get(key)!].sort();
        return `${key}: ${types.join(" | ")}`;
      })
      .join("\n");
  }
}

function compareKeyNames(a: string, b: string): number {
  const indexA = /^\[(\d+)\]$/.exec(a);
  const indexB = /^\[(\d+)\]$/.exec(b);
  if (indexA && indexB) return Number(indexA[1]) - Number(indexB[1]);
  return a < b ? -1 : a > b ? 1 : 0;
}
