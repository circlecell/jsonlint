---
title: "JSONL Guide for LLM Batch & Fine-Tuning APIs"
description: "Format and validate JSONL files for OpenAI Batch API, fine-tuning, and Anthropic Message Batches. Avoid unescaped newlines, token overruns, and bad lines."
category: languages
priority: 38
updated: "2026-12-16"
---

LLM batch inference and fine-tuning APIs standardize on **JSONL (JSON Lines)**—one complete, compact JSON object per line separated by `\n`. Line-delimited JSON lets providers stream and shard tens of thousands of prompts without loading one massive JSON array into memory. However, one malformed line—an unescaped newline, a stray comma, or a UTF-8 BOM—can reject an entire batch or training upload.

> **Validate your JSONL before uploading:** Check every line for syntax errors and convert between JSON arrays and JSONL with [JSONL Validator & Converter](/jsonl-validator), escape multiline prompts safely in [JSON Escape](/json-escape), and estimate batch cost in [JSON Token Counter](/json-token-counter).

## Exact JSONL Line Schemas by Provider

Every record must live on **one physical line** (never pretty-print objects across multiple lines).

### 1. OpenAI Batch API (`/v1/chat/completions`)

Each line wraps a single request with a unique `custom_id`, HTTP `method`, target `url`, and request `body`:

```json
{"custom_id":"ticket-001","method":"POST","url":"/v1/chat/completions","body":{"model":"gpt-4o-mini","messages":[{"role":"system","content":"Classify support tickets as JSON."},{"role":"user","content":"Double charged on invoice #8821."}],"max_completion_tokens":200}}
{"custom_id":"ticket-002","method":"POST","url":"/v1/chat/completions","body":{"model":"gpt-4o-mini","messages":[{"role":"system","content":"Classify support tickets as JSON."},{"role":"user","content":"App crashes when exporting CSV."}],"max_completion_tokens":200}}
```

Verify three rules before uploading:
- **`custom_id` must be unique** across the file—output lines can return out of order, so `custom_id` is your join key.
- **One endpoint per batch:** every line must share the same `url` (e.g., `/v1/chat/completions` or `/v1/embeddings`).
- **File caps:** up to 50,000 requests and 200 MB per input `.jsonl` file.

### 2. OpenAI Chat Fine-Tuning (`messages` Array)

Supervised fine-tuning files place one training conversation per line under `messages`:

```json
{"messages":[{"role":"system","content":"You are a concise SQL assistant."},{"role":"user","content":"Count active users by country."},{"role":"assistant","content":"SELECT country, COUNT(*) FROM users WHERE active = TRUE GROUP BY country;"}]}
{"messages":[{"role":"system","content":"You are a concise SQL assistant."},{"role":"user","content":"Find orders over $500 this week."},{"role":"assistant","content":"SELECT id, total_cents FROM orders WHERE total_cents > 50000;"}]}
```

Every row must include at least one `assistant` message with non-empty content (or a tool call). In multi-turn examples, set `"weight": 0` on earlier assistant turns and `"weight": 1` on the target turn so training focuses on the final answer.

### 3. Anthropic Message Batches

Anthropic Message Batches pair each request with a unique `custom_id` and a `params` object containing standard Messages API fields (`model`, `max_tokens`, optional `system`, and `messages`). Anthropic returns batch results directly as `.jsonl`, and keeping your input queue in `.jsonl` makes streaming and auditing large jobs straightforward:

```json
{"custom_id":"doc-101","params":{"model":"claude-sonnet-4-20250514","max_tokens":512,"system":"Extract action items as JSON.","messages":[{"role":"user","content":"Ship v2.1 docs by Friday and rotate staging keys."}]}}
{"custom_id":"doc-102","params":{"model":"claude-sonnet-4-20250514","max_tokens":512,"system":"Extract action items as JSON.","messages":[{"role":"user","content":"Review Q4 invoice discrepancies with finance."}]}}
```

Each output line contains `custom_id` plus `result` (`succeeded`, `errored`, `canceled`, or `expired`), letting you stream-parse outcomes line by line.

## Top 5 Causes of Rejected LLM JSONL Files

### 1. Unescaped Newlines Inside Prompts

Because literal newlines separate records, inserting a raw line break inside a prompt splits one JSON object into two broken lines. Escape every internal line break as `\n`:

```text
# Bad: raw newline breaks the JSONL record
{"messages":[{"role":"user","content":"Line one
Line two"}]}

# Fixed: escaped \n stays on one physical line
{"messages":[{"role":"user","content":"Line one\nLine two"}]}
```

Always serialize with `json.dumps()` or `JSON.stringify()`. For quick manual escaping, use [JSON Escape](/json-escape), or unwrap double-escaped prompt strings with the [JSON unescape tool](/json-unescape).

### 2. Trailing Commas or Array Brackets

Copying records from a regular `.json` array leaves `[`, `]`, and trailing commas after each line:

```text
# Bad: JSON array syntax fails JSONL parsers
[
{"custom_id":"req-1","method":"POST","url":"/v1/chat/completions","body":{}},
{"custom_id":"req-2","method":"POST","url":"/v1/chat/completions","body":{}}
]
```

Convert JSON arrays into clean JSONL in one click with the [JSONL Validator & Converter](/jsonl-validator).

### 3. UTF-8 BOM or Mixed Line Endings

