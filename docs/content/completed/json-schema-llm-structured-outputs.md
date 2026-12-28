---
title: "JSON Schema for LLM Structured Outputs Guide"
description: "Design reliable JSON Schemas for OpenAI Structured Outputs, Claude tool use, and Gemini responseSchema. Avoid unsupported keywords, bloat, and parse errors."
category: languages
priority: 35
updated: "2026-12-16"
---

Prompting a large language model to "respond only in valid JSON" works in prototypes and breaks in production. Models wrap payloads in Markdown code fences, invent keys, omit required fields, or return strings where numbers belong. Provider-native **Structured Outputs** solve this with constrained decoding—compiling a JSON Schema into a grammar that forces every generated token to match your schema, as long as your schema stays within each provider's supported subset.

> **Build and verify your schema now:** Infer a starter schema with [JSON Schema Generator](/json-schema-generator), test sample payloads in [JSON Schema Validator](/json-schema), generate TypeScript schemas via [JSON to Zod](/json-to-zod), and check prompt overhead in [JSON Token Counter](/json-token-counter).

## Provider Schema Rules: OpenAI vs. Claude vs. Gemini

Each major platform compiles JSON Schema differently. Designing for the intersection of these rules keeps your schemas portable and avoids `400 Bad Request` rejections.

### OpenAI Structured Outputs (`strict: true`)

OpenAI's Structured Outputs (via `response_format` or Responses API `text.format`, plus strict function calling) guarantees schema compliance when your schema satisfies four strict rules:

1. **Every object must set `"additionalProperties": false`.**
2. **Every key in `"properties"` must appear in `"required"`.** Model optional fields by allowing `null`: `"type": ["string", "null"]`.
3. **The root schema must be an object** (not a top-level `anyOf`).
4. **Avoid unsupported keywords** like `oneOf`, `not`, `patternProperties`, and `dependentRequired`.

```json
{
  "type": "json_schema",
  "json_schema": {
    "name": "ticket_triage",
    "strict": true,
    "schema": {
      "type": "object",
      "properties": {
        "category": { "type": "string", "enum": ["billing", "bug", "feature"] },
        "priority": { "type": "string", "enum": ["low", "medium", "high"] },
        "summary": { "type": "string" },
        "order_id": { "type": ["string", "null"] }
      },
      "required": ["category", "priority", "summary", "order_id"],
      "additionalProperties": false
    }
  }
}
```

### Anthropic Claude Tool Use & Structured Outputs

Claude supports structured extraction via **tool definitions** (`input_schema`, often paired with `tool_choice: { type: "tool", name: "record_triage" }`) and structured output modes. Standard keywords (`type`, `properties`, `required`, `enum`, `anyOf`, nested objects, and internal `$defs`/`$ref`) work reliably:

```json
{
  "name": "record_triage",
  "description": "Extract structured triage metadata from a support ticket.",
  "input_schema": {
    "type": "object",
    "properties": {
      "category": { "type": "string", "enum": ["billing", "bug", "feature"] },
      "priority": { "type": "string", "enum": ["low", "medium", "high"] },
      "summary": { "type": "string" },
      "order_id": { "type": ["string", "null"] }
    },
    "required": ["category", "priority", "summary", "order_id"],
    "additionalProperties": false
  }
}
```

Keeping `"additionalProperties": false` and listing all properties in `"required"` prevents schema drift and lets you reuse the exact same schema across Claude and OpenAI.

### Google Gemini `responseSchema` & `responseJsonSchema`

Gemini generates structured JSON via `responseMimeType: "application/json"` paired with either `responseSchema` (an OpenAPI 3.0 Schema subset) or `responseJsonSchema` (standard JSON Schema in current SDKs). With classic `responseSchema`, watch for two quirks:

- Nullable fields use `"nullable": true` instead of `"type": ["string", "null"]`.
- `propertyOrdering` controls output key order so the model emits a `"rationale"` field before committing to a classification `"category"`.

```json
{
  "type": "OBJECT",
  "properties": {
    "summary": { "type": "STRING" },
    "category": { "type": "STRING", "enum": ["billing", "bug", "feature"] },
    "priority": { "type": "STRING", "enum": ["low", "medium", "high"] },
    "order_id": { "type": "STRING", "nullable": true }
  },
  "required": ["summary", "category", "priority", "order_id"],
  "propertyOrdering": ["summary", "category", "priority", "order_id"]
}
```

If you use `responseJsonSchema` with the current `@google/genai` or `google-genai` SDK, standard lowercase JSON Schema syntax works across all three providers.

## JSON Schema Keyword Compatibility Matrix

Use this matrix to stay inside the portable subset across OpenAI, Claude, and Gemini:

| Keyword | OpenAI (`strict: true`) | Claude Tool / Strict | Gemini (`responseJsonSchema`) | Portable Rule |
|---|---|---|---|---|
| `type`, `properties`, `required` | Supported (all keys required) | Supported | Supported | Require every key; use nullable for optionals |
| `additionalProperties: false` | Required on every object | Recommended / Required in strict | Supported | Set `false` on every object |
| Nullable (`["string", "null"]`) | Supported | Supported | Supported (`nullable: true` in `responseSchema`) | Prefer `["T", "null"]` or adapter |
| `enum` / `const` | Supported | Supported | Supported | Keep enum values short and canonical |
| `anyOf` (tagged union) | Supported (non-root) | Supported | Supported | Always add a literal `type` discriminator |
| `$defs` & `$ref` | Internal refs only | Internal refs only | Simple internal refs | Inline tiny sub-objects; avoid remote `$ref` |
| `pattern` / `format` | Subset (no lookarounds) | Limited in strict | Limited | Validate strict formats in app code |
| `minimum` / `maximum` / `minItems` | Subset | Limited in strict | Subset | Enforce numeric bounds after parsing |
| `oneOf`, `not`, `if/then/else` | Unsupported | Avoid in strict | Unsupported | Replace with tagged `anyOf` variants |
| `patternProperties` | Unsupported | Unsupported | Unsupported | Use `[{ "key": "...", "value": "..." }]` |

