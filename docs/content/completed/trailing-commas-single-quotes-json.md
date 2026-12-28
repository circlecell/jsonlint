---
title: "Trailing Commas & Single Quotes in JSON Explained"
description: "Why RFC 8259 JSON forbids trailing commas, single quotes, and comments. Compare JSON vs JSONC vs JSON5, and fix strict parser errors cleanly."
category: foundations
priority: 25
updated: "2026-12-17"
---

If you write JavaScript, TypeScript, or Python every day, strict JSON can feel needlessly unforgiving. Adding a trailing comma after the last property in an object, writing `'active'` with single quotes, or leaving a quick `// note` comment inside a `.json` file immediately breaks `JSON.parse()`, Python's `json.loads()`, and Go's `encoding/json`.

Those restrictions are deliberate. Standard JSON is governed by **RFC 8259** (and ECMA-404), which intentionally keeps the grammar tiny, unambiguous, and identical across every programming language and network boundary.

> **Need valid strict JSON right now?** Strip comments and trailing commas from config files with [JSONC to JSON](/jsonc-to-json), auto-fix single quotes and broken syntax with [JSON Repair](/json-repair), or validate in Strict vs JSONC mode inside the [JSON Validator](/).

## Why RFC 8259 Forbids Trailing Commas, Single Quotes, and Comments

JSON was designed as a **wire interchange format**, not a hand-edited configuration language. Keeping the specification frozen since 2001 solved three real engineering problems:

1. **Zero ambiguity across languages:** In early JavaScript engines (notably IE6–IE8), `[1, 2,]` could be interpreted as a sparse array of length 3 (`[1, 2, undefined]`), whereas Python and modern JS treat it as length 2. Outlawing trailing commas completely eliminated cross-parser length bugs.
2. **No hidden parser directives in comments:** Douglas Crockford explicitly removed comments from JSON after seeing teams embed parsing instructions and build macros inside `/* ... */` comments—breaking interoperability between tools that stripped comments and tools that executed them.
3. **Single escaping rule for strings:** Supporting only straight double quotes (`"..."`) means serializers, lexers, and streaming parsers never have to track quote-delimiter state or escape apostrophes (`"don't"` needs zero escaping in JSON, unlike `'don\'t'`).

That strictness is why any parser implementing RFC 8259—whether in Rust, C, Go, Java, Python, or a browser—agrees on the exact same valid byte stream.

## Strict JSON vs. JSONC vs. JSON5

Because developers *do* love editing JSON-like files for tooling configuration, two relaxed supersets emerged: **JSONC** (JSON with Comments, popularized by VS Code and TypeScript) and **JSON5** (an ES5-inspired configuration format).

| Syntax Feature | Strict JSON (RFC 8259) | JSONC (`tsconfig.json`, VS Code) | JSON5 (`.json5`) |
|---|---|---|---|
| Double-quoted strings & keys (`"a": "b"`) | Required | Required | Allowed |
| Single-quoted strings (`'value'`) | Invalid ([E010](/errors/E010)) | Invalid ([E010](/errors/E010)) | Allowed |
| Unquoted identifier keys (`port: 8080`) | Invalid ([E022](/errors/E022)) | Invalid ([E022](/errors/E022)) | Allowed |
| Line comments (`// ...`) | Invalid ([E021](/errors/E021)) | Allowed | Allowed |
| Block comments (`/* ... */`) | Invalid ([E021](/errors/E021)) | Allowed | Allowed |
| Trailing commas (`[1, 2,]`) | Invalid ([E008](/errors/E008)) | Usually allowed | Allowed |
| Leading decimal / plus (`.5`, `+10`) | Invalid ([E012](/errors/E012)) | Invalid ([E012](/errors/E012)) | Allowed |
| `Infinity`, `-Infinity`, `NaN` | Invalid ([E031](/errors/E031)) | Invalid ([E031](/errors/E031)) | Allowed |
| Hexadecimal numbers (`0xFF`) | Invalid | Invalid | Allowed |
| Native `JSON.parse()` support | Yes (universal) | No (requires JSONC parser) | No (requires JSON5 parser) |

Notice an important distinction that trips up many teams: **JSONC still requires double quotes for keys and strings.** Files like `tsconfig.json`, `wrangler.jsonc`, and `.vscode/settings.json` allow comments and trailing commas, but single quotes and unquoted keys remain syntax errors even in JSONC mode.

## Common Syntax Violations and How to Fix Them

### 1. Trailing Commas in Objects and Arrays ([Error E008](/errors/E008))

Trailing commas make Git diffs cleaner in TypeScript and Python, so developers naturally type them in JSON files too:

```jsonc
// Invalid in strict JSON (Error E008: Trailing comma)
{
  "name": "jsonlint-worker",
  "retries": 3,
  "regions": [
    "us-east-1",
    "eu-west-1",
  ],
}
```

Remove the comma after the final element of every object and array—and watch out for accidental leading commas left after deleting the first property ([Error E007](/errors/E007)):

```json
{
  "name": "jsonlint-worker",
  "retries": 3,
  "regions": [
    "us-east-1",
    "eu-west-1"
  ]
}
```

If Prettier is formatting your repository, Prettier automatically keeps trailing commas out of `.json` files while respecting JSONC conventions only when explicitly configured (`"trailingComma": "none"` for `.json` overrides).

### 2. Single Quotes and Typographic Smart Quotes ([Error E010](/errors/E010) & [Error E011](/errors/E011))

Single-quoted payloads usually come from three sources: logging a Python dictionary with `print(data)` instead of `json.dumps(data)`, hand-writing JSON inside a double-quoted bash string, or copying an object literal out of JavaScript source code.

