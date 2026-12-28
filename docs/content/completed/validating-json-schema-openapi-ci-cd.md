---
title: "Validate JSON Schema & OpenAPI in CI/CD Pipelines"
description: "Automate JSON linting, JSON Schema validation, and OpenAPI breaking-change checks in GitHub Actions and pre-commit hooks with @jsonlint/core and AJV."
category: languages
priority: 32
updated: "2026-12-17"
---

A single unquoted key in a feature-flag file, a silently dropped required property in an OpenAPI schema, or a duplicate JSON key in a translation bundle can pass unit tests and still break production right after deploy. Catching structural drift automatically in pull requests takes less than 15 seconds per build when you layer syntax linting, JSON Schema validation, and schema diffing in CI/CD.

> **Prototype and debug schemas before pushing:** Validate payloads interactively in [JSON Schema Validator](/json-schema), catch breaking contract changes with [JSON Schema Diff](/json-schema-diff), derive TypeScript interfaces via [JSON Schema to TypeScript](/json-schema-to-typescript), or generate runtime validators with [JSON to Zod](/json-to-zod).

## The 3-Layer JSON & API Validation Pyramid

Relying on `JSON.parse()` alone only catches broken syntax. Production repositories benefit from three fast, orthogonal gates:

| Layer | What It Catches | Primary Tooling | Typical Runtime |
|---|---|---|---|
| **1. Syntax & Hygiene** | Trailing commas, BOMs, duplicate keys ([W060](/errors/W060)), precision-losing 64-bit IDs ([W050](/errors/W050)), invalid JSONC | `@jsonlint/core` | < 100 ms |
| **2. Contract Validation** | Missing required fields, wrong types, invalid enums, bad `format` values, unexpected extra properties | AJV CLI (`ajv-cli`) / OpenAPI linter | 1–3 s |
| **3. Breaking-Change & Type Drift** | Removed properties, tightened types, newly required request fields, stale generated TypeScript/Zod types | OpenAPI / JSON Schema diff + codegen check | 2–5 s |

## Layer 1: Diagnostics-Grade JSON Linting With `@jsonlint/core`

Standard `JSON.parse()` stops at the first error and silently drops duplicate object keys (`{"timeout": 5000, "timeout": 100}` parses without throwing!). Using `@jsonlint/core` in a lightweight Node.js CI script reports **every** error and warning in a single pass—and supports `mode: 'jsonc'` for `tsconfig.json` and `wrangler.jsonc`.

Save this script as `scripts/lint-json.mjs`:

```javascript
import fs from 'node:fs';
import path from 'node:path';
import { validate, lineColumn } from '@jsonlint/core';

const JSONC_FILES = new Set(['tsconfig.json', 'jsconfig.json', 'wrangler.jsonc']);
const IGNORE_DIRS = new Set(['node_modules', 'dist', '.git', '.astro']);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(json|jsonc)$/.test(entry.name)) out.push(full);
  }
  return out;
}

let failures = 0;

for (const file of walk(process.cwd())) {
  const rel = path.relative(process.cwd(), file);
  const base = path.basename(file);
  const mode = base.endsWith('.jsonc') || JSONC_FILES.has(base) ? 'jsonc' : 'strict';
  const raw = fs.readFileSync(file, 'utf8');

  const { ok, diagnostics } = validate(raw, {
    mode,
    duplicateKeys: 'error', // Escalate W060 duplicate keys to CI errors
  });

  if (!ok || diagnostics.length > 0) {
    for (const d of diagnostics) {
      const { line, column } = lineColumn(raw, d.start);
      const level = d.severity === 'error' ? 'error' : 'warning';
      // Emits clickable inline annotations directly on GitHub PR diffs
      console.log(`::${level} file=${rel},line=${line},col=${column}::[${d.code}] ${d.message}`);
    }
    if (!ok) failures += 1;
  }
}

if (failures > 0) {
  console.error(`JSON lint failed in ${failures} file(s).`);
  process.exit(1);
}
console.log('All JSON and JSONC files passed @jsonlint/core checks.');
```

Because `::error file=...,line=...,col=...::` uses GitHub Actions workflow commands, developers see the exact offending line and diagnostic code directly inside their pull request diff.

## Layer 2: Validating Configs & Fixtures With AJV CLI

Once files are syntactically valid, validate their structure against JSON Schema Draft 2020-12 using `ajv-cli` and `ajv-formats`. Keep your schemas versioned alongside your configs (for example, `schemas/feature-flags.schema.json` and `config/*.json`), and synthesize extra test fixtures with the [JSON mock data generator](/json-mock-generator).

```bash
npm install --save-dev ajv-cli ajv-formats

# Validate every environment config file against Draft 2020-12 schema
npx ajv validate \
  --spec=draft2020 \
  -c ajv-formats \
  -s schemas/feature-flags.schema.json \
  -d "config/flags.*.json" \
  --all-errors
```

Three flags make AJV much sharper in CI:

- `--spec=draft2020` enables modern keywords like `prefixItems`, `$defs`, and `unevaluatedProperties`.
- `-c ajv-formats` activates strict format checks (`email`, `uri`, `date-time`, `uuid`), which AJV skips by default.
- `--all-errors` prints every schema violation in one run instead of failing on the first field.

Need a starting schema for an existing JSON file? Generate a draft instantly with [JSON Schema Generator](/json-schema-generator), tighten `required` and `additionalProperties: false` in [JSON Schema Validator](/json-schema), and commit it to `schemas/`.

## Layer 3: OpenAPI Linting & Schema Breaking-Change Checks

In microservice and public API repositories, the biggest outage risk is a **backwards-incompatible schema edit**—removing a response field, narrowing a string enum, or marking an optional request property as `required`.