Notice the last row: open-ended dictionaries (`Record<string, number>`) conflict with `additionalProperties: false`. Replace dynamic maps with an array of `{ "key": string, "value": ... }` entries instead.

## Type-Safe Workflow: Sample JSON → Zod → Provider JSON Schema

Hand-maintaining JSON Schemas quickly drifts from application code. Instead, derive your JSON Schema from a single typed schema:

1. Paste a sample payload into [JSON to Zod](/json-to-zod) (or [JSON Schema Generator](/json-schema-generator)) to scaffold your schema.
2. Use `.nullable()` instead of `.optional()` so every key stays in `required` for OpenAI strict mode.
3. Export JSON Schema for the API and re-validate every response at runtime:

```typescript
import { z } from "zod";

export const TicketTriageSchema = z.object({
  summary: z.string().describe("One-sentence summary"),
  category: z.enum(["billing", "bug", "feature"]),
  priority: z.enum(["low", "medium", "high"]),
  orderId: z.string().nullable(),
});

export type TicketTriage = z.infer<typeof TicketTriageSchema>;

// Zod v4 native export (use zod-to-json-schema on Zod v3)
const jsonSchema = z.toJSONSchema(TicketTriageSchema);

export function parseModelTriage(rawJson: string): TicketTriage {
  return TicketTriageSchema.parse(JSON.parse(rawJson));
}
```

Before shipping schema updates, test edge-case payloads in the [JSON Schema Validator](/json-schema).

## Keeping Schema Token Overhead Low

Providers serialize your JSON Schema into the prompt context, so bloated schemas add input tokens and latency on every request—while verbose property names inflate output tokens as well.

- **Trim obvious descriptions.** A field named `priority` with an explicit enum does not need a 20-word description. Reserve `description` for genuinely ambiguous business rules.
- **Flatten deep wrappers.** Removing unnecessary nesting cuts braces, quotes, and whitespace tokens on both input and output.
- **Use short canonical enum values.** Labels like `"bug"` or `"billing"` tokenize cleanly and keep outputs compact.
- **Order reasoning before classification.** Placing `"rationale"` before `"category"` lets the model think through evidence before committing to the enum.
- **Measure before rollout.** Paste your schema and a sample response into [JSON Token Counter](/json-token-counter) to check exact token overhead before scaling traffic.

## Handling Truncation, Refusals, and Fallback Repair

Constrained decoding only guarantees valid JSON when generation finishes normally. Always guard against two production failure modes:

1. **Output truncation (`finish_reason === "length"` / `stop_reason === "max_tokens"`):** Hitting the token limit cuts JSON mid-string and crashes `JSON.parse()`. Inspect the stop reason first and raise `max_tokens` or split large inputs.
2. **Safety refusals:** Providers may populate a separate `refusal` field instead of structured JSON. Check refusals before parsing.

For non-critical streaming previews or log recovery, [JSON Repair](/json-repair) can close truncated brackets and strings—but never use repaired partial output for billing, database mutations, or security checks. When syntax-valid LLM outputs still violate your schema, follow our [validate and repair LLM JSON with JSON Schema guide](/validate-and-repair-llm-json-with-schema) for deterministic RFC 6902 patch recovery.

## Frequently Asked Questions

### How do I model optional fields with OpenAI `strict: true`?

List every property in `"required"` and make optional keys nullable via `"type": ["string", "null"]`. Instruct the model to return `null` when a field does not apply.

### Do I still need Zod or schema validation with Structured Outputs?

Yes. Constrained decoding enforces structure while tokens fit within `max_tokens`, but your app still needs runtime checks for truncation, refusals, valid dates, and domain rules.

### Why does a schema pass Ajv yet fail on OpenAI or Gemini?

Ajv implements full JSON Schema Draft 2020-12. LLM constrained decoders compile finite-state grammars per request, so they disallow features like `patternProperties`, `oneOf`, `not`, external `$ref`, and complex regex lookarounds.

## Related Tools and Guides

- [JSON Schema Validator](/json-schema) — Validate sample LLM outputs against your JSON Schema
- [JSON Schema Generator](/json-schema-generator) — Infer a starter JSON Schema from sample JSON
- [JSON to Zod Generator](/json-to-zod) — Generate TypeScript Zod schemas from JSON payloads
- [JSON Token Counter](/json-token-counter) — Measure JSON Schema and payload token costs
- [JSON Repair](/json-repair) — Recover truncated or malformed LLM JSON outputs
- [JSON Schema Examples Guide](/json-schema-examples) — Practical patterns for objects, arrays, and enums
- [JSONL Guide for LLM Batch & Fine-Tuning APIs](/jsonl-llm-batch-fine-tuning) — Prepare batch and training files
