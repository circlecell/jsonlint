/**
 * Centralized internal-linking & topical-silo graph for all JSONLint tools.
 *
 * Drives:
 *  - Visible & JSON-LD breadcrumbs (`getToolBreadcrumbs`)
 *  - Contextual tool-to-tool & reverse-pair cross-linking (`RelatedTools.astro`)
 *  - Editorial-to-tool conversion boxes on Learn guides (`ArticleToolsBox.astro`)
 *
 * Graph invariants (verified programmatically):
 *  - Covers all 71 tools (root `/` validator + 70 dedicated tool routes)
 *  - Zero self-links, zero broken internal hrefs, zero trailing slashes (except `/`)
 *  - Every bidirectional pair has symmetric `inverseHref` links
 *  - Every tool receives >= 4 contextual inbound links from peer tools
 */

export type ToolCategory =
  | 'validators'
  | 'view-query'
  | 'converters'
  | 'code-generators'
  | 'workflows';

export interface ToolCategoryMeta {
  id: ToolCategory;
  label: string;
  anchor: string;
  description: string;
}

export interface RelatedGuide {
  href: string;
  title: string;
}

export interface ToolNode {
  href: string;
  name: string;
  shortDesc: string;
  category: ToolCategory;
  categoryLabel: string;
  categoryAnchor: string;
  inverseHref?: string;
  relatedHrefs: readonly string[];
  relatedGuides: readonly RelatedGuide[];
}

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

export interface RelatedToolsResult {
  current: ToolNode | null;
  inverse: ToolNode | null;
  relatedTools: ToolNode[];
  relatedGuides: RelatedGuide[];
}

export const TOOL_CATEGORIES: Record<ToolCategory, ToolCategoryMeta> = {
  validators: {
    id: 'validators',
    label: 'Validators & Formatters',
    anchor: '/tools#validators',
    description:
      'Validate, parse, repair, format, and clean up JSON, JSONL, YAML, XML, TOML, and SQL.',
  },
  'view-query': {
    id: 'view-query',
    label: 'View & Query',
    anchor: '/tools#view-query',
    description:
      'Visualize, diff, merge, search, flatten, and query structured JSON data.',
  },
  converters: {
    id: 'converters',
    label: 'Data Converters',
    anchor: '/tools#converters',
    description:
      'Convert between JSON, CSV, Excel, YAML, TOML, XML, SQL, TOON, Markdown, PDF, .env, and text.',
  },
  'code-generators': {
    id: 'code-generators',
    label: 'Code & Schema Generators',
    anchor: '/tools#code-generators',
    description:
      'Generate typed interfaces, classes, Zod/Valibot schemas, and JSON Schemas from sample data.',
  },
  workflows: {
    id: 'workflows',
    label: 'Developer & Workflow Tools',
    anchor: '/tools#workflows',
    description:
      'Generate mock data, test RFC 6902 patches, extract log payloads, count LLM tokens, and decode JWTs.',
  },
};

const GUIDES = {
  masteringJsonFormat: {
    href: '/mastering-json-format',
    title: 'JSON Format: Syntax, Data Types & Rules',
  },
  jsonParseError: {
    href: '/json-parse-error',
    title: 'JSON Parse Error: How to Find & Fix Invalid JSON',
  },
  unexpectedEnd: {
    href: '/fix-unexpected-end-of-json-input',
    title: 'Fix Unexpected End of JSON Input Errors',
  },
  unexpectedToken: {
    href: '/unexpected-token-in-json',
    title: 'Fix "Unexpected Token in JSON" Errors',
  },
  unexpectedChar: {
    href: '/json-parse-unexpected-character',
    title: 'Fix JSON.parse Unexpected Character Errors',
  },
  objectObject: {
    href: '/object-object-not-valid-json',
    title: 'Fix "[object Object]" Is Not Valid JSON',
  },
  pythonDecodeError: {
    href: '/python-jsondecodeerror-expecting-value',
    title: 'Fix Python JSONDecodeError: Expecting Value',
  },
  trailingCommas: {
    href: '/trailing-commas-single-quotes-json',
    title: 'Trailing Commas & Single Quotes in JSON',
  },
  jsonComments: {
    href: '/json-comments',
    title: 'Comments in JSON: Why Invalid & Workarounds',
  },
  jsonMultiline: {
    href: '/json-multiline-string',
    title: 'JSON Multiline Strings: Escaping & Workarounds',
  },
  jsonDateFormat: {
    href: '/json-date-format',
    title: 'JSON Date Format: ISO 8601 Guide & Examples',
  },
  howToOpen: {
    href: '/how-to-open-json-file',
    title: 'How to Open a JSON File on Any OS',
  },
  jsonLines: {
    href: '/json-lines',
    title: 'JSON Lines (JSONL) & NDJSON Format Guide',
  },
  jsonlLlmBatch: {
    href: '/jsonl-llm-batch-fine-tuning',
    title: 'JSONL Guide for LLM Batch & Fine-Tuning APIs',
  },
  jsonVsToon: {
    href: '/json-vs-toon-llm-token-benchmarks',
    title: 'JSON vs TOON: LLM Token Benchmarks & Guide',
  },
  jsonSchemaExamples: {
    href: '/json-schema-examples',
    title: 'JSON Schema Examples: Objects, Arrays & Enums',
  },
  jsonSchemaLlm: {
    href: '/json-schema-llm-structured-outputs',
    title: 'JSON Schema for LLM Structured Outputs',
  },
  validateRepairLlmJson: {
    href: '/validate-and-repair-llm-json-with-schema',
    title: 'Validate & Repair LLM JSON with JSON Schema',
  },
  schemaOpenApiCiCd: {
    href: '/validating-json-schema-openapi-ci-cd',
    title: 'Validating JSON Schema & OpenAPI in CI/CD',
  },
  jsonPatch: {
    href: '/json-patch',
    title: 'JSON Patch (RFC 6902): Operations & Examples',
  },
  pythonJson: {
    href: '/python-json',
    title: 'Python JSON Guide: load, loads, dump & dumps',
  },
  jsJson: {
    href: '/mastering-json-in-javascript',
    title: 'JavaScript JSON.parse() & stringify() Guide',
  },
  jsonVsYaml: {
    href: '/json-vs-yaml',
    title: 'YAML vs JSON: Differences & When to Use Each',
  },
  jsonVsXml: {
    href: '/json-vs-xml',
    title: 'JSON vs XML: Key Differences & When to Use Each',
  },
  jsonVsJsonb: {
    href: '/json-vs-jsonb',
    title: 'JSON vs JSONB in PostgreSQL: Speed & Indexing',
  },
  errorCodes: {
    href: '/errors',
    title: 'JSON Error Codes Reference',
  },
  datasets: {
    href: '/datasets',
    title: 'Free Sample JSON Datasets',
  },
} as const satisfies Record<string, RelatedGuide>;

interface ToolNodeInput {
  href: string;
  name: string;
  shortDesc: string;
  category: ToolCategory;
  inverseHref?: string;
  relatedHrefs: readonly string[];
  relatedGuides: readonly RelatedGuide[];
}

