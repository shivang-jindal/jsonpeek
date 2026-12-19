import { isObject, TYPE_NAMES, typeName, type JsonValue, type TypeName } from "./json.ts";

/**
 * Streaming statistics: counts documents and matched values, tracks numeric
 * min/max/average, type counts and key frequency. Memory stays proportional to
 * the number of distinct keys, not the number of lines.
 */
export class StatsAccumulator {
  documents = 0;
  matches = 0;
  missing = 0;

  private types = new Map<TypeName, number>();
  private numericCount = 0;
  private min = Infinity;
  private max = -Infinity;
  private sum = 0;
  private keys = new Map<string, number>();

  addDocument(): void {
    this.documents++;
  }

  addMatch(value: JsonValue): void {
    this.matches++;
    const type = typeName(value);
    this.types.set(type, (this.types.get(type) ?? 0) + 1);

    if (typeof value === "number") {
      this.numericCount++;
      this.sum += value;
      if (value < this.min) this.min = value;
      if (value > this.max) this.max = value;
    }

    if (isObject(value)) {
      for (const key of Object.keys(value)) {
        this.keys.set(key, (this.keys.get(key) ?? 0) + 1);
      }
    }
  }

  addMissing(): void {
    this.missing++;
  }

  format(): string {
    const lines = [
      `documents: ${this.documents}`,
      `matches: ${this.matches}`,
      `missing: ${this.missing}`,
    ];

    const types = [...this.types.entries()].sort(
      (a, b) => b[1] - a[1] || TYPE_NAMES.indexOf(a[0]) - TYPE_NAMES.indexOf(b[0]),
    );
    lines.push(types.length > 0 ? `types: ${types.map(([name, count]) => `${name} ${count}`).join(", ")}` : "types: none");

    if (this.numericCount > 0) {
      const average = this.sum / this.numericCount;
      lines.push(
        `numbers: count ${this.numericCount} min ${String(this.min)} max ${String(this.max)} avg ${formatAverage(average)}`,
      );
    } else {
      lines.push("numbers: none");
    }

    const keys = [...this.keys.entries()].sort(
      (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0),
    );
    if (keys.length === 0) {
      lines.push("keys: none");
    } else {
      lines.push("keys:");
      for (const [key, count] of keys) lines.push(`  ${key}: ${count}`);
    }

    return lines.join("\n");
  }
}

function formatAverage(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return String(Number(value.toFixed(6)));
}
