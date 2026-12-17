import { useState, useMemo, useCallback, useRef, type ChangeEvent } from 'react';
import { LazyJsonEditor } from '@/components/react/LazyJsonEditor';

type Direction = 'env-to-json' | 'json-to-env';
type ExportFormat = 'json' | 'wrangler' | 'docker' | 'env-sorted';

interface ParsedEnvEntry {
  key: string;
  rawValue: string;
  value: string;
  quoted: 'none' | 'single' | 'double' | 'backtick';
  line: number;
}

interface EnvParseResult {
  entries: ParsedEnvEntry[];
  commentsSkipped: number;
  warnings: string[];
}

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function parseEnvContent(source: string): EnvParseResult {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const entries: ParsedEnvEntry[] = [];
  const warnings: string[] = [];
  let commentsSkipped = 0;

  let i = 0;
  let line = 1;
  const len = text.length;

  const skipSpacesOnLine = () => {
    while (i < len && (text[i] === ' ' || text[i] === '\t')) i += 1;
  };

  const skipToLineEnd = () => {
    while (i < len && text[i] !== '\n') i += 1;
    if (i < len && text[i] === '\n') {
      i += 1;
      line += 1;
    }
  };

  while (i < len) {
    skipSpacesOnLine();
    if (i >= len) break;

    if (text[i] === '\n') {
      i += 1;
      line += 1;
      continue;
    }

    if (text[i] === '#') {
      commentsSkipped += 1;
      skipToLineEnd();
      continue;
    }

    const startLine = line;

    // Optional `export ` prefix
    if (text.slice(i, i + 7).match(/^export[\t ]/)) {
      i += 6;
      skipSpacesOnLine();
    }

    // Read key up to '=' or newline
    const keyStart = i;
    while (i < len && text[i] !== '=' && text[i] !== '\n') {
      i += 1;
    }

    if (i >= len || text[i] === '\n') {
      const badLine = text.slice(keyStart, i).trim();
      if (badLine) {
        warnings.push(`Line ${startLine}: skipped line without "=" (${badLine.slice(0, 32)}).`);
      }
      if (i < len && text[i] === '\n') {
        i += 1;
        line += 1;
      }
      continue;
    }

    const key = text.slice(keyStart, i).trim();
    i += 1; // consume '='

    if (!key) {
      warnings.push(`Line ${startLine}: skipped entry with empty key.`);
      skipToLineEnd();
      continue;
    }

    skipSpacesOnLine();

    if (i >= len || text[i] === '\n') {
      entries.push({ key, rawValue: '', value: '', quoted: 'none', line: startLine });
      if (i < len && text[i] === '\n') {
        i += 1;
        line += 1;
      }
      continue;
    }

    const firstChar = text[i];

    if (firstChar === '"' || firstChar === "'" || firstChar === '`') {
      const quote = firstChar;
      const quotedKind = quote === '"' ? 'double' : quote === "'" ? 'single' : 'backtick';
      i += 1; // skip opening quote
      const rawStart = i;
      let val = '';
      let closed = false;

      while (i < len) {
        const ch = text[i];
        if (ch === '\n') {
          val += '\n';
          i += 1;
          line += 1;
          continue;
        }
        if (quote === '"' && ch === '\\' && i + 1 < len) {
          const next = text[i + 1];
          if (next === 'n') val += '\n';
          else if (next === 'r') val += '\r';
          else if (next === 't') val += '\t';
          else if (next === '"') val += '"';
          else if (next === '\\') val += '\\';
          else if (next === '$') val += '$';
          else val += `\\${next}`;
          i += 2;
          continue;
        }
        if (ch === quote) {
          closed = true;
          i += 1; // skip closing quote
          break;
        }
        val += ch;
        i += 1;
      }

      const rawValue = text.slice(rawStart, closed ? i - 1 : i);
      if (!closed) {
        warnings.push(`Line ${startLine}: unterminated ${quotedKind}-quoted value for "${key}".`);
      }

      // Skip trailing spaces / inline comment until newline
      skipSpacesOnLine();
      if (i < len && text[i] === '#') {
        commentsSkipped += 1;
      }
      skipToLineEnd();

      entries.push({ key, rawValue, value: val, quoted: quotedKind, line: startLine });
    } else {
      // Unquoted value up to newline (strip inline comments preceded by whitespace)
      const valStart = i;
      while (i < len && text[i] !== '\n') i += 1;
      const rawLine = text.slice(valStart, i);
      if (i < len && text[i] === '\n') {
        i += 1;
        line += 1;
      }

      let cleaned = rawLine;
      const inlineCommentIdx = rawLine.search(/\s+#/);
      if (inlineCommentIdx !== -1) {
        cleaned = rawLine.slice(0, inlineCommentIdx);
        commentsSkipped += 1;
      } else if (rawLine.startsWith('#')) {
        cleaned = '';
        commentsSkipped += 1;
      }
      cleaned = cleaned.trim();
      entries.push({ key, rawValue: cleaned, value: cleaned, quoted: 'none', line: startLine });
    }
  }

  return { entries, commentsSkipped, warnings };
}

function coerceEnvValue(entry: ParsedEnvEntry, coerceTypes: boolean): unknown {
  if (!coerceTypes || entry.quoted !== 'none') {
    return entry.value;
  }
  const v = entry.value;
  if (v === '') return '';
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (v === 'null') return null;
  if (/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/.test(v)) {
    const num = Number(v);
    if (Number.isFinite(num)) return num;
  }
  return v;
}

function setNestedValue(
  target: Record<string, unknown>,
  parts: string[],
  value: unknown
): void {
  let cursor = target;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const seg = parts[i];
    if (!seg || UNSAFE_KEYS.has(seg)) return;
    const existing = cursor[seg];
    if (existing === null || typeof existing !== 'object' || Array.isArray(existing)) {
      cursor[seg] = {};
    }
    cursor = cursor[seg] as Record<string, unknown>;
  }
  const leaf = parts[parts.length - 1];
  if (!leaf || UNSAFE_KEYS.has(leaf)) return;
  cursor[leaf] = value;
}