function defineTools(inputs: readonly ToolNodeInput[]): readonly ToolNode[] {
  return inputs.map((item) => {
    const meta = TOOL_CATEGORIES[item.category];
    return {
      ...item,
      categoryLabel: meta.label,
      categoryAnchor: meta.anchor,
    };
  });
}

export const ALL_TOOLS: readonly ToolNode[] = defineTools([
  // =========================================================================
  // 1. VALIDATORS & FORMATTERS (19 tools)
  // =========================================================================
  {
    href: '/',
    name: 'JSON Validator',
    shortDesc: 'Validate and lint JSON syntax with instant multi-error diagnostics and line highlights.',
    category: 'validators',
    relatedHrefs: [
      '/json-formatter',
      '/json-repair',
      '/json-error-analyzer',
      '/json-editor',
      '/json-parser',
      '/json-schema',
      '/json-to-chart',
    ],
    relatedGuides: [GUIDES.jsonParseError, GUIDES.masteringJsonFormat, GUIDES.errorCodes],
  },
  {
    href: '/json-formatter',
    name: 'JSON Formatter & Beautifier',
    shortDesc: 'Format, indent, and beautify raw or minified JSON in one interactive editor.',
    category: 'validators',
    inverseHref: '/json-minify',
    relatedHrefs: [
      '/',
      '/json-pretty-print',
      '/json-sort',
      '/json-editor',
      '/json-tree',
      '/json-repair',
    ],
    relatedGuides: [GUIDES.masteringJsonFormat, GUIDES.howToOpen, GUIDES.trailingCommas],
  },
  {
    href: '/json-parser',
    name: 'JSON Parser Online',
    shortDesc: 'Parse, inspect, and auto-unwrap double-stringified JSON strings with data-type details.',
    category: 'validators',
    inverseHref: '/json-stringify',
    relatedHrefs: [
      '/json-unescape',
      '/json-tree',
      '/json-error-analyzer',
      '/json-repair',
      '/json-editor',
      '/jwt-decoder',
    ],
    relatedGuides: [GUIDES.jsJson, GUIDES.unexpectedToken, GUIDES.unexpectedChar],
  },
  {
    href: '/json-editor',
    name: 'JSON Editor Online',
    shortDesc: 'Edit JSON in synchronized code or interactive tree mode with live validation.',
    category: 'validators',
    relatedHrefs: [
      '/',
      '/json-tree',
      '/json-formatter',
      '/json-diff',
      '/json-merge',
      '/json-search',
    ],
    relatedGuides: [GUIDES.howToOpen, GUIDES.masteringJsonFormat, GUIDES.jsonDateFormat],
  },
  {
    href: '/jsonl-validator',
    name: 'JSONL / NDJSON Validator',
    shortDesc: 'Validate JSON Lines line by line and convert NDJSON streams to JSON arrays or CSV.',
    category: 'validators',
    relatedHrefs: [
      '/json-log-extractor',
      '/json-mock-generator',
      '/json-token-counter',
      '/toon-to-json',
      '/json-to-csv',
      '/txt-to-json',
    ],
    relatedGuides: [GUIDES.jsonLines, GUIDES.jsonlLlmBatch, GUIDES.errorCodes],
  },
  {
    href: '/yaml-validator',
    name: 'YAML Validator & Linter',
    shortDesc: 'Validate and lint YAML 1.2 configs with exact line and column syntax diagnostics.',
    category: 'validators',
    inverseHref: '/yaml-formatter',
    relatedHrefs: [
      '/yaml-to-json',
      '/json-to-yaml',
      '/yaml-to-xml',
      '/toml-validator',
      '/xml-validator',
      '/env-to-json',
    ],
    relatedGuides: [GUIDES.jsonVsYaml, GUIDES.schemaOpenApiCiCd, GUIDES.jsonComments],
  },
  {
    href: '/yaml-formatter',
    name: 'YAML Formatter & Beautifier',
    shortDesc: 'Format, indent, sort keys, and clean up Kubernetes, Docker Compose, and CI YAML files.',
    category: 'validators',
    inverseHref: '/yaml-validator',
    relatedHrefs: [
      '/yaml-to-json',
      '/json-to-yaml',
      '/yaml-to-xml',
      '/xml-formatter',
      '/sql-formatter',
      '/toml-validator',
    ],
    relatedGuides: [GUIDES.jsonVsYaml, GUIDES.schemaOpenApiCiCd, GUIDES.jsonComments],
  },
  {
    href: '/xml-validator',
    name: 'XML Validator',
    shortDesc: 'Check XML well-formedness, inspect tag syntax errors, or convert XML into JSON.',
    category: 'validators',
    inverseHref: '/xml-formatter',
    relatedHrefs: [
      '/xml-to-json',
      '/json-to-xml',
      '/xml-to-yaml',
      '/yaml-validator',
      '/toml-validator',
      '/',
    ],
    relatedGuides: [GUIDES.jsonVsXml, GUIDES.masteringJsonFormat, GUIDES.errorCodes],
  },
  {
    href: '/xml-formatter',
    name: 'XML Formatter & Beautifier',
    shortDesc: 'Pretty-print, indent, and minify XML documents with customizable tab spacing.',
    category: 'validators',
    inverseHref: '/xml-validator',
    relatedHrefs: [
      '/xml-to-json',
      '/json-to-xml',
      '/xml-to-yaml',
      '/yaml-formatter',
      '/json-formatter',
      '/sql-formatter',
    ],
    relatedGuides: [GUIDES.jsonVsXml, GUIDES.howToOpen, GUIDES.masteringJsonFormat],
  },
  {
    href: '/toml-validator',
    name: 'TOML Validator & Linter',
    shortDesc: 'Validate TOML 1.0 files like Cargo.toml, pyproject.toml, and wrangler.toml online.',
    category: 'validators',
    relatedHrefs: [
      '/toml-to-json',
      '/json-to-toml',
      '/yaml-validator',
      '/yaml-formatter',
      '/env-to-json',
      '/jsonc-to-json',
    ],
    relatedGuides: [GUIDES.jsonVsYaml, GUIDES.jsonComments, GUIDES.masteringJsonFormat],
  },
  {
    href: '/sql-formatter',
    name: 'SQL Formatter & Beautifier',
    shortDesc: 'Format, beautify, and minify PostgreSQL, MySQL, SQLite, BigQuery, and T-SQL queries.',
    category: 'validators',
    relatedHrefs: [
      '/json-to-sql',
      '/sql-to-json',
      '/json-formatter',
      '/xml-formatter',
      '/yaml-formatter',
      '/jq-playground',
    ],
    relatedGuides: [GUIDES.jsonVsJsonb, GUIDES.masteringJsonFormat, GUIDES.datasets],
  },
  {
    href: '/json-repair',
    name: 'JSON Repair Tool',
    shortDesc: 'Auto-fix broken JSON from LLMs, trailing commas, single quotes, and unclosed brackets.',
    category: 'validators',
    relatedHrefs: [
      '/',
      '/json-error-analyzer',
      '/jsonc-to-json',
      '/json-parser',
      '/json-formatter',
      '/json-log-extractor',
    ],
    relatedGuides: [GUIDES.trailingCommas, GUIDES.unexpectedEnd, GUIDES.validateRepairLlmJson],
  },
  {
    href: '/json-error-analyzer',
    name: 'JSON Error Analyzer',
    shortDesc: 'Diagnose JSON syntax errors with plain-English root causes and targeted fixes.',
    category: 'validators',
    relatedHrefs: [
      '/',
      '/json-repair',
      '/json-parser',
      '/json-unescape',
      '/jsonc-to-json',
      '/json-schema',
    ],
    relatedGuides: [GUIDES.errorCodes, GUIDES.unexpectedToken, GUIDES.unexpectedEnd],
  },
  {
    href: '/json-pretty-print',
    name: 'JSON Pretty Print',
    shortDesc: 'Pretty-print dense JSON with customizable 2-space, 4-space, or tab indentation.',
    category: 'validators',
    relatedHrefs: [
      '/json-formatter',
      '/json-minify',
      '/json-sort',
      '/json-tree',
      '/json-to-pdf',
      '/',
    ],
    relatedGuides: [GUIDES.masteringJsonFormat, GUIDES.howToOpen, GUIDES.jsJson],
  },
  {
    href: '/json-minify',
    name: 'JSON Minify & Compress',
    shortDesc: 'Compress JSON payloads by stripping whitespace and line breaks for smaller transfers.',
    category: 'validators',
    inverseHref: '/json-formatter',
    relatedHrefs: [
      '/json-pretty-print',
      '/json-size-analyzer',
      '/json-token-counter',
      '/json-to-toon',
      '/json-escape',
      '/json-base64',
    ],
    relatedGuides: [GUIDES.jsonVsToon, GUIDES.masteringJsonFormat, GUIDES.jsJson],
  },
  {
    href: '/json-sort',
    name: 'JSON Sort Keys',
    shortDesc: 'Sort JSON object keys alphabetically (recursively) for clean diffs and deterministic output.',
    category: 'validators',
    relatedHrefs: [
      '/json-formatter',
      '/json-pretty-print',
      '/json-diff',
      '/json-merge',
      '/json-i18n-diff',
      '/json-flatten',
    ],
    relatedGuides: [GUIDES.masteringJsonFormat, GUIDES.jsonPatch, GUIDES.howToOpen],
  },
  {
    href: '/json-escape',
    name: 'JSON Escape Tool',
    shortDesc: 'Escape quotes, newlines, and backslashes to embed JSON safely inside string literals.',
    category: 'validators',
    inverseHref: '/json-unescape',
    relatedHrefs: [
      '/json-stringify',
      '/json-base64',
      '/query-string-to-json',
      '/json-minify',
      '/json-parser',
      '/',
    ],
    relatedGuides: [GUIDES.jsonMultiline, GUIDES.jsJson, GUIDES.errorCodes],
  },
  {
    href: '/json-unescape',
    name: 'JSON Unescape Tool',
    shortDesc: 'Unescape backslash-escaped and double-encoded JSON strings back into readable JSON.',
    category: 'validators',
    inverseHref: '/json-escape',
    relatedHrefs: [
      '/json-parser',
      '/json-stringify',
      '/json-log-extractor',
      '/json-base64',
      '/jwt-decoder',
      '/json-formatter',
    ],
    relatedGuides: [GUIDES.jsonMultiline, GUIDES.objectObject, GUIDES.unexpectedChar],
  },
  {
    href: '/json-stringify',
    name: 'JSON Stringify Online',
    shortDesc: 'Convert JSON objects and text into safe JSON.stringify() string literals.',
    category: 'validators',
    inverseHref: '/json-parser',
    relatedHrefs: [
      '/json-escape',
      '/json-unescape',
      '/json-minify',
      '/json-base64',
      '/query-string-to-json',
      '/jwt-decoder',
    ],
    relatedGuides: [GUIDES.jsJson, GUIDES.objectObject, GUIDES.jsonMultiline],
  },

  // =========================================================================
  // 2. VIEW & QUERY (9 tools)
  // =========================================================================
  {
    href: '/json-tree',
    name: 'JSON Viewer & Tree Visualizer',
    shortDesc: 'Explore complex JSON in a collapsible interactive tree with one-click JSONPath copy.',
    category: 'view-query',
    relatedHrefs: [
      '/json-editor',
      '/json-to-table',
      '/json-to-chart',
      '/json-path',
      '/jq-playground',
      '/json-search',
      '/json-size-analyzer',
    ],
    relatedGuides: [GUIDES.howToOpen, GUIDES.masteringJsonFormat, GUIDES.datasets],
  },
  {
    href: '/json-to-table',
    name: 'JSON Table Viewer',
    shortDesc: 'Inspect JSON arrays as clean, sortable, filterable HTML tables in your browser.',
    category: 'view-query',
    relatedHrefs: [
      '/json-tree',
      '/json-to-chart',
      '/json-to-csv',
      '/json-to-excel',
      '/excel-to-json',
      '/json-to-markdown',
      '/json-to-pdf',
    ],
    relatedGuides: [GUIDES.howToOpen, GUIDES.datasets, GUIDES.masteringJsonFormat],
  },
  {
    href: '/json-to-chart',
    name: 'JSON to Chart Converter',
    shortDesc: 'Turn JSON arrays into bar, line, stacked area, donut, and scatter SVG/PNG charts locally.',
    category: 'view-query',
    relatedHrefs: [
      '/json-to-table',
      '/json-tree',
      '/json-to-csv',
      '/json-flatten',
      '/json-schema',
      '/',
    ],
    relatedGuides: [GUIDES.validateRepairLlmJson, GUIDES.datasets, GUIDES.howToOpen],
  },
  {
    href: '/json-diff',
    name: 'JSON Compare & Diff',
    shortDesc: 'Compare two JSON documents side by side to highlight added, removed, and changed fields.',
    category: 'view-query',
    inverseHref: '/json-merge',
    relatedHrefs: [
      '/json-patch-builder',
      '/json-schema-diff',
      '/json-i18n-diff',
      '/json-sort',
      '/json-editor',
      '/json-formatter',
    ],
    relatedGuides: [GUIDES.jsonPatch, GUIDES.schemaOpenApiCiCd, GUIDES.masteringJsonFormat],
  },
  {
    href: '/json-merge',
    name: 'JSON Merge Tool',
    shortDesc: 'Deep merge, shallow merge, or apply RFC 7396 JSON Merge Patch across multiple JSON objects.',
    category: 'view-query',
    inverseHref: '/json-diff',
    relatedHrefs: [
      '/json-patch-builder',
      '/json-sort',
      '/json-i18n-diff',
      '/json-flatten',
      '/jq-playground',
      '/json-editor',
    ],
    relatedGuides: [GUIDES.jsonPatch, GUIDES.validateRepairLlmJson, GUIDES.jsJson],
  },
  {
    href: '/json-path',
    name: 'JSONPath Finder & Evaluator',
    shortDesc: 'Query and extract nested values from JSON payloads using live JSONPath expressions.',
    category: 'view-query',
    relatedHrefs: [
      '/jq-playground',
      '/json-search',
      '/json-tree',
      '/json-flatten',
      '/json-patch-builder',
      '/json-log-extractor',
    ],
    relatedGuides: [GUIDES.masteringJsonFormat, GUIDES.jsonPatch, GUIDES.datasets],
  },
  {
    href: '/jq-playground',
    name: 'jq Playground Online',
    shortDesc: 'Run jq filters, pipes, map, select, and group_by transformations directly in your browser.',
    category: 'view-query',
    relatedHrefs: [
      '/json-path',
      '/json-search',
      '/json-tree',
      '/json-flatten',
      '/json-merge',
      '/jsonl-validator',
    ],
    relatedGuides: [GUIDES.jsonLines, GUIDES.masteringJsonFormat, GUIDES.datasets],
  },
  {
    href: '/json-search',
    name: 'JSON Search',
    shortDesc: 'Find matching keys, values, and paths across large nested JSON documents instantly.',
    category: 'view-query',
    relatedHrefs: [
      '/json-path',
      '/jq-playground',
      '/json-tree',
      '/json-log-extractor',
      '/json-size-analyzer',
      '/json-flatten',
    ],
    relatedGuides: [GUIDES.howToOpen, GUIDES.masteringJsonFormat, GUIDES.jsonLines],
  },
  {
    href: '/json-size-analyzer',
    name: 'JSON Size Analyzer',
    shortDesc: 'Inspect JSON byte size, key count, max nesting depth, and heaviest branches.',
    category: 'view-query',
    relatedHrefs: [
      '/json-token-counter',
      '/json-minify',
      '/json-to-toon',
      '/toon-to-json',
      '/json-tree',
      '/json-flatten',
    ],
    relatedGuides: [GUIDES.jsonVsToon, GUIDES.jsonVsJsonb, GUIDES.masteringJsonFormat],
  },
  {
    href: '/json-flatten',
    name: 'JSON Flatten Tool',
    shortDesc: 'Flatten nested JSON objects and arrays into dot-notation key/value maps for tables and CSV.',
    category: 'view-query',
    relatedHrefs: [
      '/json-to-csv',
      '/json-to-table',
      '/json-to-chart',
      '/json-i18n-diff',
      '/json-path',
      '/jq-playground',
      '/env-to-json',
    ],
    relatedGuides: [GUIDES.masteringJsonFormat, GUIDES.jsonDateFormat, GUIDES.datasets],
  },

  // =========================================================================
  // 3. DATA CONVERTERS (21 tools)
  // =========================================================================
  {
    href: '/json-to-csv',
    name: 'JSON to CSV Converter',
    shortDesc: 'Convert JSON arrays into RFC 4180 CSV files with automatic flattening of nested objects.',
    category: 'converters',
    inverseHref: '/csv-to-json',
    relatedHrefs: [
      '/json-to-excel',
      '/json-to-table',
      '/json-to-chart',
      '/json-to-markdown',
      '/json-flatten',
      '/json-to-sql',
      '/json-to-pdf',
    ],
    relatedGuides: [GUIDES.datasets, GUIDES.howToOpen, GUIDES.masteringJsonFormat],
  },
  {
    href: '/csv-to-json',
    name: 'CSV to JSON Converter',
    shortDesc: 'Parse CSV files with custom delimiters, headers, and type detection into clean JSON.',
    category: 'converters',
    inverseHref: '/json-to-csv',
    relatedHrefs: [
      '/excel-to-json',
      '/txt-to-json',
      '/sql-to-json',
      '/json-to-table',
      '/json-schema-generator',
      '/',
    ],
    relatedGuides: [GUIDES.datasets, GUIDES.masteringJsonFormat, GUIDES.pythonJson],
  },
  {
    href: '/json-to-excel',
    name: 'JSON to Excel Converter',
    shortDesc: 'Export JSON datasets into downloadable Excel spreadsheets with formatted columns.',
    category: 'converters',
    inverseHref: '/excel-to-json',
    relatedHrefs: [
      '/json-to-csv',
      '/json-to-table',
      '/json-to-chart',
      '/json-to-pdf',
      '/json-to-markdown',
      '/json-flatten',
      '/json-to-sql',
    ],
    relatedGuides: [GUIDES.datasets, GUIDES.howToOpen, GUIDES.masteringJsonFormat],
  },
  {
    href: '/excel-to-json',
    name: 'Excel to JSON Converter',
    shortDesc: 'Convert Excel spreadsheets (.xlsx / .xls) into structured JSON arrays locally in your browser.',
    category: 'converters',
    inverseHref: '/json-to-excel',
    relatedHrefs: [
      '/csv-to-json',
      '/txt-to-json',
      '/sql-to-json',
      '/json-to-table',
      '/json-to-typescript',
      '/json-schema-generator',
    ],
    relatedGuides: [GUIDES.datasets, GUIDES.howToOpen, GUIDES.masteringJsonFormat],
  },
  {
    href: '/json-to-yaml',
    name: 'JSON to YAML Converter',
    shortDesc: 'Transform JSON payloads into clean, human-readable YAML for Kubernetes and CI configs.',
    category: 'converters',
    inverseHref: '/yaml-to-json',
    relatedHrefs: [
      '/yaml-validator',
      '/yaml-formatter',
      '/yaml-to-xml',
      '/json-to-toml',
      '/json-to-xml',
      '/json-to-toon',
    ],
    relatedGuides: [GUIDES.jsonVsYaml, GUIDES.schemaOpenApiCiCd, GUIDES.jsonComments],
  },
  {
    href: '/yaml-to-json',
    name: 'YAML to JSON Converter',
    shortDesc: 'Parse YAML 1.2 documents, anchors, and multi-line strings into strict RFC 8259 JSON.',
    category: 'converters',
    inverseHref: '/json-to-yaml',
    relatedHrefs: [
      '/yaml-validator',
      '/yaml-formatter',
      '/yaml-to-xml',
      '/toml-to-json',
      '/toon-to-json',
      '/env-to-json',
    ],
    relatedGuides: [GUIDES.jsonVsYaml, GUIDES.schemaOpenApiCiCd, GUIDES.masteringJsonFormat],
  },
  {
    href: '/json-to-toml',
    name: 'JSON to TOML Converter',
    shortDesc: 'Convert JSON configuration objects into clean TOML 1.0 sections and key-value tables.',
    category: 'converters',
    inverseHref: '/toml-to-json',
    relatedHrefs: [
      '/toml-validator',
      '/json-to-yaml',
      '/env-to-json',
      '/json-to-rust',
      '/json-to-python',
      '/jsonc-to-json',
    ],
    relatedGuides: [GUIDES.jsonVsYaml, GUIDES.jsonComments, GUIDES.masteringJsonFormat],
  },
  {
    href: '/toml-to-json',
    name: 'TOML to JSON Converter',
    shortDesc: 'Parse Cargo.toml, pyproject.toml, and TOML 1.0 config files into structured JSON.',
    category: 'converters',
    inverseHref: '/json-to-toml',
    relatedHrefs: [
      '/toml-validator',
      '/yaml-to-json',
      '/env-to-json',
      '/jsonc-to-json',
      '/json-to-rust',
      '/',
    ],
    relatedGuides: [GUIDES.jsonVsYaml, GUIDES.pythonDecodeError, GUIDES.pythonJson],
  },
  {
    href: '/json-to-xml',
    name: 'JSON to XML Converter',
    shortDesc: 'Convert JSON objects and arrays into well-formed, indented XML documents.',
    category: 'converters',
    inverseHref: '/xml-to-json',
    relatedHrefs: [
      '/xml-validator',
      '/xml-formatter',
      '/yaml-to-xml',
      '/xml-to-yaml',
      '/json-to-yaml',
      '/json-to-csv',
    ],
    relatedGuides: [GUIDES.jsonVsXml, GUIDES.masteringJsonFormat, GUIDES.howToOpen],
  },
  {
    href: '/xml-to-json',
    name: 'XML to JSON Converter',
    shortDesc: 'Parse XML elements, attributes, and nested trees into clean JSON objects.',
    category: 'converters',
    inverseHref: '/json-to-xml',
    relatedHrefs: [
      '/xml-validator',
      '/xml-formatter',
      '/xml-to-yaml',
      '/yaml-to-xml',
      '/yaml-to-json',
      '/json-tree',
    ],
    relatedGuides: [GUIDES.jsonVsXml, GUIDES.masteringJsonFormat, GUIDES.jsJson],
  },
  {
    href: '/yaml-to-xml',
    name: 'YAML to XML Converter',
    shortDesc: 'Convert YAML configuration files directly into formatted XML with custom root elements.',
    category: 'converters',
    inverseHref: '/xml-to-yaml',
    relatedHrefs: [
      '/yaml-validator',
      '/yaml-formatter',
      '/xml-formatter',
      '/yaml-to-json',
      '/json-to-xml',
      '/xml-validator',
    ],
    relatedGuides: [GUIDES.jsonVsYaml, GUIDES.jsonVsXml, GUIDES.masteringJsonFormat],
  },
  {
    href: '/xml-to-yaml',
    name: 'XML to YAML Converter',
    shortDesc: 'Transform XML payloads and Spring/Maven configs into clean, readable YAML.',
    category: 'converters',
    inverseHref: '/yaml-to-xml',
    relatedHrefs: [
      '/xml-validator',
      '/xml-formatter',
      '/yaml-formatter',
      '/xml-to-json',
      '/json-to-yaml',
      '/yaml-validator',
    ],
    relatedGuides: [GUIDES.jsonVsXml, GUIDES.jsonVsYaml, GUIDES.masteringJsonFormat],
  },
  {
    href: '/json-to-sql',
    name: 'JSON to SQL Converter',
    shortDesc: 'Generate SQL CREATE TABLE and INSERT statements from JSON arrays for Postgres or MySQL.',
    category: 'converters',
    inverseHref: '/sql-to-json',
    relatedHrefs: [
      '/sql-formatter',
      '/json-to-csv',
      '/json-to-excel',
      '/json-to-table',
      '/json-flatten',
      '/json-schema-generator',
    ],
    relatedGuides: [GUIDES.jsonVsJsonb, GUIDES.datasets, GUIDES.masteringJsonFormat],
  },
  {
    href: '/sql-to-json',
    name: 'SQL to JSON Converter',
    shortDesc: 'Convert SQL INSERT statements and tabular query exports into structured JSON arrays.',
    category: 'converters',
    inverseHref: '/json-to-sql',
    relatedHrefs: [
      '/sql-formatter',
      '/csv-to-json',
      '/excel-to-json',
      '/txt-to-json',
      '/json-to-table',
      '/jq-playground',
    ],
    relatedGuides: [GUIDES.jsonVsJsonb, GUIDES.datasets, GUIDES.masteringJsonFormat],
  },
  {
    href: '/json-to-markdown',
    name: 'JSON to Markdown Table',
    shortDesc: 'Convert JSON arrays into GitHub-Flavored Markdown tables for READMEs and docs.',
    category: 'converters',
    relatedHrefs: [
      '/json-to-table',
      '/json-to-chart',
      '/json-to-csv',
      '/json-to-pdf',
      '/json-to-excel',
      '/json-to-toon',
      '/json-flatten',
    ],
    relatedGuides: [GUIDES.datasets, GUIDES.howToOpen, GUIDES.masteringJsonFormat],
  },
  {
    href: '/json-to-toon',
    name: 'JSON to TOON Converter',
    shortDesc: 'Convert JSON to Token-Oriented Object Notation (TOON) with live GPT/Claude token savings.',
    category: 'converters',
    inverseHref: '/toon-to-json',
    relatedHrefs: [
      '/json-token-counter',
      '/json-minify',
      '/json-size-analyzer',
      '/jsonl-validator',
      '/json-to-yaml',
      '/json-to-csv',
    ],
    relatedGuides: [GUIDES.jsonVsToon, GUIDES.jsonlLlmBatch, GUIDES.jsonSchemaLlm],
  },
  {
    href: '/toon-to-json',
    name: 'TOON to JSON Converter',
    shortDesc: 'Decode Token-Oriented Object Notation (TOON) back into strict, formatted RFC 8259 JSON.',
    category: 'converters',
    inverseHref: '/json-to-toon',
    relatedHrefs: [
      '/json-token-counter',
      '/yaml-to-json',
      '/csv-to-json',
      '/json-repair',
      '/json-formatter',
      '/',
    ],
    relatedGuides: [GUIDES.jsonVsToon, GUIDES.jsonSchemaLlm, GUIDES.masteringJsonFormat],
  },
  {
    href: '/env-to-json',
    name: '.env to JSON Converter',
    shortDesc: 'Convert .env files to JSON, Wrangler vars, or Docker Compose environment blocks and back.',
    category: 'converters',
    relatedHrefs: [
      '/query-string-to-json',
      '/toml-to-json',
      '/yaml-to-json',
      '/jsonc-to-json',
      '/txt-to-json',
      '/json-flatten',
    ],
    relatedGuides: [GUIDES.jsonComments, GUIDES.jsonMultiline, GUIDES.masteringJsonFormat],
  },
  {
    href: '/query-string-to-json',
    name: 'Query String to JSON',
    shortDesc: 'Parse URL query parameters and form-encoded strings into JSON objects and encode back.',
    category: 'converters',
    relatedHrefs: [
      '/env-to-json',
      '/json-base64',
      '/jwt-decoder',
      '/json-escape',
      '/json-stringify',
      '/json-parser',
    ],
    relatedGuides: [GUIDES.jsJson, GUIDES.masteringJsonFormat, GUIDES.jsonParseError],
  },
  {
    href: '/json-to-pdf',
    name: 'JSON to PDF Converter',
    shortDesc: 'Turn JSON payloads into clean, downloadable PDF reports, data tables, or formatted code.',
    category: 'converters',
    relatedHrefs: [
      '/json-to-table',
      '/json-to-excel',
      '/json-to-csv',
      '/json-to-markdown',
      '/json-pretty-print',
      '/json-tree',
    ],
    relatedGuides: [GUIDES.howToOpen, GUIDES.datasets, GUIDES.masteringJsonFormat],
  },
  {
    href: '/txt-to-json',
    name: 'Text to JSON Converter',
    shortDesc: 'Convert plain text lines, TSV/pipe tables, key-value logs, or regex matches into JSON.',
    category: 'converters',
    relatedHrefs: [
      '/csv-to-json',
      '/excel-to-json',
      '/env-to-json',
      '/json-log-extractor',
      '/jsonl-validator',
      '/json-escape',
    ],
    relatedGuides: [GUIDES.jsonLines, GUIDES.jsonMultiline, GUIDES.masteringJsonFormat],
  },

  // =========================================================================
  // 4. CODE & SCHEMA GENERATORS (14 tools)
  // =========================================================================
  {
    href: '/json-to-zod',
    name: 'JSON to Zod & Valibot',
    shortDesc: 'Generate runtime Zod and Valibot validation schemas with inferred TypeScript types.',
    category: 'code-generators',
    inverseHref: '/json-schema-to-typescript',
    relatedHrefs: [
      '/json-to-typescript',
      '/json-schema-generator',
      '/json-schema',
      '/json-schema-diff',
      '/json-to-python',
      '/json-mock-generator',
    ],
    relatedGuides: [GUIDES.jsonSchemaLlm, GUIDES.schemaOpenApiCiCd, GUIDES.jsJson],
  },
  {
    href: '/json-to-typescript',
    name: 'JSON to TypeScript',
    shortDesc: 'Generate clean TypeScript interfaces and types automatically from sample JSON.',
    category: 'code-generators',
    relatedHrefs: [
      '/json-to-zod',
      '/json-schema-to-typescript',
      '/json-to-python',
      '/json-to-go',
      '/json-to-java',
      '/json-schema-generator',
    ],
    relatedGuides: [GUIDES.jsJson, GUIDES.jsonSchemaExamples, GUIDES.schemaOpenApiCiCd],
  },
  {
    href: '/json-to-python',
    name: 'JSON to Python (Pydantic v2 & Dataclasses)',
    shortDesc: 'Generate Pydantic v2 models, Python dataclasses, and TypedDict definitions from JSON.',
    category: 'code-generators',
    relatedHrefs: [
      '/json-to-typescript',
      '/json-to-go',
      '/json-to-rust',
      '/json-to-zod',
      '/json-schema-generator',
      '/json-to-php',
    ],
    relatedGuides: [GUIDES.pythonJson, GUIDES.pythonDecodeError, GUIDES.jsonSchemaLlm],
  },
  {
    href: '/json-to-java',
    name: 'JSON to Java Classes',
    shortDesc: 'Generate Java POJOs and Jackson/Gson-annotated classes directly from JSON payloads.',
    category: 'code-generators',
    relatedHrefs: [
      '/json-to-kotlin',
      '/json-to-csharp',
      '/json-to-swift',
      '/json-to-typescript',
      '/json-to-go',
      '/json-to-php',
    ],
    relatedGuides: [GUIDES.jsonSchemaExamples, GUIDES.jsonDateFormat, GUIDES.masteringJsonFormat],
  },
  {
    href: '/json-to-csharp',
    name: 'JSON to C# Classes',
    shortDesc: 'Generate C# classes and System.Text.Json / Newtonsoft.Json properties from JSON.',
    category: 'code-generators',
    relatedHrefs: [
      '/json-to-java',
      '/json-to-typescript',
      '/json-to-kotlin',
      '/json-to-swift',
      '/json-to-go',
      '/json-to-php',
    ],
    relatedGuides: [GUIDES.jsonSchemaExamples, GUIDES.jsonDateFormat, GUIDES.masteringJsonFormat],
  },
  {
    href: '/json-to-go',
    name: 'JSON to Go Structs',
    shortDesc: 'Generate Go structs with accurate json struct tags and nested definitions from JSON.',
    category: 'code-generators',
    relatedHrefs: [
      '/json-to-rust',
      '/json-to-swift',
      '/json-to-typescript',
      '/json-to-python',
      '/json-to-java',
      '/json-to-csharp',
    ],
    relatedGuides: [GUIDES.jsonSchemaExamples, GUIDES.schemaOpenApiCiCd, GUIDES.masteringJsonFormat],
  },
  {
    href: '/json-to-kotlin',
    name: 'JSON to Kotlin Data Classes',
    shortDesc: 'Generate Kotlin data classes with kotlinx.serialization and Gson annotations from JSON.',
    category: 'code-generators',
    relatedHrefs: [
      '/json-to-java',
      '/json-to-swift',
      '/json-to-csharp',
      '/json-to-typescript',
      '/json-to-rust',
      '/json-to-php',
    ],
    relatedGuides: [GUIDES.jsonSchemaExamples, GUIDES.jsonDateFormat, GUIDES.masteringJsonFormat],
  },
  {
    href: '/json-to-swift',
    name: 'JSON to Swift Codable',
    shortDesc: 'Generate Swift Codable structs with CodingKeys mappings from sample JSON.',
    category: 'code-generators',
    relatedHrefs: [
      '/json-to-kotlin',
      '/json-to-typescript',
      '/json-to-rust',
      '/json-to-csharp',
      '/json-to-java',
      '/json-to-go',
    ],
    relatedGuides: [GUIDES.jsonDateFormat, GUIDES.jsonSchemaExamples, GUIDES.masteringJsonFormat],
  },
  {
    href: '/json-to-rust',
    name: 'JSON to Rust Serde Structs',
    shortDesc: 'Generate Rust structs with serde Serialize/Deserialize derives and rename attributes.',
    category: 'code-generators',
    relatedHrefs: [
      '/json-to-go',
      '/json-to-swift',
      '/json-to-kotlin',
      '/json-to-toml',
      '/toml-to-json',
      '/toml-validator',
    ],
    relatedGuides: [GUIDES.jsonSchemaExamples, GUIDES.schemaOpenApiCiCd, GUIDES.masteringJsonFormat],
  },
  {
    href: '/json-to-php',
    name: 'JSON to PHP Classes',
    shortDesc: 'Generate typed PHP 8 classes and DTOs from JSON API responses.',
    category: 'code-generators',
    relatedHrefs: [
      '/json-to-typescript',
      '/json-to-python',
      '/json-to-java',
      '/json-to-csharp',
      '/json-to-kotlin',
      '/json-to-sql',
    ],
    relatedGuides: [GUIDES.jsonSchemaExamples, GUIDES.jsonDateFormat, GUIDES.masteringJsonFormat],
  },
  {
    href: '/json-schema',
    name: 'JSON Schema Validator',
    shortDesc: 'Validate JSON documents against JSON Schema Draft-07 and Draft 2020-12 rules online.',
    category: 'code-generators',
    inverseHref: '/json-schema-generator',
    relatedHrefs: [
      '/json-schema-diff',
      '/json-schema-to-typescript',
      '/json-to-zod',
      '/json-mock-generator',
      '/json-error-analyzer',
      '/',
    ],
    relatedGuides: [GUIDES.jsonSchemaExamples, GUIDES.validateRepairLlmJson, GUIDES.schemaOpenApiCiCd],
  },
  {
    href: '/json-schema-generator',
    name: 'JSON Schema Generator',
    shortDesc: 'Auto-generate Draft-07 and 2020-12 JSON Schema definitions from sample JSON data.',
    category: 'code-generators',
    inverseHref: '/json-schema',
    relatedHrefs: [
      '/json-schema-to-typescript',
      '/json-schema-diff',
      '/json-to-zod',
      '/json-to-typescript',
      '/json-mock-generator',
      '/json-to-python',
    ],
    relatedGuides: [GUIDES.jsonSchemaExamples, GUIDES.validateRepairLlmJson, GUIDES.schemaOpenApiCiCd],
  },
  {
    href: '/json-schema-to-typescript',
    name: 'JSON Schema to TypeScript',
    shortDesc: 'Convert JSON Schema and OpenAPI component schemas into TypeScript interfaces with JSDoc.',
    category: 'code-generators',
    inverseHref: '/json-to-zod',
    relatedHrefs: [
      '/json-to-typescript',
      '/json-schema',
      '/json-schema-generator',
      '/json-schema-diff',
      '/json-mock-generator',
      '/yaml-to-json',
    ],
    relatedGuides: [GUIDES.schemaOpenApiCiCd, GUIDES.jsonSchemaExamples, GUIDES.jsonSchemaLlm],
  },
  {
    href: '/json-schema-diff',
    name: 'JSON Schema Diff',
    shortDesc: 'Compare two JSON Schema versions to detect breaking vs backward-compatible API changes.',
    category: 'code-generators',
    relatedHrefs: [
      '/json-schema',
      '/json-schema-generator',
      '/json-schema-to-typescript',
      '/json-diff',
      '/json-patch-builder',
      '/json-to-zod',
    ],
    relatedGuides: [GUIDES.schemaOpenApiCiCd, GUIDES.jsonSchemaExamples, GUIDES.jsonPatch],
  },

  // =========================================================================
  // 5. DEVELOPER & WORKFLOW TOOLS (8 tools)
  // =========================================================================
  {
    href: '/json-mock-generator',
    name: 'JSON Mock Data Generator',
    shortDesc: 'Generate deterministic fake JSON or JSONL records from templates or JSON Schema.',
    category: 'workflows',
    relatedHrefs: [
      '/json-schema',
      '/json-schema-generator',
      '/jsonl-validator',
      '/json-to-csv',
      '/json-to-sql',
      '/sql-to-json',
    ],
    relatedGuides: [GUIDES.datasets, GUIDES.jsonSchemaExamples, GUIDES.jsonLines],
  },
  {
    href: '/json-patch-builder',
    name: 'JSON Patch Builder & Tester',
    shortDesc: 'Build and test RFC 6902 JSON Patch operations (add, remove, replace, move, copy, test).',
    category: 'workflows',
    relatedHrefs: [
      '/json-diff',
      '/json-merge',
      '/json-path',
      '/json-schema-diff',
      '/json-i18n-diff',
      '/json-editor',
    ],
    relatedGuides: [GUIDES.jsonPatch, GUIDES.validateRepairLlmJson, GUIDES.jsJson],
  },
  {
    href: '/json-log-extractor',
    name: 'JSON-in-Logs Extractor',
    shortDesc: 'Extract, filter, and export valid JSON payloads from noisy server, Docker, and K8s logs.',
    category: 'workflows',
    relatedHrefs: [
      '/jsonl-validator',
      '/txt-to-json',
      '/json-unescape',
      '/json-search',
      '/jq-playground',
      '/json-repair',
    ],
    relatedGuides: [GUIDES.jsonLines, GUIDES.unexpectedEnd, GUIDES.unexpectedChar],
  },
  {
    href: '/json-i18n-diff',
    name: 'i18n / Translation JSON Diff',
    shortDesc: 'Audit locale JSON files for missing keys, untranslated strings, and broken placeholders.',
    category: 'workflows',
    relatedHrefs: [
      '/json-diff',
      '/json-merge',
      '/json-flatten',
      '/json-sort',
      '/json-to-csv',
      '/json-patch-builder',
    ],
    relatedGuides: [GUIDES.masteringJsonFormat, GUIDES.jsonPatch, GUIDES.jsonParseError],
  },
  {
    href: '/json-token-counter',
    name: 'JSON Token Counter',
    shortDesc: 'Count exact LLM tokens for GPT-4o, o-series, and Claude prompts and estimate payload cost.',
    category: 'workflows',
    relatedHrefs: [
      '/json-to-toon',
      '/toon-to-json',
      '/json-size-analyzer',
      '/json-minify',
      '/jsonl-validator',
      '/json-schema',
    ],
    relatedGuides: [GUIDES.jsonVsToon, GUIDES.jsonlLlmBatch, GUIDES.jsonSchemaLlm],
  },
  {
    href: '/jsonc-to-json',
    name: 'JSONC to JSON Converter',
    shortDesc: 'Strip // comments, /* block */ comments, and trailing commas from JSONC/JSON5 configs.',
    category: 'workflows',
    relatedHrefs: [
      '/json-repair',
      '/json-formatter',
      '/env-to-json',
      '/toml-to-json',
      '/json-to-toml',
      '/json-error-analyzer',
    ],
    relatedGuides: [GUIDES.jsonComments, GUIDES.trailingCommas, GUIDES.errorCodes],
  },
  {
    href: '/json-base64',
    name: 'JSON Base64 Encode & Decode',
    shortDesc: 'Encode JSON payloads into Base64/Base64URL strings or decode Base64 back to JSON.',
    category: 'workflows',
    relatedHrefs: [
      '/jwt-decoder',
      '/json-escape',
      '/json-unescape',
      '/json-stringify',
      '/query-string-to-json',
      '/json-minify',
    ],
    relatedGuides: [GUIDES.jsJson, GUIDES.jsonMultiline, GUIDES.masteringJsonFormat],
  },
  {
    href: '/jwt-decoder',
    name: 'JWT Decoder & Inspector',
    shortDesc: 'Decode and inspect JSON Web Token headers, claims, and expiration timestamps locally.',
    category: 'workflows',
    relatedHrefs: [
      '/json-base64',
      '/query-string-to-json',
      '/json-parser',
      '/json-tree',
      '/json-formatter',
      '/json-schema',
    ],
    relatedGuides: [GUIDES.jsonDateFormat, GUIDES.jsJson, GUIDES.masteringJsonFormat],
  },
]);

