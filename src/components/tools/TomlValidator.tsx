import {
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { parse, stringify, TomlError, TomlDate } from 'smol-toml';
import copy from 'copy-to-clipboard';
import { LazyJsonEditor } from '@/components/react/LazyJsonEditor';

interface TomlErrorDetail {
  reason: string;
  message: string;
  line: number;
  column: number;
  offendingLine: string;
  caretLine: string;
  contextBefore?: { lineNumber: number; text: string };
  contextAfter?: { lineNumber: number; text: string };
}

interface TomlValidationResult {
  status: 'idle' | 'valid' | 'invalid';
  parsed: Record<string, unknown> | null;
  error: TomlErrorDetail | null;
}

const SAMPLES: Record<string, { label: string; filename: string; toml: string }> = {
  cargo: {
    label: 'Cargo.toml (Rust)',
    filename: 'Cargo.toml',
    toml: `# Rust crate manifest
[package]
name = "jsonlint-cli"
version = "0.4.2"
edition = "2021"
rust-version = "1.78"
license = "MIT"
description = "Fast TOML and JSON validation CLI"
keywords = ["json", "toml", "lint", "cli"]

[dependencies]
serde = { version = "1.0.210", features = ["derive"] }
serde_json = "1.0.128"
toml = "0.8.19"
clap = { version = "4.5", features = ["derive"] }

[dev-dependencies]
insta = "1.40"

[[bin]]
name = "jsonlint"
path = "src/main.rs"

[profile.release]
opt-level = 3
lto = true
strip = "symbols"`,
  },
  pyproject: {
    label: 'pyproject.toml (Python)',
    filename: 'pyproject.toml',
    toml: `# Python package & tooling configuration (PEP 621)
[build-system]
requires = ["hatchling>=1.25.0"]
build-backend = "hatchling.build"

[project]
name = "acme-validator"
version = "2.1.0"
description = "Schema and configuration validation utilities"
requires-python = ">=3.11"
license = { text = "MIT" }
authors = [
  { name = "Ada Lovelace", email = "ada@example.com" }
]
dependencies = [
  "pydantic>=2.9.0",
  "httpx>=0.27.2",
  "typer>=0.12.5"
]

[project.optional-dependencies]
dev = ["pytest>=8.3", "ruff>=0.6.9", "mypy>=1.11"]

[project.scripts]
acme-lint = "acme_validator.cli:app"

[tool.ruff]
line-length = 100
target-version = "py311"

[tool.pytest.ini_options]
testpaths = ["tests"]
addopts = "-q --strict-markers"`,
  },
  wrangler: {
    label: 'wrangler.toml (Cloudflare)',
    filename: 'wrangler.toml',
    toml: `# Cloudflare Workers configuration
name = "jsonlint-web"
compatibility_date = "2026-01-15"
workers_dev = false
preview_urls = false
send_metrics = false

[assets]
directory = "./dist"
not_found_handling = "404-page"
html_handling = "drop-trailing-slash"

[[routes]]
pattern = "jsonlint.com"
custom_domain = true

[[routes]]
pattern = "www.jsonlint.com"
custom_domain = true

[observability]
enabled = true
head_sampling_rate = 0.25

[vars]
ENVIRONMENT = "production"
API_VERSION = "v3"`,
  },
};

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(2)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function isPlainTable(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    !(value instanceof Date) &&
    !(value instanceof TomlDate)
  );
}

function countTomlStructure(root: Record<string, unknown>): {
  tables: number;
  keys: number;
} {
  let tables = 0;
  let keys = 0;

  const visitTable = (table: Record<string, unknown>, isRoot: boolean) => {
    if (!isRoot) {
      tables += 1;
    }
    for (const value of Object.values(table)) {
      keys += 1;
      if (isPlainTable(value)) {
        visitTable(value, false);
      } else if (Array.isArray(value)) {
        for (const item of value) {
          if (isPlainTable(item)) {
            visitTable(item, false);
          }
        }
      }
    }
  };

  visitTable(root, true);
  return { tables, keys };
}

