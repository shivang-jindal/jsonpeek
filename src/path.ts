import { UsageError } from "./errors.ts";
import { isObject, typeName, type JsonValue, type TypeName } from "./json.ts";

export type PathSegment =
  | { kind: "key"; key: string }
  | { kind: "index"; index: number }
  | { kind: "wildcard" };

/**
 * Parse a path like `a.b`, `a[0].b`, `[*].name`, `a[*]` or `*`.
 * An empty string means the root value.
 */
export function parsePath(input: string): PathSegment[] {
  const segments: PathSegment[] = [];
  const length = input.length;
  let position = 0;
  let expectSegment = true;

  while (position < length) {
    const character = input[position];

    if (character === ".") {
      if (expectSegment) {
        throw new UsageError(`invalid path "${input}": empty segment at position ${position}`);
      }
      expectSegment = true;
      position++;
      continue;
    }

    if (character === "[") {
      const close = input.indexOf("]", position);
      if (close === -1) {
        throw new UsageError(`invalid path "${input}": missing "]"`);
      }
      const inner = input.slice(position + 1, close);
      if (inner === "*") {
        segments.push({ kind: "wildcard" });
      } else if (/^\d+$/.test(inner)) {
        segments.push({ kind: "index", index: Number(inner) });
      } else if (inner === "") {
        throw new UsageError(`invalid path "${input}": empty "[]" selector`);
      } else {
        throw new UsageError(`invalid path "${input}": unsupported selector "[${inner}]" (use a key, [0] or [*])`);
      }
      position = close + 1;
      expectSegment = false;
      continue;
    }

    if (!expectSegment) {
      throw new UsageError(`invalid path "${input}": expected "." or "[" at position ${position}`);
    }

    let end = position;
    while (end < length && input[end] !== "." && input[end] !== "[") end++;
    const key = input.slice(position, end);
    segments.push(key === "*" ? { kind: "wildcard" } : { kind: "key", key });
    position = end;
    expectSegment = false;
  }

  if (expectSegment && segments.length > 0) {
    throw new UsageError(`invalid path "${input}": trailing "."`);
  }

  return segments;
}

export interface Match {
  value: JsonValue;
  path: string;
}

export interface ResolveFailure {
  /** Deepest node that was reached successfully. */
  path: string;
  nodeType: TypeName;
  reason: string;
  available: string[];
}

export interface ResolveResult {
  matches: Match[];
  failure?: ResolveFailure;
}

function childPath(parent: string, key: string): string {
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)) {
    return parent ? `${parent}.${key}` : key;
  }
  const quoted = JSON.stringify(key);
  return parent ? `${parent}[${quoted}]` : `[${quoted}]`;
}

function availableAt(value: JsonValue): string[] {
  if (isObject(value)) return Object.keys(value);
  if (Array.isArray(value)) return value.map((_, index) => `[${index}]`);
  return [];
}

type Step =
  | { matches: Match[] }
  | { failure: ResolveFailure };

function applySegment(node: Match, segment: PathSegment): Step {
  const { value, path } = node;
  const where = path || "<root>";

  if (segment.kind === "key") {
    if (!isObject(value)) {
      return {
        failure: {
          path: where,
          nodeType: typeName(value),
          reason: `cannot read key "${segment.key}"`,
          available: availableAt(value),
        },
      };
    }
    if (!Object.prototype.hasOwnProperty.call(value, segment.key)) {
      return {
        failure: {
          path: where,
          nodeType: "object",
          reason: `key "${segment.key}" not found`,
          available: Object.keys(value),
        },
      };
    }
    return { matches: [{ value: value[segment.key], path: childPath(path, segment.key) }] };
  }

  if (segment.kind === "index") {
    if (!Array.isArray(value)) {
      return {
        failure: {
          path: where,
          nodeType: typeName(value),
          reason: `cannot read index [${segment.index}]`,
          available: availableAt(value),
        },
      };
    }
    if (segment.index >= value.length) {
      return {
        failure: {
          path: where,
          nodeType: "array",
          reason: `index ${segment.index} is out of range (array has ${value.length} item${value.length === 1 ? "" : "s"})`,
          available: availableAt(value),
        },
      };
    }
    return { matches: [{ value: value[segment.index], path: `${path}[${segment.index}]` }] };
  }

  if (Array.isArray(value)) {
    return { matches: value.map((child, index) => ({ value: child, path: `${path}[${index}]` })) };
  }
  if (isObject(value)) {
    return {
      matches: Object.entries(value).map(([key, child]) => ({ value: child, path: childPath(path, key) })),
    };
  }
  return {
    failure: {
      path: where,
      nodeType: typeName(value),
      reason: "cannot expand wildcard",
      available: [],
    },
  };
}

/**
 * Walk `segments` through `root`.
 *
 * Wildcards may skip branches that do not contain the next segment. A failure is
 * only reported when a step produced no matches at all, so `[*].name` over a mixed
 * array returns the names it found while `a.b` on a missing key still errors.
 */
export function resolvePath(root: JsonValue, segments: PathSegment[]): ResolveResult {
  let current: Match[] = [{ value: root, path: "" }];

  for (const segment of segments) {
    const next: Match[] = [];
    let failure: ResolveFailure | undefined;
    for (const node of current) {
      const step = applySegment(node, segment);
      if ("failure" in step) {
        failure ??= step.failure;
      } else {
        next.push(...step.matches);
      }
    }
    if (next.length === 0 && failure) return { matches: [], failure };
    current = next;
  }

  return { matches: current };
}

export function formatFailure(requestedPath: string, failure: ResolveFailure): string {
  const lines = [`path not found: ${requestedPath || "<root>"}`];
  lines.push(`  at ${failure.path || "<root>"} (${failure.nodeType}): ${failure.reason}`);
  if (failure.available.length > 0) {
    const shown = failure.available.slice(0, 20);
    const remaining = failure.available.length - shown.length;
    lines.push(`  available: ${shown.join(", ")}${remaining > 0 ? `, ... (${remaining} more)` : ""}`);
  }
  return lines.join("\n");
}
