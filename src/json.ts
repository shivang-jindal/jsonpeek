import { DataError } from "./errors.ts";

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

export type JsonObject = { [key: string]: JsonValue };

export type TypeName = "object" | "array" | "string" | "number" | "boolean" | "null";

/** Fixed order used whenever types are listed, so output is stable. */
export const TYPE_NAMES: TypeName[] = ["object", "array", "string", "number", "boolean", "null"];

export function isObject(value: JsonValue): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function typeName(value: JsonValue): TypeName {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "object") return "object";
  return typeof value;
}

const MAX_DEPTH = 1000;

export class JsonSyntaxError extends SyntaxError {
  index: number;

  constructor(message: string, index: number) {
    super(message);
    this.name = "JsonSyntaxError";
    this.index = index;
  }
}

/**
 * A strict JSON parser that always knows where it failed. JSON.parse errors
 * sometimes omit a position entirely, which makes line numbers impossible.
 */
class Parser {
  private index = 0;
  private depth = 0;
  private readonly text: string;

  constructor(text: string) {
    this.text = text;
  }

  parse(): JsonValue {
    this.skipWhitespace();
    if (this.index >= this.text.length) this.fail("unexpected end of input");
    const value = this.parseValue();
    this.skipWhitespace();
    if (this.index < this.text.length) {
      this.fail(`unexpected character ${JSON.stringify(this.text[this.index])} after the document`);
    }
    return value;
  }

  private fail(message: string): never {
    throw new JsonSyntaxError(message, this.index);
  }

  private enter(): void {
    this.depth++;
    if (this.depth > MAX_DEPTH) this.fail(`nesting exceeds the maximum depth of ${MAX_DEPTH}`);
  }

  private leave(): void {
    this.depth--;
  }

  private skipWhitespace(): void {
    while (this.index < this.text.length) {
      const character = this.text[this.index];
      if (character === " " || character === "\t" || character === "\n" || character === "\r") this.index++;
      else break;
    }
  }

  private parseValue(): JsonValue {
    const character = this.text[this.index];
    if (character === "{") return this.parseObject();
    if (character === "[") return this.parseArray();
    if (character === '"') return this.parseString();
    if (character === "t") return this.parseLiteral("true", true);
    if (character === "f") return this.parseLiteral("false", false);
    if (character === "n") return this.parseLiteral("null", null);
    if (character === "-" || (character !== undefined && character >= "0" && character <= "9")) {
      return this.parseNumber();
    }
    if (character === undefined) return this.fail("unexpected end of input");
    return this.fail(`unexpected character ${JSON.stringify(character)}`);
  }

  private parseLiteral<T extends JsonValue>(word: string, value: T): T {
    if (!this.text.startsWith(word, this.index)) this.fail(`invalid literal, expected "${word}"`);
    this.index += word.length;
    return value;
  }

  private parseObject(): JsonValue {
    this.enter();
    this.index++;
    const object: { [key: string]: JsonValue } = {};
    this.skipWhitespace();

    if (this.text[this.index] === "}") {
      this.index++;
      this.leave();
      return object;
    }

    while (true) {
      this.skipWhitespace();
      if (this.text[this.index] !== '"') this.fail("expected a double-quoted object key");
      const key = this.parseString();
      this.skipWhitespace();
      if (this.text[this.index] !== ":") this.fail('expected ":" after object key');
      this.index++;
      this.skipWhitespace();
      const value = this.parseValue();

      if (key === "__proto__") {
        Object.defineProperty(object, key, { value, enumerable: true, configurable: true, writable: true });
      } else {
        object[key] = value;
      }

      this.skipWhitespace();
      const character = this.text[this.index];
      if (character === ",") {
        this.index++;
        continue;
      }
      if (character === "}") {
        this.index++;
        break;
      }
      if (character === undefined) this.fail("unexpected end of input in object");
      this.fail("expected ',' or '}' in object");
    }

    this.leave();
    return object;
  }

  private parseArray(): JsonValue {
    this.enter();
    this.index++;
    const array: JsonValue[] = [];
    this.skipWhitespace();

    if (this.text[this.index] === "]") {
      this.index++;
      this.leave();
      return array;
    }

    while (true) {
      this.skipWhitespace();
      array.push(this.parseValue());
      this.skipWhitespace();
      const character = this.text[this.index];
      if (character === ",") {
        this.index++;
        continue;
      }
      if (character === "]") {
        this.index++;
        break;
      }
      if (character === undefined) this.fail("unexpected end of input in array");
      this.fail("expected ',' or ']' in array");
    }

    this.leave();
    return array;
  }

  private parseString(): string {
    this.index++;
    let result = "";

    while (true) {
      const character = this.text[this.index];
      if (character === undefined) this.fail("unterminated string");
      if (character === '"') {
        this.index++;
        return result;
      }

      if (character === "\\") {
        this.index++;
        const escape = this.text[this.index];
        if (escape === undefined) this.fail("unterminated escape sequence");
        switch (escape) {
          case '"':
            result += '"';
            break;
          case "\\":
            result += "\\";
            break;
          case "/":
            result += "/";
            break;
          case "b":
            result += "\b";
            break;
          case "f":
            result += "\f";
            break;
          case "n":
            result += "\n";
            break;
          case "r":
            result += "\r";
            break;
          case "t":
            result += "\t";
            break;
          case "u": {
            const hex = this.text.slice(this.index + 1, this.index + 5);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) this.fail("invalid unicode escape");
            result += String.fromCharCode(Number.parseInt(hex, 16));
            this.index += 4;
            break;
          }
          default:
            this.fail(`invalid escape sequence "\\${escape}"`);
        }
        this.index++;
        continue;
      }

      if (character.charCodeAt(0) < 0x20) this.fail("unescaped control character in string");
      result += character;
      this.index++;
    }
  }

  private parseNumber(): number {
    const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(this.text.slice(this.index));
    if (!match) this.fail("invalid number");
    this.index += match[0].length;
    return Number(match[0]);
  }
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Parse JSON text. Throws JsonSyntaxError (with an index) on invalid input. */
export function parseJsonText(text: string): JsonValue {
  return new Parser(stripBom(text)).parse();
}

export interface JsonSyntaxDetails {
  message: string;
  line: number;
  column: number;
}

export function describeJsonSyntaxError(error: JsonSyntaxError, text: string): JsonSyntaxDetails {
  const index = Math.min(Math.max(error.index, 0), text.length);
  const before = text.slice(0, index);
  const line = before.split("\n").length;
  const column = index - before.lastIndexOf("\n");
  return { message: error.message, line, column };
}

/** Parse a whole JSON document, turning syntax errors into a clear, located message. */
export function parseJsonDocument(text: string, label: string): JsonValue {
  const clean = stripBom(text);
  try {
    return new Parser(clean).parse();
  } catch (error) {
    if (error instanceof JsonSyntaxError) {
      const detail = describeJsonSyntaxError(error, clean);
      throw new DataError(
        `invalid JSON in ${label}: ${detail.message} (line ${detail.line}, column ${detail.column})`,
      );
    }
    throw error;
  }
}
