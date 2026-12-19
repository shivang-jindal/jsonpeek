import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import type { Readable } from "node:stream";
import { DataError } from "./errors.ts";

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function describeFileError(error: unknown): string {
  if (error !== null && typeof error === "object" && "code" in error) {
    const code = String((error as { code?: unknown }).code);
    if (code === "ENOENT") return "no such file";
    if (code === "EACCES") return "permission denied";
    if (code === "EISDIR") return "it is a directory";
  }
  return error instanceof Error ? error.message : String(error);
}

/** Read a whole document from a file, or from stdin when `file` is omitted or "-". */
export async function readAllText(file: string | undefined): Promise<{ text: string; label: string }> {
  if (file === undefined || file === "-") {
    return { text: await readStdin(), label: "stdin" };
  }
  try {
    return { text: await readFile(file, "utf8"), label: file };
  } catch (error) {
    throw new DataError(`cannot read "${file}": ${describeFileError(error)}`);
  }
}

/** Open a line stream from a file, or stdin when `file` is omitted or "-". */
export async function openLineStream(file: string | undefined): Promise<{ stream: Readable; label: string }> {
  if (file === undefined || file === "-") {
    return { stream: process.stdin, label: "stdin" };
  }
  try {
    const info = await stat(file);
    if (info.isDirectory()) throw new DataError(`cannot read "${file}": it is a directory`);
  } catch (error) {
    if (error instanceof DataError) throw error;
    throw new DataError(`cannot read "${file}": ${describeFileError(error)}`);
  }
  return { stream: createReadStream(file, { encoding: "utf8" }), label: file };
}
