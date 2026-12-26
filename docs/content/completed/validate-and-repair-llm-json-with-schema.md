---
title: "Validate & Repair LLM JSON with JSON Schema"
description: "Catch and deterministically repair LLM JSON hallucinations using JSON Schema, validation diagnostics, and RFC 6902 JSON Patch with real ChartKit examples."
category: languages
priority: 36
updated: "2026-12-26"
---

When an LLM generates JSON for an application—tool arguments, dashboard configs, form definitions, or chart specs—syntax validity is only half the battle. A model can emit spotless, parseable JSON that passes `JSON.parse()` without throwing and still crash your renderer because it wrapped rows in `{ "values": [...] }`, invented Vega-Lite field names, or dropped a required accessibility property.

The production-ready fix is a three-step pipeline: **strict JSON Schema validation**, **structured diagnostics**, and **deterministic RFC 6902 JSON Patch repair**. Instead of burning latency and tokens on blind "try again" LLM retry loops for predictable schema drift, you fix known structural mistakes locally in microseconds and only re-prompt the model when real semantic ambiguity remains.

> **Test payloads directly in your browser:** Check schemas with [JSON Schema Validator](/json-schema), fix syntax glitches in [JSON Repair](/json-repair), inspect patch operations in [JSON Patch Builder](/json-patch-builder), and preview specs visually in [JSON to Chart](/json-to-chart).

## Why Syntax-Valid LLM JSON Still Fails

Traditional linters catch broken commas, unclosed braces, and trailing quotes. LLMs trained on millions of open-source repositories introduce a different class of bugs: **cross-library schema blending**.

Here are the five most common failure modes in LLM-generated JSON configs:

| Failure Mode | Typical LLM Mistake | Fix Strategy |
|---|---|---|
| **Wrapper shape mismatch** | Emits `data: { values: [...] }` instead of `data: [...]` | Deterministic JSON Patch `move` |
| **Hallucinated aliases** | Emits `encoding.theta` / `encoding.label` instead of `encoding.y` / `encoding.x` | Alias table mapped to JSON Patch `move` |
| **Missing required metadata** | Omits required `a11y.alt`, `version`, or `id` | Default value injection via JSON Patch `add` |
| **Wrong nesting level** | Passes `y: { field: ["rev", "cost"] }` instead of `y: ["rev", "cost"]` | Structural `replace` op |
| **Markdown & prose wrapping** | Wraps payload in ```` ```json ... ``` ```` fences | Pre-parse fence stripping |

Notice a key pattern: four out of five failures are **completely deterministic**. Re-asking an LLM to fix `encoding.theta` wastes a full round-trip and risks introducing a brand-new hallucination elsewhere in the object.

## Step 1: Lock Down Your Contract with Strict JSON Schema

If you have not already designed your schema for provider-native constrained decoding, start with our [JSON Schema for LLM Structured Outputs](/json-schema-llm-structured-outputs) guide. Even when you *do* use structured outputs, always publish and validate against a strict Draft 2020-12 JSON Schema at runtime:

- Set `"additionalProperties": false` on every object so invented keys fail immediately instead of being silently ignored.
- Require explicit discriminator fields (`"version": { "const": "1" }`, `"type": { "enum": [...] }`) so consumers never guess the contract.
- Include a `"$schema"` URL pointer so both humans and AI agents can discover the exact contract automatically.

A great real-world example of an open, agent-friendly schema is [ChartKit's v1 JSON Schema](https://chartkit.dev/schema/v1.json) (`https://chartkit.dev/schema/v1.json`). Its root contract looks like this:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://chartkit.dev/schema/v1.json",
  "title": "ChartKit chart spec v1",
  "type": "object",
  "additionalProperties": false,
  "required": ["version", "type", "a11y"],
  "properties": {
    "$schema": { "type": "string", "const": "https://chartkit.dev/schema/v1.json" },
    "version": { "type": "string", "const": "1" },
    "type": { "enum": ["line", "bar", "donut", "pie", "stacked-area", "scatter"] },
    "a11y": { "type": "object" }
  }
}
```

Because `additionalProperties` is `false`, any unknown property like `encoding.theta` or a stray `data.values` wrapper immediately surfaces as a structured error with an exact JSON Pointer path.

## Step 2: Inspect Structured Validation Diagnostics

Plain boolean checks (`isValid: true | false`) are useless to both developers and coding agents. Good validators return structured diagnostics containing:

1. **Stable error code** (e.g., `CK1009` for known shape mismatch, `CK1003` for missing required key)
2. **JSON Pointer path** (e.g., `/data`, `/encoding/theta`)
3. **Human-readable hint** explaining what to change
4. **Optional RFC 6902 patch** describing the exact fix

Let's pass a classic hallucinated donut chart spec—the kind an LLM produces when blending Vega-Lite syntax with ChartKit—into `@chartkitdev/core/validate`:

```json
{
  "version": "1",
  "type": "donut",
  "data": {
    "values": [
      { "channel": "Organic", "visits": 5200 },
      { "channel": "Direct", "visits": 2100 }
    ]
  },
  "encoding": {
    "theta": { "field": "visits" },
    "label": { "field": "channel" }
  }
}
```

It is 100% valid JSON according to `JSON.parse()`, yet it violates three parts of the ChartKit v1 contract:

- `data` is wrapped in `{ "values": [...] }` instead of being a plain row array.
- `encoding` uses Vega-Lite-style `theta` and `label` instead of `y` and `x`.
- The required `a11y` object is missing.

## Step 3: Auto-Repair with Deterministic RFC 6902 JSON Patch

Instead of blindly mutating objects or triggering a costly LLM retry, deterministic repair converts known schema diagnostics into standard [RFC 6902 JSON Patch](/json-patch) operations (`add`, `remove`, `replace`, `move`). You get an auditable diff of every single change applied to the model's output.

Here is how to run the exact `validate()` and `repair()` flow locally using `@chartkitdev/core/validate` (see the [ChartKit validation docs](https://chartkit.dev/docs/validate) and [ChartKit for AI agents](https://chartkit.dev/agents) for full code reference):

```javascript
import { validate, repair } from '@chartkitdev/core/validate';