function extractTomlErrorDetail(source: string, err: unknown): TomlErrorDetail {
  const lines = source.split(/\r\n|\r|\n/);

  let line = 1;
  let column = 1;
  let rawMessage = err instanceof Error ? err.message : 'Invalid TOML syntax';

  if (
    err instanceof TomlError ||
    (err && typeof err === 'object' && 'line' in err && 'column' in err)
  ) {
    const tomlErr = err as TomlError;
    line = Math.max(1, Number(tomlErr.line) || 1);
    column = Math.max(1, Number(tomlErr.column) || 1);
    rawMessage = tomlErr.message || rawMessage;
  }

  const firstLine = rawMessage.split('\n')[0] ?? rawMessage;
  const reason = firstLine.replace(/^Invalid TOML document:\s*/i, '').trim() || 'Invalid TOML syntax';

  const safeLine = Math.min(line, Math.max(lines.length, 1));
  const rawOffending = lines[safeLine - 1] ?? '';
  const offendingLine = rawOffending.slice(0, 220);
  const caretOffset = Math.min(Math.max(column - 1, 0), offendingLine.length);
  const caretLine = `${' '.repeat(caretOffset)}^`;

  const contextBefore =
    safeLine > 1
      ? { lineNumber: safeLine - 1, text: (lines[safeLine - 2] ?? '').slice(0, 220) }
      : undefined;
  const contextAfter =
    safeLine < lines.length
      ? { lineNumber: safeLine + 1, text: (lines[safeLine] ?? '').slice(0, 220) }
      : undefined;

  return {
    reason,
    message: rawMessage,
    line: safeLine,
    column,
    offendingLine,
    caretLine,
    contextBefore,
    contextAfter,
  };
}

function validateTomlText(input: string): TomlValidationResult {
  if (!input.trim()) {
    return { status: 'idle', parsed: null, error: null };
  }

  try {
    const parsed = parse(input) as Record<string, unknown>;
    return {
      status: 'valid',
      parsed,
      error: null,
    };
  } catch (err) {
    return {
      status: 'invalid',
      parsed: null,
      error: extractTomlErrorDetail(input, err),
    };
  }
}

function serializeParsedToJson(parsed: Record<string, unknown>): string {
  return JSON.stringify(
    parsed,
    (_key, value) => {
      if (value instanceof TomlDate || value instanceof Date) {
        return value.toISOString();
      }
      if (typeof value === 'bigint') {
        return value.toString();
      }
      return value;
    },
    2
  );
}

