import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { UsageError } from "../src/errors.ts";
import type { JsonValue } from "../src/json.ts";
import { formatFailure, parsePath, resolvePath } from "../src/path.ts";

const document: JsonValue = {
  users: [
    { name: "ada", age: 36 },
    { nick: "bob" },
  ],
  meta: { ok: true, count: 2 },
  empty: [],
};

describe("parsePath", () => {
  it("parses plain and nested keys", () => {
    assert.deepEqual(parsePath("a.b.c"), [
      { kind: "key", key: "a" },
      { kind: "key", key: "b" },
      { kind: "key", key: "c" },
    ]);
  });

  it("parses indexes, including repeated ones", () => {
    assert.deepEqual(parsePath("items[0][2].name"), [
      { kind: "key", key: "items" },
      { kind: "index", index: 0 },
      { kind: "index", index: 2 },
      { kind: "key", key: "name" },
    ]);
  });

  it("parses wildcard forms", () => {
    assert.deepEqual(parsePath("[*].name"), [
      { kind: "wildcard" },
      { kind: "key", key: "name" },
    ]);
    assert.deepEqual(parsePath("a[*]"), [
      { kind: "key", key: "a" },
      { kind: "wildcard" },
    ]);
    assert.deepEqual(parsePath("*"), [{ kind: "wildcard" }]);
  });

  it("treats an empty path as the root", () => {
    assert.deepEqual(parsePath(""), []);
  });

  it("rejects empty segments", () => {
    assert.throws(() => parsePath("a..b"), UsageError);
    assert.throws(() => parsePath(".a"), UsageError);
  });

  it("rejects a trailing dot", () => {
    assert.throws(() => parsePath("a."), UsageError);
  });

  it("rejects a missing closing bracket", () => {
    assert.throws(() => parsePath("a[0"), UsageError);
  });

  it("rejects unsupported bracket selectors", () => {
    assert.throws(() => parsePath("a[b]"), UsageError);
    assert.throws(() => parsePath("a[]"), UsageError);
  });

  it("rejects a segment without a separator", () => {
    assert.throws(() => parsePath("a[0]b"), UsageError);
  });
});

describe("resolvePath", () => {
  it("resolves nested keys", () => {
    const result = resolvePath(document, parsePath("meta.ok"));
    assert.equal(result.failure, undefined);
    assert.deepEqual(result.matches, [{ value: true, path: "meta.ok" }]);
  });

  it("resolves indexes", () => {
    const result = resolvePath(document, parsePath("users[1]"));
    assert.deepEqual(result.matches, [{ value: { nick: "bob" }, path: "users[1]" }]);
  });

  it("expands wildcards over arrays", () => {
    const result = resolvePath(document, parsePath("users[*].name"));
    assert.deepEqual(result.matches, [{ value: "ada", path: "users[0].name" }]);
  });

  it("expands wildcards over object values", () => {
    const result = resolvePath(document, parsePath("meta[*]"));
    assert.deepEqual(result.matches, [
      { value: true, path: "meta.ok" },
      { value: 2, path: "meta.count" },
    ]);
  });

  it("reports available keys when a key is missing", () => {
    const result = resolvePath(document, parsePath("meta.nope"));
    assert.equal(result.matches.length, 0);
    assert.equal(result.failure?.path, "meta");
    assert.equal(result.failure?.nodeType, "object");
    assert.deepEqual(result.failure?.available, ["ok", "count"]);
    assert.match(result.failure?.reason ?? "", /key "nope" not found/);
  });

  it("reports available indexes when an index is out of range", () => {
    const result = resolvePath(document, parsePath("users[5]"));
    assert.equal(result.failure?.path, "users");
    assert.equal(result.failure?.nodeType, "array");
    assert.deepEqual(result.failure?.available, ["[0]", "[1]"]);
    assert.match(result.failure?.reason ?? "", /out of range/);
  });

  it("reports the node type when traversing a scalar", () => {
    const result = resolvePath(document, parsePath("meta.ok.more"));
    assert.equal(result.failure?.path, "meta.ok");
    assert.equal(result.failure?.nodeType, "boolean");
    assert.match(result.failure?.reason ?? "", /cannot read key "more"/);
  });

  it("returns no matches and no failure for an empty wildcard", () => {
    const result = resolvePath(document, parsePath("empty[*]"));
    assert.deepEqual(result.matches, []);
    assert.equal(result.failure, undefined);
  });

  it("skips wildcard branches that do not match when others do", () => {
    const result = resolvePath(document, parsePath("users[*].name"));
    assert.deepEqual(result.matches.map((match) => match.value), ["ada"]);
  });

  it("formats a failure with the deepest path, type and available keys", () => {
    const result = resolvePath(document, parsePath("meta.nope"));
    assert.ok(result.failure);
    const text = formatFailure("meta.nope", result.failure);
    assert.match(text, /path not found: meta\.nope/);
    assert.match(text, /at meta \(object\): key "nope" not found/);
    assert.match(text, /available: ok, count/);
  });
});
