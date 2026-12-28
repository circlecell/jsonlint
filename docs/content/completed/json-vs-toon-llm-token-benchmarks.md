---
title: "JSON vs TOON: LLM Token Benchmarks & Syntax Guide"
description: "Compare JSON vs TOON (Token-Oriented Object Notation) for GPT, Claude, and Gemini prompts with real token benchmarks, syntax examples, and tradeoffs."
category: comparisons
priority: 15
updated: "2026-12-17"
---

When you pass structured records into GPT, Claude, or Gemini prompts—database query results, catalog tables, retrieval chunks, or API analytics—pretty-printed JSON spends a surprising fraction of your token budget repeating field names, quotes, braces, and indentation on every single row.

**TOON (Token-Oriented Object Notation)** is a compact, lossless serialization of the JSON data model designed specifically for LLM prompts. It combines YAML-like indentation for objects with CSV-style tabular headers for uniform arrays, cutting prompt token usage by **32% to 61%** on tabular payloads while staying readable for both humans and models.

> **Test your own payload in seconds:** Convert JSON to TOON with the [JSON to TOON Converter](/json-to-toon), round-trip back to RFC 8259 JSON in [TOON to JSON](/toon-to-json), and compare exact token counts inside the [JSON Token Counter](/json-token-counter).

## Side-by-Side Syntax: JSON vs. Minified JSON vs. TOON

Consider a simple 3-user API response encoded three ways:

### Pretty-Printed JSON (110 tokens in `o200k_base`)

```json
{
  "users": [
    {
      "id": 1,
      "name": "Ada Lovelace",
      "role": "admin",
      "active": true
    },
    {
      "id": 2,
      "name": "Grace Hopper",
      "role": "engineer",
      "active": true
    },
    {
      "id": 3,
      "name": "Alan Turing",
      "role": "reviewer",
      "active": false
    }
  ]
}
```

### Minified JSON (61 tokens in `o200k_base`)

```json
{"users":[{"id":1,"name":"Ada Lovelace","role":"admin","active":true},{"id":2,"name":"Grace Hopper","role":"engineer","active":true},{"id":3,"name":"Alan Turing","role":"reviewer","active":false}]}
```

### TOON Equivalent (46 tokens in `o200k_base`)

```text
users[3]{id,name,role,active}:
  1,Ada Lovelace,admin,true
  2,Grace Hopper,engineer,true
  3,Alan Turing,reviewer,false
```

Notice why TOON shrinks so cleanly:

- **One schema header instead of `N` repeated keys:** `users[3]{id,name,role,active}:` declares the array name, exact row count (`3`), and column names once.
- **Minimal quoting:** Strings only require double quotes when they are empty, match a literal (`true`, `false`, `null`), look numeric, have leading/trailing spaces, or contain structural characters like `,`, `:`, `"`, or newlines.
- **Built-in guardrails for models:** Explicit `[N]` array lengths and `{field1,field2}` headers give LLMs a structural anchor, helping them keep columns aligned across dozens of rows without drifting.

## Real Token Benchmarks: Tabular vs. Nested Payloads

To measure real-world savings without marketing hype, we tokenized five realistic developer payloads using `js-tiktoken` with OpenAI's **`o200k_base`** (GPT-4o / GPT-4.1 / o-series) and **`cl100k_base`** encoders. Claude and Gemini use different BPE/SentencePiece vocabularies, but relative savings follow the same structural curve because repeated keys and JSON punctuation dominate every subword tokenizer.

| Payload Shape | Pretty JSON (`o200k`) | Minified JSON (`o200k`) | TOON (`o200k`) | TOON vs. Pretty | TOON vs. Minified | Winner |
|---|---|---|---|---|---|---|
| **3-user snippet** (4 columns) | 110 | 61 | **46** | **-58.2%** | **-24.6%** | **TOON** |
| **25 e-commerce orders** (7 uniform columns) | 1,654 | 1,025 | **666** | **-59.7%** | **-35.0%** | **TOON** |
| **50 time-series metrics** (6 uniform columns) | 3,170 | 2,116 | **1,429** | **-54.9%** | **-32.5%** | **TOON** |
| **Mixed API response** (metadata + 12 line items) | 596 | 367 | **233** | **-60.9%** | **-36.5%** | **TOON** |
| **Deeply nested heterogeneous config** (varying keys) | 342 | **186** | 226 | -33.9% | **+21.5%** | **Minified JSON** |

The numbers in `cl100k_base` tell the same story: 25 uniform orders drop from `1,654` pretty / `1,024` minified to **`661` tokens** in TOON, and 50 metrics rows drop from `3,160` pretty / `2,055` minified to **`1,419` tokens**.

### Why Minified JSON Wins on Deeply Nested Heterogeneous Data

Look closely at the bottom row of the benchmark table. On a deeply nested service routing config—where every rule object has different keys (`rate_limit`, `cache`, `verify_hmac`) and nested sub-objects—TOON **cannot** collapse the array into a tabular `{col1,col2}` block. It falls back to YAML-style indented list items (`- match:`).

In modern BPE tokenizers, 2-space and 4-space indentation blocks plus newlines cost more tokens than compact JSON punctuation (`{`, `}`, `:`, `,`). Result: **minified JSON beats TOON by 40 tokens (17.7%)** on deeply nested, non-uniform trees!

## What Those Savings Mean at Production Scale

For a single prompt, saving 700 tokens looks small. At high volume, the math adds up quickly:

