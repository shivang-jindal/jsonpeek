import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DataError } from "../src/errors.ts";
import type { JsonValue } from "../src/json.ts";
import {
  emptyTypeSummary,
  formatKeys,
  formatMatches,
  formatTypeSummary,
  formatValue,
  KeySchema,
  lengthOf,
  listKeys,
  mergeTypeSummaries,
  summarizeTypes,
} from "../src/output.ts";
import { StatsAccumulator } from "../src/stats.ts";

const pretty = { compact: false, raw: false };
const compact = { compact: true, raw: false };
const raw = { compact: false, raw: true };

describe("formatting", () => {
  it("pretty prints by default and compacts on request", () => {
    const value: JsonValue = { a: [1, 2] };
    assert.equal(formatValue(value, pretty), '{\n  "a": [\n    1,\n    2\n  ]\n}');
    assert.equal(formatValue(value, compact), '{"a":[1,2]}');
  });

  it("prints raw strings unquoted and leaves other values alone", () => {
    assert.equal(formatValue("hello", raw), "hello");
    assert.equal(formatValue(42, raw), "42");
    assert.equal(formatValue("hello", pretty), '"hello"');
  });

  it("joins multiple matches with newlines", () => {
    const matches = [
      { value: "a" as JsonValue, path: "x[0]" },
      { value: "b" as JsonValue, path: "x[1]" },
    ];
    assert.equal(formatMatches(matches, raw), "a\nb");
  });

  it("computes lengths like jq", () => {
    assert.equal(lengthOf([1, 2, 3]), 3);
    assert.equal(lengthOf({ a: 1, b: 2 }), 2);
    assert.equal(lengthOf("héllo"), 5);
    assert.equal(lengthOf(null), 0);
    assert.equal(lengthOf(-4), 4);
  });

  it("rejects the length of a boolean", () => {
    assert.throws(() => lengthOf(true), DataError);
  });
});

describe("keys", () => {
  it("lists object keys with their types", () => {
    assert.deepEqual(listKeys({ name: "x", count: 2, tags: [], ok: true }), [
      "name: string",
      "count: number",
      "tags: array",
      "ok: boolean",
    ]);
  });

  it("lists array indexes and scalar types", () => {
    assert.deepEqual(listKeys([1, "two", null]), ["[0]: number", "[1]: string", "[2]: null"]);
    assert.deepEqual(listKeys("plain"), ["(string)"]);
  });

  it("adds a header per match when several values are listed", () => {
    const text = formatKeys([
      { value: { id: 1 }, path: "items[0]" },
      { value: { id: 2, name: "x" }, path: "items[1]" },
    ]);
    assert.equal(text, "items[0]:\n  id: number\n\nitems[1]:\n  id: number\n  name: string");
  });

  it("aggregates a schema across streamed documents", () => {
    const schema = new KeySchema();
    schema.add({ id: 1, name: "a" });
    schema.add({ id: "x", tags: [] });
    schema.add({ id: 2, name: "b", extra: null });
    assert.equal(
      schema.format(),
      ["extra: null", "id: number | string", "name: string", "tags: array"].join("\n"),
    );
  });

  it("sorts array indexes numerically in an aggregate schema", () => {
    const schema = new KeySchema();
    schema.add(Array.from({ length: 11 }, (_, index) => index));
    const lines = schema.format().split("\n");
    assert.equal(lines[0], "[0]: number");
    assert.equal(lines[10], "[10]: number");
  });
});

describe("type summaries", () => {
  it("counts every node and tracks the maximum depth", () => {
    const summary = summarizeTypes({ a: [1, "two"], b: null });
    assert.equal(summary.counts.object, 1);
    assert.equal(summary.counts.array, 1);
    assert.equal(summary.counts.number, 1);
    assert.equal(summary.counts.string, 1);
    assert.equal(summary.counts.null, 1);
    assert.equal(summary.total, 5);
    assert.equal(summary.depth, 3);
  });

  it("merges summaries from several documents", () => {
    const total = emptyTypeSummary();
    mergeTypeSummaries(total, summarizeTypes({ a: 1 }));
    mergeTypeSummaries(total, summarizeTypes([true, false]));
    assert.equal(total.counts.object, 1);
    assert.equal(total.counts.array, 1);
    assert.equal(total.counts.number, 1);
    assert.equal(total.counts.boolean, 2);
    assert.equal(total.total, 5);
    assert.equal(total.depth, 2);
  });

  it("formats the summary, optionally with a document count", () => {
    const text = formatTypeSummary(summarizeTypes({ a: 1 }), 3);
    assert.match(text, /^documents: 3$/m);
    assert.match(text, /^object: 1$/m);
    assert.match(text, /^number: 1$/m);
    assert.match(text, /^boolean: 0$/m);
    assert.match(text, /^total: 2$/m);
    assert.match(text, /^max depth: 2$/m);
  });
});

describe("stream stats", () => {
  it("counts documents, matches, missing paths and key frequency", () => {
    const stats = new StatsAccumulator();
    stats.addDocument();
    stats.addMatch({ a: 1, b: "x" });
    stats.addDocument();
    stats.addMatch({ a: 2 });
    stats.addMissing();
    const text = stats.format();
    assert.match(text, /^documents: 2$/m);
    assert.match(text, /^matches: 2$/m);
    assert.match(text, /^missing: 1$/m);
    assert.match(text, /^types: object 2$/m);
    assert.match(text, /^numbers: none$/m);
    assert.match(text, /^keys:$/m);
    assert.match(text, /^ {2}a: 2$/m);
    assert.match(text, /^ {2}b: 1$/m);
  });

  it("tracks numeric min, max and average", () => {
    const stats = new StatsAccumulator();
    for (const value of [5, 15, 25]) {
      stats.addDocument();
      stats.addMatch(value);
    }
    const text = stats.format();
    assert.match(text, /^types: number 3$/m);
    assert.match(text, /^numbers: count 3 min 5 max 25 avg 15$/m);
  });

  it("prints empty sections honestly", () => {
    const text = new StatsAccumulator().format();
    assert.match(text, /^documents: 0$/m);
    assert.match(text, /^types: none$/m);
    assert.match(text, /^numbers: none$/m);
    assert.match(text, /^keys: none$/m);
  });
});
