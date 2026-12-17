import {
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { stringify } from 'smol-toml';
import copy from 'copy-to-clipboard';
import { LazyJsonEditor } from '@/components/react/LazyJsonEditor';
import { lint, type LintDiagnostic } from '@/lib/jsonlint-core-integration';

interface JsonErrorDetail {
  message: string;
  code?: string;
  line: number;
  column: number;
  offendingLine: string;
  caretLine: string;
}

interface ConversionResult {
  status: 'idle' | 'valid' | 'invalid-json' | 'toml-constraint';
  toml: string;
  error: JsonErrorDetail | null;
  constraintMessage: string | null;
  nullPaths: string[];
  rootWrappedNote: string | null;
  jsonWarnings: LintDiagnostic[];
  emptyAfterSanitize: boolean;
}

const SAMPLES: Record<string, { label: string; filename: string; json: string }> = {
  packageConfig: {
    label: 'Package Config',
    filename: 'package-config.json',
    json: `{
  "package": {
    "name": "edge-worker",
    "version": "1.4.0",
    "edition": "2021",
    "license": "MIT",
    "homepage": null,
    "keywords": ["edge", "toml", "json"]
  },
  "dependencies": {
    "serde": {
      "version": "1.0.210",
      "features": ["derive"]
    },
    "tokio": "1.40.0"
  },
  "bin": [
    {
      "name": "edge-worker",
      "path": "src/main.rs"
    },
    {
      "name": "edge-migrate",
      "path": "src/migrate.rs"
    }
  ],
  "profile": {
    "release": {
      "opt-level": 3,
      "lto": true
    }
  }
}`,
  },
  appSettings: {
    label: 'App Settings',
    filename: 'app-settings.json',
    json: `{
  "app_name": "jsonlint-api",
  "environment": "production",
  "debug": false,
  "proxy_url": null,
  "server": {
    "host": "0.0.0.0",
    "port": 8080,
    "timeout_ms": 15000,
    "cors_origins": [
      "https://jsonlint.com",
      "https://www.jsonlint.com"
    ]
  },
  "database": {
    "pool_min": 2,
    "pool_max": 20,
    "ssl_mode": "require",
    "read_replica": null
  },
  "webhooks": [
    {
      "event": "deploy.succeeded",
      "url": "https://hooks.example.com/deploy",
      "retries": 3
    },
    {
      "event": "build.failed",
      "url": "https://hooks.example.com/alerts",
      "retries": 5
    }
  ]
}`,
  },
};

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(2)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function buildErrorSnippet(source: string, line: number, column: number): {
  offendingLine: string;
  caretLine: string;
} {
  const lines = source.split(/\r\n|\r|\n/);
  const safeLine = Math.min(Math.max(line, 1), Math.max(lines.length, 1));
  const offendingLine = (lines[safeLine - 1] ?? '').slice(0, 220);
  const caretOffset = Math.min(Math.max(column - 1, 0), offendingLine.length);
  return {
    offendingLine,
    caretLine: `${' '.repeat(caretOffset)}^`,
  };
}

function sanitizeJsonForToml(
  value: unknown,
  path: string,
  omitNulls: boolean,
  nullPaths: string[]
): unknown {
  if (value === null) {
    nullPaths.push(path || '(root)');
    return undefined;
  }

  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (let i = 0; i < value.length; i += 1) {
      const itemPath = path ? `${path}[${i}]` : `[${i}]`;
      if (value[i] === null) {
        nullPaths.push(itemPath);
        if (!omitNulls) {
          out.push(null);
        }
        continue;
      }
      out.push(sanitizeJsonForToml(value[i], itemPath, omitNulls, nullPaths));
    }
    return out;
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      const nextPath = path ? `${path}.${key}` : key;
      if (val === null) {
        nullPaths.push(nextPath);
        if (!omitNulls) {
          out[key] = null;
        }
        continue;
      }
      out[key] = sanitizeJsonForToml(val, nextPath, omitNulls, nullPaths);
    }
    return out;
  }

  return value;
}

