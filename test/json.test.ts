import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DataError } from "../src/errors.ts";
import {
  describeJsonSyntaxError,
  JsonSyntaxError,
  parseJsonDocument,
  parseJsonText,
} from "../src/json.ts";

describe("parseJsonText", () => {
  it("parses every JSON value type", () => {
    assert.deepEqual(parseJsonText('{"a":[1,true,null,"x"],"b":{"c":-2.5e2}}'), {
      a: [1, true, null, "x"],
      b: { c: -250 },
    });
  });

  it("handles escapes and unicode sequences", () => {
    assert.equal(parseJsonText('"a\\n\\u00e9\\""'), 'a\né"');
  });

  it("keeps __proto__ as an ordinary own key", () => {
    const value = parseJsonText('{"__proto__":{"polluted":true}}');
    assert.equal(Object.getPrototypeOf(value), Object.prototype);
    assert.deepEqual(Object.keys(value as object), ["__proto__"]);
  });

  it("strips a UTF-8 BOM", () => {
    assert.deepEqual(parseJsonText('\uFEFF{"a":1}'), { a: 1 });
  });

  it("rejects trailing content", () => {
    assert.throws(() => parseJsonText('{"a":1} garbage'), JsonSyntaxError);
  });

  it("rejects trailing commas", () => {
    assert.throws(() => parseJsonText('{"a":1,}'), JsonSyntaxError);
    assert.throws(() => parseJsonText("[1,]"), JsonSyntaxError);
  });

  it("rejects unterminated strings", () => {
    assert.throws(() => parseJsonText('"never ends'), /unterminated string/);
  });

  it("rejects raw control characters in strings", () => {
    assert.throws(() => parseJsonText('"line\nbreak"'), /control character/);
  });

  it("rejects invalid escapes", () => {
    assert.throws(() => parseJsonText('"\\q"'), /invalid escape/);
    assert.throws(() => parseJsonText('"\\u12"'), /unicode escape/);
  });

  it("rejects numbers with leading zeros", () => {
    assert.throws(() => parseJsonText("01"), JsonSyntaxError);
  });

  it("rejects nesting beyond the depth limit", () => {
    const text = "[".repeat(1001) + "]".repeat(1001);
    assert.throws(() => parseJsonText(text), /maximum depth/);
  });
});

describe("parseJsonDocument", () => {
  it("parses a document", () => {
    assert.deepEqual(parseJsonDocument('{"ok":true}', "data.json"), { ok: true });
  });

  it("reports invalid JSON with line and column", () => {
    const text = '{\n  "a": 1,\n  "b": oops\n}';
    assert.throws(
      () => parseJsonDocument(text, "bad.json"),
      (error: unknown) => {
        assert.ok(error instanceof DataError);
        assert.match(error.message, /^invalid JSON in bad\.json: /);
        assert.match(error.message, /line 3, column 8/);
        return true;
      },
    );
  });

  it("reports empty input at line 1, column 1", () => {
    assert.throws(() => parseJsonDocument("", "empty.json"), /unexpected end of input \(line 1, column 1\)/);
  });

  it("describes a syntax error relative to its text", () => {
    try {
      parseJsonText('{\n  "a": 1,\n  "b": }');
      assert.fail("expected a syntax error");
    } catch (error) {
      assert.ok(error instanceof JsonSyntaxError);
      const detail = describeJsonSyntaxError(error, '{\n  "a": 1,\n  "b": }');
      assert.equal(detail.line, 3);
      assert.equal(detail.column, 8);
      assert.match(detail.message, /unexpected character/);
    }
  });
});
