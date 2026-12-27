#!/usr/bin/env node
/**
 * Generates tailored 1200x630 PNG OpenGraph cards for jsonlint.com
 * into public/images/og/<slug>.png using system `rsvg-convert` (zero npm deps).
 *
 * Usage:
 *   node scripts/generate-og.mjs            # generate all cards
 *   node scripts/generate-og.mjs home jq-playground  # generate subset
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'public', 'images', 'og');

const WIDTH = 1200;
const HEIGHT = 630;
const MAX_PNG_BYTES = 120 * 1024; // 120 KB target ceiling per card
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// JSONLint dark developer palette (from src/styles/globals.css)
const SYNTAX = {
  k: '#64D2FF', // JSON / YAML / config keys
  s: '#32D74B', // strings
  n: '#FF9F0A', // numbers
  b: '#BF5AF2', // booleans / keywords
  e: '#FF453A', // errors / deletions
  a: '#4ADE80', // additions / valid
  c: '#7C8598', // comments / muted
  p: '#94A3B8', // punctuation
  t: '#4DA3FF', // types / tags / directives
  w: '#F4F4F5', // bright default text
};

const THEMES = {
  blue: {
    primary: '#0A84FF',
    light: '#64D2FF',
    secondary: '#32D74B',
    badgeBg: 'rgba(10, 132, 255, 0.14)',
    badgeBorder: 'rgba(10, 132, 255, 0.45)',
    badgeText: '#64D2FF',
    statusBg: 'rgba(10, 132, 255, 0.11)',
    statusBorder: 'rgba(10, 132, 255, 0.36)',
    statusText: '#64D2FF',
    statusDot: '#0A84FF',
  },
  green: {
    primary: '#32D74B',
    light: '#4ADE80',
    secondary: '#0A84FF',
    badgeBg: 'rgba(50, 215, 75, 0.13)',
    badgeBorder: 'rgba(50, 215, 75, 0.42)',
    badgeText: '#4ADE80',
    statusBg: 'rgba(50, 215, 75, 0.11)',
    statusBorder: 'rgba(50, 215, 75, 0.36)',
    statusText: '#4ADE80',
    statusDot: '#32D74B',
  },
  purple: {
    primary: '#BF5AF2',
    light: '#D896FF',
    secondary: '#0A84FF',
    badgeBg: 'rgba(191, 90, 242, 0.14)',
    badgeBorder: 'rgba(191, 90, 242, 0.44)',
    badgeText: '#D896FF',
    statusBg: 'rgba(191, 90, 242, 0.11)',
    statusBorder: 'rgba(191, 90, 242, 0.36)',
    statusText: '#D896FF',
    statusDot: '#BF5AF2',
  },
  amber: {
    primary: '#FF9F0A',
    light: '#FBBF24',
    secondary: '#0A84FF',
    badgeBg: 'rgba(255, 159, 10, 0.14)',
    badgeBorder: 'rgba(255, 159, 10, 0.44)',
    badgeText: '#FBBF24',
    statusBg: 'rgba(255, 159, 10, 0.11)',
    statusBorder: 'rgba(255, 159, 10, 0.36)',
    statusText: '#FBBF24',
    statusDot: '#FF9F0A',
  },
  cyan: {
    primary: '#38BDF8',
    light: '#64D2FF',
    secondary: '#0A84FF',
    badgeBg: 'rgba(56, 189, 248, 0.14)',
    badgeBorder: 'rgba(56, 189, 248, 0.44)',
    badgeText: '#64D2FF',
    statusBg: 'rgba(56, 189, 248, 0.11)',
    statusBorder: 'rgba(56, 189, 248, 0.36)',
    statusText: '#64D2FF',
    statusDot: '#38BDF8',
  },
  red: {
    primary: '#FF453A',
    light: '#FF7A72',
    secondary: '#FF9F0A',
    badgeBg: 'rgba(255, 69, 58, 0.14)',
    badgeBorder: 'rgba(255, 69, 58, 0.44)',
    badgeText: '#FF7A72',
    statusBg: 'rgba(255, 69, 58, 0.12)',
    statusBorder: 'rgba(255, 69, 58, 0.38)',
    statusText: '#FF7A72',
    statusDot: '#FF453A',
  },
};

/**
 * Helper to create a syntax-highlighted code line.
 * Each token is [colorKey, text]. Optional highlight: 'add' | 'del' | 'accent'.
 */
const L = (tokens, highlight = null) => ({ tokens, highlight });

/**
 * All 104 tailored OG cards:
 * - 6 Hubs
 * - 28 Flagship & Wave 1/2 Tools
 * - 14 Wave 3 Tools
 * - 29 Remaining Tools
 * - 25 Learn Guides
 * - 2 Static Pages (about, chrome-extension)
 */