function buildJsonObject(
  entries: ParsedEnvEntry[],
  coerceTypes: boolean,
  expandNested: boolean,
  nestedSeparator: string
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const entry of entries) {
    const val = coerceEnvValue(entry, coerceTypes);
    if (expandNested && nestedSeparator && entry.key.includes(nestedSeparator)) {
      const parts = entry.key.split(nestedSeparator).filter((p) => p.length > 0);
      if (parts.length > 1) {
        setNestedValue(out, parts, val);
        continue;
      }
    }
    if (!UNSAFE_KEYS.has(entry.key)) {
      out[entry.key] = val;
    }
  }
  return out;
}

function formatEnvValue(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  const str =
    typeof raw === 'string'
      ? raw
      : typeof raw === 'number' || typeof raw === 'boolean'
        ? String(raw)
        : JSON.stringify(raw);

  if (str === '') return '';
  const needsQuotes =
    /[\s#"'`\\$]/.test(str) || str.includes('\n') || str.includes('\r') || str.includes('\t');
  if (!needsQuotes) return str;

  const escaped = str
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
  return `"${escaped}"`;
}

function formatYamlScalar(val: unknown): string {
  if (val === null || val === undefined) return '""';
  const str =
    typeof val === 'string'
      ? val
      : typeof val === 'number' || typeof val === 'boolean'
        ? String(val)
        : JSON.stringify(val);
  const escaped = str
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
  return `"${escaped}"`;
}

function toUpperSnakeCase(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
}

function flattenJsonToEnvPairs(
  obj: Record<string, unknown>,
  separator: string,
  upperSnake: boolean,
  prefix = ''
): Array<[string, unknown]> {
  const out: Array<[string, unknown]> = [];
  for (const [rawKey, val] of Object.entries(obj)) {
    const seg = upperSnake ? toUpperSnakeCase(rawKey) : rawKey;
    const fullKey = prefix ? `${prefix}${separator}${seg}` : seg;
    if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
      out.push(
        ...flattenJsonToEnvPairs(val as Record<string, unknown>, separator, upperSnake, fullKey)
      );
    } else {
      out.push([fullKey, val]);
    }
  }
  return out;
}

