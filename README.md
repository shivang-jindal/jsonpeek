# jsonpeek

A free, open-source JSON viewer for the terminal. Query, explore and summarize
JSON and JSONL without a browser, an account, or a dependency tree.

`jsonpeek` is a small replacement for paid JSON viewers and explorers: point it
at a file, ask for a path, and get exactly the values you want. It also streams
JSONL/NDJSON line by line, so a multi-gigabyte log file never has to fit in
memory.

- Zero dependencies. Node 24 runs the TypeScript directly.
- Query with keys, indexes and wildcards: `a.b`, `a[0].b`, `[*].name`.
- Explore: `--keys`, `--types`, `--length`, `--stats`, `--paths`, `--csv`, `--limit`.
- Stream: JSONL/NDJSON from a file or stdin, with no buffering.
- Honest errors: invalid JSON reports the line and column; a missing path lists
  the available keys at the deepest valid node.

## Requirements

Node.js 24 or newer.

## Install

```sh
git clone https://github.com/shivang-jindal/jsonpeek.git
cd jsonpeek
npm link        # exposes the `jsonpeek` command
```

Or run it without installing:

```sh
node src/cli.ts data.json
```

## Usage

```
jsonpeek <file> [path] [options]
jsonpeek - [path] [options] < data.json
cat data.json | jsonpeek [path] [options]
```

`path` is optional; without it the whole document is printed. `-` means stdin.
When stdin is piped and the first argument is not an existing file (and does not
look like one), it is treated as the path: `cat data.json | jsonpeek a.b`.

### Path syntax

| Path        | Meaning                                              |
| ----------- | ---------------------------------------------------- |
| `a.b`       | key `a`, then key `b`                                 |
| `a[0].b`    | key `a`, array index `0`, then key `b`                |
| `[*].name`  | every array item (or object value), then key `name`  |
| `a[*]`      | every item of array `a`                              |
| `*`         | every value at the current level                     |

Wildcards expand over arrays and objects. A wildcard may skip branches that do
not contain the next segment; a failure is reported only when nothing matched.

### Options

| Flag        | What it does                                                        |
| ----------- | ------------------------------------------------------------------- |
| `--keys`    | list keys and types at the path                                      |
| `--types`   | type summary of the document (counts, total, max depth)              |
| `--length`  | print the length of each match                                       |
| `--stats`   | stream statistics: documents, matches, numeric min/max/avg, key frequency |
| `--paths`   | print the path of each match instead of its value                    |
| `--csv`     | print matches as CSV rows (object keys become columns, arrays expand) |
| `--limit <n>` | print at most n matches per document (rows with `--csv`)           |
| `--compact` | print JSON on one line                                              |
| `--raw`     | print strings without quotes                                        |
| `--jsonl`   | treat input as JSONL/NDJSON (one document per line)                  |
| `-h, --help` | show help                                                          |
| `-v, --version` | print the version                                              |

Files ending in `.jsonl` or `.ndjson` are streamed as JSONL automatically.

### CSV output

`--csv` turns matches into spreadsheet rows, for piping into `column -s, -t`, a
database import or a spreadsheet:

```sh
$ jsonpeek users.json 'users[*]' --csv
id,name,city
1,Ada,Berlin
2,Bob,Paris
```

- An array match expands to one row per element, so `users` and `users[*]`
  give the same rows.
- Object keys become columns in first-appearance order; a row missing a key
  gets an empty cell.
- Scalar rows use a `value` column. Nested objects and arrays are JSON-encoded
  in their cell.
- Cells are quoted RFC 4180-style (comma, quote or line break). `null` and a
  missing key both become an empty cell.
- `--csv` cannot be combined with `--keys`, `--types`, `--length`, `--stats`,
  `--paths`, `--raw` or `--compact`.

## Examples

Given `sample.json`:

```json
{
  "name": "jsonpeek",
  "tags": ["json", "cli", "streaming"],
  "nested": {
    "items": [
      { "id": 1, "name": "alpha" },
      { "id": 2, "name": "beta" }
    ],
    "meta": { "active": true, "owner": null }
  }
}
```

```console
$ jsonpeek sample.json nested.items[*].name
"alpha"
"beta"

$ jsonpeek sample.json nested.items[*].name --paths
nested.items[0].name
nested.items[1].name
nested.items[2].name

$ jsonpeek sample.json 'nested.items[*]' --limit 1 --compact
{"id":1,"name":"alpha","price":10}

$ jsonpeek sample.json nested.meta --keys
active: boolean
owner: null

$ jsonpeek sample.json tags --length
3

$ jsonpeek sample.json --types
object: 6
array: 3
string: 7
number: 8
boolean: 1
null: 1
total: 26
max depth: 5

$ jsonpeek sample.json nested.nope
jsonpeek: path not found: nested.nope
  at nested (object): key "nope" not found
  available: items, meta
```

(Exit code 1 for the last one.)

### Streams

```console
$ jsonpeek events.jsonl value --stats
documents: 3
matches: 3
missing: 0
types: number 3
numbers: count 3 min 5 max 25 avg 15
keys: none
```

`--stats` tolerates documents where the path is missing (it counts them under
`missing`) and keeps a running min/max/average for numeric matches. Without a
path it also counts the top-level keys of each document; with a path it counts
the keys of the matched objects.

`--types` aggregates type counts across the stream, and `--keys` builds a union
schema of key names and their possible types (`price: null | number`).

## Errors and exit codes

| Code | Meaning                                               |
| ---- | ----------------------------------------------------- |
| `0`  | success                                               |
| `1`  | invalid JSON, unreadable file, or path not found       |
| `2`  | bad usage (unknown flag, conflicting modes, bad path)  |

Invalid JSON in a file or on stdin:

```
jsonpeek: invalid JSON in data.json: unexpected character "o" (line 3, column 8)
```

Invalid JSONL reports the line:

```
jsonpeek: invalid JSON in events.jsonl at line 2: unexpected end of input in object (column 8)
```

## How it works

Everything is plain TypeScript against Node's standard library: a strict JSON
parser that tracks error positions, a small path resolver, and `node:readline`
for JSONL streaming. There is nothing to install and nothing to audit beyond
this repository.

## Limits

- Whole JSON documents are read into memory. Only JSONL/NDJSON is streamed.
- JSONL means one document per line; multi-line JSON documents are not supported
  in stream mode.
- Paths can address keys that contain dots or brackets only indirectly; there is
  no quoted-key selector yet.
- String lengths count UTF-16 code units, not grapheme clusters.
- Nesting is capped at 1000 levels, with a clear error beyond that.
- Numbers are IEEE 754 doubles, so integers beyond 2^53 lose precision (same as
  `JSON.parse`). Duplicate object keys keep the last value.
- In stream mode output is incremental: an error late in the stream does not
  retract what was already printed.
- Multiple matches are printed one after another, not wrapped in an array.
- `--keys`, `--types`, `--length` and `--stats` ignore `--compact`/`--raw`; those
  formatting flags only affect the default query output. `--paths` replaces the
  value in query output, so it also ignores `--compact`/`--raw`.
- `--limit` caps matches per document; with `--stats` it caps what is counted
  into the numbers, while `documents` and `missing` still cover every line.
- `--csv` buffers its rows: the header is the union of every key, so it is only
  known after the last row. Long JSONL streams cost memory in CSV mode.
- No JSON5, comments or trailing commas.

## Development

```sh
npm test        # node --test, no install needed
```

Tests cover path parsing and resolution, the JSON parser, formatting, stats and
the CLI end to end (run as a real subprocess against fixture files).

## License

MIT
