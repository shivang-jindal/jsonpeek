import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { CsvCollector, csvCell, csvEscape } from "../src/output.ts";
import type { Match } from "../src/path.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const cli = path.join(root, "src", "cli.ts");
const temp = mkdtempSync(path.join(tmpdir(), "jsonpeek-csv-"));
after(() => rmSync(temp, { recursive: true, force: true }));

function match(value: unknown, at = ""): Match {
  return { value: value as Match["value"], path: at };
}

function tempFile(name: string, content: string): string {
  const file = path.join(temp, name);
  writeFileSync(file, content);
  return file;
}

function run(args: string[], input?: string) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: root, input, encoding: "utf8" });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe("csv cells", () => {
  it("renders scalars, empties and structures", () => {
    assert.equal(csvCell("hi"), "hi");
    assert.equal(csvCell(42), "42");
    assert.equal(csvCell(true), "true");
    assert.equal(csvCell(null), "");
    assert.equal(csvCell(undefined), "");
    assert.equal(csvCell({ a: 1 }), '{"a":1}');
  });

  it("quotes only when needed and doubles inner quotes", () => {
    assert.equal(csvEscape("plain"), "plain");
    assert.equal(csvEscape("a,b"), '"a,b"');
    assert.equal(csvEscape('say "hi"'), '"say ""hi"""');
    assert.equal(csvEscape("line\nbreak"), '"line\nbreak"');
  });
});

describe("CsvCollector", () => {
  it("uses the union of object keys as the header, in first-appearance order", () => {
    const collector = new CsvCollector();
    collector.addMatches([match({ id: 1, name: "Ada" }), match({ name: "Bob", city: "Paris" })]);
    assert.equal(collector.format(), "id,name,city\n1,Ada,\n,Bob,Paris\n");
  });

  it("expands an array match into one row per element", () => {
    const collector = new CsvCollector();
    collector.addMatches([match([{ a: 1 }, { a: 2 }])]);
    assert.equal(collector.size, 2);
    assert.equal(collector.format(), "a\n1\n2\n");
  });

  it("puts scalar rows in a value column", () => {
    const collector = new CsvCollector();
    collector.addMatches([match("one"), match(2), match(null)]);
    assert.equal(collector.format(), "value\none\n2\n\n");
  });

  it("does not duplicate a value column that objects already have", () => {
    const collector = new CsvCollector();
    collector.addMatches([match({ value: "object" }), match("scalar")]);
    assert.equal(collector.format(), "value\nobject\nscalar\n");
  });

  it("quotes cells with commas, quotes and newlines and JSON-encodes nested values", () => {
    const collector = new CsvCollector();
    collector.addMatches([match({ note: "a,b", quote: 'say "hi"', lines: "x\ny", nested: { deep: true } })]);
    assert.equal(
      collector.format(),
      'note,quote,lines,nested\n"a,b","say ""hi""","x\ny","{""deep"":true}"\n',
    );
  });

  it("is empty with no rows or with only empty objects", () => {
    assert.equal(new CsvCollector().format(), "");
    const collector = new CsvCollector();
    collector.addMatches([match({})]);
    assert.equal(collector.format(), "");
  });
});

describe("jsonpeek --csv", () => {
  it("prints one row per element of the matched array", () => {
    const file = tempFile(
      "users.json",
      JSON.stringify({ users: [{ id: 1, name: "Ada" }, { id: 2, name: "Bob, Jr." }] }),
    );
    const result = run([file, "users", "--csv"]);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout, 'id,name\n1,Ada\n2,"Bob, Jr."\n');
  });

  it("works across a JSONL stream with changing keys", () => {
    const file = tempFile("events.jsonl", '{"id":1,"kind":"a"}\n{"id":2,"kind":"b","extra":true}\n');
    const result = run([file, "--csv"]);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout, "id,kind,extra\n1,a,\n2,b,true\n");
  });

  it("honors --limit", () => {
    const file = tempFile("many.json", JSON.stringify([{ n: 1 }, { n: 2 }, { n: 3 }]));
    const result = run([file, "--csv", "--limit", "2"]);
    assert.equal(result.stdout, "n\n1\n2\n");
  });

  it("prints nothing when the path matches nothing printable", () => {
    const file = tempFile("empty.json", JSON.stringify([]));
    const result = run([file, "--csv"]);
    assert.equal(result.code, 0);
    assert.equal(result.stdout, "");
  });

  it("rejects combinations with other output modes", () => {
    const file = tempFile("one.json", "{}");
    for (const flag of ["--keys", "--types", "--length", "--stats", "--paths", "--raw", "--compact"]) {
      const result = run([file, "--csv", flag]);
      assert.equal(result.code, 2, flag);
      assert.match(result.stderr, /--csv cannot be combined/);
    }
  });

  it("is documented in --help", () => {
    const result = run(["--help"]);
    assert.match(result.stdout, /--csv/);
  });
});
