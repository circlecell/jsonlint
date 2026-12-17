---
title: LLM Models JSON Dataset
description: Reference JSON dataset of 32 LLM models across OpenAI, Anthropic, Google, Meta, DeepSeek, and Mistral with context windows and tool support.
category: reference
tags:
  - llm
  - ai
  - models
  - openai
  - claude
  - gemini
  - structured-outputs
records: 32
fields:
  - name: id
    type: string
    description: Canonical API or model registry identifier
  - name: name
    type: string
    description: Human-readable display name
  - name: provider
    type: string
    description: Organization or vendor providing the model
  - name: family
    type: string
    description: Model architecture family or release line
  - name: tier
    type: string
    description: Positioning tier (flagship, balanced, fast, reasoning, or code)
  - name: context_window
    type: number
    description: Maximum context window size in tokens
  - name: max_output_tokens
    type: number
    description: Maximum output tokens generated per response
  - name: modalities
    type: array
    description: Supported input modalities (text, image, audio, video, pdf)
  - name: supports_json_schema
    type: boolean
    description: Whether native JSON Schema Structured Outputs are supported
  - name: supports_tool_calling
    type: boolean
    description: Whether native function and tool calling is supported
  - name: open_weights
    type: boolean
    description: Whether downloadable open weights are available
  - name: release_year
    type: number
    description: Year the model version was released
fileSize: 12.3 KB
lastUpdated: 2026-12-17
source: Official provider model cards and API documentation
license: public-domain
---

# LLM Models JSON Dataset

A structured developer reference of **32 widely deployed large language models** across OpenAI, Anthropic, Google, Meta, DeepSeek, Mistral, Alibaba (Qwen), xAI, Cohere, and Amazon. Use it to populate model picker dropdowns, route prompts by context window or Structured Outputs support, and mock AI gateway registries.

## Quick Stats

- **32 models** spanning 10 major model providers
- **12.3 KB** clean RFC 8259 JSON
- **Capabilities tracked:** context window, max output tokens, modalities, JSON Schema support, tool calling, and open-weights availability

## Access & Tools

- [Download Raw JSON](/datasets/llm-models.json)
- [Explore in JSON Tree Viewer](/json-tree)
- [Query with JSONPath Evaluator](/json-path)
- [Filter with jq Playground](/jq-playground)
- [Count Prompt Tokens](/json-token-counter)

## Sample Record

```json
{
  "models": [
    {
      "id": "gpt-4.1",
      "name": "GPT-4.1",
      "provider": "OpenAI",
      "family": "GPT-4.1",
      "tier": "flagship",
      "context_window": 1047576,
      "max_output_tokens": 32768,
      "modalities": ["text", "image"],
      "supports_json_schema": true,
      "supports_tool_calling": true,
      "open_weights": false,
      "release_year": 2025
    }
  ]
}
```

## Example Queries

### Filter Models with 1M+ Context Windows (JavaScript)

```javascript
const response = await fetch('https://jsonlint.com/datasets/llm-models.json');
const { models } = await response.json();

const longContext = models.filter(
  (m) => m.context_window >= 1_000_000 && m.supports_json_schema
);

console.log(longContext.map((m) => `${m.provider}: ${m.id}`));
```

### Useful JSONPath Expressions

Try these queries directly in the live preview filter above or in the [JSONPath Evaluator](/json-path):

- `$.models[?(@.open_weights==true)].id` — List all open-weights model IDs
- `$.models[?(@.context_window>=1000000)].name` — Find models supporting 1M+ token windows
- `$.models[?(@.provider=="Anthropic")]` — Return all Anthropic Claude models
- `$.models[?(@.tier=="reasoning")].id` — Filter dedicated reasoning models

## Common Use Cases

- **AI gateway routing** — Automatically pick fallback models that support `supports_json_schema` and `supports_tool_calling`
- **Model selector UI** — Populate dropdowns with provider badges, modality icons, and context-window labels
- **Prompt budget estimation** — Pair model context limits with the [JSON Token Counter](/json-token-counter) and [JSON to TOON Converter](/json-to-toon)
- **Schema and TypeScript generation** — Generate typed model registries with [JSON to TypeScript](/json-to-typescript) or [JSON to Zod](/json-to-zod)

## Related Datasets & Guides

- [JSON Schema for LLM Structured Outputs Guide](/json-schema-llm-structured-outputs) — Portable schemas across OpenAI, Claude, and Gemini
- [JSON vs TOON LLM Token Benchmarks](/json-vs-toon-llm-token-benchmarks) — Cut prompt token usage on tabular payloads
- [JSONL Guide for LLM Batch & Fine-Tuning APIs](/jsonl-llm-batch-fine-tuning) — Validate batch inference datasets
- [Programming Languages Dataset](/datasets/programming-languages) — Language ecosystem reference
- [Cloud Regions Dataset](/datasets/cloud-regions) — Pair model hosting with regional infrastructure