function convertJsonToToml(input: string, omitNulls: boolean): ConversionResult {
  if (!input.trim()) {
    return {
      status: 'idle',
      toml: '',
      error: null,
      constraintMessage: null,
      nullPaths: [],
      rootWrappedNote: null,
      jsonWarnings: [],
      emptyAfterSanitize: false,
    };
  }

  const lintResult = lint(input);
  const jsonWarnings = lintResult.diagnostics.filter((d) => d.severity === 'warning');

  if (!lintResult.ok) {
    const firstErr = lintResult.diagnostics.find((d) => d.severity === 'error');
    const line = firstErr?.line ?? 1;
    const column = firstErr?.column ?? 1;
    const { offendingLine, caretLine } = buildErrorSnippet(input, line, column);
    return {
      status: 'invalid-json',
      toml: '',
      error: {
        message: firstErr?.message ?? 'Invalid JSON syntax',
        code: firstErr?.code,
        line,
        column,
        offendingLine,
        caretLine,
      },
      constraintMessage: null,
      nullPaths: [],
      rootWrappedNote: null,
      jsonWarnings,
      emptyAfterSanitize: false,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(input);
  } catch (err) {
    const { offendingLine, caretLine } = buildErrorSnippet(input, 1, 1);
    return {
      status: 'invalid-json',
      toml: '',
      error: {
        message: err instanceof Error ? err.message : 'Invalid JSON syntax',
        line: 1,
        column: 1,
        offendingLine,
        caretLine,
      },
      constraintMessage: null,
      nullPaths: [],
      rootWrappedNote: null,
      jsonWarnings,
      emptyAfterSanitize: false,
    };
  }

  if (parsed === null) {
    return {
      status: 'toml-constraint',
      toml: '',
      error: null,
      constraintMessage:
        'Root JSON value is null. TOML 1.0 has no null type and requires a top-level table (JSON object).',
      nullPaths: ['(root)'],
      rootWrappedNote: null,
      jsonWarnings,
      emptyAfterSanitize: false,
    };
  }

  let rootWrappedNote: string | null = null;
  let rootObject: Record<string, unknown>;

  if (Array.isArray(parsed)) {
    rootObject = { items: parsed };
    const allObjects =
      parsed.length > 0 &&
      parsed.every(
        (item) => item !== null && typeof item === 'object' && !Array.isArray(item)
      );
    rootWrappedNote = allObjects
      ? 'TOML requires a root table, so your top-level JSON array of objects was wrapped under [[items]].'
      : 'TOML requires a root table, so your top-level JSON array was wrapped under the "items" key.';
  } else if (typeof parsed !== 'object') {
    rootObject = { value: parsed };
    rootWrappedNote =
      'TOML requires a root table, so your top-level JSON primitive was wrapped under the "value" key.';
  } else {
    rootObject = parsed as Record<string, unknown>;
  }

  const nullPaths: string[] = [];
  const sanitized = sanitizeJsonForToml(
    rootObject,
    '',
    omitNulls,
    nullPaths
  ) as Record<string, unknown>;

  if (!omitNulls && nullPaths.length > 0) {
    const preview = nullPaths.slice(0, 4).join(', ');
    const extra = nullPaths.length > 4 ? ` (+${nullPaths.length - 4} more)` : '';
    return {
      status: 'toml-constraint',
      toml: '',
      error: null,
      constraintMessage: `TOML 1.0 does not support null values. Found ${nullPaths.length} null field${nullPaths.length === 1 ? '' : 's'}: ${preview}${extra}. Enable "Omit null values" or remove/replace them.`,
      nullPaths,
      rootWrappedNote,
      jsonWarnings,
      emptyAfterSanitize: false,
    };
  }

  try {
    const isEmpty = Object.keys(sanitized).length === 0;
    const toml = isEmpty ? '# Empty TOML table\n' : stringify(sanitized);
    return {
      status: 'valid',
      toml,
      error: null,
      constraintMessage: null,
      nullPaths,
      rootWrappedNote,
      jsonWarnings,
      emptyAfterSanitize: isEmpty,
    };
  } catch (err) {
    return {
      status: 'toml-constraint',
      toml: '',
      error: null,
      constraintMessage:
        err instanceof Error ? err.message : 'Unable to serialize JSON into valid TOML 1.0.',
      nullPaths,
      rootWrappedNote,
      jsonWarnings,
      emptyAfterSanitize: false,
    };
  }
}

export function JsonToTomlConverter() {
  const [input, setInput] = useState<string>(SAMPLES.packageConfig.json);
  const [activeFilename, setActiveFilename] = useState<string>(
    SAMPLES.packageConfig.filename
  );
  const [omitNulls, setOmitNulls] = useState<boolean>(true);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const result = useMemo(
    () => convertJsonToToml(input, omitNulls),
    [input, omitNulls]
  );

  const outputStats = useMemo(() => {
    if (!result.toml) return null;
    const bytes =
      typeof TextEncoder !== 'undefined'
        ? new TextEncoder().encode(result.toml).length
        : result.toml.length;
    const lines = result.toml.trimEnd().split('\n').length;
    return {
      bytesFormatted: formatBytes(bytes),
      lines,
    };
  }, [result.toml]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  const handleConvertClick = useCallback(() => {
    if (!input.trim()) {
      setNotice('Paste or upload a JSON file to convert to TOML.');
      return;
    }
    if (result.status === 'valid') {
      const omittedMsg =
        result.nullPaths.length > 0
          ? ` (${result.nullPaths.length} null value${result.nullPaths.length === 1 ? '' : 's'} omitted)`
          : '';
      setNotice(`Converted JSON to TOML 1.0${omittedMsg}.`);
    }
  }, [input, result.status, result.nullPaths.length]);

  const handleCopy = useCallback(async () => {
    if (!result.toml) return;
    try {
      await navigator.clipboard.writeText(result.toml);
    } catch {
      copy(result.toml);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [result.toml]);

  const handleDownload = useCallback(() => {
    if (!result.toml) return;
    const blob = new Blob([result.toml], { type: 'application/toml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const baseName = activeFilename.replace(/\.json$/i, '') || 'config';
    a.download = `${baseName}.toml`;
    a.click();
    URL.revokeObjectURL(url);
  }, [result.toml, activeFilename]);

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const content = ev.target?.result;
      if (typeof content === 'string') {
        setInput(content);
        setActiveFilename(file.name);
        setNotice(`Loaded ${file.name} (${formatBytes(file.size)})`);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleContainerDrop = (e: DragEvent<HTMLDivElement>) => {
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    if (
      /\.(json|txt)$/i.test(file.name) ||
      file.type === 'application/json' ||
      file.type === 'text/plain'
    ) {
      e.preventDefault();
      e.stopPropagation();
      const reader = new FileReader();
      reader.onload = (ev) => {
        const content = ev.target?.result;
        if (typeof content === 'string') {
          setInput(content);
          setActiveFilename(file.name);
          setNotice(`Loaded ${file.name}`);
        }
      };
      reader.readAsText(file);
    }
  };

  const handleLoadSample = (key: keyof typeof SAMPLES) => {
    setInput(SAMPLES[key].json);
    setActiveFilename(SAMPLES[key].filename);
    setNotice(`Loaded ${SAMPLES[key].label} sample.`);
  };

  const handleClear = () => {
    setInput('');
    setNotice(null);
  };

  return (
    <div className="space-y-3">
      {/* Sample presets & upload bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
            Samples:
          </span>
          {Object.entries(SAMPLES).map(([key, sample]) => (
            <button
              key={key}
              type="button"
              onClick={() => handleLoadSample(key)}
              className="px-2.5 py-1 text-xs rounded-full transition-colors cursor-pointer hover:bg-[var(--bg-tertiary)]"
              style={{
                background: 'var(--bg-secondary)',
                color: 'var(--text-secondary)',
                border: '1px solid var(--border-primary)',
              }}
            >
              {sample.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json,text/plain,.txt"
            onChange={handleFileUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="btn-inline"
          >
            Upload .json
          </button>
          <button
            type="button"
            onClick={handleClear}
            disabled={!input}
            className="btn-inline"
          >
            Clear
          </button>
        </div>
      </div>

      {/* Side-by-side editors */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div
          className="min-w-0"
          onDragOver={(e) => e.preventDefault()}
          onDropCapture={handleContainerDrop}
        >
          <div className="editor-panel-header">
            <div className="flex items-center gap-2">
              <label
                className="text-sm font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                JSON Input
              </label>
              {result.status === 'valid' && (
                <span
                  className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                  style={{
                    background: 'var(--status-valid-bg)',
                    color: 'var(--accent-green)',
                  }}
                >
                  Valid JSON
                </span>
              )}
              {result.status === 'invalid-json' && (
                <span
                  className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                  style={{
                    background: 'var(--status-error-bg)',
                    color: 'var(--accent-red)',
                  }}
                >
                  JSON Error
                </span>
              )}
              {result.status === 'toml-constraint' && (
                <span
                  className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                  style={{
                    background: 'var(--status-warning-bg)',
                    color: 'var(--accent-amber)',
                  }}
                >
                  TOML Constraint
                </span>
              )}
            </div>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Drop <code>.json</code>
            </span>
          </div>

          <div
            className={`editor-container ${
              result.status === 'valid' ? 'valid' : ''
            } ${result.status === 'invalid-json' ? 'invalid' : ''}`}
          >
            <LazyJsonEditor
              value={input}
              onChange={setInput}
              height="420px"
              language="json"
              errorLine={result.error?.line ?? null}
              onDrop={setInput}
            />
          </div>
        </div>

        <div className="min-w-0">
          <div className="editor-panel-header">
            <div className="flex items-center gap-2">
              <span
                className="text-sm font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                TOML 1.0 Output
              </span>
              {outputStats && (
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  {outputStats.lines.toLocaleString()} line
                  {outputStats.lines === 1 ? '' : 's'} • {outputStats.bytesFormatted}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleCopy}
                disabled={!result.toml}
                className="btn-inline"
              >
                {copied ? 'Copied!' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                disabled={!result.toml}
                className="btn-inline"
              >
                Download .toml
              </button>
            </div>
          </div>

          <div className="editor-container">
            <LazyJsonEditor
              value={
                result.status === 'invalid-json'
                  ? '# Fix the JSON syntax error on the left to generate TOML output'
                  : result.status === 'toml-constraint'
                    ? '# Resolve the TOML constraint below (for example, enable "Omit null values")'
                    : result.toml
              }
              readOnly
              height="420px"
              language="plaintext"
            />
          </div>
        </div>
      </div>

      {/* Primary Action Toolbar */}
      <div
        className="flex flex-wrap items-center gap-2.5 p-3 rounded-lg border"
        style={{
          background: 'var(--bg-secondary)',
          borderColor: 'var(--border-primary)',
        }}
      >
        <button
          type="button"
          onClick={handleConvertClick}
          className="btn btn-primary"
        >
          Convert to TOML
        </button>

        <label
          className="flex items-center gap-2 text-sm cursor-pointer select-none px-1.5"
          style={{ color: 'var(--text-secondary)' }}
        >
          <input
            type="checkbox"
            checked={omitNulls}
            onChange={(e) => setOmitNulls(e.target.checked)}
            className="rounded cursor-pointer"
          />
          <span>Omit null values</span>
        </label>

        <div className="flex items-center gap-2 ml-auto">
          <button
            type="button"
            onClick={handleCopy}
            disabled={!result.toml}
            className="btn btn-secondary disabled:opacity-50"
          >
            {copied ? 'Copied TOML!' : 'Copy TOML'}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            disabled={!result.toml}
            className="btn btn-secondary disabled:opacity-50"
          >
            Download .toml
          </button>
        </div>
      </div>

      {/* Transient action notice */}
      {notice && (
        <div
          className="px-3 py-2 rounded-md text-xs font-medium animate-fade-in"
          style={{
            background: 'rgba(10, 132, 255, 0.12)',
            color: 'var(--accent-blue)',
            border: '1px solid rgba(10, 132, 255, 0.25)',
          }}
        >
          {notice}
        </div>
      )}

      {/* Valid conversion status */}
      {result.status === 'valid' && (
        <div
          className="space-y-1.5 px-3.5 py-2.5 rounded-lg text-sm animate-fade-in"
          style={{
            background: 'rgba(16, 185, 129, 0.1)',
            border: '1px solid rgba(16, 185, 129, 0.25)',
          }}
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <CheckCircleIcon className="w-4 h-4 text-accent-green shrink-0" />
            <span className="font-medium text-accent-green">
              Converted JSON to valid TOML 1.0
            </span>
            {result.nullPaths.length > 0 && (
              <span
                className="text-xs px-2 py-0.5 rounded-full font-medium"
                style={{
                  background: 'var(--status-warning-bg)',
                  color: 'var(--accent-amber)',
                }}
              >
                Omitted {result.nullPaths.length} null value
                {result.nullPaths.length === 1 ? '' : 's'} (
                {result.nullPaths.slice(0, 3).join(', ')}
                {result.nullPaths.length > 3
                  ? ` +${result.nullPaths.length - 3} more`
                  : ''}
                )
              </span>
            )}
          </div>
          {result.rootWrappedNote && (
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Note: {result.rootWrappedNote}
            </p>
          )}
          {result.emptyAfterSanitize && (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              All keys were empty or omitted as null, producing an empty TOML table.
            </p>
          )}
        </div>
      )}

      {/* JSON warnings from @jsonlint/core (e.g. duplicate keys) */}
      {result.jsonWarnings.length > 0 && (
        <div
          className="space-y-1.5 px-3.5 py-2.5 rounded-lg text-xs animate-fade-in"
          style={{
            background: 'rgba(245, 158, 11, 0.1)',
            border: '1px solid rgba(245, 158, 11, 0.25)',
            color: 'var(--text-secondary)',
          }}
        >
          <div className="flex items-center gap-1.5 font-medium text-accent-amber">
            <WarningIcon className="w-4 h-4 shrink-0" />
            <span>
              {result.jsonWarnings.length} JSON Lint Warning
              {result.jsonWarnings.length === 1 ? '' : 's'}
            </span>
          </div>
          <ul className="space-y-1">
            {result.jsonWarnings.slice(0, 5).map((w, idx) => (
              <li key={`${w.code}-${idx}`}>
                <span className="font-mono">
                  line {w.line}, col {w.column}:
                </span>{' '}
                {w.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* TOML constraint warning (null values with toggle off, or root null) */}
      {result.status === 'toml-constraint' && result.constraintMessage && (
        <div
          className="space-y-2.5 px-3.5 py-3 rounded-lg animate-fade-in"
          style={{
            background: 'rgba(245, 158, 11, 0.1)',
            border: '1px solid rgba(245, 158, 11, 0.3)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm">
              <WarningIcon className="w-4 h-4 text-accent-amber shrink-0" />
              <span className="font-semibold text-accent-amber">
                TOML 1.0 Compatibility Constraint
              </span>
            </div>
            {!omitNulls &&
              result.nullPaths.length > 0 &&
              result.nullPaths[0] !== '(root)' && (
                <button
                  type="button"
                  onClick={() => setOmitNulls(true)}
                  className="btn-inline"
                  style={{
                    borderColor: 'var(--accent-amber)',
                    color: 'var(--accent-amber)',
                  }}
                >
                  Enable &ldquo;Omit null values&rdquo;
                </button>
              )}
          </div>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            {result.constraintMessage}
          </p>
        </div>
      )}

      {/* JSON syntax error diagnostic from @jsonlint/core */}
      {result.status === 'invalid-json' && result.error && (
        <div
          className="space-y-2.5 px-3.5 py-3 rounded-lg animate-fade-in"
          style={{
            background: 'rgba(239, 68, 68, 0.1)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
          }}
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <XCircleIcon className="w-4 h-4 text-accent-red shrink-0" />
            <span className="font-semibold text-accent-red">Invalid JSON Input</span>
            <span
              className="font-mono text-xs px-1.5 py-0.5 rounded"
              style={{
                background: 'var(--bg-tertiary)',
                color: 'var(--accent-red)',
              }}
            >
              line {result.error.line}, col {result.error.column}
            </span>
            {result.error.code && (
              <span
                className="font-mono text-xs px-1.5 py-0.5 rounded"
                style={{
                  background: 'var(--bg-tertiary)',
                  color: 'var(--text-muted)',
                }}
              >
                {result.error.code}
              </span>
            )}
          </div>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            {result.error.message}
          </p>
          <pre
            className="p-2.5 rounded text-xs font-mono overflow-x-auto"
            style={{
              background: 'var(--bg-secondary)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border-primary)',
            }}
          >
            {`${result.error.line} | ${result.error.offendingLine}\n${' '.repeat(String(result.error.line).length)} | ${result.error.caretLine}`}
          </pre>
        </div>
      )}
    </div>
  );
}

function CheckCircleIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
      <polyline points="22 4 12 14.01 9 11.01" />
    </svg>
  );
}

function XCircleIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <circle cx="12" cy="12" r="10" />
      <line x1="15" y1="9" x2="9" y2="15" />
      <line x1="9" y1="9" x2="15" y2="15" />
    </svg>
  );
}

function WarningIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}
