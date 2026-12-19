import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const cli = path.join(root, "src", "cli.ts");
const fixture = (name: string) => path.join(root, "test", "fixtures", name);
const temp = mkdtempSync(path.join(tmpdir(), "jsonpeek-"));

after(() => rmSync(temp, { recursive: true, force: true }));

interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

function run(args: string[], input?: string): RunResult {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd: root,
    input,
    encoding: "utf8",
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

function tempFile(name: string, content: string): string {
  const file = path.join(temp, name);
  writeFileSync(file, content);
  return file;
}

describe("jsonpeek cli", () => {
  it("prints help", () => {
    const result = run(["--help"]);
    assert.equal(result.code, 0);
    assert.match(result.stdout, /Usage:/);
    assert.match(result.stdout, /Path syntax:/);
    assert.match(result.stdout, /--stats/);
  });

  it("prints its version", () => {
    const result = run(["--version"]);
    assert.equal(result.code, 0);
    assert.equal(result.stdout, "jsonpeek 0.1.0\n");
  });

  it("pretty prints the whole document", () => {
    const result = run([fixture("sample.json")]);
    assert.equal(result.code, 0);
    assert.match(result.stdout, /^\{\n {2}"name": "jsonpeek",/);
    assert.match(result.stdout, /"active": true/);
  });

  it("queries nested keys", () => {
    const result = run([fixture("sample.json"), "nested.meta.active"]);
    assert.equal(result.code, 0);
    assert.equal(result.stdout, "true\n");
  });

  it("queries array indexes", () => {
    const result = run([fixture("sample.json"), "nested.items[1].name"]);
    assert.equal(result.stdout, '"beta"\n');
  });

  it("expands wildcards", () => {
    const result = run([fixture("sample.json"), "nested.items[*].id"]);
    assert.equal(result.stdout, "1\n2\n3\n");
  });

  it("prints compact JSON", () => {
    const result = run([fixture("sample.json"), "nested.meta", "--compact"]);
    assert.equal(result.stdout, '{"active":true,"owner":null}\n');
  });

  it("prints raw strings", () => {
    assert.equal(run([fixture("sample.json"), "name", "--raw"]).stdout, "jsonpeek\n");
    assert.equal(run([fixture("sample.json"), "version", "--raw"]).stdout, "1\n");
    assert.equal(run([fixture("sample.json"), "tags[*]", "--raw"]).stdout, "json\ncli\nstreaming\n");
  });

  it("lists keys with types", () => {
    const result = run([fixture("sample.json"), "nested.meta", "--keys"]);
    assert.equal(result.stdout, "active: boolean\nowner: null\n");
  });

  it("lists keys for every wildcard match", () => {
    const result = run([fixture("sample.json"), "nested.items[*]", "--keys"]);
    assert.match(result.stdout, /nested\.items\[0\]:\n {2}id: number/);
    assert.match(result.stdout, /nested\.items\[2\]:\n {2}id: number\n {2}name: string/);
  });

  it("summarizes types of the whole document", () => {
    const result = run([fixture("sample.json"), "--types"]);
    assert.equal(result.code, 0);
    assert.match(result.stdout, /^object: 6$/m);
    assert.match(result.stdout, /^array: 3$/m);
    assert.match(result.stdout, /^string: 7$/m);
    assert.match(result.stdout, /^number: 8$/m);
    assert.match(result.stdout, /^boolean: 1$/m);
    assert.match(result.stdout, /^null: 1$/m);
    assert.match(result.stdout, /^total: 26$/m);
    assert.match(result.stdout, /^max depth: 5$/m);
  });

  it("prints lengths", () => {
    assert.equal(run([fixture("sample.json"), "tags", "--length"]).stdout, "3\n");
    assert.equal(run([fixture("sample.json"), "name", "--length"]).stdout, "8\n");
    assert.equal(run([fixture("sample.json"), "nested.items", "--length"]).stdout, "3\n");
  });

  it("streams JSONL detected by extension", () => {
    const result = run([fixture("sample.jsonl"), "name", "--raw"]);
    assert.equal(result.code, 0);
    assert.equal(result.stdout, "alpha\nbeta\ngamma\n");
  });

  it("forces JSONL with --jsonl", () => {
    const asJson = run([fixture("lines.json"), "x"]);
    assert.equal(asJson.code, 1);
    assert.match(asJson.stderr, /invalid JSON/);

    const asJsonl = run([fixture("lines.json"), "x", "--jsonl"]);
    assert.equal(asJsonl.code, 0);
    assert.equal(asJsonl.stdout, "1\n2\n");
  });

  it("reads JSON from stdin and treats a lone argument as a path", () => {
    const result = run(["nested.meta.active"], JSON.stringify({ nested: { meta: { active: true } } }));
    assert.equal(result.code, 0);
    assert.equal(result.stdout, "true\n");
  });

  it("reads JSONL from stdin", () => {
    const result = run(["--jsonl", "x", "--raw"], '{"x":"a"}\n{"x":"b"}\n');
    assert.equal(result.code, 0);
    assert.equal(result.stdout, "a\nb\n");
  });

  it("reports invalid JSON with a line number", () => {
    const result = run([fixture("invalid.json")]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /invalid JSON/);
    assert.match(result.stderr, /line 3, column 8/);
  });

  it("reports the line of an invalid JSONL document", () => {
    const file = tempFile("broken.jsonl", '{"ok":1}\n{"bad":\n{"ok":2}\n');
    const result = run([file]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /at line 2/);
  });

  it("lists available keys when a path is not found", () => {
    const result = run([fixture("sample.json"), "nested.nope"]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /path not found: nested\.nope/);
    assert.match(result.stderr, /at nested \(object\): key "nope" not found/);
    assert.match(result.stderr, /available: count, items, empty, meta/);
  });

  it("lists available indexes when an index is out of range", () => {
    const result = run([fixture("sample.json"), "nested.items[9]"]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /out of range/);
    assert.match(result.stderr, /available: \[0\], \[1\], \[2\]/);
  });

  it("reports a missing file", () => {
    const result = run([fixture("does-not-exist.json")]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /no such file/);
  });

  it("rejects unknown options", () => {
    const result = run(["--wat"]);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /unknown option "--wat"/);
  });

  it("rejects conflicting modes", () => {
    const result = run([fixture("sample.json"), "--keys", "--types"]);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /choose only one/);
  });

  it("prints nothing for a wildcard with no matches", () => {
    const result = run([fixture("sample.json"), "nested.empty[*]"]);
    assert.equal(result.code, 0);
    assert.equal(result.stdout, "");
  });

  it("prints match paths instead of values with --paths", () => {
    const result = run([fixture("sample.json"), "nested.items[*].name", "--paths"]);
    assert.equal(result.code, 0);
    assert.equal(result.stdout, "nested.items[0].name\nnested.items[1].name\nnested.items[2].name\n");
  });

  it("caps matches per document with --limit", () => {
    const result = run([fixture("sample.json"), "nested.items[*].id", "--limit", "2"]);
    assert.equal(result.code, 0);
    assert.equal(result.stdout, "1\n2\n");
  });

  it("applies --limit per document in a stream", () => {
    const file = tempFile("many.jsonl", '{"n":[1,2,3]}\n{"n":[4,5,6]}\n');
    const result = run([file, "n[*]", "--limit", "2", "--raw"]);
    assert.equal(result.code, 0);
    assert.equal(result.stdout, "1\n2\n4\n5\n");
  });

  it("prints streamed match paths with --paths", () => {
    const file = tempFile("paths.jsonl", '{"n":[1,2]}\n{"n":[3]}\n');
    const result = run([file, "n[*]", "--paths"]);
    assert.equal(result.code, 0);
    assert.equal(result.stdout, "n[0]\nn[1]\nn[0]\n");
  });

  it("rejects a bad --limit", () => {
    for (const value of ["0", "-1", "many"]) {
      const result = run([fixture("sample.json"), "--limit", value]);
      assert.equal(result.code, 2, value);
      assert.match(result.stderr, /--limit/, value);
    }
  });

  it("streams stats over JSONL", () => {
    const result = run([fixture("stats.jsonl"), "--stats"]);
    assert.equal(result.code, 0);
    assert.match(result.stdout, /^documents: 3$/m);
    assert.match(result.stdout, /^matches: 3$/m);
    assert.match(result.stdout, /^missing: 0$/m);
    assert.match(result.stdout, /^types: object 3$/m);
    assert.match(result.stdout, /^numbers: none$/m);
    assert.match(result.stdout, /^ {2}kind: 3$/m);
    assert.match(result.stdout, /^ {2}name: 2$/m);
    assert.match(result.stdout, /^ {2}value: 3$/m);
  });

  it("tracks numeric stats for a path", () => {
    const result = run([fixture("stats.jsonl"), "value", "--stats"]);
    assert.equal(result.code, 0);
    assert.match(result.stdout, /^numbers: count 3 min 5 max 25 avg 15$/m);
  });

  it("collects numeric stats for a path", () => {
    const result = run([fixture("sample.jsonl"), "price", "--stats"]);
    assert.equal(result.code, 0);
    assert.match(result.stdout, /^documents: 3$/m);
    assert.match(result.stdout, /^matches: 3$/m);
    assert.match(result.stdout, /^types: number 2, null 1$/m);
    assert.match(result.stdout, /^numbers: count 2 min 10 max 20 avg 15$/m);
  });

  it("counts missing paths in stream stats instead of failing", () => {
    const result = run(["--jsonl", "a", "--stats"], '{"a":1}\n{"b":2}\n');
    assert.equal(result.code, 0);
    assert.match(result.stdout, /^documents: 2$/m);
    assert.match(result.stdout, /^matches: 1$/m);
    assert.match(result.stdout, /^missing: 1$/m);
  });

  it("aggregates types across JSONL documents", () => {
    const result = run([fixture("sample.jsonl"), "--types"]);
    assert.equal(result.code, 0);
    assert.match(result.stdout, /^documents: 3$/m);
    assert.match(result.stdout, /^object: 3$/m);
    assert.match(result.stdout, /^array: 2$/m);
    assert.match(result.stdout, /^string: 5$/m);
    assert.match(result.stdout, /^number: 5$/m);
    assert.match(result.stdout, /^null: 1$/m);
    assert.match(result.stdout, /^total: 16$/m);
  });

  it("aggregates a key schema across JSONL documents", () => {
    const result = run([fixture("sample.jsonl"), "--keys"]);
    assert.equal(result.code, 0);
    assert.equal(result.stdout, "id: number\nname: string\nprice: null | number\ntags: array\n");
  });

  it("streams a large JSONL file without buffering the output", () => {
    const lines = Array.from({ length: 20000 }, (_, index) => `{"n":${index}}`).join("\n");
    const file = tempFile("large.jsonl", `${lines}\n`);
    const result = run([file, "n", "--stats"]);
    assert.equal(result.code, 0);
    assert.match(result.stdout, /^documents: 20000$/m);
    assert.match(result.stdout, /^matches: 20000$/m);
    assert.match(result.stdout, /^numbers: count 20000 min 0 max 19999 avg 9999\.5$/m);
  });
});
