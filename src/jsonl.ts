import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { DataError } from "./errors.ts";
import { describeJsonSyntaxError, JsonSyntaxError, parseJsonText, type JsonValue } from "./json.ts";

/**
 * Stream a JSONL/NDJSON source one line at a time. Each non-empty line is parsed
 * as an independent document and handed to `onValue`; nothing is buffered.
 *
 * Returns the number of documents parsed.
 */
export async function forEachJsonLine(
  stream: Readable,
  label: string,
  onValue: (value: JsonValue, line: number) => void | Promise<void>,
): Promise<number> {
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  let lineNumber = 0;
  let documents = 0;
  let first = true;

  try {
    for await (let raw of lines) {
      lineNumber++;
      if (first) {
        raw = raw.replace(/^\uFEFF/, "");
        first = false;
      }
      const text = raw;
      if (text.trim() === "") continue;

      let value: JsonValue;
      try {
        value = parseJsonText(text);
      } catch (error) {
        if (!(error instanceof JsonSyntaxError)) throw error;
        const detail = describeJsonSyntaxError(error, text);
        throw new DataError(
          `invalid JSON in ${label} at line ${lineNumber}: ${detail.message} (column ${detail.column})`,
        );
      }

      documents++;
      await onValue(value, lineNumber);
    }
  } catch (error) {
    if (error instanceof DataError) throw error;
    throw new DataError(`cannot read ${label}: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    lines.close();
  }

  return documents;
}