interface EnvPreset {
  id: string;
  label: string;
  direction: Direction;
  exportFormat: ExportFormat;
  expandNested: boolean;
  coerceTypes: boolean;
  env: string;
  json: string;
}

const PRESETS: EnvPreset[] = [
  {
    id: 'nodejs-app',
    label: 'Node / Next.js .env',
    direction: 'env-to-json',
    exportFormat: 'json',
    expandNested: false,
    coerceTypes: true,
    env: `# Application server settings
NODE_ENV=production
PORT=3000 # local HTTP port
DEBUG=false

# Exported secrets & URLs
export DATABASE_URL="postgres://app:s3cr3t@db.internal:5432/prod"
REDIS_URL='redis://cache.internal:6379/0'
PRIMARY_COLOR=#0A84FF

# Multiline RSA key & escaped newlines
WELCOME_BANNER="Line one\\nLine two\\t(indented)"
SIGNING_KEY="-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAExampleKeyLineOne
-----END PUBLIC KEY-----"`,
    json: JSON.stringify(
      {
        NODE_ENV: 'production',
        PORT: 3000,
        DEBUG: false,
        DATABASE_URL: 'postgres://app:s3cr3t@db.internal:5432/prod',
        REDIS_URL: 'redis://cache.internal:6379/0',
      },
      null,
      2
    ),
  },
  {
    id: 'nested-docker',
    label: 'Nested __ + Docker Compose',
    direction: 'env-to-json',
    exportFormat: 'json',
    expandNested: true,
    coerceTypes: true,
    env: `# Double-underscore nested configuration
APP__NAME=billing-service
APP__PORT=8080
APP__LOG_LEVEL=info
DATABASE__HOST=postgres.internal
DATABASE__PORT=5432
DATABASE__POOL__MIN=2
DATABASE__POOL__MAX=25
DATABASE__SSL=true
FEATURES__WEBHOOKS=true
FEATURES__BETA_UI=false`,
    json: JSON.stringify(
      {
        app: { name: 'billing-service', port: 8080, logLevel: 'info' },
        database: { host: 'postgres.internal', port: 5432, pool: { min: 2, max: 25 }, ssl: true },
        features: { webhooks: true, betaUi: false },
      },
      null,
      2
    ),
  },
  {
    id: 'cloudflare-wrangler',
    label: 'Cloudflare Wrangler vars',
    direction: 'env-to-json',
    exportFormat: 'wrangler',
    expandNested: false,
    coerceTypes: false,
    env: `# Cloudflare Workers public variables (wrangler.jsonc)
ENVIRONMENT=production
API_BASE_URL=https://api.example.com
CACHE_TTL_SECONDS=3600
ENABLE_EDGE_METRICS=true
CORS_ORIGIN="https://app.example.com"`,
    json: JSON.stringify(
      {
        ENVIRONMENT: 'production',
        API_BASE_URL: 'https://api.example.com',
        CACHE_TTL_SECONDS: '3600',
        ENABLE_EDGE_METRICS: 'true',
      },
      null,
      2
    ),
  },
];

function copyTextFallback(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    return navigator.clipboard
      .writeText(text)
      .then(() => true)
      .catch(() => false);
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    document.execCommand('copy');
    document.body.removeChild(el);
    return Promise.resolve(true);
  } catch {
    return Promise.resolve(false);
  }
}