export function TomlValidator() {
  const [input, setInput] = useState<string>(SAMPLES.cargo.toml);
  const [activeFilename, setActiveFilename] = useState<string>(SAMPLES.cargo.filename);
  const [showJsonPane, setShowJsonPane] = useState(false);
  const [copiedToml, setCopiedToml] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const validation = useMemo(() => validateTomlText(input), [input]);

  const jsonOutput = useMemo(() => {
    if (validation.status !== 'valid' || !validation.parsed) return '';
    try {
      return serializeParsedToJson(validation.parsed);
    } catch {
      return '';
    }
  }, [validation]);

  const stats = useMemo(() => {
    if (!input.trim()) return null;
    const bytes =
      typeof TextEncoder !== 'undefined'
        ? new TextEncoder().encode(input).length
        : input.length;
    const lines = input.split(/\r\n|\r|\n/).length;
    const structure =
      validation.status === 'valid' && validation.parsed
        ? countTomlStructure(validation.parsed)
        : { tables: 0, keys: 0 };
    return {
      bytesFormatted: formatBytes(bytes),
      lines,
      tables: structure.tables,
      keys: structure.keys,
    };
  }, [input, validation]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  const handleValidateClick = useCallback(() => {
    if (!input.trim()) {
      setNotice('Paste or upload a TOML file to validate.');
      return;
    }
    if (validation.status === 'valid' && stats) {
      setNotice(
        `Valid TOML 1.0 (${stats.tables} table${stats.tables === 1 ? '' : 's'}, ${stats.keys} key${stats.keys === 1 ? '' : 's'}).`
      );
    }
  }, [input, validation.status, stats]);

  const handleFormat = useCallback(() => {
    if (validation.status !== 'valid' || !validation.parsed) return;
    try {
      const hadComments = /(^|\s)#/.test(input);
      const formatted = stringify(validation.parsed);
      setInput(formatted);
      setNotice(
        hadComments
          ? 'Canonicalized TOML 1.0 (note: # comments are stripped when re-serializing from AST).'
          : 'Formatted and canonicalized TOML 1.0.'
      );
    } catch (e) {
      setNotice(
        `Unable to format TOML: ${e instanceof Error ? e.message : 'Unknown error'}`
      );
    }
  }, [validation, input]);

  const handleConvertToJson = useCallback(() => {
    setShowJsonPane(true);
    if (validation.status === 'valid') {
      setNotice('Converted TOML to formatted JSON.');
    }
  }, [validation.status]);

  const handleCopyToml = useCallback(async () => {
    if (!input) return;
    try {
      await navigator.clipboard.writeText(input);
    } catch {
      copy(input);
    }
    setCopiedToml(true);
    setTimeout(() => setCopiedToml(false), 2000);
  }, [input]);

  const handleCopyJson = useCallback(async () => {
    if (!jsonOutput) return;
    try {
      await navigator.clipboard.writeText(jsonOutput);
    } catch {
      copy(jsonOutput);
    }
    setCopiedJson(true);
    setTimeout(() => setCopiedJson(false), 2000);
  }, [jsonOutput]);

  const handleDownloadToml = useCallback(() => {
    if (!input.trim()) return;
    const blob = new Blob([input], { type: 'application/toml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeFilename.endsWith('.toml') ? activeFilename : 'config.toml';
    a.click();
    URL.revokeObjectURL(url);
  }, [input, activeFilename]);

  const handleDownloadJson = useCallback(() => {
    if (!jsonOutput) return;
    const blob = new Blob([jsonOutput], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const baseName = activeFilename.replace(/\.toml$/i, '') || 'converted';
    a.download = `${baseName}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [jsonOutput, activeFilename]);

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
      /\.(toml|txt|lock)$/i.test(file.name) ||
      file.type.includes('toml') ||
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
    setInput(SAMPLES[key].toml);
    setActiveFilename(SAMPLES[key].filename);
    setNotice(`Loaded ${SAMPLES[key].label} sample.`);
  };

  const handleClear = () => {
    setInput('');
    setNotice(null);
  };

  const lineNumWidth = validation.error
    ? String(
        validation.error.contextAfter?.lineNumber ?? validation.error.line
      ).length
    : 1;

  return (
    <div className="space-y-3">
      {/* Sample presets & file actions bar */}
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
            accept=".toml,application/toml,text/plain,.txt"
            onChange={handleFileUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="btn-inline"
          >
            Upload .toml
          </button>
          <button
            type="button"
            onClick={handleDownloadToml}
            disabled={!input.trim()}
            className="btn-inline"
          >
            Download .toml
          </button>
          <button
            type="button"
            onClick={handleCopyToml}
            disabled={!input.trim()}
            className="btn-inline"
          >
            {copiedToml ? 'Copied!' : 'Copy'}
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

      {/* Editor pane(s) */}
      <div
        className={`grid grid-cols-1 gap-4 ${showJsonPane ? 'lg:grid-cols-2' : ''}`}
      >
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
                TOML Input
              </label>
              {validation.status === 'valid' && (
                <span
                  className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                  style={{
                    background: 'var(--status-valid-bg)',
                    color: 'var(--accent-green)',
                  }}
                >
                  Valid TOML 1.0
                </span>
              )}
              {validation.status === 'invalid' && (
                <span
                  className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                  style={{
                    background: 'var(--status-error-bg)',
                    color: 'var(--accent-red)',
                  }}
                >
                  Syntax Error
                </span>
              )}
            </div>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Drop <code>.toml</code> file
            </span>
          </div>

          <div
            className={`editor-container ${
              validation.status === 'valid' ? 'valid' : ''
            } ${validation.status === 'invalid' ? 'invalid' : ''}`}
          >
            <LazyJsonEditor
              value={input}
              onChange={setInput}
              height="420px"
              language="plaintext"
              errorLine={validation.error?.line ?? null}
              onDrop={setInput}
            />
          </div>
        </div>

        {showJsonPane && (
          <div className="min-w-0">
            <div className="editor-panel-header">
              <span
                className="text-sm font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                JSON Output Preview
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleCopyJson}
                  disabled={!jsonOutput}
                  className="btn-inline"
                >
                  {copiedJson ? 'Copied!' : 'Copy JSON'}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadJson}
                  disabled={!jsonOutput}
                  className="btn-inline"
                >
                  Download .json
                </button>
                <button
                  type="button"
                  onClick={() => setShowJsonPane(false)}
                  className="btn-inline"
                  aria-label="Hide JSON preview"
                >
                  Hide
                </button>
              </div>
            </div>

            <div className="editor-container">
              <LazyJsonEditor
                value={
                  validation.status === 'valid'
                    ? jsonOutput
                    : '// Fix TOML syntax errors to preview JSON output'
                }
                readOnly
                height="420px"
                language="json"
              />
            </div>
          </div>
        )}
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
          onClick={handleValidateClick}
          className="btn btn-primary"
        >
          <CheckIcon className="w-4 h-4" />
          Validate TOML
        </button>

        <button
          type="button"
          onClick={handleFormat}
          disabled={validation.status !== 'valid'}
          className="btn btn-secondary disabled:opacity-50"
        >
          Format / Canonicalize
        </button>

        <button
          type="button"
          onClick={
            showJsonPane ? () => setShowJsonPane(false) : handleConvertToJson
          }
          className="btn btn-secondary ml-auto"
          style={
            showJsonPane
              ? {
                  borderColor: 'var(--accent-blue)',
                  color: 'var(--accent-blue)',
                }
              : undefined
          }
        >
          {showJsonPane ? 'Hide JSON Preview' : 'Convert to JSON'}
        </button>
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

      {/* Valid status banner with TOML structure stats */}
      {validation.status === 'valid' && (
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5 rounded-lg text-sm animate-fade-in"
          style={{
            background: 'rgba(16, 185, 129, 0.1)',
            border: '1px solid rgba(16, 185, 129, 0.25)',
          }}
        >
          <CheckCircleIcon className="w-4 h-4 text-accent-green shrink-0" />
          <span className="font-medium text-accent-green">Valid TOML 1.0</span>
          {stats && (
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {stats.tables} table{stats.tables === 1 ? '' : 's'} / section
              {stats.tables === 1 ? '' : 's'} • {stats.keys} key
              {stats.keys === 1 ? '' : 's'} • {stats.lines.toLocaleString()} line
              {stats.lines === 1 ? '' : 's'} • {stats.bytesFormatted}
            </span>
          )}
        </div>
      )}

      {/* Syntax Error Diagnostic Card */}
      {validation.status === 'invalid' && validation.error && (
        <div
          className="space-y-2.5 px-3.5 py-3 rounded-lg animate-fade-in"
          style={{
            background: 'rgba(239, 68, 68, 0.1)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
          }}
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <XCircleIcon className="w-4 h-4 text-accent-red shrink-0" />
            <span className="font-semibold text-accent-red">Invalid TOML</span>
            <span
              className="font-mono text-xs px-1.5 py-0.5 rounded"
              style={{
                background: 'var(--bg-tertiary)',
                color: 'var(--accent-red)',
              }}
            >
              line {validation.error.line}, col {validation.error.column}
            </span>
          </div>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            {validation.error.reason}
          </p>
          <div
            className="rounded font-mono text-xs overflow-x-auto"
            style={{
              background: 'var(--bg-secondary)',
              border: '1px solid var(--border-primary)',
            }}
          >
            <div className="py-2 min-w-max">
              {validation.error.contextBefore && (
                <div
                  className="px-3 py-0.5 whitespace-pre"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {String(validation.error.contextBefore.lineNumber).padStart(
                    lineNumWidth,
                    ' '
                  )}
                  {' | '}
                  {validation.error.contextBefore.text}
                </div>
              )}
              <div
                className="px-3 py-0.5 whitespace-pre font-medium"
                style={{
                  background: 'rgba(239, 68, 68, 0.14)',
                  color: 'var(--text-primary)',
                }}
              >
                {String(validation.error.line).padStart(lineNumWidth, ' ')}
                {' | '}
                {validation.error.offendingLine}
              </div>
              <div
                className="px-3 py-0.5 whitespace-pre font-bold"
                style={{ color: 'var(--accent-red)' }}
              >
                {' '.repeat(lineNumWidth)}
                {' | '}
                {validation.error.caretLine}
              </div>
              {validation.error.contextAfter && (
                <div
                  className="px-3 py-0.5 whitespace-pre"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {String(validation.error.contextAfter.lineNumber).padStart(
                    lineNumWidth,
                    ' '
                  )}
                  {' | '}
                  {validation.error.contextAfter.text}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function CheckIcon({ className }: { className?: string }) {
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
      <polyline points="20 6 9 17 4 12" />
    </svg>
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