const CARDS = [
  // =========================================================================
  // HUBS (6)
  // =========================================================================
  {
    slug: 'home',
    route: '',
    theme: 'blue',
    badge: 'JSON VALIDATOR',
    titleLines: ['Validate, Format', '& Convert JSON'],
    subtitle: 'Instant diagnostics, 70+ dev tools & free datasets.',
    pills: ['RFC 8259', 'Multi-Error', '70+ Tools'],
    file: 'valid.json',
    lang: 'JSON',
    statusTone: 'green',
    status: 'Valid JSON · 0 errors · Instant lint',
    code: [
      L([['p', '{']]),
      L([['p', '  '], ['k', '"tool"'], ['p', ': '], ['s', '"JSONLint"'], ['p', ',']]),
      L([['p', '  '], ['k', '"valid"'], ['p', ': '], ['b', 'true'], ['p', ',']]),
      L([['p', '  '], ['k', '"spec"'], ['p', ': '], ['s', '"RFC 8259"'], ['p', ',']]),
      L([['p', '  '], ['k', '"tools"'], ['p', ': '], ['n', '70'], ['p', ',']]),
      L([['p', '  '], ['k', '"datasets"'], ['p', ': '], ['n', '52'], ['p', ',']]),
      L([['p', '  '], ['k', '"clientSide"'], ['p', ': '], ['b', 'true']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'tools',
    route: '/tools',
    theme: 'blue',
    badge: 'DEVELOPER TOOLKIT',
    titleLines: ['70+ Free JSON', '& Data Dev Tools'],
    subtitle: 'Validators, formatters, converters, diffs & codegen.',
    pills: ['JSON · YAML · XML', 'SQL · TOML · TOON', 'Zero Uploads'],
    file: 'toolkit.json',
    lang: '70+ TOOLS',
    statusTone: 'blue',
    status: '70+ tools · 100% private in browser',
    code: [
      L([['p', '{']]),
      L([['p', '  '], ['k', '"validators"'], ['p', ': '], ['n', '19'], ['p', ',']]),
      L([['p', '  '], ['k', '"viewAndQuery"'], ['p', ': '], ['n', '9'], ['p', ',']]),
      L([['p', '  '], ['k', '"converters"'], ['p', ': '], ['n', '17'], ['p', ',']]),
      L([['p', '  '], ['k', '"codeAndSchema"'], ['p', ': '], ['n', '14'], ['p', ',']]),
      L([['p', '  '], ['k', '"workflows"'], ['p', ': '], ['n', '11'], ['p', ',']]),
      L([['p', '  '], ['k', '"uploads"'], ['p', ': '], ['n', '0']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'learn',
    route: '/learn',
    theme: 'cyan',
    badge: 'DEVELOPER GUIDES',
    titleLines: ['Learn JSON,', 'Schemas & APIs'],
    subtitle: 'Practical tutorials, parse error fixes & LLM guides.',
    pills: ['Foundations', 'Error Fixes', 'LLM & Schemas'],
    file: 'guides.json',
    lang: 'DOCS',
    statusTone: 'cyan',
    status: 'Zero-JS developer guides & references',
    code: [
      L([['p', '[']]),
      L([['p', '  '], ['s', '"json-parse-error"'], ['p', ',']]),
      L([['p', '  '], ['s', '"json-schema-llm-outputs"'], ['p', ',']]),
      L([['p', '  '], ['s', '"json-vs-toon-benchmarks"'], ['p', ',']]),
      L([['p', '  '], ['s', '"jsonl-batch-fine-tuning"'], ['p', ',']]),
      L([['p', '  '], ['s', '"python-jsondecodeerror"'], ['p', ',']]),
      L([['p', '  '], ['s', '"openapi-schema-ci-cd"']]),
      L([['p', ']']]),
    ],
  },
  {
    slug: 'datasets',
    route: '/datasets',
    theme: 'cyan',
    badge: 'OPEN DATASETS',
    titleLines: ['Free Developer', 'JSON Datasets'],
    subtitle: '50+ curated JSON datasets with live JSONPath filter.',
    pills: ['50+ Datasets', 'JSONPath Query', 'Public Domain'],
    file: 'llm-models.json',
    lang: 'DATASET',
    statusTone: 'green',
    status: '52 curated datasets · Instant download',
    code: [
      L([['p', '[']]),
      L([['p', '  {']]),
      L([['p', '    '], ['k', '"dataset"'], ['p', ': '], ['s', '"llm-models"'], ['p', ',']]),
      L([['p', '    '], ['k', '"license"'], ['p', ': '], ['s', '"public-domain"'], ['p', ',']]),
      L([['p', '    '], ['k', '"filter"'], ['p', ': '], ['s', '"JSONPath + Search"'], ['p', ',']]),
      L([['p', '    '], ['k', '"valid"'], ['p', ': '], ['b', 'true']]),
      L([['p', '  }']]),
      L([['p', ']']]),
    ],
  },
  {
    slug: 'errors',
    route: '/errors',
    theme: 'red',
    badge: 'ERROR REFERENCE',
    titleLines: ['JSON Error Codes', '& Syntax Fixes'],
    subtitle: 'Every parse error explained with carets & examples.',
    pills: ['34 Error Codes', '@jsonlint/core', '1-Click Fix'],
    file: 'broken.json',
    lang: 'E001',
    statusTone: 'red',
    status: 'E001 · Trailing comma at line 4, col 17',
    code: [
      L([['p', '{']]),
      L([['p', '  '], ['k', '"name"'], ['p', ': '], ['s', '"Ada Lovelace"'], ['p', ',']]),
      L([['p', '  '], ['k', '"role"'], ['p', ': '], ['s', '"engineer"'], ['p', ',']]),
      L([['p', '  '], ['k', '"active"'], ['p', ': '], ['b', 'true'], ['e', ',']], 'del'),
      L([['c', '                '], ['e', '^ E001 trailing comma']], 'del'),
      L([['p', '}']]),
      L([['c', '// Fix: remove comma before }']]),
    ],
  },
  {
    slug: 'pro',
    route: '/pro',
    theme: 'purple',
    badge: 'NATIVE MAC APP',
    titleLines: ['JSONLint Pro', 'for macOS'],
    subtitle: 'Native SwiftUI editor, validator & converter offline.',
    pills: ['SwiftUI Native', 'Multi-MB Files', '100% Offline'],
    file: 'macos-app.json',
    lang: 'MACOS',
    statusTone: 'purple',
    status: 'Native macOS app · Offline & ultra-fast',
    code: [
      L([['p', '{']]),
      L([['p', '  '], ['k', '"app"'], ['p', ': '], ['s', '"JSONLint Pro"'], ['p', ',']]),
      L([['p', '  '], ['k', '"platform"'], ['p', ': '], ['s', '"macOS SwiftUI"'], ['p', ',']]),
      L([['p', '  '], ['k', '"offline"'], ['p', ': '], ['b', 'true'], ['p', ',']]),
      L([['p', '  '], ['k', '"smartRepair"'], ['p', ': '], ['b', 'true'], ['p', ',']]),
      L([['p', '  '], ['k', '"parse100KB"'], ['p', ': '], ['s', '"< 50ms"'], ['p', ',']]),
      L([['p', '  '], ['k', '"telemetry"'], ['p', ': '], ['n', '0']]),
      L([['p', '}']]),
    ],
  },

  // =========================================================================
  // FLAGSHIP & WAVE 1/2 TOOLS (28)
  // =========================================================================
  {
    slug: 'json-formatter',
    route: '/json-formatter',
    theme: 'blue',
    badge: 'FORMATTER',
    titleLines: ['JSON Formatter', '& Beautifier'],
    subtitle: 'Beautify, indent, sort keys & validate JSON live.',
    pills: ['2 / 4 Spaces', 'Sort Keys', 'Syntax Lint'],
    file: 'formatted.json',
    lang: 'FORMAT',
    statusTone: 'green',
    status: 'Formatted · 2-space indent · Valid JSON',
    code: [
      L([['p', '{']]),
      L([['p', '  '], ['k', '"api"'], ['p', ': '], ['s', '"v2"'], ['p', ',']]),
      L([['p', '  '], ['k', '"indent"'], ['p', ': '], ['n', '2'], ['p', ',']]),
      L([['p', '  '], ['k', '"sortKeys"'], ['p', ': '], ['b', 'true'], ['p', ',']]),
      L([['p', '  '], ['k', '"user"'], ['p', ': {']]),
      L([['p', '    '], ['k', '"id"'], ['p', ': '], ['n', '1042'], ['p', ',']]),
      L([['p', '    '], ['k', '"verified"'], ['p', ': '], ['b', 'true']]),
      L([['p', '  }']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'json-editor',
    route: '/json-editor',
    theme: 'blue',
    badge: 'INTERACTIVE EDITOR',
    titleLines: ['Online JSON', 'Code & Tree Editor'],
    subtitle: 'Edit JSON in code or interactive tree mode live.',
    pills: ['Code + Tree', 'Live Lint', 'Auto-Format'],
    file: 'config.json',
    lang: 'EDITOR',
    statusTone: 'blue',
    status: 'Synced Code & Tree views · 0 errors',
    code: [
      L([['t', '▾ '], ['w', 'config '], ['c', '{4}']]),
      L([['p', '    '], ['k', 'env'], ['p', ': '], ['s', '"production"']]),
      L([['p', '    '], ['k', 'retries'], ['p', ': '], ['n', '3']]),
      L([['p', '    '], ['k', 'tls'], ['p', ': '], ['b', 'true']]),
      L([['p', '    '], ['t', '▾ '], ['k', 'origins '], ['c', '[2]']]),
      L([['p', '        '], ['c', '0: '], ['s', '"https://jsonlint.com"']]),
      L([['p', '        '], ['c', '1: '], ['s', '"https://api.dev"']]),
    ],
  },
  {
    slug: 'json-parser',
    route: '/json-parser',
    theme: 'blue',
    badge: 'PARSER',
    titleLines: ['JSON Parser &', 'String Unwrapper'],
    subtitle: 'Parse, inspect & unwrap double-stringified JSON.',
    pills: ['Auto-Unwrap', 'Node Stats', 'Tree View'],
    file: 'unwrapped.json',
    lang: 'PARSE',
    statusTone: 'green',
    status: 'Unwrapped 2 nested strings · 5 keys',
    code: [
      L([['c', '// Input: "{\\"event\\":\\"paid\\"}"']]),
      L([['p', '{']]),
      L([['p', '  '], ['k', '"source"'], ['p', ': '], ['s', '"webhook"'], ['p', ',']]),
      L([['p', '  '], ['k', '"payload"'], ['p', ': { '], ['c', '// unwrapped']], 'add'),
      L([['p', '    '], ['k', '"event"'], ['p', ': '], ['s', '"invoice.paid"'], ['p', ',']], 'add'),
      L([['p', '    '], ['k', '"amount"'], ['p', ': '], ['n', '4900']], 'add'),
      L([['p', '  }']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'json-tree',
    route: '/json-tree',
    theme: 'cyan',
    badge: 'VISUALIZER',
    titleLines: ['JSON Viewer &', 'Tree Visualizer'],
    subtitle: 'Browse nested JSON & copy JSONPath on any node.',
    pills: ['Collapsible Tree', 'Copy JSONPath', 'Type Badges'],
    file: 'response.json',
    lang: 'TREE',
    statusTone: 'cyan',
    status: 'Path copied: $.account.tier · 14 nodes',
    code: [
      L([['t', '▾ '], ['w', 'root '], ['c', '{3}']]),
      L([['p', '  '], ['k', 'status'], ['p', ': '], ['n', '200']]),
      L([['p', '  '], ['t', '▾ '], ['k', 'account '], ['c', '{3}']]),
      L([['p', '      '], ['k', 'id'], ['p', ': '], ['s', '"acc_8f91"']]),
      L([['p', '      '], ['k', 'tier'], ['p', ': '], ['s', '"enterprise"']], 'accent'),
      L([['p', '      '], ['k', 'active'], ['p', ': '], ['b', 'true']]),
      L([['p', '  '], ['t', '▸ '], ['k', 'events '], ['c', '[24 items]']]),
    ],
  },
  {
    slug: 'json-diff',
    route: '/json-diff',
    theme: 'green',
    badge: 'COMPARE & DIFF',
    titleLines: ['JSON Compare', '& Semantic Diff'],
    subtitle: 'Compare two JSON documents ignoring key ordering.',
    pills: ['Semantic Diff', 'Side-by-Side', 'Ignore Order'],
    file: 'v1.json ↔ v2.json',
    lang: 'DIFF',
    statusTone: 'green',
    status: '2 changes · +1 added · 1 modified',
    code: [
      L([['p', '  {']]),
      L([['p', '    '], ['k', '"service"'], ['p', ': '], ['s', '"checkout"'], ['p', ',']]),
      L([['e', '-   '], ['k', '"timeoutMs"'], ['p', ': '], ['n', '3000'], ['p', ',']], 'del'),
      L([['a', '+   '], ['k', '"timeoutMs"'], ['p', ': '], ['n', '8000'], ['p', ',']], 'add'),
      L([['a', '+   '], ['k', '"retry"'], ['p', ': '], ['b', 'true'], ['p', ',']], 'add'),
      L([['p', '    '], ['k', '"region"'], ['p', ': '], ['s', '"us-east-1"']]),
      L([['p', '  }']]),
    ],
  },
  {
    slug: 'json-repair',
    route: '/json-repair',
    theme: 'green',
    badge: 'AUTO REPAIR',
    titleLines: ['JSON Repair', 'for Broken Data'],
    subtitle: 'Auto-fix trailing commas, quotes & truncated JSON.',
    pills: ['LLM Recovery', 'Unquoted Keys', 'Strip Comments'],
    file: 'repaired.json',
    lang: 'REPAIR',
    statusTone: 'green',
    status: '3 syntax issues repaired · Valid JSON',
    code: [
      L([['c', '// Before (broken LLM output)']]),
      L([['e', "- { name: 'Ada', active: true, }"]], 'del'),
      L([['c', '// After (strict RFC 8259)']]),
      L([['p', '{']]),
      L([['a', '+ '], ['k', '"name"'], ['p', ': '], ['s', '"Ada"'], ['p', ',']], 'add'),
      L([['a', '+ '], ['k', '"active"'], ['p', ': '], ['b', 'true']], 'add'),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'json-schema',
    route: '/json-schema',
    theme: 'purple',
    badge: 'SCHEMA VALIDATOR',
    titleLines: ['JSON Schema', 'Validator'],
    subtitle: 'Validate JSON against Draft 7 & Draft 2020-12.',
    pills: ['Draft 2020-12', 'Draft 7', 'Path Errors'],
    file: 'user.schema.json',
    lang: 'SCHEMA',
    statusTone: 'green',
    status: 'Valid against schema · 0 violations',
    code: [
      L([['p', '{']]),
      L([['p', '  '], ['k', '"$schema"'], ['p', ': '], ['s', '".../2020-12/schema"'], ['p', ',']]),
      L([['p', '  '], ['k', '"type"'], ['p', ': '], ['s', '"object"'], ['p', ',']]),
      L([['p', '  '], ['k', '"required"'], ['p', ': ['], ['s', '"id"'], ['p', ', '], ['s', '"email"'], ['p', '],']]),
      L([['p', '  '], ['k', '"properties"'], ['p', ': {']]),
      L([['p', '    '], ['k', '"email"'], ['p', ': { '], ['k', '"format"'], ['p', ': '], ['s', '"email"'], ['p', ' }']]),
      L([['p', '  }']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'json-schema-generator',
    route: '/json-schema-generator',
    theme: 'purple',
    badge: 'SCHEMA GENERATOR',
    titleLines: ['JSON Schema', 'Generator'],
    subtitle: 'Auto-infer Draft 2020-12 schemas from sample JSON.',
    pills: ['Infer Formats', 'Required Keys', 'Strict Mode'],
    file: 'inferred.schema.json',
    lang: 'GEN',
    statusTone: 'purple',
    status: 'Draft 2020-12 · 4 fields inferred',
    code: [
      L([['p', '{']]),
      L([['p', '  '], ['k', '"type"'], ['p', ': '], ['s', '"object"'], ['p', ',']]),
      L([['p', '  '], ['k', '"additionalProperties"'], ['p', ': '], ['b', 'false'], ['p', ',']]),
      L([['p', '  '], ['k', '"properties"'], ['p', ': {']]),
      L([['p', '    '], ['k', '"id"'], ['p', ': { '], ['k', '"format"'], ['p', ': '], ['s', '"uuid"'], ['p', ' },']]),
      L([['p', '    '], ['k', '"score"'], ['p', ': { '], ['k', '"type"'], ['p', ': '], ['s', '"number"'], ['p', ' }']]),
      L([['p', '  }']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'json-path',
    route: '/json-path',
    theme: 'cyan',
    badge: 'QUERY TOOL',
    titleLines: ['JSONPath', 'Query Finder'],
    subtitle: 'Query JSON documents with live filter expressions.',
    pills: ['Filter Predicates', 'Live Matches', 'Copy Results'],
    file: 'query.jsonpath',
    lang: 'JSONPATH',
    statusTone: 'cyan',
    status: '2 matches · $.users[?(@.active)].email',
    code: [
      L([['c', '// Expression']]),
      L([['t', '$.users[?(@.active==true)].email']], 'accent'),
      L([['c', '// Matched Output (2 items)']]),
      L([['p', '[']]),
      L([['p', '  '], ['s', '"ada@jsonlint.com"'], ['p', ',']]),
      L([['p', '  '], ['s', '"grace@jsonlint.com"']]),
      L([['p', ']']]),
    ],
  },
  {
    slug: 'json-pretty-print',
    route: '/json-pretty-print',
    theme: 'blue',
    badge: 'FORMATTER',
    titleLines: ['Pretty Print', 'JSON Online'],
    subtitle: 'Expand compact JSON with custom tab & space indent.',
    pills: ['2 / 4 / Tab', 'Instant Expand', 'Valid RFC 8259'],
    file: 'pretty.json',
    lang: 'PRETTY',
    statusTone: 'blue',
    status: 'Pretty printed · 2-space indent',
    code: [
      L([['c', '// Minified -> Readable JSON']]),
      L([['p', '{']]),
      L([['p', '  '], ['k', '"project"'], ['p', ': '], ['s', '"jsonlint"'], ['p', ',']]),
      L([['p', '  '], ['k', '"features"'], ['p', ': [']]),
      L([['p', '    '], ['s', '"validate"'], ['p', ',']]),
      L([['p', '    '], ['s', '"pretty-print"']]),
      L([['p', '  ]']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'json-minify',
    route: '/json-minify',
    theme: 'blue',
    badge: 'COMPRESSOR',
    titleLines: ['JSON Minifier', '& Compressor'],
    subtitle: 'Strip whitespace & newlines for lean API payloads.',
    pills: ['Compact Output', 'Byte Savings', 'Valid JSON'],
    file: 'payload.min.json',
    lang: 'MINIFY',
    statusTone: 'green',
    status: 'Minified · 38% smaller · Valid JSON',
    code: [
      L([['c', '// 184 bytes -> 114 bytes (-38%)']]),
      L([['p', '{'], ['k', '"id"'], ['p', ':'], ['n', '42'], ['p', ','], ['k', '"ok"'], ['p', ':'], ['b', 'true'], ['p', ',']]),
      L([['k', '"tags"'], ['p', ':['], ['s', '"api"'], ['p', ','], ['s', '"fast"'], ['p', ','], ['s', '"edge"'], ['p', '],']]),
      L([['k', '"meta"'], ['p', ':{'], ['k', '"v"'], ['p', ':'], ['n', '3'], ['p', ','], ['k', '"min"'], ['p', ':'], ['b', 'true'], ['p', '}}']]),
      L([['c', '']]),
      L([['c', '// Zero whitespace, RFC 8259 safe']]),
    ],
  },
  {
    slug: 'json-escape',
    route: '/json-escape',
    theme: 'amber',
    badge: 'ENCODING',
    titleLines: ['JSON Escape', '& Stringify'],
    subtitle: 'Escape quotes, backslashes & newlines safely.',
    pills: ['Escape Quotes', 'Safe Strings', '1-Click Copy'],
    file: 'escaped.txt',
    lang: 'ESCAPE',
    statusTone: 'amber',
    status: 'Escaped string · Ready for JS, Go & Java',
    code: [
      L([['c', '// Raw JSON']]),
      L([['p', '{ '], ['k', '"msg"'], ['p', ': '], ['s', '"Hi \\"Ada\\""'], ['p', ' }']]),
      L([['c', '// Escaped String']]),
      L([['s', '"{\\"msg\\":\\"Hi \\\\\\"Ada\\\\\\"\\"}"']], 'accent'),
      L([['c', '']]),
      L([['c', '// Reversibly unescapes cleanly']]),
    ],
  },
  {
    slug: 'json-to-csv',
    route: '/json-to-csv',
    theme: 'amber',
    badge: 'DATA CONVERTER',
    titleLines: ['JSON to CSV', 'Converter'],
    subtitle: 'Flatten nested JSON arrays into spreadsheet CSV.',
    pills: ['Nested Flatten', 'Custom Delimiter', 'Excel-Safe'],
    file: 'export.csv',
    lang: 'CSV',
    statusTone: 'amber',
    status: 'Exported 4 rows · 4 columns · UTF-8',
    code: [
      L([['k', 'id'], ['p', ','], ['k', 'name'], ['p', ','], ['k', 'role'], ['p', ','], ['k', 'active']], 'accent'),
      L([['n', '1'], ['p', ','], ['s', 'Ada'], ['p', ','], ['s', 'admin'], ['p', ','], ['b', 'true']]),
      L([['n', '2'], ['p', ','], ['s', 'Grace'], ['p', ','], ['s', 'dev'], ['p', ','], ['b', 'true']]),
      L([['n', '3'], ['p', ','], ['s', 'Linus'], ['p', ','], ['s', 'ops'], ['p', ','], ['b', 'true']]),
      L([['n', '4'], ['p', ','], ['s', 'Ken'], ['p', ','], ['s', 'arch'], ['p', ','], ['b', 'false']]),
      L([['c', '# Nested keys flattened with dot notation']]),
    ],
  },
  {
    slug: 'json-to-yaml',
    route: '/json-to-yaml',
    theme: 'amber',
    badge: 'DATA CONVERTER',
    titleLines: ['JSON to YAML', 'Converter'],
    subtitle: 'Convert JSON payloads into clean YAML 1.2 files.',
    pills: ['YAML 1.2', 'K8s & CI Ready', 'Custom Indent'],
    file: 'config.yaml',
    lang: 'YAML',
    statusTone: 'amber',
    status: 'Converted to YAML 1.2 · Valid output',
    code: [
      L([['k', 'service'], ['p', ': '], ['s', 'api-gateway']]),
      L([['k', 'replicas'], ['p', ': '], ['n', '3']]),
      L([['k', 'tls'], ['p', ': '], ['b', 'true']]),
      L([['k', 'regions'], ['p', ':']]),
      L([['p', '  - '], ['s', 'us-east-1']]),
      L([['p', '  - '], ['s', 'eu-west-1']]),
      L([['k', 'timeoutMs'], ['p', ': '], ['n', '5000']]),
    ],
  },
  {
    slug: 'json-to-typescript',
    route: '/json-to-typescript',
    theme: 'purple',
    badge: 'CODE GENERATOR',
    titleLines: ['JSON to', 'TypeScript Types'],
    subtitle: 'Generate clean TypeScript interfaces from JSON.',
    pills: ['Interfaces', 'Nested Types', 'Optional Keys'],
    file: 'types.ts',
    lang: 'TS',
    statusTone: 'purple',
    status: 'Generated 2 TypeScript interfaces',
    code: [
      L([['b', 'export interface '], ['t', 'User'], ['p', ' {']]),
      L([['p', '  '], ['k', 'id'], ['p', ': '], ['t', 'number'], ['p', ';']]),
      L([['p', '  '], ['k', 'name'], ['p', ': '], ['t', 'string'], ['p', ';']]),
      L([['p', '  '], ['k', 'email'], ['p', ': '], ['t', 'string'], ['p', ';']]),
      L([['p', '  '], ['k', 'roles'], ['p', ': '], ['t', 'string'], ['p', '[];']]),
      L([['p', '  '], ['k', 'active'], ['p', ': '], ['t', 'boolean'], ['p', ';']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'json-to-python',
    route: '/json-to-python',
    theme: 'purple',
    badge: 'CODE GENERATOR',
    titleLines: ['JSON to Python', 'Pydantic & Models'],
    subtitle: 'Generate Pydantic v2, dataclasses & TypedDicts.',
    pills: ['Pydantic v2', 'Dataclasses', 'TypedDict'],
    file: 'models.py',
    lang: 'PYTHON',
    statusTone: 'purple',
    status: 'Pydantic v2 · Python 3.10+ type hints',
    code: [
      L([['b', 'from '], ['w', 'pydantic '], ['b', 'import '], ['t', 'BaseModel, ConfigDict']]),
      L([['c', '']]),
      L([['b', 'class '], ['t', 'User'], ['p', '('], ['t', 'BaseModel'], ['p', '):']]),
      L([['p', '  '], ['k', 'model_config'], ['p', ' = '], ['t', 'ConfigDict'], ['p', '(...)']]),
      L([['p', '  '], ['k', 'id'], ['p', ': '], ['t', 'int']]),
      L([['p', '  '], ['k', 'name'], ['p', ': '], ['t', 'str']]),
      L([['p', '  '], ['k', 'tags'], ['p', ': '], ['t', 'list'], ['p', '['], ['t', 'str'], ['p', ']']]),
      L([['p', '  '], ['k', 'bio'], ['p', ': '], ['t', 'str'], ['p', ' | '], ['b', 'None'], ['p', ' = '], ['b', 'None']]),
    ],
  },
  {
    slug: 'json-to-zod',
    route: '/json-to-zod',
    theme: 'purple',
    badge: 'RUNTIME SCHEMA',
    titleLines: ['JSON to Zod', '& Valibot Schemas'],
    subtitle: 'Infer runtime validators & TypeScript z.infer types.',
    pills: ['Zod & Valibot', 'Format Detect', 'z.infer Types'],
    file: 'schema.ts',
    lang: 'ZOD',
    statusTone: 'purple',
    status: 'Zod schema + inferred TS type ready',
    code: [
      L([['b', 'export const '], ['t', 'UserSchema'], ['p', ' = z.object({']]),
      L([['p', '  '], ['k', 'id'], ['p', ': z.number().int(),']]),
      L([['p', '  '], ['k', 'email'], ['p', ': z.string().email(),']]),
      L([['p', '  '], ['k', 'role'], ['p', ': z.enum(['], ['s', '"admin"'], ['p', ', '], ['s', '"dev"'], ['p', ']),']]),
      L([['p', '  '], ['k', 'active'], ['p', ': z.boolean(),']]),
      L([['p', '}).strict();']]),
      L([['b', 'type '], ['t', 'User'], ['p', ' = z.infer<'], ['b', 'typeof '], ['t', 'UserSchema'], ['p', '>;']]),
    ],
  },
  {
    slug: 'json-token-counter',
    route: '/json-token-counter',
    theme: 'purple',
    badge: 'AI & LLM TOOL',
    titleLines: ['JSON Token', 'Counter for LLMs'],
    subtitle: 'Count exact GPT-4o, Claude & Gemini tokens offline.',
    pills: ['o200k_base', 'cl100k_base', 'Cost Estimate'],
    file: 'tokens.json',
    lang: 'LLM TOKENS',
    statusTone: 'purple',
    status: '289 tokens (o200k_base) · -30% minified',
    code: [
      L([['p', '{']]),
      L([['p', '  '], ['k', '"encoding"'], ['p', ': '], ['s', '"o200k_base"'], ['p', ',']]),
      L([['p', '  '], ['k', '"prettyTokens"'], ['p', ': '], ['n', '412'], ['p', ',']]),
      L([['p', '  '], ['k', '"minifiedTokens"'], ['p', ': '], ['n', '289'], ['p', ',']]),
      L([['p', '  '], ['k', '"toonTokens"'], ['p', ': '], ['n', '214'], ['p', ',']], 'add'),
      L([['p', '  '], ['k', '"savings"'], ['p', ': '], ['s', '"48.1%"'], ['p', ',']], 'add'),
      L([['p', '  '], ['k', '"estCostPer1M"'], ['p', ': '], ['s', '"$2.50"']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'jwt-decoder',
    route: '/jwt-decoder',
    theme: 'purple',
    badge: 'SECURITY TOOL',
    titleLines: ['JWT Decoder', '& Claims Inspector'],
    subtitle: 'Inspect JWT headers, claims & expiry 100% locally.',
    pills: ['Zero Uploads', 'Header + Payload', 'Expiry Check'],
    file: 'decoded.jwt',
    lang: 'JWT',
    statusTone: 'green',
    status: 'Decoded offline · Token never leaves PC',
    code: [
      L([['c', '// Header']]),
      L([['p', '{ '], ['k', '"alg"'], ['p', ': '], ['s', '"RS256"'], ['p', ', '], ['k', '"typ"'], ['p', ': '], ['s', '"JWT"'], ['p', ' }']]),
      L([['c', '// Payload']]),
      L([['p', '{']]),
      L([['p', '  '], ['k', '"sub"'], ['p', ': '], ['s', '"usr_9f2a4"'], ['p', ',']]),
      L([['p', '  '], ['k', '"scope"'], ['p', ': '], ['s', '"read:api"'], ['p', ',']]),
      L([['p', '  '], ['k', '"exp"'], ['p', ': '], ['n', '1798761600']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'jsonl-validator',
    route: '/jsonl-validator',
    theme: 'green',
    badge: 'VALIDATOR',
    titleLines: ['JSONL / NDJSON', 'Line Validator'],
    subtitle: 'Validate OpenAI Batch API & NDJSON streams fast.',
    pills: ['Line-by-Line', 'Batch API Ready', 'CSV & JSON Export'],
    file: 'batch.jsonl',
    lang: 'JSONL',
    statusTone: 'green',
    status: '4 / 4 JSONL lines valid · 0 errors',
    code: [
      L([['p', '{'], ['k', '"id"'], ['p', ':'], ['s', '"req-1"'], ['p', ','], ['k', '"model"'], ['p', ':'], ['s', '"gpt-4o"'], ['p', '}']]),
      L([['p', '{'], ['k', '"id"'], ['p', ':'], ['s', '"req-2"'], ['p', ','], ['k', '"model"'], ['p', ':'], ['s', '"gpt-4o"'], ['p', '}']]),
      L([['p', '{'], ['k', '"id"'], ['p', ':'], ['s', '"req-3"'], ['p', ','], ['k', '"model"'], ['p', ':'], ['s', '"claude"'], ['p', '}']]),
      L([['p', '{'], ['k', '"id"'], ['p', ':'], ['s', '"req-4"'], ['p', ','], ['k', '"model"'], ['p', ':'], ['s', '"gemini"'], ['p', '}']]),
      L([['c', '']]),
      L([['c', '// Convert to JSON Array or CSV in 1 click']]),
    ],
  },
  {
    slug: 'yaml-validator',
    route: '/yaml-validator',
    theme: 'green',
    badge: 'VALIDATOR',
    titleLines: ['YAML Validator', '& Syntax Linter'],
    subtitle: 'Catch indentation bugs, tabs & YAML 1.2 errors.',
    pills: ['YAML 1.2', 'Line Diagnostics', 'Convert to JSON'],
    file: 'deploy.yaml',
    lang: 'YAML',
    statusTone: 'green',
    status: 'Valid YAML 1.2 · 0 indentation issues',
    code: [
      L([['k', 'apiVersion'], ['p', ': '], ['s', 'apps/v1']]),
      L([['k', 'kind'], ['p', ': '], ['s', 'Deployment']]),
      L([['k', 'metadata'], ['p', ':']]),
      L([['p', '  '], ['k', 'name'], ['p', ': '], ['s', 'jsonlint-edge']]),
      L([['k', 'spec'], ['p', ':']]),
      L([['p', '  '], ['k', 'replicas'], ['p', ': '], ['n', '3']]),
      L([['p', '  '], ['k', 'strategy'], ['p', ': '], ['s', 'RollingUpdate']]),
    ],
  },
  {
    slug: 'xml-validator',
    route: '/xml-validator',
    theme: 'green',
    badge: 'VALIDATOR',
    titleLines: ['XML Validator', '& Syntax Checker'],
    subtitle: 'Check XML well-formedness, unclosed tags & nesting.',
    pills: ['Well-Formed Check', 'Line Errors', 'Convert to JSON'],
    file: 'order.xml',
    lang: 'XML',
    statusTone: 'green',
    status: 'Well-formed XML · All tags balanced',
    code: [
      L([['c', '<?xml version="1.0" encoding="UTF-8"?>']]),
      L([['t', '<order '], ['k', 'id'], ['p', '='], ['s', '"ORD-901"'], ['t', '>']]),
      L([['p', '  '], ['t', '<customer>'], ['w', 'Ada Lovelace'], ['t', '</customer>']]),
      L([['p', '  '], ['t', '<total '], ['k', 'currency'], ['p', '='], ['s', '"USD"'], ['t', '>'], ['n', '49.00'], ['t', '</total>']]),
      L([['p', '  '], ['t', '<paid>'], ['b', 'true'], ['t', '</paid>']]),
      L([['t', '</order>']]),
    ],
  },
  {
    slug: 'xml-formatter',
    route: '/xml-formatter',
    theme: 'blue',
    badge: 'FORMATTER',
    titleLines: ['XML Formatter', '& Beautifier'],
    subtitle: 'Pretty-print or minify XML with custom indentation.',
    pills: ['2 / 4 / Tab', 'Minify XML', 'Validate Tags'],
    file: 'pretty.xml',
    lang: 'XML',
    statusTone: 'blue',
    status: 'Formatted XML · 2-space indent · Valid',
    code: [
      L([['t', '<catalog>']]),
      L([['p', '  '], ['t', '<item '], ['k', 'sku'], ['p', '='], ['s', '"A-12"'], ['t', '>']]),
      L([['p', '    '], ['t', '<name>'], ['w', 'JSONLint Pro'], ['t', '</name>']]),
      L([['p', '    '], ['t', '<price>'], ['n', '29.00'], ['t', '</price>']]),
      L([['p', '    '], ['t', '<inStock>'], ['b', 'true'], ['t', '</inStock>']]),
      L([['p', '  '], ['t', '</item>']]),
      L([['t', '</catalog>']]),
    ],
  },
  {
    slug: 'toml-validator',
    route: '/toml-validator',
    theme: 'green',
    badge: 'VALIDATOR',
    titleLines: ['TOML 1.0', 'Validator & Linter'],
    subtitle: 'Validate Cargo.toml, pyproject.toml & config files.',
    pills: ['TOML 1.0 Spec', 'Cargo & Python', 'JSON Convert'],
    file: 'Cargo.toml',
    lang: 'TOML',
    statusTone: 'green',
    status: 'Valid TOML 1.0 · 2 tables parsed',
    code: [
      L([['t', '[package]']]),
      L([['k', 'name'], ['p', ' = '], ['s', '"jsonlint-core"']]),
      L([['k', 'version'], ['p', ' = '], ['s', '"2.4.0"']]),
      L([['k', 'edition'], ['p', ' = '], ['s', '"2024"']]),
      L([['c', '']]),
      L([['t', '[dependencies]']]),
      L([['k', 'serde'], ['p', ' = { '], ['k', 'version'], ['p', ' = '], ['s', '"1.0"'], ['p', ' }']]),
    ],
  },
  {
    slug: 'json-mock-generator',
    route: '/json-mock-generator',
    theme: 'cyan',
    badge: 'WORKFLOW TOOL',
    titleLines: ['JSON Mock Data', 'Generator'],
    subtitle: 'Generate seeded fake JSON & JSONL from templates.',
    pills: ['Seeded PRNG', 'From Schema', 'Up to 500 Rows'],
    file: 'mock-users.json',
    lang: 'MOCK',
    statusTone: 'cyan',
    status: 'Generated 100 records · Seed #42',
    code: [
      L([['c', '// Template -> Seeded Output']]),
      L([['p', '{']]),
      L([['p', '  '], ['k', '"id"'], ['p', ': '], ['s', '"{{uuid}}"'], ['p', ',']]),
      L([['p', '  '], ['k', '"name"'], ['p', ': '], ['s', '"{{fullName}}"'], ['p', ',']]),
      L([['p', '  '], ['k', '"email"'], ['p', ': '], ['s', '"{{email}}"'], ['p', ',']]),
      L([['p', '  '], ['k', '"age"'], ['p', ': '], ['n', '{{int(21,65)}}'], ['p', ',']]),
      L([['p', '  '], ['k', '"tier"'], ['p', ': '], ['s', '"{{enum(free,pro)}}"']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'json-patch-builder',
    route: '/json-patch-builder',
    theme: 'green',
    badge: 'WORKFLOW TOOL',
    titleLines: ['JSON Patch', 'Builder & Tester'],
    subtitle: 'Generate & test RFC 6902 patch ops step by step.',
    pills: ['RFC 6902', 'Step Trace', 'Atomic Rollback'],
    file: 'changes.patch.json',
    lang: 'RFC 6902',
    statusTone: 'green',
    status: '2 / 2 patch ops passed · Verified',
    code: [
      L([['p', '[']]),
      L([['p', '  { '], ['k', '"op"'], ['p', ': '], ['s', '"test"'], ['p', ', '], ['k', '"path"'], ['p', ': '], ['s', '"/v"'], ['p', ', '], ['k', '"value"'], ['p', ':'], ['n', '1'], ['p', ' },']]),
      L([['p', '  { '], ['k', '"op"'], ['p', ': '], ['s', '"replace"'], ['p', ', '], ['k', '"path"'], ['p', ': '], ['s', '"/plan"'], ['p', ',']], 'add'),
      L([['p', '    '], ['k', '"value"'], ['p', ': '], ['s', '"pro"'], ['p', ' },']], 'add'),
      L([['p', '  { '], ['k', '"op"'], ['p', ': '], ['s', '"add"'], ['p', ', '], ['k', '"path"'], ['p', ': '], ['s', '"/tags/-"'], ['p', ',']], 'add'),
      L([['p', '    '], ['k', '"value"'], ['p', ': '], ['s', '"v2"'], ['p', ' }']], 'add'),
      L([['p', ']']]),
    ],
  },
  {
    slug: 'json-log-extractor',
    route: '/json-log-extractor',
    theme: 'cyan',
    badge: 'WORKFLOW TOOL',
    titleLines: ['JSON-in-Logs', 'Extractor'],
    subtitle: 'Extract, filter & export JSON from noisy app logs.',
    pills: ['Escaped JSON', 'K8s & CloudWatch', 'JSONL Export'],
    file: 'server.log',
    lang: 'LOGS',
    statusTone: 'cyan',
    status: '3 JSON payloads extracted · Export ready',
    code: [
      L([['c', '12:04:01 INFO  '], ['p', '{'], ['k', '"req"'], ['p', ':'], ['s', '"a1"'], ['p', ','], ['k', '"ms"'], ['p', ':'], ['n', '14'], ['p', '}']], 'add'),
      L([['c', '12:04:02 WARN  retrying upstream...']]),
      L([['c', '12:04:03 ERROR '], ['p', '{'], ['k', '"code"'], ['p', ':'], ['n', '502'], ['p', ','], ['k', '"ok"'], ['p', ':'], ['b', 'false'], ['p', '}']], 'del'),
      L([['c', '12:04:04 INFO  '], ['p', '{'], ['k', '"req"'], ['p', ':'], ['s', '"a2"'], ['p', ','], ['k', '"ms"'], ['p', ':'], ['n', '9'], ['p', '}']], 'add'),
      L([['c', '']]),
      L([['c', '// Extracted -> Copy as JSON Array / JSONL']]),
    ],
  },
  {
    slug: 'json-i18n-diff',
    route: '/json-i18n-diff',
    theme: 'amber',
    badge: 'WORKFLOW TOOL',
    titleLines: ['i18n Translation', 'JSON Diff'],
    subtitle: 'Find missing keys, untranslated text & placeholders.',
    pills: ['Missing Keys', 'ICU Placeholders', 'CSV / Sync Export'],
    file: 'en.json → es.json',
    lang: 'I18N',
    statusTone: 'amber',
    status: '92% complete · 1 missing · 1 placeholder',
    code: [
      L([['p', '{']]),
      L([['p', '  '], ['k', '"nav.home"'], ['p', ': '], ['s', '"Inicio"'], ['p', ',']]),
      L([['e', '- '], ['k', '"cart.cta"'], ['p', ': '], ['e', '/* MISSING in es.json */']], 'del'),
      L([['e', '! '], ['k', '"items"'], ['p', ': '], ['s', '"{n} artículos"'], ['c', ' // {count}']], 'del'),
      L([['a', '+ '], ['k', '"save"'], ['p', ': '], ['s', '"Guardar"']], 'add'),
      L([['p', '}']]),
    ],
  },

  // =========================================================================
  // WAVE 3 TOOLS (14)
  // =========================================================================
  {
    slug: 'json-to-toon',
    route: '/json-to-toon',
    theme: 'purple',
    badge: 'AI & LLM FORMAT',
    titleLines: ['JSON to TOON', 'Converter'],
    subtitle: 'Cut LLM prompt tokens 30–50% with tabular TOON.',
    pills: ['Token Savings', 'o200k_base', 'Round-Trip Safe'],
    file: 'users.toon',
    lang: 'TOON',
    statusTone: 'purple',
    status: '44% fewer LLM tokens · 128 → 71 tokens',
    code: [
      L([['t', 'users'], ['p', '['], ['n', '3'], ['p', ']{'], ['k', 'id,name,role,active'], ['p', '}:']], 'accent'),
      L([['p', '  '], ['n', '1'], ['p', ','], ['s', 'Ada'], ['p', ','], ['s', 'admin'], ['p', ','], ['b', 'true']]),
      L([['p', '  '], ['n', '2'], ['p', ','], ['s', 'Grace'], ['p', ','], ['s', 'dev'], ['p', ','], ['b', 'true']]),
      L([['p', '  '], ['n', '3'], ['p', ','], ['s', 'Linus'], ['p', ','], ['s', 'ops'], ['p', ','], ['b', 'true']]),
      L([['t', 'tags'], ['p', '['], ['n', '3'], ['p', ']: '], ['s', 'llm,compact,typed']]),
      L([['c', '# Zero repeated keys · Lossless decode']]),
    ],
  },
  {
    slug: 'toon-to-json',
    route: '/toon-to-json',
    theme: 'purple',
    badge: 'AI & LLM FORMAT',
    titleLines: ['TOON to JSON', 'Converter'],
    subtitle: 'Decode Token-Oriented Object Notation to JSON.',
    pills: ['Comma / Tab / Pipe', 'Lossless Decode', 'RFC 8259'],
    file: 'decoded.json',
    lang: 'TOON → JSON',
    statusTone: 'green',
    status: 'Decoded 2 rows · Valid RFC 8259 JSON',
    code: [
      L([['c', '// From: users[2]{id,name,role}:']]),
      L([['p', '{']]),
      L([['p', '  '], ['k', '"users"'], ['p', ': [']]),
      L([['p', '    { '], ['k', '"id"'], ['p', ': '], ['n', '1'], ['p', ', '], ['k', '"name"'], ['p', ': '], ['s', '"Ada"'], ['p', ' },']]),
      L([['p', '    { '], ['k', '"id"'], ['p', ': '], ['n', '2'], ['p', ', '], ['k', '"name"'], ['p', ': '], ['s', '"Grace"'], ['p', ' }']]),
      L([['p', '  ]']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'json-schema-to-typescript',
    route: '/json-schema-to-typescript',
    theme: 'purple',
    badge: 'SCHEMA CODEGEN',
    titleLines: ['JSON Schema', 'to TypeScript'],
    subtitle: 'Compile Draft 2020-12 & OpenAPI schemas to TS.',
    pills: ['$ref Resolution', 'JSDoc Comments', 'Interface / Type'],
    file: 'api-types.ts',
    lang: 'SCHEMA → TS',
    statusTone: 'purple',
    status: 'Draft 2020-12 → TypeScript · $ref ok',
    code: [
      L([['c', '/** OpenAPI User Component */']]),
      L([['b', 'export interface '], ['t', 'User'], ['p', ' {']]),
      L([['p', '  '], ['b', 'readonly '], ['k', 'id'], ['p', ': '], ['t', 'string'], ['p', ';']]),
      L([['p', '  '], ['k', 'role'], ['p', ': '], ['s', '"admin"'], ['p', ' | '], ['s', '"dev"'], ['p', ';']]),
      L([['p', '  '], ['k', 'email'], ['p', '?: '], ['t', 'string'], ['p', ';']]),
      L([['p', '  '], ['k', 'meta'], ['p', ': '], ['t', 'Record'], ['p', '<'], ['t', 'string'], ['p', ', '], ['t', 'unknown'], ['p', '>;']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'json-schema-diff',
    route: '/json-schema-diff',
    theme: 'red',
    badge: 'SCHEMA DIFF',
    titleLines: ['JSON Schema', 'Breaking Diff'],
    subtitle: 'Catch breaking vs additive API schema changes.',
    pills: ['Breaking Alerts', 'Additive Diff', 'Markdown Export'],
    file: 'v1 → v2.schema.json',
    lang: 'SCHEMA DIFF',
    statusTone: 'red',
    status: '2 breaking · 1 additive · Changelog ready',
    code: [
      L([['e', 'BREAKING '], ['k', '$.price']], 'del'),
      L([['p', '  type narrowed: '], ['n', 'number'], ['p', ' → '], ['e', 'integer']], 'del'),
      L([['e', 'BREAKING '], ['k', '$.required']], 'del'),
      L([['p', '  added required key: '], ['s', '"currency"']], 'del'),
      L([['a', 'ADDITIVE '], ['k', '$.note']], 'add'),
      L([['p', '  new optional property: '], ['t', 'string']], 'add'),
    ],
  },
  {
    slug: 'sql-formatter',
    route: '/sql-formatter',
    theme: 'blue',
    badge: 'FORMATTER',
    titleLines: ['SQL Formatter', '& Beautifier'],
    subtitle: 'Format & minify Postgres, MySQL, BigQuery & SQLite.',
    pills: ['6 SQL Dialects', 'UPPER / lower', 'Minify SQL'],
    file: 'analytics.sql',
    lang: 'SQL',
    statusTone: 'blue',
    status: 'Formatted PostgreSQL · 2-space indent',
    code: [
      L([['b', 'SELECT '], ['w', 'u.id, '], ['t', 'COUNT'], ['p', '(o.id) '], ['b', 'AS '], ['k', 'orders']]),
      L([['b', 'FROM '], ['w', 'users u']]),
      L([['b', 'LEFT JOIN '], ['w', 'orders o']]),
      L([['p', '  '], ['b', 'ON '], ['w', 'o.user_id = u.id']]),
      L([['b', 'WHERE '], ['w', 'u.active = '], ['b', 'TRUE']]),
      L([['b', 'GROUP BY '], ['w', 'u.id']]),
      L([['b', 'ORDER BY '], ['k', 'orders '], ['b', 'DESC'], ['p', ';']]),
    ],
  },
  {
    slug: 'yaml-formatter',
    route: '/yaml-formatter',
    theme: 'blue',
    badge: 'FORMATTER',
    titleLines: ['YAML Formatter', '& Beautifier'],
    subtitle: 'Re-indent, quote & sort keys in K8s & CI YAML.',
    pills: ['2 / 4 Spaces', 'Sort Keys', 'Quote Styles'],
    file: 'compose.yaml',
    lang: 'YAML',
    statusTone: 'blue',
    status: 'Formatted YAML 1.2 · Keys sorted',
    code: [
      L([['k', 'services'], ['p', ':']]),
      L([['p', '  '], ['k', 'api'], ['p', ':']]),
      L([['p', '    '], ['k', 'image'], ['p', ': '], ['s', 'node:22-alpine']]),
      L([['p', '    '], ['k', 'ports'], ['p', ':']]),
      L([['p', '      - '], ['s', '"8080:8080"']]),
      L([['p', '    '], ['k', 'restart'], ['p', ': '], ['s', 'unless-stopped']]),
      L([['p', '    '], ['k', 'tty'], ['p', ': '], ['b', 'false']]),
    ],
  },
  {
    slug: 'yaml-to-xml',
    route: '/yaml-to-xml',
    theme: 'amber',
    badge: 'DATA CONVERTER',
    titleLines: ['YAML to XML', 'Converter'],
    subtitle: 'Convert YAML 1.2 configs into well-formed XML.',
    pills: ['Custom Root', 'XML Header', 'Attributes @_'],
    file: 'config.xml',
    lang: 'YAML → XML',
    statusTone: 'amber',
    status: 'Converted YAML → XML · Well-formed',
    code: [
      L([['c', '<?xml version="1.0" encoding="UTF-8"?>']]),
      L([['t', '<config '], ['k', 'env'], ['p', '='], ['s', '"prod"'], ['t', '>']]),
      L([['p', '  '], ['t', '<service>'], ['w', 'api-gateway'], ['t', '</service>']]),
      L([['p', '  '], ['t', '<port>'], ['n', '8080'], ['t', '</port>']]),
      L([['p', '  '], ['t', '<tls>'], ['b', 'true'], ['t', '</tls>']]),
      L([['t', '</config>']]),
    ],
  },
  {
    slug: 'xml-to-yaml',
    route: '/xml-to-yaml',
    theme: 'amber',
    badge: 'DATA CONVERTER',
    titleLines: ['XML to YAML', 'Converter'],
    subtitle: 'Transform XML feeds & attributes into clean YAML.',
    pills: ['Keep Attributes', 'YAML 1.2', 'Custom Indent'],
    file: 'config.yaml',
    lang: 'XML → YAML',
    statusTone: 'amber',
    status: 'Converted XML → YAML 1.2 · Clean',
    code: [
      L([['k', 'config'], ['p', ':']]),
      L([['p', '  '], ['k', '"@_env"'], ['p', ': '], ['s', 'prod']]),
      L([['p', '  '], ['k', 'service'], ['p', ': '], ['s', 'api-gateway']]),
      L([['p', '  '], ['k', 'port'], ['p', ': '], ['n', '8080']]),
      L([['p', '  '], ['k', 'tls'], ['p', ': '], ['b', 'true']]),
      L([['p', '  '], ['k', 'regions'], ['p', ': ['], ['s', 'us'], ['p', ', '], ['s', 'eu'], ['p', ']']]),
    ],
  },
  {
    slug: 'json-merge',
    route: '/json-merge',
    theme: 'green',
    badge: 'JSON UTILITY',
    titleLines: ['JSON Merge', '& Deep Combine'],
    subtitle: 'Deep merge, shallow merge & RFC 7396 Merge Patch.',
    pills: ['Deep Merge', 'RFC 7396 Patch', 'Array Modes'],
    file: 'merged.json',
    lang: 'MERGE',
    statusTone: 'green',
    status: 'Merged 2 docs · +1 added · 1 updated',
    code: [
      L([['c', '// base.json + prod.override.json']]),
      L([['p', '{']]),
      L([['p', '  '], ['k', '"host"'], ['p', ': '], ['s', '"api.jsonlint.com"'], ['p', ',']], 'add'),
      L([['p', '  '], ['k', '"cache"'], ['p', ': { '], ['k', '"ttl"'], ['p', ': '], ['n', '3600'], ['p', ' },']]),
      L([['p', '  '], ['k', '"debug"'], ['p', ': '], ['b', 'false'], ['p', ',']], 'add'),
      L([['c', '  // null deleted "legacyFlag"']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'jq-playground',
    route: '/jq-playground',
    theme: 'cyan',
    badge: 'QUERY ENGINE',
    titleLines: ['jq Playground', 'Online'],
    subtitle: 'Run jq pipes, select, map & group_by in browser.',
    pills: ['Pure-TS Engine', 'Raw -r & Compact', 'Recipe Pills'],
    file: 'filter.jq',
    lang: 'JQ',
    statusTone: 'cyan',
    status: 'jq filter ok · 2 results · 0.3ms',
    code: [
      L([['c', '# jq filter']]),
      L([['t', '.users | map(select(.active)) | .[].name']], 'accent'),
      L([['c', '# Output (JSON)']]),
      L([['s', '"Ada Lovelace"']]),
      L([['s', '"Grace Hopper"']]),
      L([['c', '']]),
      L([['c', '# Supports pipes, sort_by, group_by, del']]),
    ],
  },
  {
    slug: 'env-to-json',
    route: '/env-to-json',
    theme: 'amber',
    badge: 'CONFIG CONVERTER',
    titleLines: ['.env to JSON', 'Converter'],
    subtitle: 'Convert .env files to JSON, Docker & Wrangler.',
    pills: ['Bidirectional', 'Type Coercion', 'Nested __ Keys'],
    file: '.env → config.json',
    lang: '.ENV',
    statusTone: 'amber',
    status: 'Parsed 4 env vars · Types coerced',
    code: [
      L([['c', '# PORT=8080  DEBUG=false  DB__POOL=10']]),
      L([['p', '{']]),
      L([['p', '  '], ['k', '"PORT"'], ['p', ': '], ['n', '8080'], ['p', ',']]),
      L([['p', '  '], ['k', '"DEBUG"'], ['p', ': '], ['b', 'false'], ['p', ',']]),
      L([['p', '  '], ['k', '"DB"'], ['p', ': { '], ['k', '"POOL"'], ['p', ': '], ['n', '10'], ['p', ' },']]),
      L([['p', '  '], ['k', '"API_URL"'], ['p', ': '], ['s', '"https://api.dev"']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'query-string-to-json',
    route: '/query-string-to-json',
    theme: 'amber',
    badge: 'URL CONVERTER',
    titleLines: ['Query String', 'to JSON Converter'],
    subtitle: 'Decode URL params, arrays & brackets into JSON.',
    pills: ['Bidirectional', 'Bracket Notation', 'Full URLs'],
    file: 'params.json',
    lang: 'URL QUERY',
    statusTone: 'amber',
    status: 'Decoded 3 params · Base URL kept',
    code: [
      L([['c', '// ?q=json&tags[]=a&tags[]=b&page=2']]),
      L([['p', '{']]),
      L([['p', '  '], ['k', '"q"'], ['p', ': '], ['s', '"json"'], ['p', ',']]),
      L([['p', '  '], ['k', '"tags"'], ['p', ': ['], ['s', '"a"'], ['p', ', '], ['s', '"b"'], ['p', '],']]),
      L([['p', '  '], ['k', '"filter"'], ['p', ': { '], ['k', '"active"'], ['p', ': '], ['b', 'true'], ['p', ' },']]),
      L([['p', '  '], ['k', '"page"'], ['p', ': '], ['n', '2']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'json-to-pdf',
    route: '/json-to-pdf',
    theme: 'blue',
    badge: 'DOCUMENT EXPORT',
    titleLines: ['JSON to PDF', 'Report Generator'],
    subtitle: 'Export JSON to crisp PDF tables, reports & code.',
    pills: ['Table & Report', 'Direct .pdf File', 'Print Preview'],
    file: 'report.pdf',
    lang: 'PDF 1.4',
    statusTone: 'blue',
    status: 'PDF 1.4 ready · Portrait & Landscape',
    code: [
      L([['t', 'API Health Report'], ['c', '         Page 1 / 1']], 'accent'),
      L([['c', '-------------------------------------']]),
      L([['k', 'ID  SERVICE     STATUS   LATENCY']]),
      L([['n', '01  '], ['w', 'auth-api    '], ['a', '200 OK   '], ['n', '12 ms']]),
      L([['n', '02  '], ['w', 'billing     '], ['a', '200 OK   '], ['n', '18 ms']]),
      L([['n', '03  '], ['w', 'edge-cache  '], ['a', '200 OK   '], ['n', ' 4 ms']]),
      L([['c', '-------------------------------------']]),
    ],
  },
  {
    slug: 'txt-to-json',
    route: '/txt-to-json',
    theme: 'amber',
    badge: 'TEXT PARSER',
    titleLines: ['Plain Text', 'to JSON Converter'],
    subtitle: 'Parse lines, tables, key-value & regex into JSON.',
    pills: ['5 Smart Modes', 'Regex Captures', 'Auto-Type'],
    file: 'parsed.json',
    lang: 'TXT → JSON',
    statusTone: 'amber',
    status: 'Parsed 2 records · Numbers auto-typed',
    code: [
      L([['c', '// Input: host|region|ms (pipe table)']]),
      L([['p', '[']]),
      L([['p', '  { '], ['k', '"host"'], ['p', ': '], ['s', '"edge-1"'], ['p', ', '], ['k', '"ms"'], ['p', ': '], ['n', '12'], ['p', ' },']]),
      L([['p', '  { '], ['k', '"host"'], ['p', ': '], ['s', '"edge-2"'], ['p', ', '], ['k', '"ms"'], ['p', ': '], ['n', '9'], ['p', ' }']]),
      L([['p', ']']]),
      L([['c', '// Modes: Lines, Table, KV, Blocks, Regex']]),
    ],
  },

  // =========================================================================
  // REMAINING TOOLS (29)
  // =========================================================================
  {
    slug: 'csv-to-json',
    route: '/csv-to-json',
    theme: 'amber',
    badge: 'DATA CONVERTER',
    titleLines: ['CSV to JSON', 'Converter'],
    subtitle: 'Convert CSV files to typed JSON arrays instantly.',
    pills: ['Auto Headers', 'Custom Delimiter', 'Type Detect'],
    file: 'data.csv → .json',
    lang: 'CSV → JSON',
    statusTone: 'amber',
    status: 'Parsed 2 CSV rows · Types auto-detected',
    code: [
      L([['c', '// Input: id,name,active (CSV header)']]),
      L([['p', '[']]),
      L([['p', '  { '], ['k', '"id"'], ['p', ': '], ['n', '1'], ['p', ', '], ['k', '"name"'], ['p', ': '], ['s', '"Ada"'], ['p', ', '], ['k', '"ok"'], ['p', ': '], ['b', 'true'], ['p', ' },']]),
      L([['p', '  { '], ['k', '"id"'], ['p', ': '], ['n', '2'], ['p', ', '], ['k', '"name"'], ['p', ': '], ['s', '"Grace"'], ['p', ', '], ['k', '"ok"'], ['p', ': '], ['b', 'true'], ['p', ' }']]),
      L([['p', ']']]),
      L([['c', '// Numbers & booleans typed automatically']]),
    ],
  },
  {
    slug: 'excel-to-json',
    route: '/excel-to-json',
    theme: 'amber',
    badge: 'SPREADSHEET TOOL',
    titleLines: ['Excel to JSON', 'Converter'],
    subtitle: 'Convert .xlsx & .xls workbooks to JSON in browser.',
    pills: ['.xlsx & .xls', 'Multi-Sheet', '100% Private'],
    file: 'sales.xlsx → .json',
    lang: 'XLSX → JSON',
    statusTone: 'green',
    status: 'Sheet "Q1" parsed · 3 rows · Zero uploads',
    code: [
      L([['c', '// Workbook: sales.xlsx (Sheet: Q1)']]),
      L([['p', '[']]),
      L([['p', '  {'], ['k', '"sku"'], ['p', ':'], ['s', '"PRO-1"'], ['p', ', '], ['k', '"qty"'], ['p', ':'], ['n', '42'], ['p', ', '], ['k', '"usd"'], ['p', ':'], ['n', '1218'], ['p', '},']]),
      L([['p', '  {'], ['k', '"sku"'], ['p', ':'], ['s', '"API-9"'], ['p', ', '], ['k', '"qty"'], ['p', ':'], ['n', '18'], ['p', ', '], ['k', '"usd"'], ['p', ':'], ['n', '882'], ['p', '},']]),
      L([['p', '  {'], ['k', '"sku"'], ['p', ':'], ['s', '"CLI-3"'], ['p', ', '], ['k', '"qty"'], ['p', ':'], ['n', '95'], ['p', ', '], ['k', '"usd"'], ['p', ':'], ['n', '1900'], ['p', '}']]),
      L([['p', ']']]),
      L([['c', '// Parsed locally · Files never uploaded']]),
    ],
  },
  {
    slug: 'json-base64',
    route: '/json-base64',
    theme: 'amber',
    badge: 'ENCODING',
    titleLines: ['JSON Base64', 'Encode & Decode'],
    subtitle: 'Encode JSON to Base64 or decode back with linting.',
    pills: ['UTF-8 Safe', 'URL-Safe Base64', 'Auto-Validate'],
    file: 'payload.b64',
    lang: 'BASE64',
    statusTone: 'amber',
    status: 'Encoded UTF-8 Base64 · Valid RFC 8259',
    code: [
      L([['c', '// Valid JSON Input']]),
      L([['p', '{ '], ['k', '"id"'], ['p', ': '], ['n', '42'], ['p', ', '], ['k', '"role"'], ['p', ': '], ['s', '"dev"'], ['p', ' }']]),
      L([['c', '// Base64 Output']]),
      L([['s', 'eyJpZCI6NDIsInJvbGUiOiJkZXYifQ==']], 'accent'),
      L([['c', '']]),
      L([['c', '// Reversible decode with instant lint']]),
    ],
  },
  {
    slug: 'json-error-analyzer',
    route: '/json-error-analyzer',
    theme: 'red',
    badge: 'DIAGNOSTICS',
    titleLines: ['JSON Error', 'Analyzer & Fixer'],
    subtitle: 'Pinpoint syntax errors with clear fixes & auto-repair.',
    pills: ['Line & Column', 'Plain English', '1-Click Fix'],
    file: 'broken.json',
    lang: 'ANALYZER',
    statusTone: 'red',
    status: '2 errors found · Single quotes & comma',
    code: [
      L([['p', '{']]),
      L([['p', '  '], ['e', "'name'"], ['p', ': '], ['s', '"Ada"'], ['p', ',']], 'del'),
      L([['c', '  '], ['e', '^ E002: Keys must use double quotes']], 'del'),
      L([['p', '  '], ['k', '"active"'], ['p', ': '], ['b', 'true'], ['e', ',']], 'del'),
      L([['c', '                '], ['e', '^ E001: Trailing comma']], 'del'),
      L([['p', '}']]),
      L([['a', '// Auto-Fix -> Valid RFC 8259 JSON']], 'add'),
    ],
  },
  {
    slug: 'json-flatten',
    route: '/json-flatten',
    theme: 'cyan',
    badge: 'JSON UTILITY',
    titleLines: ['JSON Flatten', '& Unflatten Tool'],
    subtitle: 'Flatten nested JSON to dot-notation keys & back.',
    pills: ['Dot Notation', 'Custom Separator', 'Unflatten'],
    file: 'flattened.json',
    lang: 'FLATTEN',
    statusTone: 'cyan',
    status: 'Flattened 3 nested levels → 4 keys',
    code: [
      L([['c', '// Nested -> Flat dot-notation keys']]),
      L([['p', '{']]),
      L([['p', '  '], ['k', '"user.id"'], ['p', ': '], ['n', '1042'], ['p', ',']]),
      L([['p', '  '], ['k', '"user.profile.city"'], ['p', ': '], ['s', '"Boston"'], ['p', ',']]),
      L([['p', '  '], ['k', '"user.roles.0"'], ['p', ': '], ['s', '"admin"'], ['p', ',']]),
      L([['p', '  '], ['k', '"user.roles.1"'], ['p', ': '], ['s', '"dev"']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'json-search',
    route: '/json-search',
    theme: 'cyan',
    badge: 'SEARCH TOOL',
    titleLines: ['JSON Search', 'Keys & Values'],
    subtitle: 'Full-text search across nested JSON with paths.',
    pills: ['Keys & Values', 'Regex & Exact', 'Copy Paths'],
    file: 'search: "email"',
    lang: 'SEARCH',
    statusTone: 'cyan',
    status: '3 matches found · Click to copy path',
    code: [
      L([['c', '// Query: "email" (keys + values)']]),
      L([['t', '$.owner.email'], ['p', '   → '], ['s', '"ada@dev.io"']], 'accent'),
      L([['t', '$.team[0].email'], ['p', ' → '], ['s', '"grace@dev.io"']], 'accent'),
      L([['t', '$.alerts.email'], ['p', '  → '], ['b', 'true']], 'accent'),
      L([['c', '']]),
      L([['c', '// Match case, exact value, or regex']]),
    ],
  },
  {
    slug: 'json-size-analyzer',
    route: '/json-size-analyzer',
    theme: 'cyan',
    badge: 'PERFORMANCE',
    titleLines: ['JSON Size &', 'Structure Analyzer'],
    subtitle: 'Inspect byte size, nesting depth & heaviest nodes.',
    pills: ['Gzip Estimate', 'Depth Analysis', 'Heaviest Keys'],
    file: 'payload-stats.json',
    lang: 'ANALYZE',
    statusTone: 'cyan',
    status: '148 KB raw · 22 KB gzip · Depth 6',
    code: [
      L([['p', '{']]),
      L([['p', '  '], ['k', '"rawBytes"'], ['p', ': '], ['n', '151552'], ['p', ',']]),
      L([['p', '  '], ['k', '"minifiedBytes"'], ['p', ': '], ['n', '118420'], ['p', ',']]),
      L([['p', '  '], ['k', '"gzipEstimate"'], ['p', ': '], ['s', '"22.4 KB"'], ['p', ',']]),
      L([['p', '  '], ['k', '"maxDepth"'], ['p', ': '], ['n', '6'], ['p', ',']]),
      L([['p', '  '], ['k', '"largestNode"'], ['p', ': '], ['s', '"$.items (74%)"']], 'accent'),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'json-sort',
    route: '/json-sort',
    theme: 'green',
    badge: 'JSON UTILITY',
    titleLines: ['JSON Key Sorter', 'Alphabetically'],
    subtitle: 'Sort nested JSON keys A–Z or Z–A for clean diffs.',
    pills: ['Recursive Sort', 'A–Z & Z–A', 'Clean Git Diffs'],
    file: 'sorted.json',
    lang: 'SORT',
    statusTone: 'green',
    status: 'Sorted 5 keys recursively (A → Z)',
    code: [
      L([['c', '// Deterministic key order (A -> Z)']]),
      L([['p', '{']]),
      L([['p', '  '], ['k', '"active"'], ['p', ': '], ['b', 'true'], ['p', ',']]),
      L([['p', '  '], ['k', '"email"'], ['p', ': '], ['s', '"ada@jsonlint.com"'], ['p', ',']]),
      L([['p', '  '], ['k', '"id"'], ['p', ': '], ['n', '1042'], ['p', ',']]),
      L([['p', '  '], ['k', '"name"'], ['p', ': '], ['s', '"Ada Lovelace"'], ['p', ',']]),
      L([['p', '  '], ['k', '"role"'], ['p', ': '], ['s', '"engineer"']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'json-stringify',
    route: '/json-stringify',
    theme: 'amber',
    badge: 'SERIALIZER',
    titleLines: ['JSON Stringify', 'Online Tool'],
    subtitle: 'Serialize JSON objects to escaped strings cleanly.',
    pills: ['JSON.stringify()', 'Compact / Pretty', 'Code-Ready'],
    file: 'stringified.txt',
    lang: 'STRINGIFY',
    statusTone: 'amber',
    status: 'Serialized to quoted JSON string',
    code: [
      L([['c', '// Input Object']]),
      L([['p', '{ '], ['k', '"event"'], ['p', ': '], ['s', '"deploy"'], ['p', ', '], ['k', '"ok"'], ['p', ': '], ['b', 'true'], ['p', ' }']]),
      L([['c', '// JSON.stringify(obj) Output']]),
      L([['s', '"{\\"event\\":\\"deploy\\",\\"ok\\":true}"']], 'accent'),
      L([['c', '']]),
      L([['c', '// Ready for SQL, JS, env vars & APIs']]),
    ],
  },
  {
    slug: 'json-to-chart',
    route: '/json-to-chart',
    theme: 'blue',
    badge: 'DATA VISUALIZER',
    titleLines: ['JSON to Chart', 'SVG & PNG Maker'],
    subtitle: 'Turn JSON arrays into bar, line & donut charts.',
    pills: ['Bar · Line · Donut', 'SVG & PNG Export', 'ChartKit Spec'],
    file: 'revenue-chart.svg',
    lang: 'CHART',
    statusTone: 'blue',
    status: 'Bar chart rendered · Export SVG / PNG',
    code: [
      L([['p', '{ '], ['k', '"type"'], ['p', ': '], ['s', '"bar"'], ['p', ', '], ['k', '"title"'], ['p', ': '], ['s', '"Revenue"'], ['p', ',']]),
      L([['p', '  '], ['k', '"encoding"'], ['p', ': { '], ['k', '"x"'], ['p', ': '], ['s', '"month"'], ['p', ', '], ['k', '"y"'], ['p', ': '], ['s', '"usd"'], ['p', ' },']]),
      L([['p', '  '], ['k', '"data"'], ['p', ': [']]),
      L([['p', '    { '], ['k', '"month"'], ['p', ': '], ['s', '"Jan"'], ['p', ', '], ['k', '"usd"'], ['p', ': '], ['n', '42000'], ['p', ' },']], 'accent'),
      L([['p', '    { '], ['k', '"month"'], ['p', ': '], ['s', '"Feb"'], ['p', ', '], ['k', '"usd"'], ['p', ': '], ['n', '46800'], ['p', ' },']], 'accent'),
      L([['p', '    { '], ['k', '"month"'], ['p', ': '], ['s', '"Mar"'], ['p', ', '], ['k', '"usd"'], ['p', ': '], ['n', '51400'], ['p', ' }']], 'add'),
      L([['p', '  ] }']]),
    ],
  },
  {
    slug: 'json-to-csharp',
    route: '/json-to-csharp',
    theme: 'purple',
    badge: 'CODE GENERATOR',
    titleLines: ['JSON to C#', 'Classes & Records'],
    subtitle: 'Generate C# POCOs & records for System.Text.Json.',
    pills: ['System.Text.Json', 'Newtonsoft', 'C# Records'],
    file: 'User.cs',
    lang: 'C#',
    statusTone: 'purple',
    status: 'Generated C# record · JsonPropertyName',
    code: [
      L([['b', 'public record '], ['t', 'User'], ['p', ' {']]),
      L([['p', '  ['], ['t', 'JsonPropertyName'], ['p', '('], ['s', '"user_id"'], ['p', ')]']]),
      L([['p', '  '], ['b', 'public '], ['t', 'int '], ['k', 'UserId'], ['p', ' { '], ['b', 'get'], ['p', '; '], ['b', 'init'], ['p', '; }']]),
      L([['p', '  '], ['b', 'public '], ['t', 'string '], ['k', 'Name'], ['p', ' { '], ['b', 'get'], ['p', '; '], ['b', 'init'], ['p', '; }']]),
      L([['p', '  '], ['b', 'public '], ['t', 'bool '], ['k', 'Active'], ['p', ' { '], ['b', 'get'], ['p', '; '], ['b', 'init'], ['p', '; }']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'json-to-excel',
    route: '/json-to-excel',
    theme: 'amber',
    badge: 'SPREADSHEET TOOL',
    titleLines: ['JSON to Excel', 'XLSX Converter'],
    subtitle: 'Export nested JSON arrays to real .xlsx workbooks.',
    pills: ['Native .xlsx', 'Nested Flatten', 'Auto Columns'],
    file: 'export.xlsx',
    lang: 'JSON → XLSX',
    statusTone: 'green',
    status: 'Exported export.xlsx · 3 rows · 4 cols',
    code: [
      L([['c', '// Flattened Excel Worksheet (Sheet1)']]),
      L([['k', 'id  '], ['k', 'name       '], ['k', 'city      '], ['k', 'active']], 'accent'),
      L([['c', '-------------------------------------']]),
      L([['n', '01  '], ['s', 'Alice      '], ['s', 'New York  '], ['b', 'TRUE']]),
      L([['n', '02  '], ['s', 'Grace      '], ['s', 'Boston    '], ['b', 'TRUE']]),
      L([['n', '03  '], ['s', 'Linus      '], ['s', 'Portland  '], ['b', 'FALSE']]),
      L([['c', '// Nested address.city flattened cleanly']]),
    ],
  },
  {
    slug: 'json-to-go',
    route: '/json-to-go',
    theme: 'purple',
    badge: 'CODE GENERATOR',
    titleLines: ['JSON to Go', 'Struct Generator'],
    subtitle: 'Generate type-safe Go structs with json tags.',
    pills: ['json:"..." Tags', 'omitempty', 'Nested Structs'],
    file: 'models.go',
    lang: 'GO',
    statusTone: 'purple',
    status: 'Generated Go struct · encoding/json',
    code: [
      L([['b', 'type '], ['t', 'User '], ['b', 'struct '], ['p', '{']]),
      L([['p', '  '], ['k', 'ID     '], ['t', 'int      '], ['s', '`json:"id"`']]),
      L([['p', '  '], ['k', 'Name   '], ['t', 'string   '], ['s', '`json:"name"`']]),
      L([['p', '  '], ['k', 'Email  '], ['t', 'string   '], ['s', '`json:"email"`']]),
      L([['p', '  '], ['k', 'Roles  '], ['t', '[]string '], ['s', '`json:"roles"`']]),
      L([['p', '  '], ['k', 'Active '], ['t', 'bool     '], ['s', '`json:"active"`']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'json-to-java',
    route: '/json-to-java',
    theme: 'purple',
    badge: 'CODE GENERATOR',
    titleLines: ['JSON to Java', 'POJOs & Records'],
    subtitle: 'Generate Java records & POJOs for Jackson or Gson.',
    pills: ['Java 16+ Records', 'Jackson & Gson', 'Lombok'],
    file: 'User.java',
    lang: 'JAVA',
    statusTone: 'purple',
    status: 'Java record · @JsonProperty ready',
    code: [
      L([['b', 'public record '], ['t', 'User'], ['p', '(']]),
      L([['p', '  @'], ['t', 'JsonProperty'], ['p', '('], ['s', '"id"'], ['p', ') '], ['t', 'long '], ['k', 'id'], ['p', ',']]),
      L([['p', '  @'], ['t', 'JsonProperty'], ['p', '('], ['s', '"name"'], ['p', ') '], ['t', 'String '], ['k', 'name'], ['p', ',']]),
      L([['p', '  @'], ['t', 'JsonProperty'], ['p', '('], ['s', '"email"'], ['p', ') '], ['t', 'String '], ['k', 'email'], ['p', ',']]),
      L([['p', '  @'], ['t', 'JsonProperty'], ['p', '('], ['s', '"active"'], ['p', ') '], ['t', 'boolean '], ['k', 'active']]),
      L([['p', ') {}']]),
    ],
  },
  {
    slug: 'json-to-kotlin',
    route: '/json-to-kotlin',
    theme: 'purple',
    badge: 'CODE GENERATOR',
    titleLines: ['JSON to Kotlin', 'Data Classes'],
    subtitle: 'Generate Kotlin data classes for kotlinx & Moshi.',
    pills: ['kotlinx.serial', 'Moshi & Gson', 'Null Safety'],
    file: 'User.kt',
    lang: 'KOTLIN',
    statusTone: 'purple',
    status: 'Kotlin @Serializable data class ready',
    code: [
      L([['t', '@Serializable']]),
      L([['b', 'data class '], ['t', 'User'], ['p', '(']]),
      L([['p', '  '], ['b', 'val '], ['k', 'id'], ['p', ': '], ['t', 'Int'], ['p', ',']]),
      L([['p', '  @'], ['t', 'SerialName'], ['p', '('], ['s', '"user_name"'], ['p', ')']]),
      L([['p', '  '], ['b', 'val '], ['k', 'userName'], ['p', ': '], ['t', 'String'], ['p', ',']]),
      L([['p', '  '], ['b', 'val '], ['k', 'roles'], ['p', ': '], ['t', 'List'], ['p', '<'], ['t', 'String'], ['p', '>,']]),
      L([['p', '  '], ['b', 'val '], ['k', 'bio'], ['p', ': '], ['t', 'String?'], ['p', ' = '], ['b', 'null']]),
      L([['p', ')']]),
    ],
  },
  {
    slug: 'json-to-markdown',
    route: '/json-to-markdown',
    theme: 'amber',
    badge: 'DATA CONVERTER',
    titleLines: ['JSON to', 'Markdown Table'],
    subtitle: 'Convert JSON arrays into clean GFM tables fast.',
    pills: ['GitHub Flavored', 'Auto Align', 'README Ready'],
    file: 'table.md',
    lang: 'MARKDOWN',
    statusTone: 'amber',
    status: 'Generated GFM table · 3 rows · 4 cols',
    code: [
      L([['p', '| '], ['k', 'id'], ['p', ' | '], ['k', 'name '], ['p', ' | '], ['k', 'role '], ['p', ' | '], ['k', 'active'], ['p', ' |']], 'accent'),
      L([['c', '|---:|:------|:------|:------:|']]),
      L([['p', '|  '], ['n', '1'], ['p', ' | '], ['s', 'Ada  '], ['p', ' | '], ['s', 'Admin'], ['p', ' | '], ['b', 'true  '], ['p', ' |']]),
      L([['p', '|  '], ['n', '2'], ['p', ' | '], ['s', 'Grace'], ['p', ' | '], ['s', 'Dev  '], ['p', ' | '], ['b', 'true  '], ['p', ' |']]),
      L([['p', '|  '], ['n', '3'], ['p', ' | '], ['s', 'Linus'], ['p', ' | '], ['s', 'Ops  '], ['p', ' | '], ['b', 'false '], ['p', ' |']]),
      L([['c', '']]),
      L([['c', '<!-- Ready for GitHub README & Docs -->']]),
    ],
  },
  {
    slug: 'json-to-php',
    route: '/json-to-php',
    theme: 'purple',
    badge: 'CODE GENERATOR',
    titleLines: ['JSON to PHP 8', 'Typed Classes'],
    subtitle: 'Generate PHP 8+ classes with constructor promotion.',
    pills: ['PHP 8.2 Readonly', 'Typed Props', 'fromArray()'],
    file: 'User.php',
    lang: 'PHP 8',
    statusTone: 'purple',
    status: 'Generated PHP 8.2 readonly class',
    code: [
      L([['b', 'readonly class '], ['t', 'User'], ['p', ' {']]),
      L([['p', '  '], ['b', 'public function '], ['t', '__construct'], ['p', '(']]),
      L([['p', '    '], ['b', 'public '], ['t', 'int '], ['k', '$id'], ['p', ',']]),
      L([['p', '    '], ['b', 'public '], ['t', 'string '], ['k', '$name'], ['p', ',']]),
      L([['p', '    '], ['b', 'public '], ['t', 'string '], ['k', '$email'], ['p', ',']]),
      L([['p', '    '], ['b', 'public '], ['t', 'bool '], ['k', '$active'], ['p', ',']]),
      L([['p', '  ) {}']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'json-to-rust',
    route: '/json-to-rust',
    theme: 'purple',
    badge: 'CODE GENERATOR',
    titleLines: ['JSON to Rust', 'Serde Structs'],
    subtitle: 'Generate Rust structs with Serde derive & rename.',
    pills: ['Serde Derive', 'snake_case', 'Option<T>'],
    file: 'models.rs',
    lang: 'RUST',
    statusTone: 'purple',
    status: 'Serde Serialize + Deserialize ready',
    code: [
      L([['t', '#[derive(Debug, Serialize, Deserialize)]']]),
      L([['b', 'pub struct '], ['t', 'User'], ['p', ' {']]),
      L([['p', '  '], ['b', 'pub '], ['k', 'id'], ['p', ': '], ['t', 'i64'], ['p', ',']]),
      L([['p', '  '], ['t', '#[serde(rename = '], ['s', '"userName"'], ['t', ')]']]),
      L([['p', '  '], ['b', 'pub '], ['k', 'user_name'], ['p', ': '], ['t', 'String'], ['p', ',']]),
      L([['p', '  '], ['b', 'pub '], ['k', 'roles'], ['p', ': '], ['t', 'Vec'], ['p', '<'], ['t', 'String'], ['p', '>,']]),
      L([['p', '  '], ['b', 'pub '], ['k', 'bio'], ['p', ': '], ['t', 'Option'], ['p', '<'], ['t', 'String'], ['p', '>,']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'json-to-sql',
    route: '/json-to-sql',
    theme: 'amber',
    badge: 'DATA CONVERTER',
    titleLines: ['JSON to SQL', 'INSERT & DDL'],
    subtitle: 'Generate CREATE TABLE & INSERT for 4 SQL dialects.',
    pills: ['Postgres & MySQL', 'SQLite & MSSQL', 'Type Inference'],
    file: 'seed.sql',
    lang: 'JSON → SQL',
    statusTone: 'amber',
    status: 'Generated DDL + 2 SQL INSERT rows',
    code: [
      L([['b', 'CREATE TABLE '], ['t', 'users'], ['p', ' (']]),
      L([['p', '  '], ['k', 'id '], ['t', 'INT'], ['p', ', '], ['k', 'name '], ['t', 'TEXT'], ['p', ', '], ['k', 'active '], ['t', 'BOOLEAN']]),
      L([['p', ');']]),
      L([['b', 'INSERT INTO '], ['t', 'users'], ['p', ' ('], ['k', 'id, name, active'], ['p', ')']]),
      L([['b', 'VALUES']]),
      L([['p', '  ('], ['n', '1'], ['p', ', '], ['s', "'Ada'"], ['p', ', '], ['b', 'TRUE'], ['p', '),']]),
      L([['p', '  ('], ['n', '2'], ['p', ', '], ['s', "'Grace'"], ['p', ', '], ['b', 'TRUE'], ['p', ');']]),
    ],
  },
  {
    slug: 'json-to-swift',
    route: '/json-to-swift',
    theme: 'purple',
    badge: 'CODE GENERATOR',
    titleLines: ['JSON to Swift', 'Codable Structs'],
    subtitle: 'Generate Swift Codable structs & CodingKeys fast.',
    pills: ['Codable Struct', 'CodingKeys', 'Optionals ?'],
    file: 'User.swift',
    lang: 'SWIFT',
    statusTone: 'purple',
    status: 'Swift Codable + CodingKeys generated',
    code: [
      L([['b', 'struct '], ['t', 'User'], ['p', ': '], ['t', 'Codable'], ['p', ' {']]),
      L([['p', '  '], ['b', 'let '], ['k', 'id'], ['p', ': '], ['t', 'Int']]),
      L([['p', '  '], ['b', 'let '], ['k', 'userName'], ['p', ': '], ['t', 'String']]),
      L([['p', '  '], ['b', 'let '], ['k', 'bio'], ['p', ': '], ['t', 'String?']]),
      L([['p', '  '], ['b', 'enum '], ['t', 'CodingKeys'], ['p', ': '], ['t', 'String, CodingKey'], ['p', ' {']]),
      L([['p', '    '], ['b', 'case '], ['k', 'id, bio']]),
      L([['p', '    '], ['b', 'case '], ['k', 'userName'], ['p', ' = '], ['s', '"user_name"']]),
      L([['p', '  }']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'json-to-table',
    route: '/json-to-table',
    theme: 'cyan',
    badge: 'VISUALIZER',
    titleLines: ['JSON to Table', '& HTML Viewer'],
    subtitle: 'Inspect JSON arrays in a sortable HTML data table.',
    pills: ['Nested Cells', 'Export HTML', 'Instant Preview'],
    file: 'table.html',
    lang: 'TABLE',
    statusTone: 'cyan',
    status: 'Rendered 3 rows · Copy clean HTML',
    code: [
      L([['t', '<table>']]),
      L([['p', '  '], ['t', '<thead><tr>']]),
      L([['p', '    '], ['t', '<th>'], ['k', 'id'], ['t', '</th><th>'], ['k', 'name'], ['t', '</th><th>'], ['k', 'ok'], ['t', '</th>']]),
      L([['p', '  '], ['t', '</tr></thead>']]),
      L([['p', '  '], ['t', '<tbody><tr>']]),
      L([['p', '    '], ['t', '<td>'], ['n', '1'], ['t', '</td><td>'], ['s', 'Ada'], ['t', '</td><td>'], ['b', 'true'], ['t', '</td>']]),
      L([['p', '  '], ['t', '</tr></tbody>']]),
      L([['t', '</table>']]),
    ],
  },
  {
    slug: 'json-to-toml',
    route: '/json-to-toml',
    theme: 'amber',
    badge: 'DATA CONVERTER',
    titleLines: ['JSON to TOML', 'Converter'],
    subtitle: 'Convert JSON objects to clean TOML 1.0 configs.',
    pills: ['TOML 1.0 Spec', 'Nested Tables', 'Cargo & Python'],
    file: 'config.toml',
    lang: 'JSON → TOML',
    statusTone: 'amber',
    status: 'Converted to TOML 1.0 · 2 tables',
    code: [
      L([['k', 'title'], ['p', ' = '], ['s', '"Release Pipeline"']]),
      L([['k', 'retries'], ['p', ' = '], ['n', '3']]),
      L([['c', '']]),
      L([['t', '[service]']]),
      L([['k', 'name'], ['p', ' = '], ['s', '"api-gateway"']]),
      L([['k', 'ports'], ['p', ' = ['], ['n', '80'], ['p', ', '], ['n', '443'], ['p', ']']]),
      L([['k', 'tls'], ['p', ' = '], ['b', 'true']]),
    ],
  },
  {
    slug: 'json-to-xml',
    route: '/json-to-xml',
    theme: 'amber',
    badge: 'DATA CONVERTER',
    titleLines: ['JSON to XML', 'Converter'],
    subtitle: 'Transform JSON objects & arrays to valid XML.',
    pills: ['Custom Root', 'Attributes', 'Pretty-Print'],
    file: 'output.xml',
    lang: 'JSON → XML',
    statusTone: 'amber',
    status: 'Converted to well-formed XML 1.0',
    code: [
      L([['c', '<?xml version="1.0" encoding="UTF-8"?>']]),
      L([['t', '<user '], ['k', 'id'], ['p', '='], ['s', '"1042"'], ['t', '>']]),
      L([['p', '  '], ['t', '<name>'], ['w', 'Ada Lovelace'], ['t', '</name>']]),
      L([['p', '  '], ['t', '<roles>']]),
      L([['p', '    '], ['t', '<item>'], ['w', 'admin'], ['t', '</item>']]),
      L([['p', '  '], ['t', '</roles>']]),
      L([['t', '</user>']]),
    ],
  },
  {
    slug: 'json-unescape',
    route: '/json-unescape',
    theme: 'amber',
    badge: 'ENCODING',
    titleLines: ['JSON Unescape', 'Online Tool'],
    subtitle: 'Strip backslashes & restore readable JSON fast.',
    pills: ['Fix \\" & \\n', 'Double-Escaped', 'Auto-Format'],
    file: 'unescaped.json',
    lang: 'UNESCAPE',
    statusTone: 'green',
    status: 'Unescaped string → Valid pretty JSON',
    code: [
      L([['c', '// Escaped Input']]),
      L([['e', '"{\\"id\\":42,\\"msg\\":\\"Hi\\\\nAda\\"}"']], 'del'),
      L([['c', '// Clean Unescaped JSON']]),
      L([['p', '{']]),
      L([['p', '  '], ['k', '"id"'], ['p', ': '], ['n', '42'], ['p', ',']], 'add'),
      L([['p', '  '], ['k', '"msg"'], ['p', ': '], ['s', '"Hi\\nAda"']], 'add'),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'jsonc-to-json',
    route: '/jsonc-to-json',
    theme: 'green',
    badge: 'CONFIG CONVERTER',
    titleLines: ['JSONC & JSON5', 'to Strict JSON'],
    subtitle: 'Strip // comments & trailing commas for RFC 8259.',
    pills: ['tsconfig.json', 'Strip Comments', 'Remove Commas'],
    file: 'tsconfig.json',
    lang: 'JSONC → JSON',
    statusTone: 'green',
    status: 'Stripped comments · Valid RFC 8259',
    code: [
      L([['p', '{']]),
      L([['e', '- // VS Code & tsconfig comments']], 'del'),
      L([['p', '  '], ['k', '"target"'], ['p', ': '], ['s', '"ES2022"'], ['p', ',']]),
      L([['p', '  '], ['k', '"strict"'], ['p', ': '], ['b', 'true'], ['e', ',']], 'del'),
      L([['a', '+ '], ['k', '"strict"'], ['p', ': '], ['b', 'true']], 'add'),
      L([['p', '}']]),
      L([['c', '// Safe for standard JSON.parse()']]),
    ],
  },
  {
    slug: 'sql-to-json',
    route: '/sql-to-json',
    theme: 'amber',
    badge: 'DATA CONVERTER',
    titleLines: ['SQL to JSON', 'INSERT Parser'],
    subtitle: 'Extract SQL INSERT dumps into clean JSON arrays.',
    pills: ['INSERT Parser', 'Typed Values', 'API Ready'],
    file: 'dump.sql → .json',
    lang: 'SQL → JSON',
    statusTone: 'amber',
    status: 'Extracted 2 SQL rows → JSON array',
    code: [
      L([['c', "-- INSERT INTO users VALUES (1,'Ada')"]]),
      L([['p', '[']]),
      L([['p', '  { '], ['k', '"id"'], ['p', ': '], ['n', '1'], ['p', ', '], ['k', '"name"'], ['p', ': '], ['s', '"Ada"'], ['p', ', '], ['k', '"ok"'], ['p', ': '], ['b', 'true'], ['p', ' },']]),
      L([['p', '  { '], ['k', '"id"'], ['p', ': '], ['n', '2'], ['p', ', '], ['k', '"name"'], ['p', ': '], ['s', '"Grace"'], ['p', ', '], ['k', '"ok"'], ['p', ': '], ['b', 'true'], ['p', ' }']]),
      L([['p', ']']]),
      L([['c', '// Handles NULL, booleans & multi-row']]),
    ],
  },
  {
    slug: 'toml-to-json',
    route: '/toml-to-json',
    theme: 'amber',
    badge: 'DATA CONVERTER',
    titleLines: ['TOML to JSON', 'Converter'],
    subtitle: 'Parse Cargo.toml & pyproject.toml into valid JSON.',
    pills: ['TOML 1.0 Spec', 'Nested Tables', 'ISO Dates'],
    file: 'Cargo.toml → .json',
    lang: 'TOML → JSON',
    statusTone: 'amber',
    status: 'Converted TOML 1.0 → Valid RFC 8259',
    code: [
      L([['c', '// From: [package] in Cargo.toml']]),
      L([['p', '{']]),
      L([['p', '  '], ['k', '"package"'], ['p', ': {']]),
      L([['p', '    '], ['k', '"name"'], ['p', ': '], ['s', '"jsonlint-core"'], ['p', ',']]),
      L([['p', '    '], ['k', '"version"'], ['p', ': '], ['s', '"2.4.0"'], ['p', ',']]),
      L([['p', '    '], ['k', '"edition"'], ['p', ': '], ['s', '"2024"']]),
      L([['p', '  }']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'xml-to-json',
    route: '/xml-to-json',
    theme: 'amber',
    badge: 'DATA CONVERTER',
    titleLines: ['XML to JSON', 'Converter'],
    subtitle: 'Parse XML elements, attributes & feeds to JSON.',
    pills: ['Keep Attributes', 'Namespaces', 'Pretty Output'],
    file: 'feed.xml → .json',
    lang: 'XML → JSON',
    statusTone: 'amber',
    status: 'Parsed XML tree · Attributes preserved',
    code: [
      L([['c', '// From: <order id="ORD-9"><paid>true</paid>']]),
      L([['p', '{']]),
      L([['p', '  '], ['k', '"order"'], ['p', ': {']]),
      L([['p', '    '], ['k', '"@id"'], ['p', ': '], ['s', '"ORD-9"'], ['p', ',']]),
      L([['p', '    '], ['k', '"total"'], ['p', ': '], ['n', '49.0'], ['p', ',']]),
      L([['p', '    '], ['k', '"paid"'], ['p', ': '], ['b', 'true']]),
      L([['p', '  }']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'yaml-to-json',
    route: '/yaml-to-json',
    theme: 'amber',
    badge: 'DATA CONVERTER',
    titleLines: ['YAML to JSON', 'Converter'],
    subtitle: 'Convert Kubernetes, Docker & CI YAML to JSON.',
    pills: ['YAML 1.2', 'K8s & Docker', 'RFC 8259 JSON'],
    file: 'deploy.yaml → .json',
    lang: 'YAML → JSON',
    statusTone: 'amber',
    status: 'Converted YAML 1.2 → Valid JSON',
    code: [
      L([['c', '// From: deploy.yaml (Kubernetes)']]),
      L([['p', '{']]),
      L([['p', '  '], ['k', '"kind"'], ['p', ': '], ['s', '"Deployment"'], ['p', ',']]),
      L([['p', '  '], ['k', '"spec"'], ['p', ': {']]),
      L([['p', '    '], ['k', '"replicas"'], ['p', ': '], ['n', '3'], ['p', ',']]),
      L([['p', '    '], ['k', '"tls"'], ['p', ': '], ['b', 'true']]),
      L([['p', '  }']]),
      L([['p', '}']]),
    ],
  },

  // =========================================================================
  // LEARN GUIDES (25)
  // =========================================================================
  {
    slug: 'fix-unexpected-end-of-json-input',
    route: '/fix-unexpected-end-of-json-input',
    theme: 'red',
    badge: 'ERROR FIX',
    titleLines: ['Unexpected End', 'of JSON Input'],
    subtitle: 'Fix empty responses, truncated JSON & fetch bugs.',
    pills: ['Empty Body', 'Truncated JSON', 'fetch() Guard'],
    file: 'fetch-fix.js',
    lang: 'ERROR FIX',
    statusTone: 'green',
    status: 'Guard res.ok & empty body before parse',
    code: [
      L([['e', '// SyntaxError: Unexpected end of JSON']], 'del'),
      L([['b', 'const '], ['w', 'text = '], ['b', 'await '], ['w', 'res.text();']]),
      L([['b', 'if '], ['p', '(!res.ok || !text.trim()) {']], 'add'),
      L([['p', '  '], ['b', 'return null'], ['p', '; '], ['c', '// Handle 204 / empty']], 'add'),
      L([['p', '}']]),
      L([['b', 'const '], ['w', 'data = '], ['t', 'JSON'], ['p', '.parse(text);']], 'add'),
    ],
  },
  {
    slug: 'how-to-open-json-file',
    route: '/how-to-open-json-file',
    theme: 'cyan',
    badge: 'JSON GUIDE',
    titleLines: ['How to Open a', 'JSON File Anywhere'],
    subtitle: 'View & edit .json files on macOS, Windows & Linux.',
    pills: ['Browser & VS Code', 'CLI & jq', 'All Platforms'],
    file: 'open-json.sh',
    lang: 'GUIDE',
    statusTone: 'cyan',
    status: 'Open, format & inspect .json on any OS',
    code: [
      L([['c', '# Inspect & format from terminal']]),
      L([['t', 'jq '], ['s', '"." '], ['w', 'data.json'], ['p', ' | '], ['t', 'less']], 'accent'),
      L([['c', '# Python built-in pretty-printer']]),
      L([['t', 'python3 '], ['p', '-m '], ['w', 'json.tool data.json']]),
      L([['c', '# Open in VS Code or browser']]),
      L([['t', 'code '], ['w', 'data.json']]),
    ],
  },
  {
    slug: 'json-comments',
    route: '/json-comments',
    theme: 'cyan',
    badge: 'JSON GUIDE',
    titleLines: ['Comments in JSON', '& Safe Workarounds'],
    subtitle: 'Why RFC 8259 bans comments — JSONC, JSON5 & tips.',
    pills: ['RFC 8259', 'JSONC & JSON5', '$comment Field'],
    file: 'config.jsonc',
    lang: 'JSONC',
    statusTone: 'cyan',
    status: 'Use JSONC or strip comments for parsers',
    code: [
      L([['p', '{']]),
      L([['e', '  // Invalid in strict RFC 8259 JSON']], 'del'),
      L([['p', '  '], ['k', '"$comment"'], ['p', ': '], ['s', '"Safe schema note"'], ['p', ',']], 'add'),
      L([['p', '  '], ['k', '"port"'], ['p', ': '], ['n', '8080'], ['p', ',']]),
      L([['p', '  '], ['k', '"tls"'], ['p', ': '], ['b', 'true']]),
      L([['p', '}']]),
      L([['c', '// Or use .jsonc / tsconfig.json']]),
    ],
  },
  {
    slug: 'json-date-format',
    route: '/json-date-format',
    theme: 'cyan',
    badge: 'JSON GUIDE',
    titleLines: ['JSON Date Format', 'ISO 8601 Guide'],
    subtitle: 'Represent dates, UTC offsets & timestamps right.',
    pills: ['ISO 8601 UTC', 'Unix Epoch', 'Schema format'],
    file: 'timestamps.json',
    lang: 'ISO 8601',
    statusTone: 'cyan',
    status: 'Prefer UTC ISO 8601: YYYY-MM-DDTHH:mm:ssZ',
    code: [
      L([['p', '{']]),
      L([['p', '  '], ['k', '"createdAt"'], ['p', ': '], ['s', '"2026-12-27T09:30:00Z"'], ['p', ',']], 'accent'),
      L([['p', '  '], ['k', '"offset"'], ['p', ': '], ['s', '"2026-12-27T04:30-05:00"'], ['p', ',']]),
      L([['p', '  '], ['k', '"dateOnly"'], ['p', ': '], ['s', '"2026-12-27"'], ['p', ',']]),
      L([['p', '  '], ['k', '"unixMs"'], ['p', ': '], ['n', '1798363800000']]),
      L([['p', '}']]),
      L([['c', '// JSON Schema: { "format": "date-time" }']]),
    ],
  },
  {
    slug: 'json-lines',
    route: '/json-lines',
    theme: 'cyan',
    badge: 'JSON GUIDE',
    titleLines: ['JSON Lines (JSONL)', '& NDJSON Guide'],
    subtitle: 'Stream one JSON object per line for logs & AI.',
    pills: ['1 Record / Line', 'Streamable', 'LLM Pipelines'],
    file: 'events.jsonl',
    lang: 'JSONL',
    statusTone: 'green',
    status: 'Appendable · Streamable · Zero wrapper []',
    code: [
      L([['p', '{'], ['k', '"ts"'], ['p', ':'], ['n', '17352601'], ['p', ','], ['k', '"evt"'], ['p', ':'], ['s', '"signup"'], ['p', '}']]),
      L([['p', '{'], ['k', '"ts"'], ['p', ':'], ['n', '17352609'], ['p', ','], ['k', '"evt"'], ['p', ':'], ['s', '"upgrade"'], ['p', '}']]),
      L([['p', '{'], ['k', '"ts"'], ['p', ':'], ['n', '17352614'], ['p', ','], ['k', '"evt"'], ['p', ':'], ['s', '"export"'], ['p', '}']]),
      L([['c', '']]),
      L([['c', '// Rules: UTF-8 · \\n delimiter · no commas']]),
      L([['c', '// Process gigabytes line-by-line in O(1)']]),
    ],
  },
  {
    slug: 'json-multiline-string',
    route: '/json-multiline-string',
    theme: 'cyan',
    badge: 'JSON GUIDE',
    titleLines: ['JSON Multiline', 'Strings Guide'],
    subtitle: 'Why raw line breaks fail & how to escape with \\n.',
    pills: ['Escape with \\n', 'String Arrays', 'RFC 8259'],
    file: 'multiline.json',
    lang: 'STRINGS',
    statusTone: 'green',
    status: 'Valid JSON · Use \\n or an array of lines',
    code: [
      L([['p', '{']]),
      L([['c', '  // Escape newlines with \\n']]),
      L([['p', '  '], ['k', '"note"'], ['p', ': '], ['s', '"Line 1\\nLine 2\\nLine 3"'], ['p', ',']], 'add'),
      L([['c', '  // Or use a readable string array']]),
      L([['p', '  '], ['k', '"lines"'], ['p', ': [']]),
      L([['p', '    '], ['s', '"Line 1"'], ['p', ', '], ['s', '"Line 2"']]),
      L([['p', '  ]']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'json-parse-error',
    route: '/json-parse-error',
    theme: 'red',
    badge: 'ERROR FIX',
    titleLines: ['JSON Parse Error', 'Complete Fix Guide'],
    subtitle: 'Find & fix invalid tokens, quotes, commas & escapes.',
    pills: ['All Languages', 'Common Traps', 'Fix Checklist'],
    file: 'parse-fix.json',
    lang: 'ERROR FIX',
    statusTone: 'red',
    status: 'Diagnose & fix top 6 JSON syntax errors',
    code: [
      L([['c', '// Common JSON parse errors']]),
      L([['e', "- { 'id': 1, }         // quotes & comma"]], 'del'),
      L([['e', '- { "n": undefined }   // not JSON null']], 'del'),
      L([['e', '- <!DOCTYPE html>...   // HTML 500 page']], 'del'),
      L([['c', '// Valid RFC 8259 JSON']]),
      L([['a', '+ { "id": 1, "n": null }']], 'add'),
    ],
  },
  {
    slug: 'json-parse-unexpected-character',
    route: '/json-parse-unexpected-character',
    theme: 'red',
    badge: 'ERROR FIX',
    titleLines: ['JSON.parse:', 'Unexpected Char'],
    subtitle: 'Fix Firefox & Safari line 1 col 1 HTML & BOM bugs.',
    pills: ['Line 1 Col 1', 'HTML vs JSON', 'UTF-8 BOM'],
    file: 'firefox-error.js',
    lang: 'ERROR FIX',
    statusTone: 'red',
    status: 'Check Content-Type before res.json()',
    code: [
      L([['e', '// Unexpected character at line 1 col 1']], 'del'),
      L([['c', '// Got: "<!DOCTYPE html>..." (HTML 404)']]),
      L([['b', 'const '], ['w', 'ct = res.headers.get('], ['s', '"content-type"'], ['w', ');']]),
      L([['b', 'if '], ['p', '(!ct?.includes('], ['s', '"application/json"'], ['p', ')) {']], 'add'),
      L([['p', '  '], ['b', 'throw new '], ['t', 'Error'], ['p', '('], ['s', '"Expected JSON"'], ['p', ');']], 'add'),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'json-patch',
    route: '/json-patch',
    theme: 'cyan',
    badge: 'JSON GUIDE',
    titleLines: ['JSON Patch', 'RFC 6902 Guide'],
    subtitle: 'Master add, remove, replace, move, copy & test ops.',
    pills: ['6 Patch Ops', 'JSON Pointer', 'vs Merge Patch'],
    file: 'rfc6902.patch.json',
    lang: 'RFC 6902',
    statusTone: 'cyan',
    status: 'HTTP PATCH · application/json-patch+json',
    code: [
      L([['p', '[']]),
      L([['p', '  { '], ['k', '"op"'], ['p', ':'], ['s', '"test"'], ['p', ', '], ['k', '"path"'], ['p', ':'], ['s', '"/v"'], ['p', ', '], ['k', '"value"'], ['p', ':'], ['n', '1'], ['p', ' },']]),
      L([['p', '  { '], ['k', '"op"'], ['p', ': '], ['s', '"replace"'], ['p', ', '], ['k', '"path"'], ['p', ': '], ['s', '"/role"'], ['p', ',']], 'add'),
      L([['p', '    '], ['k', '"value"'], ['p', ': '], ['s', '"admin"'], ['p', ' },']], 'add'),
      L([['p', '  { '], ['k', '"op"'], ['p', ': '], ['s', '"remove"'], ['p', ', '], ['k', '"path"'], ['p', ': '], ['s', '"/temp"'], ['p', ' }']], 'del'),
      L([['p', ']']]),
    ],
  },
  {
    slug: 'json-schema-examples',
    route: '/json-schema-examples',
    theme: 'purple',
    badge: 'SCHEMA GUIDE',
    titleLines: ['JSON Schema', 'Practical Examples'],
    subtitle: 'Validate objects, arrays, enums, dates & $defs.',
    pills: ['Draft 2020-12', 'Enums & Formats', 'Reusable $defs'],
    file: 'order.schema.json',
    lang: 'SCHEMA',
    statusTone: 'purple',
    status: 'Copy-ready Draft 2020-12 schema patterns',
    code: [
      L([['p', '{']]),
      L([['p', '  '], ['k', '"type"'], ['p', ': '], ['s', '"object"'], ['p', ',']]),
      L([['p', '  '], ['k', '"required"'], ['p', ': ['], ['s', '"id"'], ['p', ', '], ['s', '"status"'], ['p', '],']]),
      L([['p', '  '], ['k', '"properties"'], ['p', ': {']]),
      L([['p', '    '], ['k', '"status"'], ['p', ': { '], ['k', '"enum"'], ['p', ': ['], ['s', '"open"'], ['p', ', '], ['s', '"paid"'], ['p', '] },']]),
      L([['p', '    '], ['k', '"tags"'], ['p', ': { '], ['k', '"type"'], ['p', ': '], ['s', '"array"'], ['p', ' },']]),
      L([['p', '    '], ['k', '"at"'], ['p', ': { '], ['k', '"format"'], ['p', ': '], ['s', '"date-time"'], ['p', ' }']]),
      L([['p', '  }']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'json-schema-llm-structured-outputs',
    route: '/json-schema-llm-structured-outputs',
    theme: 'purple',
    badge: 'LLM GUIDE',
    titleLines: ['JSON Schema for', 'LLM Outputs'],
    subtitle: 'Design strict schemas for OpenAI, Claude & Gemini.',
    pills: ['OpenAI Strict', 'Claude Tools', 'Gemini Schema'],
    file: 'structured.schema.json',
    lang: 'LLM SCHEMA',
    statusTone: 'purple',
    status: 'strict: true · additionalProperties: false',
    code: [
      L([['p', '{']]),
      L([['p', '  '], ['k', '"type"'], ['p', ': '], ['s', '"object"'], ['p', ',']]),
      L([['p', '  '], ['k', '"additionalProperties"'], ['p', ': '], ['b', 'false'], ['p', ',']], 'accent'),
      L([['p', '  '], ['k', '"required"'], ['p', ': ['], ['s', '"summary"'], ['p', ', '], ['s', '"score"'], ['p', '],']]),
      L([['p', '  '], ['k', '"properties"'], ['p', ': {']]),
      L([['p', '    '], ['k', '"summary"'], ['p', ': { '], ['k', '"type"'], ['p', ': '], ['s', '"string"'], ['p', ' },']]),
      L([['p', '    '], ['k', '"score"'], ['p', ': { '], ['k', '"type"'], ['p', ': '], ['s', '"integer"'], ['p', ' }']]),
      L([['p', '  }']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'json-vs-jsonb',
    route: '/json-vs-jsonb',
    theme: 'amber',
    badge: 'COMPARISON',
    titleLines: ['JSON vs JSONB', 'in PostgreSQL'],
    subtitle: 'Compare storage, GIN indexes & query speed in PG.',
    pills: ['GIN Indexing', 'Binary Storage', 'Speed Guide'],
    file: 'postgres-jsonb.sql',
    lang: 'POSTGRES',
    statusTone: 'amber',
    status: 'JSONB: Binary · Indexable · Fast @> ops',
    code: [
      L([['b', 'CREATE INDEX '], ['t', 'idx_events_meta']]),
      L([['b', '  ON '], ['w', 'events '], ['b', 'USING GIN '], ['p', '(payload);']], 'accent'),
      L([['c', '-- Fast JSONB containment query']]),
      L([['b', 'SELECT '], ['w', 'id, payload->>'], ['s', "'plan'"]]),
      L([['b', 'FROM '], ['w', 'events']]),
      L([['b', 'WHERE '], ['w', 'payload @> '], ['s', '\'{"active": true}\''], ['p', '::'], ['t', 'jsonb'], ['p', ';']]),
    ],
  },
  {
    slug: 'json-vs-toon-llm-token-benchmarks',
    route: '/json-vs-toon-llm-token-benchmarks',
    theme: 'purple',
    badge: 'LLM GUIDE',
    titleLines: ['JSON vs TOON', 'Token Benchmarks'],
    subtitle: 'Real GPT, Claude & Gemini token savings compared.',
    pills: ['30–50% Fewer', 'o200k_base', 'When to Use'],
    file: 'benchmark.toon',
    lang: 'TOON',
    statusTone: 'purple',
    status: 'TOON cuts array tokens by ~45%',
    code: [
      L([['c', '# JSON: 128 tok -> TOON: 71 (-44%)']]),
      L([['t', 'models'], ['p', '['], ['n', '3'], ['p', ']{'], ['k', 'name,ctx,cost'], ['p', '}:']], 'accent'),
      L([['p', '  '], ['s', 'gpt-4o'], ['p', ','], ['n', '128k'], ['p', ','], ['n', '2.50']]),
      L([['p', '  '], ['s', 'claude'], ['p', ','], ['n', '200k'], ['p', ','], ['n', '3.00']]),
      L([['p', '  '], ['s', 'gemini'], ['p', ','], ['n', '1000k'], ['p', ','], ['n', '1.25']]),
      L([['c', '# Best for tabular LLM prompts']]),
    ],
  },
  {
    slug: 'json-vs-xml',
    route: '/json-vs-xml',
    theme: 'amber',
    badge: 'COMPARISON',
    titleLines: ['JSON vs XML', 'Key Differences'],
    subtitle: 'Compare syntax, schemas, payload size & API fit.',
    pills: ['Payload Size', 'Schemas & XSD', 'When to Use'],
    file: 'compare.json | .xml',
    lang: 'JSON vs XML',
    statusTone: 'amber',
    status: 'JSON for APIs · XML for markup & SOAP',
    code: [
      L([['c', '// JSON (compact, native types)']]),
      L([['p', '{ '], ['k', '"id"'], ['p', ': '], ['n', '42'], ['p', ', '], ['k', '"paid"'], ['p', ': '], ['b', 'true'], ['p', ' }']], 'add'),
      L([['c', '<!-- XML (attributes & mixed content) -->']]),
      L([['t', '<order '], ['k', 'id'], ['p', '='], ['s', '"42"'], ['t', '>']]),
      L([['p', '  '], ['t', '<paid>'], ['w', 'true'], ['t', '</paid>']]),
      L([['t', '</order>']]),
    ],
  },
  {
    slug: 'json-vs-yaml',
    route: '/json-vs-yaml',
    theme: 'amber',
    badge: 'COMPARISON',
    titleLines: ['YAML vs JSON', 'Format Comparison'],
    subtitle: 'Compare syntax, comments, safety & config use cases.',
    pills: ['Comments', 'K8s & CI Config', 'Security Tips'],
    file: 'compare.yaml | .json',
    lang: 'YAML vs JSON',
    statusTone: 'amber',
    status: 'YAML for humans · JSON for fast APIs',
    code: [
      L([['c', '# YAML: comments + clean indentation']]),
      L([['k', 'service'], ['p', ': '], ['s', 'api-gateway']]),
      L([['k', 'replicas'], ['p', ': '], ['n', '3']]),
      L([['c', '// JSON: strict, fast & unambiguous']]),
      L([['p', '{ '], ['k', '"service"'], ['p', ': '], ['s', '"api-gateway"'], ['p', ', '], ['k', '"replicas"'], ['p', ': '], ['n', '3'], ['p', ' }']], 'accent'),
      L([['c', '// Valid JSON is always valid YAML 1.2']]),
    ],
  },
  {
    slug: 'jsonl-llm-batch-fine-tuning',
    route: '/jsonl-llm-batch-fine-tuning',
    theme: 'purple',
    badge: 'LLM GUIDE',
    titleLines: ['JSONL for LLM', 'Batch & Fine-Tune'],
    subtitle: 'Format & validate OpenAI & Anthropic batch JSONL.',
    pills: ['OpenAI Batch', 'Anthropic API', 'Fine-Tuning'],
    file: 'batch-jobs.jsonl',
    lang: 'LLM JSONL',
    statusTone: 'purple',
    status: '1 JSON request per line · 50% batch save',
    code: [
      L([['c', '// OpenAI Batch API (.jsonl, 1 per line)']]),
      L([['p', '{'], ['k', '"custom_id"'], ['p', ':'], ['s', '"req-1"'], ['p', ','], ['k', '"method"'], ['p', ':'], ['s', '"POST"'], ['p', ',']]),
      L([['p', ' '], ['k', '"url"'], ['p', ':'], ['s', '"/v1/responses"'], ['p', ','], ['k', '"body"'], ['p', ':{...}}']]),
      L([['c', '// Fine-tuning messages format']]),
      L([['p', '{'], ['k', '"messages"'], ['p', ':[{'], ['k', '"role"'], ['p', ':'], ['s', '"user"'], ['p', ',...}]}']], 'accent'),
      L([['c', '// Validate every line before upload']]),
    ],
  },
  {
    slug: 'mastering-json-format',
    route: '/mastering-json-format',
    theme: 'cyan',
    badge: 'JSON GUIDE',
    titleLines: ['Mastering the', 'JSON Data Format'],
    subtitle: 'Syntax rules, all 6 data types, escaping & nesting.',
    pills: ['6 Data Types', 'RFC 8259 Rules', 'Examples'],
    file: 'all-types.json',
    lang: 'RFC 8259',
    statusTone: 'green',
    status: 'All 6 JSON types · Strict RFC 8259',
    code: [
      L([['p', '{']]),
      L([['p', '  '], ['k', '"string"'], ['p', ': '], ['s', '"JSONLint"'], ['p', ',']]),
      L([['p', '  '], ['k', '"number"'], ['p', ': '], ['n', '42.5'], ['p', ',']]),
      L([['p', '  '], ['k', '"boolean"'], ['p', ': '], ['b', 'true'], ['p', ',']]),
      L([['p', '  '], ['k', '"nullVal"'], ['p', ': '], ['b', 'null'], ['p', ',']]),
      L([['p', '  '], ['k', '"array"'], ['p', ': ['], ['n', '1'], ['p', ', '], ['n', '2'], ['p', ', '], ['n', '3'], ['p', '],']]),
      L([['p', '  '], ['k', '"object"'], ['p', ': { '], ['k', '"valid"'], ['p', ': '], ['b', 'true'], ['p', ' }']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'mastering-json-in-javascript',
    route: '/mastering-json-in-javascript',
    theme: 'cyan',
    badge: 'JS GUIDE',
    titleLines: ['JavaScript JSON', 'parse & stringify'],
    subtitle: 'Safe JSON.parse, revivers, fetch & TypeScript tips.',
    pills: ['JSON.parse()', 'JSON.stringify()', 'Revivers'],
    file: 'safe-json.ts',
    lang: 'JAVASCRIPT',
    statusTone: 'cyan',
    status: 'Safe parse + pretty stringify(obj, null, 2)',
    code: [
      L([['b', 'try '], ['p', '{']]),
      L([['p', '  '], ['b', 'const '], ['w', 'user = '], ['t', 'JSON'], ['p', '.parse(raw, (k, v) =>']]),
      L([['p', '    k === '], ['s', '"date"'], ['p', ' ? '], ['b', 'new '], ['t', 'Date'], ['p', '(v) : v']]),
      L([['p', '  );']]),
      L([['p', '  '], ['t', 'JSON'], ['p', '.stringify(user, '], ['b', 'null'], ['p', ', '], ['n', '2'], ['p', ');']], 'accent'),
      L([['p', '} '], ['b', 'catch '], ['p', '(err) { '], ['c', '/* handle SyntaxError */'], ['p', ' }']]),
    ],
  },
  {
    slug: 'object-object-not-valid-json',
    route: '/object-object-not-valid-json',
    theme: 'red',
    badge: 'ERROR FIX',
    titleLines: ['Fix "[object Object]"', 'Not Valid JSON'],
    subtitle: 'Why JS objects stringify wrong & how to fix fast.',
    pills: ['localStorage', 'fetch() Body', 'React & Node'],
    file: 'storage-fix.js',
    lang: 'ERROR FIX',
    statusTone: 'green',
    status: 'Always JSON.stringify() before storing',
    code: [
      L([['c', '// Bug: coerced to "[object Object]"']]),
      L([['e', '- localStorage.setItem("u", user);']], 'del'),
      L([['c', '// Fix: serialize before storing']]),
      L([['a', '+ localStorage.setItem("u",']], 'add'),
      L([['a', '+   JSON.stringify(user));']], 'add'),
      L([['b', 'const '], ['w', 'saved = '], ['t', 'JSON'], ['p', '.parse(raw);']]),
    ],
  },
  {
    slug: 'python-json',
    route: '/python-json',
    theme: 'cyan',
    badge: 'PYTHON GUIDE',
    titleLines: ['Python JSON:', 'load, loads & dump'],
    subtitle: 'Read, parse & write JSON cleanly in Python 3.',
    pills: ['json.loads()', 'json.dumps()', 'File I/O'],
    file: 'app.py',
    lang: 'PYTHON',
    statusTone: 'cyan',
    status: 'Standard library json · UTF-8 safe I/O',
    code: [
      L([['b', 'import '], ['w', 'json']]),
      L([['c', '# Parse JSON string -> Python dict']]),
      L([['w', 'data = json.'], ['t', 'loads'], ['p', '('], ['s', '\'{"id": 1, "ok": true}\''], ['p', ')']]),
      L([['c', '# Write formatted JSON file']]),
      L([['b', 'with '], ['t', 'open'], ['p', '('], ['s', '"out.json"'], ['p', ', '], ['s', '"w"'], ['p', ') '], ['b', 'as '], ['w', 'f:']]),
      L([['p', '  json.'], ['t', 'dump'], ['p', '(data, f, indent='], ['n', '2'], ['p', ')']], 'accent'),
    ],
  },
  {
    slug: 'python-jsondecodeerror-expecting-value',
    route: '/python-jsondecodeerror-expecting-value',
    theme: 'red',
    badge: 'ERROR FIX',
    titleLines: ['Python JSONDecode', 'Expecting Value'],
    subtitle: 'Fix line 1 col 1 (char 0) empty & HTML responses.',
    pills: ['char 0 Error', 'requests Fix', 'UTF-8 BOM'],
    file: 'fix_decode.py',
    lang: 'PYTHON FIX',
    statusTone: 'green',
    status: 'Check status_code & text before r.json()',
    code: [
      L([['e', '# JSONDecodeError: Expecting value']], 'del'),
      L([['w', 'r = requests.get(url, timeout='], ['n', '10'], ['p', ')']]),
      L([['w', 'r.raise_for_status()']]),
      L([['b', 'if '], ['w', 'r.text.strip():'], ['c', ' # guard empty']]),
      L([['p', '  data = r.'], ['t', 'json'], ['p', '()']], 'add'),
      L([['c', '# Use utf-8-sig for BOM files']]),
    ],
  },
  {
    slug: 'trailing-commas-single-quotes-json',
    route: '/trailing-commas-single-quotes-json',
    theme: 'red',
    badge: 'JSON GUIDE',
    titleLines: ['Trailing Commas', '& Single Quotes'],
    subtitle: 'Why RFC 8259 rejects JS literals — JSON vs JSON5.',
    pills: ['RFC 8259 Strict', 'JSON vs JSON5', 'Auto-Repair'],
    file: 'strict-rules.json',
    lang: 'RFC 8259',
    statusTone: 'green',
    status: 'Double quotes only · No trailing commas',
    code: [
      L([['c', '// Invalid: single quotes + comma']]),
      L([['e', "- { 'host': 'api.dev', 'port': 443, }"]], 'del'),
      L([['c', '// Valid RFC 8259 JSON']]),
      L([['p', '{']]),
      L([['a', '+ '], ['k', '"host"'], ['p', ': '], ['s', '"api.dev"'], ['p', ',']], 'add'),
      L([['a', '+ '], ['k', '"port"'], ['p', ': '], ['n', '443']], 'add'),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'unexpected-token-in-json',
    route: '/unexpected-token-in-json',
    theme: 'red',
    badge: 'ERROR FIX',
    titleLines: ['Fix "Unexpected', 'Token in JSON"'],
    subtitle: 'Diagnose `<`, `u`, smart quotes & bad escapes fast.',
    pills: ['Token < HTML', 'Token u undef', 'Smart Quotes'],
    file: 'token-map.txt',
    lang: 'ERROR FIX',
    statusTone: 'red',
    status: 'Map the unexpected character → instant fix',
    code: [
      L([['e', 'Token "<" '], ['p', '→ '], ['w', 'Server returned HTML page']], 'del'),
      L([['e', 'Token "u" '], ['p', '→ '], ['w', 'Parsed JS "undefined"']], 'del'),
      L([['e', 'Token "\'" '], ['p', '→ '], ['w', 'Single quote instead of "']], 'del'),
      L([['e', 'Token "}" '], ['p', '→ '], ['w', 'Trailing comma before }']], 'del'),
      L([['c', '']]),
      L([['a', '// Inspect raw response before JSON.parse']], 'add'),
    ],
  },
  {
    slug: 'validate-and-repair-llm-json-with-schema',
    route: '/validate-and-repair-llm-json-with-schema',
    theme: 'purple',
    badge: 'LLM GUIDE',
    titleLines: ['Validate & Repair', 'LLM JSON Output'],
    subtitle: 'Fix LLM schema hallucinations with RFC 6902 Patch.',
    pills: ['JSON Schema', 'RFC 6902 Patch', 'Auto Repair'],
    file: 'repair.patch.json',
    lang: 'LLM REPAIR',
    statusTone: 'green',
    status: 'Parse → Validate → Patch → Verified',
    code: [
      L([['c', '// 1. Schema flags wrong key']]),
      L([['e', '- { "chartType": "bar" }']], 'del'),
      L([['c', '// 2. RFC 6902 repair patch']]),
      L([['p', '{ '], ['k', '"op"'], ['p', ': '], ['s', '"move"'], ['p', ', '], ['k', '"from"'], ['p', ': '], ['s', '"/chartType"'], ['p', ',']]),
      L([['p', '  '], ['k', '"path"'], ['p', ': '], ['s', '"/type"'], ['p', ' }']]),
      L([['a', '+ { "type": "bar" } // Valid']], 'add'),
    ],
  },
  {
    slug: 'validating-json-schema-openapi-ci-cd',
    route: '/validating-json-schema-openapi-ci-cd',
    theme: 'purple',
    badge: 'DEVOPS GUIDE',
    titleLines: ['JSON Schema &', 'OpenAPI in CI/CD'],
    subtitle: 'Block broken JSON & API changes in GitHub Actions.',
    pills: ['GitHub Actions', 'AJV & Core', 'Pre-Commit'],
    file: 'workflows/ci.yml',
    lang: 'CI / CD',
    statusTone: 'green',
    status: 'CI gate passed · 0 breaking changes',
    code: [
      L([['k', 'name'], ['p', ': '], ['s', 'Validate JSON & OpenAPI']]),
      L([['k', 'steps'], ['p', ':']]),
      L([['p', '  - '], ['k', 'run'], ['p', ': '], ['s', 'ajv validate -s schema.json']]),
      L([['p', '  - '], ['k', 'run'], ['p', ': '], ['s', 'spectral lint openapi.yaml']]),
      L([['p', '  - '], ['k', 'run'], ['p', ': '], ['s', 'oasdiff breaking v1 v2']], 'accent'),
      L([['c', '# Fails PR on schema or API break']]),
    ],
  },

  // =========================================================================
  // STATIC PAGES (2)
  // =========================================================================
  {
    slug: 'about',
    route: '/about',
    theme: 'blue',
    badge: 'ABOUT JSONLINT',
    titleLines: ['About JSONLint', 'Since 2010'],
    subtitle: 'Built for developers — fast, free & 100% private.',
    pills: ['By Todd Garland', '70+ Free Tools', 'Privacy First'],
    file: 'about.json',
    lang: 'ABOUT',
    statusTone: 'blue',
    status: 'Trusted by millions of devs since 2010',
    code: [
      L([['p', '{']]),
      L([['p', '  '], ['k', '"name"'], ['p', ': '], ['s', '"JSONLint"'], ['p', ',']]),
      L([['p', '  '], ['k', '"founded"'], ['p', ': '], ['n', '2010'], ['p', ',']]),
      L([['p', '  '], ['k', '"creator"'], ['p', ': '], ['s', '"Todd Garland"'], ['p', ',']]),
      L([['p', '  '], ['k', '"tools"'], ['p', ': '], ['s', '"70+ client-side tools"'], ['p', ',']]),
      L([['p', '  '], ['k', '"dataUploaded"'], ['p', ': '], ['n', '0'], ['p', ',']]),
      L([['p', '  '], ['k', '"mission"'], ['p', ': '], ['s', '"Clean, fast dev tools"']]),
      L([['p', '}']]),
    ],
  },
  {
    slug: 'chrome-extension',
    route: '/json-formatter/chrome-extension',
    theme: 'blue',
    badge: 'CHROME EXTENSION',
    titleLines: ['JSON Formatter', 'for Chrome'],
    subtitle: 'Auto-format JSON tabs with trees & 1-click export.',
    pills: ['Collapsible Trees', 'Clickable URLs', 'Raw / Formatted'],
    file: 'manifest.json',
    lang: 'CHROME',
    statusTone: 'green',
    status: 'Free Chrome Web Store extension · Safe',
    code: [
      L([['p', '{']]),
      L([['p', '  '], ['k', '"extension"'], ['p', ': '], ['s', '"JSON Formatter"'], ['p', ',']]),
      L([['p', '  '], ['k', '"trees"'], ['p', ': '], ['s', '"Collapsible + guides"'], ['p', ',']]),
      L([['p', '  '], ['k', '"previews"'], ['p', ': ['], ['s', '"images"'], ['p', ', '], ['s', '"timestamps"'], ['p', '],']]),
      L([['p', '  '], ['k', '"toggle"'], ['p', ': '], ['s', '"Raw <-> Formatted"'], ['p', ',']]),
      L([['p', '  '], ['k', '"exportTo"'], ['p', ': '], ['s', '"JSONLint.com"']]),
      L([['p', '}']]),
    ],
  },
];

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Conservative proportional character width estimator for Helvetica Neue.
 * Returns width in pixels at the requested font size and weight.
 */
function estimateSansWidth(text, fontSize, bold = false) {
  const weightScale = bold ? 1.05 : 1.0;
  let units = 0;
  for (const ch of text) {
    if (ch === ' ') units += 0.28;
    else if ('ilI1|.,:;!\'`'.includes(ch)) units += 0.28;
    else if ('fjrt()[]{}'.includes(ch)) units += 0.36;
    else if ('MWm@%'.includes(ch)) units += 0.86;
    else if ('wGDOQ&'.includes(ch)) units += 0.74;
    else if (ch >= 'A' && ch <= 'Z') units += 0.68;
    else if ('–—↔→'.includes(ch)) units += 0.85;
    else units += 0.54;
  }
  return units * fontSize * weightScale;
}

function chooseTitleFontSize(lines, maxWidth = 532) {
  for (const size of [54, 50, 46, 42, 38]) {
    const widest = Math.max(...lines.map((line) => estimateSansWidth(line, size, true)));
    if (widest <= maxWidth) return size;
  }
  throw new Error(`Title too wide for OG card: ${JSON.stringify(lines)}`);
}

function chooseSubtitleFontSize(subtitle, maxWidth = 540) {
  for (const size of [21, 19.5, 18.5, 17.5, 16.5]) {
    if (estimateSansWidth(subtitle, size, false) <= maxWidth) return size;
  }
  throw new Error(`Subtitle too wide for single line: "${subtitle}"`);
}

function renderCodeLineText(tokens) {
  return tokens
    .map(([colorKey, raw]) => {
      const fill = SYNTAX[colorKey] || SYNTAX.w;
      const safe = escapeXml(raw);
      return `<tspan fill="${fill}" xml:space="preserve">${safe}</tspan>`;
    })
    .join('');
}

function buildSvg(card) {
  const theme = THEMES[card.theme];
  if (!theme) throw new Error(`Unknown theme "${card.theme}" on card "${card.slug}"`);
  const statusTheme = THEMES[card.statusTone || card.theme] || theme;

  // Validate code line lengths so nothing ever clips horizontally inside the 500px terminal
  for (const [idx, line] of card.code.entries()) {
    const plain = line.tokens.map(([, txt]) => txt).join('');
    if (plain.length > 44) {
      throw new Error(
        `Code line ${idx + 1} in "${card.slug}" is ${plain.length} chars (max 44): "${plain}"`,
      );
    }
  }

  const titleFontSize = chooseTitleFontSize(card.titleLines);
  const titleLineHeight = Math.round(titleFontSize * 1.16);
  const subtitleFontSize = chooseSubtitleFontSize(card.subtitle);

  // Compute clean left-column vertical rhythm
  const badgeY = 148;
  const badgeWidth = Math.ceil(estimateSansWidth(card.badge, 12.5, true) + card.badge.length * 0.95 + 42);
  const titleStartY = card.titleLines.length === 1 ? 268 : 254;
  const titleBottomY = titleStartY + (card.titleLines.length - 1) * titleLineHeight;
  const subtitleY = titleBottomY + 46;
  const pillsY = subtitleY + 34;

  // Render feature micro-pills (fit cleanly in 540px width)
  let pillCursorX = 64;
  const pillsSvg = (card.pills || [])
    .map((pill) => {
      const w = Math.ceil(estimateSansWidth(pill, 13.5, false) + 28);
      if (pillCursorX + w > 604) {
        throw new Error(`Feature pills overflow left column on "${card.slug}"`);
      }
      const x = pillCursorX;
      pillCursorX += w + 10;
      return `
    <g>
      <rect x="${x}" y="${pillsY}" width="${w}" height="32" rx="8" fill="#161922" stroke="#282E3A" stroke-width="1" />
      <text x="${x + w / 2}" y="${pillsY + 20.5}" text-anchor="middle" fill="#CBD5E1" font-family="'Helvetica Neue', 'Avenir Next', sans-serif" font-size="13.5" font-weight="500">${escapeXml(pill)}</text>
    </g>`;
    })
    .join('');

  // Render terminal code lines vertically balanced inside code window (y=116..446)
  const codeLineHeight = card.code.length >= 9 ? 31 : 34;
  const blockHeight = (card.code.length - 1) * codeLineHeight;
  const codeStartY = Math.round(284 - blockHeight / 2);
  const codeRowsSvg = card.code
    .map((line, index) => {
      const y = codeStartY + index * codeLineHeight;
      const lineNum = index + 1;
      let rowHighlight = '';
      if (line.highlight === 'add') {
        rowHighlight = `<rect x="637" y="${y - 20}" width="498" height="28" fill="rgba(50, 215, 75, 0.09)" />
      <rect x="637" y="${y - 20}" width="3" height="28" fill="#32D74B" />`;
      } else if (line.highlight === 'del') {
        rowHighlight = `<rect x="637" y="${y - 20}" width="498" height="28" fill="rgba(255, 69, 58, 0.10)" />
      <rect x="637" y="${y - 20}" width="3" height="28" fill="#FF453A" />`;
      } else if (line.highlight === 'accent') {
        rowHighlight = `<rect x="637" y="${y - 20}" width="498" height="28" fill="rgba(10, 132, 255, 0.10)" />
      <rect x="637" y="${y - 20}" width="3" height="28" fill="${theme.primary}" />`;
      }
      return `
      ${rowHighlight}
      <text x="668" y="${y}" text-anchor="end" fill="#4B5563" font-family="Menlo, 'SF Mono', monospace" font-size="13.5">${lineNum}</text>
      <text x="684" y="${y}" font-family="Menlo, 'SF Mono', monospace" font-size="15.2" xml:space="preserve">${renderCodeLineText(line.tokens)}</text>`;
    })
    .join('');

  const routeDisplay = card.route ? `jsonlint.com${card.route}` : 'jsonlint.com';

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <defs>
    <linearGradient id="topBar" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="${theme.primary}" />
      <stop offset="55%" stop-color="${theme.secondary}" />
      <stop offset="100%" stop-color="${theme.primary}" stop-opacity="0.25" />
    </linearGradient>

    <radialGradient id="glowTR" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${theme.primary}" stop-opacity="0.24" />
      <stop offset="55%" stop-color="${theme.primary}" stop-opacity="0.07" />
      <stop offset="100%" stop-color="${theme.primary}" stop-opacity="0" />
    </radialGradient>

    <radialGradient id="glowBL" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${theme.secondary}" stop-opacity="0.16" />
      <stop offset="58%" stop-color="${theme.secondary}" stop-opacity="0.04" />
      <stop offset="100%" stop-color="${theme.secondary}" stop-opacity="0" />
    </radialGradient>

    <pattern id="devGrid" width="48" height="48" patternUnits="userSpaceOnUse">
      <path d="M 48 0 L 0 0 0 48" fill="none" stroke="#161922" stroke-width="1" />
    </pattern>

    <clipPath id="termClip">
      <rect x="636" y="58" width="500" height="466" rx="16" />
    </clipPath>

    <clipPath id="codeClip">
      <rect x="637" y="106" width="498" height="346" />
    </clipPath>
  </defs>

  <!-- Dark developer background + subtle grid + accent radial glows -->
  <rect width="${WIDTH}" height="${HEIGHT}" fill="#0D0D0F" />
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#devGrid)" />
  <circle cx="990" cy="140" r="290" fill="url(#glowTR)" />
  <circle cx="145" cy="540" r="210" fill="url(#glowBL)" />

  <!-- Crisp 3px accent bar at top edge -->
  <rect x="0" y="0" width="${WIDTH}" height="4" fill="url(#topBar)" />

  <!-- Brand Lockup: JSONLint Icon + Wordmark -->
  <g transform="translate(64, 58) scale(0.84375)">
    <rect width="64" height="64" rx="14" fill="#0A84FF" />
    <text x="32" y="44" text-anchor="middle" fill="#FFFFFF" font-family="Menlo, 'SF Mono', monospace" font-weight="700" font-size="31">{}</text>
    <circle cx="52" cy="12" r="10.5" fill="#32D74B" stroke="#0C0D12" stroke-width="2.2" />
    <path d="M47 12L50.5 15.5L57 9" stroke="#FFFFFF" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" fill="none" />
  </g>
  <text x="132" y="96" font-family="'Helvetica Neue', 'Avenir Next', sans-serif" font-size="32" font-weight="700" letter-spacing="-0.6">
    <tspan fill="#0A84FF">JSON</tspan><tspan fill="#FAFAFA">Lint</tspan>
  </text>

  <!-- Category Badge Pill -->
  <g>
    <rect x="64" y="${badgeY}" width="${badgeWidth}" height="34" rx="17" fill="${theme.badgeBg}" stroke="${theme.badgeBorder}" stroke-width="1.2" />
    <circle cx="82" cy="${badgeY + 17}" r="4" fill="${theme.primary}" />
    <text x="95" y="${badgeY + 21.5}" fill="${theme.badgeText}" font-family="'Helvetica Neue', 'Avenir Next', sans-serif" font-size="13" font-weight="700" letter-spacing="1.15">${escapeXml(card.badge)}</text>
  </g>

  <!-- Crisp Bold Title -->
  ${card.titleLines
    .map(
      (line, idx) =>
        `<text x="64" y="${titleStartY + idx * titleLineHeight}" fill="#FAFAFA" font-family="'Helvetica Neue', 'Avenir Next', sans-serif" font-size="${titleFontSize}" font-weight="700" letter-spacing="-1.1">${escapeXml(line)}</text>`,
    )
    .join('\n  ')}

  <!-- 1-Line Subtitle -->
  <text x="64" y="${subtitleY}" fill="#A7B0C0" font-family="'Helvetica Neue', 'Avenir Next', sans-serif" font-size="${subtitleFontSize}" font-weight="400">${escapeXml(card.subtitle)}</text>

  <!-- Feature Micro-Pills -->
  ${pillsSvg}

  <!-- Right Column: Sleek Dark Code-Preview Terminal Card -->
  <g>
    <!-- Soft drop shadow -->
    <rect x="640" y="64" width="500" height="466" rx="16" fill="#000000" fill-opacity="0.45" />
    <!-- Terminal body -->
    <rect x="636" y="58" width="500" height="466" rx="16" fill="#13161E" stroke="#2D3444" stroke-width="1.5" />

    <!-- Title bar -->
    <g clip-path="url(#termClip)">
      <rect x="636" y="58" width="500" height="46" fill="#1A1E29" />
      <line x1="636" y1="59" x2="1136" y2="59" stroke="${theme.primary}" stroke-opacity="0.35" stroke-width="1.5" />
      <line x1="636" y1="104" x2="1136" y2="104" stroke="#282E3C" stroke-width="1" />
    </g>

    <!-- macOS traffic lights -->
    <circle cx="660" cy="81" r="5.5" fill="#FF5F56" />
    <circle cx="679" cy="81" r="5.5" fill="#FFBD2E" />
    <circle cx="698" cy="81" r="5.5" fill="#27C93F" />

    <!-- Filename & format label -->
    <text x="718" y="86" fill="#9CA3AF" font-family="Menlo, 'SF Mono', monospace" font-size="13.5">${escapeXml(card.file)}</text>
    <text x="1116" y="85.5" text-anchor="end" fill="${theme.light}" font-family="Menlo, 'SF Mono', monospace" font-size="12" font-weight="700">${escapeXml(card.lang)}</text>

    <!-- Syntax-highlighted code snippet -->
    <g clip-path="url(#codeClip)">
      ${codeRowsSvg}
    </g>

    <!-- Terminal bottom status pill -->
    <rect x="656" y="460" width="460" height="44" rx="10" fill="${statusTheme.statusBg}" stroke="${statusTheme.statusBorder}" stroke-width="1.2" />
    <circle cx="678" cy="482" r="5" fill="${statusTheme.statusDot}" />
    <text x="694" y="487.5" fill="${statusTheme.statusText}" font-family="'Helvetica Neue', 'Avenir Next', sans-serif" font-size="15.5" font-weight="600">${escapeXml(card.status)}</text>
  </g>

  <!-- Bottom Footer Bar -->
  <line x1="64" y1="554" x2="1136" y2="554" stroke="rgba(255,255,255,0.09)" stroke-width="1" />
  <circle cx="71" cy="587" r="4.5" fill="#32D74B" />
  <text x="86" y="593" font-family="'Helvetica Neue', 'Avenir Next', sans-serif" font-size="17" font-weight="500" xml:space="preserve"><tspan fill="#A1A8B6">100% Client-Side</tspan><tspan fill="#5A6375">  ·  </tspan><tspan fill="#A1A8B6">Zero Server Uploads</tspan><tspan fill="#5A6375">  ·  </tspan><tspan font-family="Menlo, 'SF Mono', monospace" font-size="16" font-weight="700" fill="#64D2FF">${escapeXml(routeDisplay)}</tspan></text>
</svg>
`;
}

// CRC32 table for lossless PNG re-encoding (zero npm dependencies)
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Losslessly re-encodes an opaque 32-bit RGBA PNG from rsvg-convert into
 * a compact 24-bit RGB PNG with per-scanline adaptive filtering + zlib level 9.
 * Pixel-for-pixel identical; cuts file size by ~35-45% with zero npm deps.
 */
function optimizeOpaquePng(pngBuf) {
  if (!pngBuf.subarray(0, 8).equals(PNG_SIGNATURE)) return pngBuf;

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatParts = [];

  while (offset + 12 <= pngBuf.length) {
    const length = pngBuf.readUInt32BE(offset);
    const type = pngBuf.subarray(offset + 4, offset + 8).toString('ascii');
    const data = pngBuf.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;

    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatParts.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }

  // Support both 8-bit RGB (colorType 2) and 8-bit RGBA (colorType 6) PNGs
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || width === 0 || height === 0) {
    return pngBuf;
  }

  const raw = zlib.inflateSync(Buffer.concat(idatParts));
  const bpp = colorType === 6 ? 4 : 3;
  const srcStride = width * bpp;
  const dstStride = width * 3;
  const prevRow = new Uint8Array(srcStride);
  const currRow = new Uint8Array(srcStride);
  const rgbPixels = new Uint8Array(height * dstStride);

  // Unfilter scanlines (and strip redundant opaque alpha channel if RGBA)
  for (let y = 0; y < height; y++) {
    const rowStart = y * (srcStride + 1);
    const filter = raw[rowStart];
    for (let x = 0; x < srcStride; x++) {
      const byte = raw[rowStart + 1 + x];
      const a = x >= bpp ? currRow[x - bpp] : 0;
      const b = prevRow[x];
      const c = x >= bpp ? prevRow[x - bpp] : 0;
      let val;
      if (filter === 0) val = byte;
      else if (filter === 1) val = (byte + a) & 0xff;
      else if (filter === 2) val = (byte + b) & 0xff;
      else if (filter === 3) val = (byte + ((a + b) >>> 1)) & 0xff;
      else val = (byte + paethPredictor(a, b, c)) & 0xff;
      currRow[x] = val;
    }

    const dstRow = y * dstStride;
    if (bpp === 4) {
      for (let px = 0; px < width; px++) {
        const s = px * 4;
        const d = dstRow + px * 3;
        rgbPixels[d] = currRow[s];
        rgbPixels[d + 1] = currRow[s + 1];
        rgbPixels[d + 2] = currRow[s + 2];
      }
    } else {
      rgbPixels.set(currRow, dstRow);
    }
    prevRow.set(currRow);
  }

  // Re-filter RGB scanlines choosing the lowest-entropy filter per row
  const filtered = Buffer.alloc(height * (dstStride + 1));
  const candidates = [
    new Uint8Array(dstStride),
    new Uint8Array(dstStride),
    new Uint8Array(dstStride),
    new Uint8Array(dstStride),
    new Uint8Array(dstStride),
  ];

  for (let y = 0; y < height; y++) {
    const row = rgbPixels.subarray(y * dstStride, (y + 1) * dstStride);
    const prev = y > 0 ? rgbPixels.subarray((y - 1) * dstStride, y * dstStride) : null;

    let bestFilter = 0;
    let bestScore = Infinity;

    for (let f = 0; f <= 4; f++) {
      const out = candidates[f];
      let score = 0;
      for (let x = 0; x < dstStride; x++) {
        const cur = row[x];
        const a = x >= 3 ? row[x - 3] : 0;
        const b = prev ? prev[x] : 0;
        const c = prev && x >= 3 ? prev[x - 3] : 0;
        let diff;
        if (f === 0) diff = cur;
        else if (f === 1) diff = (cur - a) & 0xff;
        else if (f === 2) diff = (cur - b) & 0xff;
        else if (f === 3) diff = (cur - ((a + b) >>> 1)) & 0xff;
        else diff = (cur - paethPredictor(a, b, c)) & 0xff;
        out[x] = diff;
        score += diff < 128 ? diff : 256 - diff;
      }
      if (score < bestScore) {
        bestScore = score;
        bestFilter = f;
      }
    }

    const outOffset = y * (dstStride + 1);
    filtered[outOffset] = bestFilter;
    filtered.set(candidates[bestFilter], outOffset + 1);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB (no alpha)
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(filtered, { level: 9 });
  const optimized = Buffer.concat([
    PNG_SIGNATURE,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);

  return optimized.length < pngBuf.length ? optimized : pngBuf;
}

function verifyPngBuffer(buf, slug) {
  if (!Buffer.isBuffer(buf) || buf.length < 32) {
    throw new Error(`Invalid empty PNG buffer for "${slug}"`);
  }
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`Invalid PNG magic header for "${slug}"`);
  }
  const chunkType = buf.subarray(12, 16).toString('ascii');
  if (chunkType !== 'IHDR') {
    throw new Error(`Missing IHDR chunk for "${slug}" (got "${chunkType}")`);
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width !== WIDTH || height !== HEIGHT) {
    throw new Error(`Unexpected PNG dimensions for "${slug}": ${width}x${height} (expected ${WIDTH}x${HEIGHT})`);
  }
  if (buf.length > MAX_PNG_BYTES) {
    throw new Error(
      `PNG for "${slug}" is ${(buf.length / 1024).toFixed(1)} KB, exceeding ${MAX_PNG_BYTES / 1024} KB limit`,
    );
  }
  return { width, height, bytes: buf.length };
}

function checkRsvgConvert() {
  try {
    const version = execFileSync('rsvg-convert', ['--version'], { encoding: 'utf8' }).trim();
    return version.split('\n')[0];
  } catch {
    console.error('Error: rsvg-convert is required (e.g. `brew install librsvg`).');
    process.exit(1);
  }
}

function main() {
  const versionLine = checkRsvgConvert();
  console.log(`Using ${versionLine}`);

  // Guard against duplicate slugs
  const seen = new Set();
  for (const card of CARDS) {
    if (seen.has(card.slug)) {
      throw new Error(`Duplicate OG card slug: "${card.slug}"`);
    }
    seen.add(card.slug);
  }

  const filterArgs = process.argv.slice(2).filter((arg) => !arg.startsWith('-'));
  const targetCards =
    filterArgs.length > 0 ? CARDS.filter((c) => filterArgs.includes(c.slug)) : CARDS;

  if (targetCards.length === 0) {
    console.error(`No matching cards found for: ${filterArgs.join(', ')}`);
    process.exit(1);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });

  // When generating the full set, clean any stale PNGs that are no longer in CARDS
  if (filterArgs.length === 0) {
    for (const file of fs.readdirSync(OUT_DIR)) {
      if (file.endsWith('.png')) {
        const slug = file.slice(0, -4);
        if (!seen.has(slug)) {
          fs.unlinkSync(path.join(OUT_DIR, file));
        }
      }
    }
  }

  let totalBytes = 0;
  let minBytes = Infinity;
  let maxBytes = 0;
  let largestSlug = '';

  // Pre-build & validate every SVG upfront so layout errors fail fast
  const builtCards = targetCards.map((card) => ({ card, svg: buildSvg(card) }));

  for (const { card, svg } of builtCards) {
    const rawPng = execFileSync(
      'rsvg-convert',
      [`--width=${WIDTH}`, `--height=${HEIGHT}`, '--format=png'],
      { input: svg, maxBuffer: 10 * 1024 * 1024 },
    );
    const png = optimizeOpaquePng(rawPng);
    const { bytes } = verifyPngBuffer(png, card.slug);
    const outPath = path.join(OUT_DIR, `${card.slug}.png`);
    fs.writeFileSync(outPath, png);

    totalBytes += bytes;
    if (bytes < minBytes) minBytes = bytes;
    if (bytes > maxBytes) {
      maxBytes = bytes;
      largestSlug = card.slug;
    }
  }

  const avgKb = (totalBytes / targetCards.length / 1024).toFixed(1);
  const totalKb = (totalBytes / 1024).toFixed(1);
  const totalMb = (totalBytes / (1024 * 1024)).toFixed(2);

  console.log(
    `Generated & verified ${targetCards.length} PNG OG cards (${WIDTH}x${HEIGHT}) in public/images/og/`,
  );
  console.log(
    `Size: min ${(minBytes / 1024).toFixed(1)} KB · avg ${avgKb} KB · max ${(maxBytes / 1024).toFixed(1)} KB (${largestSlug}) · total ${totalKb} KB (${totalMb} MB)`,
  );
}

main();