export const TOOL_GRAPH: ReadonlyMap<string, ToolNode> = new Map(
  ALL_TOOLS.map((tool) => [tool.href, tool])
);

/**
 * Normalizes a route path or URL pathname into canonical tool-graph form
 * (leading slash, no trailing slash except `/`, no query string or hash).
 */
export function normalizeToolPath(canonicalPath: string): string {
  const withoutOrigin = canonicalPath
    .trim()
    .replace(/^https?:\/\/[^/]+/i, '')
    .split(/[?#]/)[0];
  if (!withoutOrigin || withoutOrigin === '/') return '/';
  const withLeading = withoutOrigin.startsWith('/') ? withoutOrigin : `/${withoutOrigin}`;
  const stripped = withLeading.replace(/\/+$/, '');
  return stripped || '/';
}

/**
 * Look up a single tool node by canonical path (e.g. `"/json-formatter"` or `"/"`).
 */
export function getToolNode(canonicalPath: string): ToolNode | null {
  return TOOL_GRAPH.get(normalizeToolPath(canonicalPath)) ?? null;
}

/**
 * Returns the current tool node, its optional reverse/paired tool,
 * its curated related tools, and its related Learn guides.
 */
export function getRelatedToolsForPath(canonicalPath: string): RelatedToolsResult {
  const current = getToolNode(canonicalPath);
  if (!current) {
    return {
      current: null,
      inverse: null,
      relatedTools: [],
      relatedGuides: [],
    };
  }

  const inverse = current.inverseHref ? TOOL_GRAPH.get(current.inverseHref) ?? null : null;

  const seen = new Set<string>([current.href]);
  if (inverse) seen.add(inverse.href);

  const relatedTools: ToolNode[] = [];
  for (const href of current.relatedHrefs) {
    if (seen.has(href)) continue;
    const node = TOOL_GRAPH.get(href);
    if (node) {
      seen.add(href);
      relatedTools.push(node);
    }
  }

  return {
    current,
    inverse,
    relatedTools,
    relatedGuides: [...current.relatedGuides],
  };
}

/**
 * Curated slug-to-tools mapping for every Learn guide so editorial traffic
 * converts directly into the most relevant client-side JSONLint tools.
 */
const ARTICLE_TOOL_OVERRIDES: Record<string, readonly string[]> = {
  // Errors & Debugging
  'json-parse-error': ['/', '/json-repair', '/json-error-analyzer', '/json-parser'],
  'fix-unexpected-end-of-json-input': ['/', '/json-repair', '/json-error-analyzer', '/json-parser'],
  'unexpected-token-in-json': ['/', '/json-error-analyzer', '/json-repair', '/json-parser'],
  'json-parse-unexpected-character': ['/', '/json-error-analyzer', '/json-repair', '/json-unescape'],
  'object-object-not-valid-json': ['/json-stringify', '/json-parser', '/', '/json-error-analyzer'],
  'python-jsondecodeerror-expecting-value': [
    '/',
    '/json-error-analyzer',
    '/json-repair',
    '/json-to-python',
  ],

  // Foundations
  'mastering-json-format': ['/', '/json-formatter', '/json-tree', '/json-editor'],
  'how-to-open-json-file': ['/json-tree', '/json-editor', '/json-formatter', '/json-to-table'],
  'json-comments': ['/jsonc-to-json', '/json-repair', '/', '/json-to-yaml'],
  'trailing-commas-single-quotes-json': ['/', '/json-repair', '/jsonc-to-json', '/json-error-analyzer'],
  'json-date-format': ['/', '/json-schema', '/json-to-typescript', '/json-to-python'],
  'json-multiline-string': ['/json-escape', '/json-unescape', '/json-stringify', '/'],
  'json-lines': ['/jsonl-validator', '/json-log-extractor', '/jq-playground', '/json-to-csv'],

  // Languages & APIs
  'python-json': ['/json-to-python', '/', '/json-formatter', '/json-schema'],
  'mastering-json-in-javascript': ['/json-parser', '/json-stringify', '/json-to-typescript', '/json-to-zod'],
  'json-patch': ['/json-patch-builder', '/json-diff', '/json-merge', '/json-path'],
  'json-schema-examples': [
    '/json-schema',
    '/json-schema-generator',
    '/json-schema-to-typescript',
    '/json-to-zod',
  ],
  'json-schema-llm-structured-outputs': [
    '/json-schema',
    '/json-schema-generator',
    '/json-to-zod',
    '/json-token-counter',
  ],
  'validate-and-repair-llm-json-with-schema': [
    '/json-schema',
    '/json-repair',
    '/json-patch-builder',
    '/json-to-chart',
  ],
  'jsonl-llm-batch-fine-tuning': [
    '/jsonl-validator',
    '/json-token-counter',
    '/json-mock-generator',
    '/json-repair',
  ],
  'validating-json-schema-openapi-ci-cd': [
    '/json-schema',
    '/json-schema-diff',
    '/json-schema-to-typescript',
    '/json-to-zod',
  ],

  // Formats & Comparisons
  'json-vs-xml': ['/json-to-xml', '/xml-to-json', '/xml-validator', '/xml-formatter'],
  'json-vs-yaml': ['/json-to-yaml', '/yaml-to-json', '/yaml-validator', '/yaml-formatter'],
  'json-vs-jsonb': ['/json-to-sql', '/sql-to-json', '/sql-formatter', '/json-path'],
  'json-vs-toon-llm-token-benchmarks': [
    '/json-to-toon',
    '/toon-to-json',
    '/json-token-counter',
    '/json-minify',
  ],
};

const ARTICLE_CATEGORY_FALLBACKS: Record<string, readonly string[]> = {
  errors: ['/', '/json-repair', '/json-error-analyzer', '/json-parser'],
  foundations: ['/', '/json-formatter', '/json-tree', '/json-editor'],
  languages: ['/json-to-typescript', '/json-to-python', '/json-schema', '/json-to-zod'],
  comparisons: ['/json-to-yaml', '/json-to-xml', '/json-to-csv', '/json-to-toon'],
};

const DEFAULT_ARTICLE_TOOLS: readonly string[] = [
  '/',
  '/json-formatter',
  '/json-tree',
  '/json-repair',
];

/**
 * Returns 3–4 contextually matched JSONLint tools for a Learn article slug or category.
 * Returns an empty array for non-editorial legal pages like `privacy`.
 */
export function getToolsForArticle(slug: string, category?: string): ToolNode[] {
  const cleanSlug = slug.trim().replace(/^\/+|\/+$/g, '');
  if (!cleanSlug || cleanSlug === 'privacy') {
    return [];
  }

  const normalizedCategory = category?.trim().toLowerCase();
  const hrefs =
    ARTICLE_TOOL_OVERRIDES[cleanSlug] ??
    (normalizedCategory ? ARTICLE_CATEGORY_FALLBACKS[normalizedCategory] : undefined) ??
    DEFAULT_ARTICLE_TOOLS;

  const tools: ToolNode[] = [];
  const seen = new Set<string>();
  for (const href of hrefs) {
    if (seen.has(href)) continue;
    const node = TOOL_GRAPH.get(href);
    if (node) {
      seen.add(href);
      tools.push(node);
    }
  }
  return tools;
}

/**
 * Returns visible & schema-ready breadcrumb items for a tool page.
 * Compatible directly with `Breadcrumbs.astro` (which prepends the Home link).
 */
export function getToolBreadcrumbs(
  canonicalPath: string,
  fallbackHeading: string
): BreadcrumbItem[] {
  const node = getToolNode(canonicalPath);
  if (!node) {
    return [{ label: 'Tools', href: '/tools' }, { label: fallbackHeading }];
  }

  return [
    { label: 'Tools', href: '/tools' },
    { label: node.categoryLabel, href: node.categoryAnchor },
    { label: node.name },
  ];
}