- Suppose an analytics copilot sends **50 time-series rows** as context on **1,000,000 requests per month**.
- Switching from **pretty JSON** (`3,170` tokens) to **minified JSON** (`2,116` tokens) saves **1.05 billion input tokens/month** right away using [JSON Minify](/json-minify).
- Switching from **minified JSON** (`2,116` tokens) to **TOON** (`1,429` tokens) saves an additional **687 million input tokens/month**—and trims prompt prefill latency while fitting ~50% more rows inside fixed context budgets (compare model context windows in our [LLM Models JSON Dataset](/datasets/llm-models)).

## Decision Matrix: When to Use TOON vs. Compact JSON

Choose the encoding based on **data shape** and **direction** (input context vs. structured output):

| Use Case | Recommended Format | Why |
|---|---|---|
| **RAG chunks, SQL result tables, analytics arrays** (prompt input) | **TOON** | Uniform rows amortize column names once (convert rows via [SQL to JSON](/sql-to-json) first); saves 32–60% vs. JSON |
| **Mixed API payload** (top-level metadata + uniform `items[]`) | **TOON** | Scalar headers + tabular array combine cleanly |
| **Deeply nested ASTs, OpenAPI specs, heterogeneous trees** | **Minified JSON** | Non-uniform keys prevent tabular headers; compact JSON is smaller |
| **LLM Structured Outputs / Tool Calling** (model output) | **Strict JSON + JSON Schema** | OpenAI, Claude, and Gemini enforce JSON grammar natively at decoding time |
| **Pure flat CSV with zero nesting or types** | **CSV or TOON** | TOON adds explicit length `[N]` and preserves nested metadata |
| **Fine-tuning & Batch API uploads** | **JSONL** | Providers mandate one compact JSON object per line |

### The Best Production Pattern: TOON In, JSON Schema Out

You rarely need to ask an LLM to *generate* TOON. Providers like OpenAI, Anthropic, and Google offer grammar-constrained **Structured Outputs** exclusively for JSON Schema—meaning JSON outputs have near-zero syntax failure rates.

The highest-leverage architecture pairs both formats:

1. **Prompt input (context):** Serialize uniform arrays of retrieved records into TOON with [JSON to TOON](/json-to-toon) to cut input token costs and latency.
2. **Model output (response):** Request strict JSON validated against a JSON Schema (see our [JSON Schema for LLM Structured Outputs Guide](/json-schema-llm-structured-outputs)).

```javascript
// Example prompt pattern: TOON context in, strict JSON Schema out
const systemPrompt = `You analyze order records provided in TOON tabular format
(header syntax: name[count]{col1,col2}: followed by comma-separated rows).
Return your findings strictly matching the configured JSON response schema.`;

const userPrompt = `Flag high-value refunds and summarize by region:

\`\`\`toon
${toonOrdersPayload}
\`\`\``;
```

Always check your exact payload before switching formats: paste both versions into [JSON Token Counter](/json-token-counter) to verify that TOON beats minified JSON for your actual data distribution.

## Prompting Tips for GPT, Claude, and Gemini

- **Skip long format tutorials in the system prompt:** Modern frontier models already understand `items[N]{a,b,c}:` headers intuitively. A single-sentence note like the snippet above is enough—verbose format docs eat back the tokens you saved.
- **Keep column order stable:** Place identifier columns (`id`, `sku`, `date`) first and free-text columns last so models scan rows left-to-right cleanly.
- **Quote values containing commas or colons:** Standard TOON encoders automatically quote `"Austin, TX"` or `"2026-12-17T12:00:00Z"` so decoding back with [TOON to JSON](/toon-to-json) stays 100% lossless.
- **Benchmark with minified JSON, not just pretty JSON:** Simply removing whitespace from pretty JSON via [JSON Minify](/json-minify) already captures a 30–40% win for zero parser complexity. Adopt TOON when tabular arrays deliver another 30%+ reduction on top of minified JSON.

## Frequently Asked Questions

### Is TOON conversion lossless for every JSON value?

Yes. TOON represents the complete JSON data model—objects, arrays, strings, numbers, booleans, and `null`. Strings that could be confused with numbers, booleans, or delimiters are quoted automatically so converting JSON → TOON → JSON reproduces the exact original data structure.

### Do GPT, Claude, and Gemini understand TOON without fine-tuning?

Yes. Because TOON syntax is a clean hybrid of YAML keys and CSV tables, current GPT-4.1/4o, Claude 4/3.7, and Gemini 2.5 models parse TOON input accurately zero-shot, especially when wrapped in a fenced code block with explicit `{field}` headers.

### Why not just send raw CSV instead of TOON?

Raw CSV works for a single flat table (and you can convert spreadsheets quickly with [CSV to JSON](/csv-to-json) or [Excel to JSON](/excel-to-json)), but breaks down as soon as you include top-level metadata (`currency`, `generated_at`, `filters`), multiple named tables in one prompt, or nested sub-objects. TOON handles mixed objects and multiple named arrays in one unified, typed document.

## Related Tools and Guides

- [JSON to TOON Converter](/json-to-toon) — Encode JSON payloads into compact TOON format in your browser
- [TOON to JSON Converter](/toon-to-json) — Decode TOON back into strict RFC 8259 JSON
- [JSON Token Counter](/json-token-counter) — Measure exact token counts across JSON, minified JSON, and TOON
- [JSON Minify](/json-minify) — Strip whitespace from JSON payloads for instant baseline savings
- [JSON Schema for LLM Structured Outputs Guide](/json-schema-llm-structured-outputs) — Guarantee valid JSON outputs from OpenAI, Claude, and Gemini
- [JSONL Guide for LLM Batch & Fine-Tuning APIs](/jsonl-llm-batch-fine-tuning) — Format batch inference jobs cleanly
- [LLM Models JSON Dataset](/datasets/llm-models) — Compare context windows and Structured Output support across 32 models
