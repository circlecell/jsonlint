# JSONLint.com

The JSON Validator, Formatter, and Toolkit for Developers

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Astro](https://img.shields.io/badge/Astro-7-FF5D01)](https://astro.build/)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20Static%20Assets-F38020)](https://developers.cloudflare.com/workers/static-assets/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-blue)](https://www.typescriptlang.org/)
[![npm: @jsonlint/core](https://img.shields.io/npm/v/@jsonlint/core?label=%40jsonlint%2Fcore)](https://www.npmjs.com/package/@jsonlint/core)

## Overview

[**JSONLint**](https://jsonlint.com) is an online JSON validator, formatter, converter, and learning toolkit. It combines a multi-diagnostic parser, more than 40 browser-based tools, JSON Schema support, error-code references, practical guides, and free datasets.

> **Chrome Extension**: Check out our [JSON Formatter Chrome Extension](https://chrome.google.com/webstore/detail/json-formatter/ondecobpcidaehknoegeapmclapnkgcl) for formatting JSON directly in your browser. ([GitHub Repo](https://github.com/circlecell/jsonformatter))

## Open-source validation engine

The main validator is powered by [**@jsonlint/core**](https://github.com/toddynho/jsonlint-core), the open-source diagnostics engine extracted from JSONLint. One pass returns every error and warning with stable codes, precise offsets, and line/column locations.

```bash
npm install @jsonlint/core
```

JSONLint documents all 34 diagnostics at [jsonlint.com/errors](https://jsonlint.com/errors), with an explanation, invalid and corrected examples, and a suggested fix for each code.

## Features

### Core Tools (40+ Total)

**Validators & Formatters**
- **JSON Validator** — Reports every error and warning in one pass, with stable diagnostic codes, precise line/column locations, and linked explanations
- **Pretty Print** — Format JSON with customizable indentation (2/4 spaces, tabs)
- **Minify** — Compress JSON by removing all whitespace
- **JSON Sorter** — Sort object keys alphabetically (ascending/descending)
- **Escape/Unescape** — Escape JSON for embedding in strings or unescape stringified JSON
- **Stringify** — Convert JSON to escaped string format
- **JSON Repair** — Auto-fix broken JSON (trailing commas, single quotes, comments, truncated data)
- **JSONC to JSON** — Strip comments and trailing commas from JSONC/JSON5 files
- **Error Analyzer** — Detailed error explanations with suggestions and auto-fix

**Viewers & Query Tools**
- **Tree Viewer** — Interactive collapsible tree visualization with color-coded types
- **Table Viewer** — Display JSON arrays as sortable HTML tables
- **JSON Diff** — Compare two JSON objects with highlighted differences
- **JSON Path Query** — Extract data using JSONPath expressions
- **JSON Search** — Find keys and values with full-text search
- **Size Analyzer** — Analyze JSON size, depth, and structure complexity
- **Flatten/Unflatten** — Convert nested JSON to dot notation and back

**LLM & AI Tools**
- **Token Counter** — Count tokens for GPT-4, Claude, and other LLMs

**Encoding Tools**
- **Base64 Encode/Decode** — Encode JSON to Base64 or decode Base64 to JSON
- **JWT Decoder** — Decode and inspect JWT tokens (header, payload, signature)

**Data Converters**
| From | To |
|------|-----|
| JSON | CSV, Excel, YAML, XML, SQL, Markdown |
| CSV | JSON |
| Excel | JSON |
| YAML | JSON |
| XML | JSON |
| SQL (INSERT) | JSON |

**Code Generators**
Generate typed, production-ready code from JSON:
- **TypeScript** — Interfaces with optional/required properties
- **Python** — Dataclasses with type hints
- **Java** — POJOs with Jackson/Gson annotations
- **C#** — Classes with JsonProperty attributes
- **Go** — Structs with json tags
- **Kotlin** — Data classes with kotlinx.serialization/Moshi/Gson
- **Swift** — Codable structs with CodingKeys
- **Rust** — Serde-compatible structs with derive macros
- **PHP** — Classes with typed properties (PHP 8+)

**Schema Tools**
- **Schema Validator** — Validate against JSON Schema Draft 7, 2019-09, or 2020-12; the validator selects the matching Ajv implementation from `$schema`
- **Schema Generator** — Auto-generate JSON Schema from sample data

### Free JSON Datasets

JSONLint provides **47 free, open-source JSON datasets** for testing, learning, and development:

- **Reference Data** — Countries, languages, currencies, timezones, HTTP status codes
- **Development** — Programming languages, file extensions, config templates (package.json, tsconfig, ESLint)
- **Mock Data** — Users, products, orders, transactions, comments, notifications
- **Geography** — US states, continents, airports, mountains
- **Fun** — Emojis, emoticons, colors, lorem ipsum

Browse all datasets at [jsonlint.com/datasets](https://jsonlint.com/datasets)

### Editor Features

- Monaco Editor (VS Code's editor engine) with Shiki syntax highlighting
- Syntax highlighting and bracket matching
- Error highlighting on specific lines
- Drag and drop file upload
- Copy to clipboard
- Keyboard shortcuts (Ctrl/Cmd+Enter to validate, Ctrl/Cmd+Shift+F to format)
- Dark/light theme with system detection
- Full-width toggle for larger workspaces
- IME support for Chinese (Bopomofo/Zhuyin), Japanese, and Korean input
- Mobile responsive

### Smart Validation

The validator provides structured feedback beyond a single `JSON.parse()` exception:

- **Multi-diagnostic parsing** — Reports all detectable errors and warnings in one pass
- **Stable error codes** — Links each diagnostic to a dedicated `/errors/{CODE}` reference page
- **Helpful hints** — Covers uppercase literals, single quotes, unquoted keys, invalid escapes, missing separators, and more
- **JSONC-aware guidance** — Recognizes comments and trailing commas and suggests the appropriate conversion tools
- **Warnings** — Flags duplicate keys, precision loss, lone surrogates, and suspicious Windows-path escapes without marking otherwise-valid JSON as invalid
- **Preserves formatting** — Validation doesn't modify your input (no more 1.0 → 1 conversion)

## Privacy

🔒 **JSON documents are processed entirely in your browser.** Document contents are never included in telemetry or sent to JSONLint's servers.

To improve the validator, JSONLint records a document-free 10% sample containing only aggregate signals: document length, diagnostic count and codes, validation result, mode, and engine latency. The collector clamps and allowlists every field before writing to Cloudflare Analytics Engine. See [`lib/shadow-telemetry.ts`](lib/shadow-telemetry.ts) and [`workers/shadow/README.md`](workers/shadow/README.md).

## Tech Stack

- **Framework**: Astro 7 (100% static output, zero-JS content pages, React islands for interactive tools)
- **Hosting**: Cloudflare Workers Static Assets (0 Worker invocations on pages, assets, redirects, and 404s — see [`docs/CLOUDFLARE_MIGRATION.md`](docs/CLOUDFLARE_MIGRATION.md))
- **Language**: TypeScript
- **Styling**: Tailwind CSS v4 (`@tailwindcss/vite`) with self-hosted `@fontsource/inter` and `@fontsource/jetbrains-mono`
- **Editor**: Monaco Editor with tree-shaken Shiki (`shiki/core` JS regex engine) syntax highlighting
- **JSON syntax validation**: [@jsonlint/core](https://www.npmjs.com/package/@jsonlint/core)
- **JSON Schema validation**: Ajv 8 with draft-specific 7, 2019-09, and 2020-12 builds
- **Utilities**: jsonpath-plus, fast-xml-parser, diff, and jsonrepair

## Local Development

```bash
# Clone the repository
git clone https://github.com/circlecell/jsonlint.git
cd jsonlint

# Install dependencies (Node >= 22.23.4)
npm install

# Start Astro dev server
npm run dev

# Build static output + run SEO, zero-island, and Cloudflare cost/limit checks
npm run build

# Preview locally with Cloudflare Workers Static Assets runtime
npm run cf:dev

# Deploy to Cloudflare Workers Static Assets
npm run deploy
```

Visit `http://localhost:4321` (Astro dev) or `http://localhost:8787` (`npm run cf:dev`).

## Project Structure

```
jsonlint/
├── astro.config.mjs        # Astro 7 static build configuration
├── wrangler.jsonc          # Pure Cloudflare Workers Static Assets config (0 Worker invocations)
├── scripts/
│   └── verify-dist.mjs     # Post-build SEO, zero-island, and Cloudflare billing/limit audit
├── src/
│   ├── layouts/            # BaseLayout.astro (zero-JS chrome) & ToolLayout.astro
│   ├── pages/              # Astro static pages, [...slug].astro, errors/[code].astro, sitemap.xml.ts, 404.astro
│   ├── components/         # Pure zero-JS Astro components (Header, Footer, ToolNav, TOC, SEO)
│   │   ├── react/          # Shared React islands (JsonEditor, JsonValidator, DatasetPreview, etc.)
│   │   └── tools/          # 41 interactive browser-based JSON tool islands
│   ├── lib/                # Validation engine integration, error catalog, markdown/Shiki helpers, SEO
│   └── styles/
│       └── globals.css     # Tailwind v4 + theme tokens + self-hosted fonts
├── docs/                   # Documentation, articles, datasets, and CLOUDFLARE_MIGRATION.md
│   ├── content/completed/  # Article markdown files
│   └── datasets/           # Dataset documentation (47 datasets)
├── public/                 # Static assets, _redirects, _headers, robots.txt, llms.txt
│   ├── datasets/           # JSON dataset files (47 datasets)
│   └── images/             # Logos, favicons, screenshots
└── workers/shadow/         # Optional standalone telemetry collector on jsonlint.com/api/shadow only
```

## URL Parameters

Pre-populate the editor using URL parameters:

- `?json={encoded-json}` — Load JSON directly
- `?url={url}` — Fetch JSON from a URL

Example:
```
https://jsonlint.com/?json=%7B%22hello%22%3A%22world%22%7D
```

## Contributing

We welcome contributions! If you have suggestions, feature requests, or found a bug:

1. [Create an Issue](https://github.com/circlecell/jsonlint/issues)
2. [Submit a Pull Request](https://github.com/circlecell/jsonlint/pulls)

### Adding a New Tool

1. Add the React component in `src/components/tools/`
2. Create an Astro page in `src/pages/<slug>.astro` using `ToolLayout`
3. Add the route to `src/pages/sitemap.xml.ts`, `src/pages/tools.astro`, and `src/components/ToolNav.astro` / `src/components/Footer.astro`
4. Run `npm run build` (`astro build && npm run verify:dist`) to verify SEO, canonicals, and static-asset limits

### Adding Content Pages

1. Create a `.md` file in `docs/content/completed/`
2. Include frontmatter with `title` and `description`
3. The page will be available at the corresponding URL and added to Learn and the sitemap automatically

### Adding Datasets

1. Create a JSON file in `public/datasets/`
2. Create a corresponding `.md` file in `docs/datasets/` with frontmatter
3. The dataset will appear at `/datasets/{name}` and in the datasets directory

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## Author

Created by [Todd Garland](https://jsonlint.com/about) — Founder of [BuySellAds](https://buysellads.com)

## Credits

- [@jsonlint/core](https://github.com/toddynho/jsonlint-core) — Multi-diagnostic JSON parser used by the main validator
- [Monaco Editor](https://microsoft.github.io/monaco-editor/) by Microsoft
- [Douglas Crockford](https://www.crockford.com/) — JSON creator
- [Zach Carter](https://zaa.ch/) — Original jsonlint implementation

---

**[jsonlint.com](https://jsonlint.com)** — Making JSON easier since 2010.