const rawFromLlm = {
  version: '1',
  type: 'donut',
  data: {
    values: [
      { channel: 'Organic', visits: 5200 },
      { channel: 'Direct', visits: 2100 },
    ],
  },
  encoding: {
    theta: { field: 'visits' },
    label: { field: 'channel' },
  },
};

const check = validate(rawFromLlm);
if (!check.ok) {
  const result = repair(rawFromLlm);
  console.log('Valid after repair:', result.ok);
  console.log('Applied JSON Patch ops:', JSON.stringify(result.applied, null, 2));
}
```

When run against `@chartkitdev/core@0.5.1`, `repair()` applies four exact RFC 6902 operations and returns `ok: true` with zero errors and zero warnings:

```json
[
  { "op": "move", "from": "/data/values", "path": "/data" },
  { "op": "move", "from": "/encoding/label", "path": "/encoding/x" },
  { "op": "move", "from": "/encoding/theta", "path": "/encoding/y" },
  {
    "op": "add",
    "path": "/a11y",
    "value": { "alt": "Donut chart. Add the key takeaway in one sentence." }
  }
]
```

And the resulting specification validates cleanly and renders straight to SVG:

```json
{
  "version": "1",
  "type": "donut",
  "data": [
    { "channel": "Organic", "visits": 5200 },
    { "channel": "Direct", "visits": 2100 }
  ],
  "encoding": {
    "x": { "field": "channel" },
    "y": { "field": "visits" }
  },
  "a11y": {
    "alt": "Donut chart. Add the key takeaway in one sentence."
  }
}
```

Notice how safe and auditable this is: you can log `result.applied` to monitor which hallucinations your prompt triggers most often, then tighten your system prompt or tool description using real telemetry. You can also paste any RFC 6902 patch array into the [JSON Patch Builder](/json-patch-builder) to step through each mutation visually.

## Building Your Own Validate-and-Repair Loop

You can apply the exact same architecture to any JSON domain—workflow DAGs, UI schemas, billing rules, or Terraform-like manifests:

1. **Sanitize syntax first** — Strip Markdown fences and run a fault-tolerant parser (like [JSON Repair](/json-repair)) if you cannot guarantee constrained decoding.
2. **Validate strictly** — Run Ajv or a domain validator against a Draft 2020-12 JSON Schema with `additionalProperties: false` and `allErrors: true`.
3. **Apply deterministic patches** — Map high-confidence error patterns (renamed keys, flattened wrappers, safe defaults) to RFC 6902 JSON Patch ops.
4. **Re-validate once** — Never trust a repair pass blindly; assert `validate(repaired).ok === true` before handing the object to your renderer or database.
5. **Fall back to one targeted LLM retry** — Only when unrepairable errors remain, send the exact JSON Pointer paths and hints back to the model (not a vague "your JSON was invalid" message).

### When *Not* to Auto-Repair

Deterministic repair should never invent business data or silently change numeric meaning:

- **Do auto-repair:** wrapper keys, renamed aliases, safe formatting normalization, and placeholder metadata clearly flagged for review (like the `a11y.alt` placeholder above).
- **Do not auto-repair:** missing financial figures, ambiguous enum values (e.g., guessing `"USD"` vs `"EUR"`), or broken relational IDs. Fail loudly and return the structured diagnostic to the caller or agent.

## Production Checklist

- Publish your schema with a stable `$id` URL so tools, editors, and LLMs reference one source of truth.
- Test your validator against real captured LLM outputs—not just hand-written happy-path fixtures.
- Track `applied` JSON Patch frequency by error code to catch prompt regressions early.
- Validate both before storage and before rendering, using [JSON Schema Validator](/json-schema) for spot checks and [JSON to Chart](/json-to-chart) when inspecting tabular visualization specs.