Excel and PowerShell often prepend a UTF-8 BOM (`0xEF 0xBB 0xBF`), causing line 1 to fail strict server parsers. Always write UTF-8 without BOM and Unix `\n` line endings.

### 4. Exceeding File Size, Line Count, or Token Limits

Files exceeding provider size caps (such as 200 MB or 50,000 lines) are rejected outright, and fine-tuning rows exceeding the model's context window are silently truncated or dropped. Check long prompts with [JSON Token Counter](/json-token-counter) and shard large jobs into 10,000–25,000-line files.

### 5. Blank Lines, Duplicate `custom_id`s, or Truncated Last Lines

Empty lines mid-file, duplicate `custom_id` values, or a crashed writer leaving a partial final object will fail batch ingestion. Validate every finished file before calling the upload endpoint.

## Streaming JSONL Writers (Python & Node.js)

### Python Streaming Writer and Validator

Write compact single-line records directly to disk and validate syntax, BOM absence, and unique `custom_id`s before uploading:

```python
import json
from pathlib import Path
from typing import Iterable


def write_batch_jsonl(records: Iterable[dict], path: Path) -> int:
    count = 0
    with path.open("w", encoding="utf-8", newline="\n") as f:
        for record in records:
            f.write(json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n")
            count += 1
    return count


def validate_batch_jsonl(path: Path) -> int:
    seen: set[str] = set()
    with path.open("r", encoding="utf-8") as f:
        for line_no, raw in enumerate(f, start=1):
            if line_no == 1 and raw.startswith("\ufeff"):
                raise ValueError("Line 1 has a UTF-8 BOM; re-save as plain UTF-8")
            line = raw.rstrip("\r\n")
            if not line:
                raise ValueError(f"Line {line_no} is blank")
            obj = json.loads(line)
            cid = obj.get("custom_id")
            if cid:
                if cid in seen:
                    raise ValueError(f"Duplicate custom_id on line {line_no}: {cid!r}")
                seen.add(cid)
    return line_no
```

### Node.js Streaming Writer and Line Validator

Handle backpressure cleanly when writing large batches in Node.js, then stream-validate with `readline`:

```javascript
import fs from "node:fs";
import readline from "node:readline";

export async function writeJsonl(records, outputPath) {
  const stream = fs.createWriteStream(outputPath, { encoding: "utf8" });
  for (const record of records) {
    if (!stream.write(`${JSON.stringify(record)}\n`)) {
      await new Promise((resolve) => stream.once("drain", resolve));
    }
  }
  await new Promise((resolve, reject) => {
    stream.end(resolve);
    stream.on("error", reject);
  });
}

export async function validateJsonl(filePath) {
  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });
  const seen = new Set();
  let lineNo = 0;

  for await (const line of rl) {
    lineNo += 1;
    if (lineNo === 1 && line.startsWith("\uFEFF")) throw new Error("UTF-8 BOM on line 1");
    if (!line.trim()) throw new Error(`Blank line at ${lineNo}`);
    const obj = JSON.parse(line);
    if (obj.custom_id && seen.has(obj.custom_id)) {
      throw new Error(`Duplicate custom_id on line ${lineNo}`);
    }
    if (obj.custom_id) seen.add(obj.custom_id);
  }
  return lineNo;
}
```

## Pre-Upload Checklist

1. **Validate every line** in [JSONL Validator & Converter](/jsonl-validator) or your local validator.
2. **Confirm UTF-8 without BOM** and Unix `\n` endings.
3. **Verify unique `custom_id` values** and required keys (`messages`, `model`, `max_tokens`).
4. **Spot-check token lengths** in [JSON Token Counter](/json-token-counter) to avoid truncation.
5. **Submit a 5-line canary batch** before uploading 50,000 rows, and if your batch asks models for structured records, review how to [validate and repair LLM JSON with JSON Schema](/validate-and-repair-llm-json-with-schema) on the outputs.

## Frequently Asked Questions

### Can a JSONL prompt include code blocks or multiple paragraphs?

Yes—as long as internal line breaks are escaped as `\n` inside the string literal. `json.dumps()` and `JSON.stringify()` escape newlines automatically.

### Why does my `.jsonl` file fail in a regular JSON validator?

Standard JSON allows only one top-level value per document. Use a line-aware tool like [JSONL Validator & Converter](/jsonl-validator) instead of a single-document validator.

### How do I convert a JSON array into JSONL?

Paste the array into [JSONL Validator & Converter](/jsonl-validator) to export `.jsonl` in one click, or run `jq -c '.[]' input.json > batch.jsonl`.

## Related Tools and Guides

- [JSONL Validator & Converter](/jsonl-validator) — Validate every JSONL line and convert to or from JSON arrays
- [JSON Escape Tool](/json-escape) — Escape multiline prompts and special characters safely
- [JSON Token Counter](/json-token-counter) — Estimate token counts for prompts and batch rows
- [JSON Lines (JSONL) & NDJSON Format Guide](/json-lines) — Core format rules and streaming patterns
- [JSON Schema for LLM Structured Outputs Guide](/json-schema-llm-structured-outputs) — Combine batch jobs with strict schemas
- [Fix Python JSONDecodeError: Expecting Value](/python-jsondecodeerror-expecting-value) — Debug BOMs and empty lines in Python