export function EnvToJsonConverter() {
  const [direction, setDirection] = useState<Direction>('env-to-json');
  const [envInput, setEnvInput] = useState<string>(PRESETS[0].env);
  const [jsonInput, setJsonInput] = useState<string>(PRESETS[0].json);
  const [exportFormat, setExportFormat] = useState<ExportFormat>('json');
  const [coerceTypes, setCoerceTypes] = useState<boolean>(true);
  const [expandNested, setExpandNested] = useState<boolean>(false);
  const [nestedSep, setNestedSep] = useState<string>('__');
  const [addExportPrefix, setAddExportPrefix] = useState<boolean>(false);
  const [upperSnakeKeys, setUpperSnakeKeys] = useState<boolean>(false);
  const [sortKeys, setSortKeys] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const envResult = useMemo(() => {
    if (direction !== 'env-to-json') return null;
    if (!envInput.trim()) {
      return {
        output: '',
        language: 'json' as const,
        varCount: 0,
        commentsSkipped: 0,
        warnings: [] as string[],
      };
    }

    const parsed = parseEnvContent(envInput);
    const dedupMap = new Map<string, ParsedEnvEntry>();
    for (const entry of parsed.entries) {
      dedupMap.set(entry.key, entry);
    }
    const finalEntries = Array.from(dedupMap.values());
    const orderedEntries =
      sortKeys || exportFormat === 'env-sorted'
        ? [...finalEntries].sort((a, b) => a.key.localeCompare(b.key))
        : finalEntries;

    if (exportFormat === 'json') {
      const obj = buildJsonObject(orderedEntries, coerceTypes, expandNested, nestedSep);
      return {
        output: JSON.stringify(obj, null, 2),
        language: 'json' as const,
        varCount: orderedEntries.length,
        commentsSkipped: parsed.commentsSkipped,
        warnings: parsed.warnings,
      };
    }

    if (exportFormat === 'wrangler') {
      const varsObj = buildJsonObject(orderedEntries, coerceTypes, expandNested, nestedSep);
      const snippet = `// Paste into wrangler.jsonc\n${JSON.stringify({ vars: varsObj }, null, 2)}`;
      return {
        output: snippet,
        language: 'json' as const,
        varCount: orderedEntries.length,
        commentsSkipped: parsed.commentsSkipped,
        warnings: parsed.warnings,
      };
    }

    if (exportFormat === 'docker') {
      const lines = ['services:', '  app:', '    environment:'];
      for (const entry of orderedEntries) {
        const val = coerceTypes ? coerceEnvValue(entry, true) : entry.value;
        lines.push(`      ${entry.key}: ${formatYamlScalar(val)}`);
      }
      return {
        output: lines.join('\n'),
        language: 'yaml' as const,
        varCount: orderedEntries.length,
        commentsSkipped: parsed.commentsSkipped,
        warnings: parsed.warnings,
      };
    }

    // env-sorted
    const envLines = orderedEntries.map(
      (entry) => `${addExportPrefix ? 'export ' : ''}${entry.key}=${formatEnvValue(entry.value)}`
    );
    return {
      output: envLines.join('\n'),
      language: 'plaintext' as const,
      varCount: orderedEntries.length,
      commentsSkipped: parsed.commentsSkipped,
      warnings: parsed.warnings,
    };
  }, [direction, envInput, exportFormat, coerceTypes, expandNested, nestedSep, sortKeys, addExportPrefix]);

  const jsonResult = useMemo(() => {
    if (direction !== 'json-to-env') return null;
    const trimmed = jsonInput.trim();
    if (!trimmed) {
      return { output: '', varCount: 0, error: null as string | null };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      return {
        output: '',
        varCount: 0,
        error: `Invalid JSON: ${err instanceof Error ? err.message : 'Parse error'}`,
      };
    }

    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        output: '',
        varCount: 0,
        error: 'Root JSON value must be a JSON object (e.g. {"PORT": 3000}) to generate .env pairs.',
      };
    }

    const pairs = flattenJsonToEnvPairs(
      parsed as Record<string, unknown>,
      nestedSep || '__',
      upperSnakeKeys
    );
    const ordered = sortKeys ? [...pairs].sort(([a], [b]) => a.localeCompare(b)) : pairs;
    const lines = ordered.map(
      ([k, v]) => `${addExportPrefix ? 'export ' : ''}${k}=${formatEnvValue(v)}`
    );

    return {
      output: lines.join('\n'),
      varCount: ordered.length,
      error: null as string | null,
    };
  }, [direction, jsonInput, nestedSep, upperSnakeKeys, sortKeys, addExportPrefix]);

  const activeOutput = direction === 'env-to-json' ? envResult?.output ?? '' : jsonResult?.output ?? '';

  const handleLoadPreset = (preset: EnvPreset) => {
    setDirection(preset.direction);
    setExportFormat(preset.exportFormat);
    setExpandNested(preset.expandNested);
    setCoerceTypes(preset.coerceTypes);
    setEnvInput(preset.env);
    setJsonInput(preset.json);
  };

  const handleSwapDirection = () => {
    if (direction === 'env-to-json') {
      if (exportFormat === 'json' && envResult?.output) {
        setJsonInput(envResult.output);
      }
      setDirection('json-to-env');
    } else {
      if (jsonResult?.output) {
        setEnvInput(jsonResult.output);
      }
      setDirection('env-to-json');
    }
  };

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const content = typeof ev.target?.result === 'string' ? ev.target.result : '';
      if (direction === 'env-to-json') setEnvInput(content);
      else setJsonInput(content);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleCopy = useCallback(async () => {
    if (!activeOutput) return;
    const ok = await copyTextFallback(activeOutput);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  }, [activeOutput]);

  const handleDownload = useCallback(() => {
    if (!activeOutput) return;
    let filename = 'env.json';
    let mime = 'application/json;charset=utf-8';
    if (direction === 'json-to-env' || exportFormat === 'env-sorted') {
      filename = '.env';
      mime = 'text/plain;charset=utf-8';
    } else if (exportFormat === 'wrangler') {
      filename = 'wrangler.vars.jsonc';
      mime = 'application/json;charset=utf-8';
    } else if (exportFormat === 'docker') {
      filename = 'docker-compose.env.yml';
      mime = 'text/yaml;charset=utf-8';
    }
    const blob = new Blob([activeOutput], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }, [activeOutput, direction, exportFormat]);

  return (
    <div className="space-y-3">
      {/* Direction tabs & Presets */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex rounded-lg p-0.5 border"
          style={{
            background: 'var(--bg-tertiary)',
            borderColor: 'var(--border-primary)',
          }}
          role="tablist"
          aria-label="Conversion direction"
        >
          <button
            type="button"
            role="tab"
            aria-selected={direction === 'env-to-json'}
            onClick={() => setDirection('env-to-json')}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer"
            style={{
              background: direction === 'env-to-json' ? 'var(--accent-primary)' : 'transparent',
              color: direction === 'env-to-json' ? '#ffffff' : 'var(--text-secondary)',
            }}
          >
            .env → JSON
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={direction === 'json-to-env'}
            onClick={() => setDirection('json-to-env')}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer"
            style={{
              background: direction === 'json-to-env' ? 'var(--accent-primary)' : 'transparent',
              color: direction === 'json-to-env' ? '#ffffff' : 'var(--text-secondary)',
            }}
          >
            JSON → .env
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
            Presets:
          </span>
          {PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => handleLoadPreset(preset)}
              className="px-2.5 py-1 text-xs rounded-full transition-colors cursor-pointer hover:bg-[var(--bg-tertiary)]"
              style={{
                background: 'var(--bg-secondary)',
                color: 'var(--text-secondary)',
                border: '1px solid var(--border-primary)',
              }}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      {/* Options Bar */}
      <div
        className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3 rounded-lg border text-xs"
        style={{
          background: 'var(--bg-secondary)',
          borderColor: 'var(--border-primary)',
        }}
      >
        {direction === 'env-to-json' ? (
          <>
            <label className="flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
              <span className="font-medium">Export Format:</span>
              <select
                value={exportFormat}
                onChange={(e) => setExportFormat(e.target.value as ExportFormat)}
                className="px-2 py-1 rounded text-xs cursor-pointer"
                style={{
                  background: 'var(--bg-tertiary)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border-primary)',
                }}
              >
                <option value="json">Standard JSON</option>
                <option value="wrangler">Cloudflare wrangler.jsonc vars</option>
                <option value="docker">Docker Compose environment</option>
                <option value="env-sorted">.env (Sorted &amp; Cleaned)</option>
              </select>
            </label>

            <label
              className="inline-flex items-center gap-1.5 cursor-pointer select-none"
              style={{ color: 'var(--text-secondary)' }}
            >
              <input
                type="checkbox"
                checked={coerceTypes}
                onChange={(e) => setCoerceTypes(e.target.checked)}
                className="rounded cursor-pointer"
              />
              <span>Coerce booleans &amp; numbers</span>
            </label>

            <label
              className="inline-flex items-center gap-1.5 cursor-pointer select-none"
              style={{ color: 'var(--text-secondary)' }}
            >
              <input
                type="checkbox"
                checked={expandNested}
                onChange={(e) => setExpandNested(e.target.checked)}
                className="rounded cursor-pointer"
              />
              <span>Nested separator</span>
            </label>
            {expandNested && (
              <select
                value={nestedSep}
                onChange={(e) => setNestedSep(e.target.value)}
                aria-label="Nested key separator"
                className="px-2 py-0.5 rounded text-xs font-mono cursor-pointer"
                style={{
                  background: 'var(--bg-tertiary)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border-primary)',
                }}
              >
                <option value="__">__ (double underscore)</option>
                <option value=".">. (dot)</option>
              </select>
            )}

            <label
              className="inline-flex items-center gap-1.5 cursor-pointer select-none"
              style={{ color: 'var(--text-secondary)' }}
            >
              <input
                type="checkbox"
                checked={sortKeys}
                onChange={(e) => setSortKeys(e.target.checked)}
                className="rounded cursor-pointer"
              />
              <span>Sort A–Z</span>
            </label>
          </>
        ) : (
          <>
            <label className="flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
              <span className="font-medium">Nested Separator:</span>
              <select
                value={nestedSep}
                onChange={(e) => setNestedSep(e.target.value)}
                className="px-2 py-1 rounded text-xs font-mono cursor-pointer"
                style={{
                  background: 'var(--bg-tertiary)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border-primary)',
                }}
              >
                <option value="__">__ (double underscore)</option>
                <option value="_">_ (single underscore)</option>
              </select>
            </label>

            <label
              className="inline-flex items-center gap-1.5 cursor-pointer select-none"
              style={{ color: 'var(--text-secondary)' }}
            >
              <input
                type="checkbox"
                checked={upperSnakeKeys}
                onChange={(e) => setUpperSnakeKeys(e.target.checked)}
                className="rounded cursor-pointer"
              />
              <span>UPPER_SNAKE_CASE keys</span>
            </label>

            <label
              className="inline-flex items-center gap-1.5 cursor-pointer select-none"
              style={{ color: 'var(--text-secondary)' }}
            >
              <input
                type="checkbox"
                checked={addExportPrefix}
                onChange={(e) => setAddExportPrefix(e.target.checked)}
                className="rounded cursor-pointer"
              />
              <span>Prefix with <code>export</code></span>
            </label>

            <label
              className="inline-flex items-center gap-1.5 cursor-pointer select-none"
              style={{ color: 'var(--text-secondary)' }}
            >
              <input
                type="checkbox"
                checked={sortKeys}
                onChange={(e) => setSortKeys(e.target.checked)}
                className="rounded cursor-pointer"
              />
              <span>Sort A–Z</span>
            </label>
          </>
        )}
      </div>

      {/* Dual Panes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="min-w-0">
          <div className="editor-panel-header">
            <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
              {direction === 'env-to-json' ? '.env Input' : 'JSON Input'}
            </label>
            <div className="flex items-center gap-1.5">
              <input
                ref={fileInputRef}
                type="file"
                accept=".env,.env.local,.env.example,.json,.txt,text/plain,application/json"
                onChange={handleFileUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="btn-inline"
              >
                Upload File
              </button>
            </div>
          </div>
          <div
            className={`editor-container ${
              direction === 'json-to-env' && jsonResult?.error ? 'invalid' : ''
            }`}
          >
            {direction === 'env-to-json' ? (
              <LazyJsonEditor
                value={envInput}
                onChange={setEnvInput}
                height="380px"
                language="plaintext"
                onDrop={setEnvInput}
              />
            ) : (
              <LazyJsonEditor
                value={jsonInput}
                onChange={setJsonInput}
                height="380px"
                language="json"
                onDrop={setJsonInput}
              />
            )}
          </div>
        </div>

        <div className="min-w-0">
          <div className="editor-panel-header">
            <div className="flex items-center gap-2">
              <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
                {direction === 'env-to-json'
                  ? exportFormat === 'json'
                    ? 'JSON Output'
                    : exportFormat === 'wrangler'
                      ? 'wrangler.jsonc vars Output'
                      : exportFormat === 'docker'
                        ? 'Docker Compose YAML Output'
                        : 'Sorted .env Output'
                  : '.env Output'}
              </label>
              {direction === 'env-to-json' && envResult && envResult.varCount > 0 && (
                <span
                  className="text-[11px] font-mono px-2 py-0.5 rounded-full"
                  style={{
                    background: 'var(--status-valid-bg)',
                    color: 'var(--accent-green)',
                  }}
                >
                  {envResult.varCount} vars
                  {envResult.commentsSkipped > 0
                    ? ` • ${envResult.commentsSkipped} comments stripped`
                    : ''}
                </span>
              )}
              {direction === 'json-to-env' && jsonResult && !jsonResult.error && jsonResult.varCount > 0 && (
                <span
                  className="text-[11px] font-mono px-2 py-0.5 rounded-full"
                  style={{
                    background: 'var(--status-valid-bg)',
                    color: 'var(--accent-green)',
                  }}
                >
                  {jsonResult.varCount} vars
                </span>
              )}
            </div>
          </div>
          <div className={`editor-container ${activeOutput ? 'valid' : ''}`}>
            <LazyJsonEditor
              value={activeOutput}
              readOnly
              height="380px"
              language={
                direction === 'env-to-json' ? envResult?.language ?? 'json' : 'plaintext'
              }
            />
          </div>
        </div>
      </div>

      {/* Actions */}
      <div
        className="flex flex-wrap items-center gap-2 p-3 rounded-lg border"
        style={{
          background: 'var(--bg-secondary)',
          borderColor: 'var(--border-primary)',
        }}
      >
        <button
          type="button"
          onClick={handleCopy}
          disabled={!activeOutput}
          className="btn btn-primary !py-1.5 !px-3.5 !text-xs disabled:opacity-50"
        >
          {copied ? 'Copied!' : 'Copy Output'}
        </button>

        <button
          type="button"
          onClick={handleDownload}
          disabled={!activeOutput}
          className="btn btn-secondary !py-1.5 !px-3 !text-xs disabled:opacity-50"
        >
          Download{' '}
          {direction === 'json-to-env' || exportFormat === 'env-sorted'
            ? '.env'
            : exportFormat === 'wrangler'
              ? '.jsonc'
              : exportFormat === 'docker'
                ? '.yml'
                : '.json'}
        </button>

        <button
          type="button"
          onClick={handleSwapDirection}
          className="btn btn-secondary !py-1.5 !px-3 !text-xs"
        >
          Swap Direction ↔
        </button>

        <button
          type="button"
          onClick={() => {
            if (direction === 'env-to-json') setEnvInput('');
            else setJsonInput('');
          }}
          className="btn btn-secondary !py-1.5 !px-3 !text-xs ml-auto"
        >
          Clear
        </button>
      </div>

      {/* Errors or Parser Warnings */}
      {direction === 'json-to-env' && jsonResult?.error && (
        <div
          className="px-3.5 py-2.5 rounded-lg text-sm animate-fade-in"
          style={{
            background: 'rgba(239, 68, 68, 0.1)',
            color: 'var(--accent-red)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
          }}
        >
          {jsonResult.error}
        </div>
      )}

      {direction === 'env-to-json' && envResult && envResult.warnings.length > 0 && (
        <div
          className="px-3.5 py-2.5 rounded-lg text-xs space-y-1 animate-fade-in"
          style={{
            background: 'var(--status-warning-bg)',
            color: 'var(--accent-amber)',
            border: '1px solid rgba(255, 159, 10, 0.3)',
          }}
        >
          <div className="font-semibold">Parser notes:</div>
          {envResult.warnings.map((w, idx) => (
            <div key={idx} className="font-mono">
              {w}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