```javascript
// Invalid JSON (single quotes trigger Error E010)
const bad = "{'env': 'production', 'debug': false}";

// Valid RFC 8259 JSON (double quotes on keys and string values)
const good = '{"env": "production", "debug": false}';
const config = JSON.parse(good);
```

A subtler cousin is the **smart quote** (`“` `”` `‘` `’`) pasted from Slack, Notion, or Google Docs. To a JSON parser, curly quotes are ordinary Unicode letters, not string delimiters, causing [Error E011](/errors/E011). Always use straight ASCII double quotes (`U+0022`).

### 3. Comments and Unquoted Object Keys ([Error E021](/errors/E021) & [Error E022](/errors/E022))

Comments break strict parsers immediately—and unclosed block comments (`/* ...` without `*/`, [Error E020](/errors/E020)) swallow the rest of the file:

```json5
// Valid JSON5, invalid in strict RFC 8259 JSON
{
  // API timeout in milliseconds
  timeoutMs: 5000,
  retries: 2,
}
```

Convert it to valid strict JSON by removing comments, quoting every key in double quotes, and dropping the trailing comma:

```json
{
  "timeoutMs": 5000,
  "retries": 2
}
```

For deeper workarounds when a team needs documentation inside strict JSON files (such as `$comment` in JSON Schema), see our [Comments in JSON Guide](/json-comments).

## Fixing Relaxed JSON Programmatically

### Converting JSONC Configs in Node.js

Never strip `//` comments with a naive regular expression like `text.replace(/\/\/.*/g, '')`—it will corrupt URLs such as `"https://jsonlint.com"` right inside string literals! Instead, use a real tokenizer like `@jsonlint/core` (which supports `mode: 'jsonc'`) or Microsoft's `jsonc-parser`:

```javascript
import { parse } from '@jsonlint/core';

const tsconfigRaw = `{
  // Strict TypeScript compiler settings
  "compilerOptions": {
    "target": "ES2022",
    "strict": true,
  },
}`;

// Safely parses comments and trailing commas without touching URLs inside strings
const config = parse(tsconfigRaw, { mode: 'jsonc' });
const strictJson = JSON.stringify(config, null, 2);
```

In the browser, paste any `tsconfig.json` or VS Code settings file into [JSONC to JSON](/jsonc-to-json) to strip comments and trailing commas safely without mangling string contents.

### Fixing Broken JSON From Logs or LLMs

When you receive semi-structured text containing single quotes, unquoted keys, trailing commas, or missing closing brackets (common in LLM outputs and legacy log lines), run it through [JSON Repair](/json-repair) in the browser or use the `jsonrepair` npm package in Node.js:

```javascript
import { jsonrepair } from 'jsonrepair';

const messy = "{ name: 'Ada', tags: ['json', 'schema',], active: true }";
const repaired = jsonrepair(messy);
// '{"name": "Ada", "tags": ["json", "schema"], "active": true}'
const data = JSON.parse(repaired);
```

Use repair utilities for recovery and debugging—never as a silent substitute for fixing a broken serializer at the API producer.

## When to Choose Strict JSON vs. JSONC vs. JSON5 vs. YAML

- **API payloads, webhooks, databases, and JSONL logs:** Always emit **strict RFC 8259 JSON**. Every HTTP client, database (see our [JSON vs JSONB guide](/json-vs-jsonb) for PostgreSQL), and edge proxy expects it.
- **Editor and compiler configs (`tsconfig.json`, `wrangler.jsonc`, `.vscode/*.json`):** Use **JSONC** when the consuming tool explicitly documents JSONC support, and prefer the `.jsonc` extension so linters know comments are intentional.
- **Human-edited app configuration:** If you need comments, multiline text, and clean diffs without brittle custom parsers, compare [YAML vs JSON](/json-vs-yaml) or TOML ([JSON to TOML](/json-to-toml)) rather than forcing non-standard JSON5 across tools that do not support it.

## Frequently Asked Questions

### Why does VS Code allow trailing commas in `tsconfig.json` but reject them in `package.json`?

VS Code associates `tsconfig.json` and `.vscode/settings.json` with the **JSON with Comments (JSONC)** language mode because TypeScript and VS Code both use comment-tolerant parsers. `package.json`, however, is parsed by Node.js and npm using strict `JSON.parse()`, so VS Code flags comments and trailing commas in `package.json` as errors.

### Are trailing commas ever allowed in standard JSON?

No. Neither RFC 8259 nor ECMA-404 permits trailing commas in arrays or objects. Any parser that accepts them is operating in a non-standard extension mode (such as JSONC or JSON5).

### Can I safely convert single quotes to double quotes with `.replace(/'/g, '"')`?

No. A global string replacement corrupts apostrophes inside values (turning `"O'Reilly"` into invalid `"O"Reilly"`) and fails to escape existing double quotes inside single-quoted strings. Use a lexer-aware parser or [JSON Repair](/json-repair) instead.

## Related Tools and Guides

- [JSONC to JSON Converter](/jsonc-to-json) — Safely strip `//` comments, `/* */` blocks, and trailing commas
- [JSON Repair](/json-repair) — Auto-fix single quotes, unquoted keys, and trailing commas in one click
- [JSON Validator](/) — Lint strict RFC 8259 JSON and JSONC with detailed error codes
- [JSON Formatter](/json-formatter) — Pretty-print and standardize indentation across valid JSON files
- [Comments in JSON: Why Invalid & Workarounds](/json-comments) — Safe documentation patterns for JSON configs
- [Fix JSON.parse: Unexpected Character at Line 1](/json-parse-unexpected-character) — Debug browser parse errors fast
- [Error E008: Trailing Comma Reference](/errors/E008) — Detailed diagnostic reference for trailing commas