### Lint OpenAPI Specs and Block Breaking Diffs

Pair an OpenAPI spec linter (like Redocly CLI or Spectral) with a semantic diff check (`oasdiff`) against your default branch:

```bash
# 1. Lint OpenAPI 3.1 document syntax, refs, and schema hygiene
npx @redocly/cli lint openapi/openapi.yaml

# 2. Fail PR if any breaking change was introduced relative to origin/main
git show origin/main:openapi/openapi.yaml > /tmp/openapi-base.yaml
oasdiff breaking /tmp/openapi-base.yaml openapi/openapi.yaml --fail-on ERR
```

During local design reviews—before you even open a PR—you can paste the old and new JSON Schema files side-by-side into [JSON Schema Diff](/json-schema-diff) to classify breaking vs. non-breaking changes visually. To compare sample request or response payloads directly, use the [JSON diff tool](/json-diff).

### Catch TypeScript & Zod Drift Automatically

If your frontend or SDK consumes generated types from JSON Schema or OpenAPI, verify in CI that committed types still match the schema:

```bash
# Regenerate types and fail if git diff detects uncommitted drift
npm run generate:types
git diff --exit-code src/generated/api-types.ts
```

For quick ad-hoc migrations from JSON Schema to TypeScript interfaces or runtime Zod parsers, use [JSON Schema to TypeScript](/json-schema-to-typescript) and [JSON to Zod](/json-to-zod).

## Complete GitHub Actions Workflow

Drop this workflow into `.github/workflows/json-schema-ci.yml` to run all three layers in parallel on every pull request touching JSON, schemas, or OpenAPI files:

```yaml
name: JSON & API Schema CI

on:
  pull_request:
    paths:
      - '**/*.json'
      - '**/*.jsonc'
      - 'schemas/**'
      - 'openapi/**'
  push:
    branches: [main]

jobs:
  validate-json-and-schemas:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository (with base history for diffs)
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: '22'
          cache: 'npm'

      - name: Install dependencies
        run: npm ci

      - name: Layer 1 - Lint JSON & JSONC with @jsonlint/core
        run: node scripts/lint-json.mjs

      - name: Layer 2 - Validate data files against JSON Schema (AJV)
        run: |
          npx ajv validate \
            --spec=draft2020 \
            -c ajv-formats \
            -s schemas/feature-flags.schema.json \
            -d "config/flags.*.json" \
            --all-errors

      - name: Layer 3 - Lint OpenAPI specification
        run: npx @redocly/cli lint openapi/openapi.yaml

      - name: Layer 3 - Check OpenAPI breaking changes vs main
        if: github.event_name == 'pull_request'
        uses: oasdiff/oasdiff-action/breaking@main
        with:
          base: 'origin/main:openapi/openapi.yaml'
          revision: 'openapi/openapi.yaml'
          fail-on-diff: true
```

## Shift Left: Fast Pre-Commit Hooks

CI catches broken schemas before merge, but pre-commit hooks save developers an entire push-and-wait cycle. Wire `lint-staged` into `package.json` so only staged JSON files are checked locally in milliseconds:

```json
{
  "lint-staged": {
    "*.{json,jsonc}": [
      "node scripts/lint-json.mjs"
    ],
    "config/flags.*.json": [
      "npx ajv validate --spec=draft2020 -c ajv-formats -s schemas/feature-flags.schema.json -d"
    ]
  }
}
```

For polyglot repositories using Python's `pre-commit` framework, combine `check-json` with `check-jsonschema` in `.pre-commit-config.yaml` to validate GitHub Actions workflows, OpenAPI files, and custom JSON Schemas automatically on every commit.

## Frequently Asked Questions

### What is the difference between OpenAPI 3.0 Schema and OpenAPI 3.1 JSON Schema?

OpenAPI 3.0 used a modified subset of JSON Schema Draft 05 (for example, `nullable: true` instead of `"type": ["string", "null"]`). OpenAPI 3.1 aligns directly with **JSON Schema Draft 2020-12**, allowing you to share the exact same schema files between AJV, API gateways, and documentation without writing translation adapters.

### Should duplicate JSON keys fail CI builds?

Yes. RFC 8259 does not forbid duplicate keys, so standard parsers silently overwrite earlier keys with the last value—a notorious source of production misconfiguration in translation files and feature flags. Setting `duplicateKeys: 'error'` in `@jsonlint/core` turns [Warning W060](/errors/W060) into a hard CI failure.

### How can I query or inspect specific schema properties inside CI scripts?

Use `jq` in shell steps (or test filter expressions interactively in the [jq Playground](/jq-playground)) to verify invariants such as confirming every `paths` operation defines an `operationId` or checking that translation keys match across locales (see [JSON i18n Diff](/json-i18n-diff)).

## Related Tools and Guides

- [JSON Schema Validator](/json-schema) — Validate JSON payloads against Draft 07 and Draft 2020-12 schemas online
- [JSON Schema Diff](/json-schema-diff) — Detect breaking vs. non-breaking changes between two JSON Schemas
- [JSON Schema to TypeScript](/json-schema-to-typescript) — Generate strict TypeScript types directly from JSON Schema
- [JSON to Zod](/json-to-zod) — Generate runtime Zod schemas from sample JSON payloads
- [jq Playground Online](/jq-playground) — Prototype shell-ready `jq` filter queries for CI pipelines
- [JSON Schema Examples: Objects, Arrays & Enums](/json-schema-examples) — Practical schema patterns for real APIs
- [JSON Schema for LLM Structured Outputs Guide](/json-schema-llm-structured-outputs) — Portable schemas for AI APIs
- [Cron Expressions JSON Dataset](/datasets/cron-expressions) — Schedule nightly schema audits in GitHub Actions
