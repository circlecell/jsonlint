import {
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { parse, TomlError, TomlDate } from 'smol-toml';
import copy from 'copy-to-clipboard';
import { LazyJsonEditor } from '@/components/react/LazyJsonEditor';

type IndentOption = '2' | '4' | '0';

interface TomlErrorDetail {
  reason: string;
  line: number;
  column: number;
  offendingLine: string;
  caretLine: string;
}

interface ConversionResult {
  status: 'idle' | 'valid' | 'invalid';
  json: string;
  error: TomlErrorDetail | null;
  dateCount: number;
  specialFloatCount: number;
}

const SAMPLES: Record<string, { label: string; filename: string; toml: string }> = {
  cargo: {
    label: 'Cargo.toml',
    filename: 'Cargo.toml',
    toml: `[package]
name = "edge-router"
version = "1.3.0"
edition = "2021"
license = "Apache-2.0"
authors = ["Rust Core <dev@example.com>"]

[dependencies]
axum = "0.7.7"
serde = { version = "1.0.210", features = ["derive"] }
tokio = { version = "1.40", features = ["rt-multi-thread", "macros"] }
tracing = "0.1.40"

[[bin]]
name = "edge-router"
path = "src/main.rs"

[profile.release]
opt-level = 3
lto = true`,
  },
  pyproject: {
    label: 'pyproject.toml',
    filename: 'pyproject.toml',
    toml: `[build-system]
requires = ["setuptools>=70.0", "wheel"]
build-backend = "setuptools.build_meta"

[project]
name = "data-pipeline"
version = "0.9.4"
description = "Typed ETL helpers for Python 3.11+"
requires-python = ">=3.11"
dependencies = [
  "pydantic>=2.9",
  "polars>=1.7",
  "orjson>=3.10"
]

[project.urls]
Homepage = "https://example.com/data-pipeline"
Repository = "https://github.com/example/data-pipeline"

[tool.ruff]
line-length = 100
select = ["E", "F", "I", "UP"]

[tool.mypy]
python_version = "3.11"
strict = true`,
  },
  hugo: {
    label: 'Hugo config',
    filename: 'hugo.toml',
    toml: `baseURL = "https://docs.example.com/"
languageCode = "en-us"
title = "Developer Documentation"
paginate = 20
enableRobotsTXT = true
publishDate = 2026-03-15T09:30:00Z
lastReviewed = 2026-03-15

[params]
description = "Technical guides, API specs, and release notes"
defaultTheme = "dark"
showReadingTime = true
showCodeCopyButtons = true

[markup.highlight]
style = "github-dark"
lineNos = true

[[menu.main]]
identifier = "guides"
name = "Guides"
url = "/guides/"
weight = 10

[[menu.main]]
identifier = "api"
name = "API Reference"
url = "/api/"
weight = 20

[[menu.main]]
identifier = "changelog"
name = "Changelog"
url = "/changelog/"
weight = 30`,
  },
};

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(2)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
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
  const offendingLine = (lines[safeLine - 1] ?? '').slice(0, 220);
  const caretOffset = Math.min(Math.max(column - 1, 0), offendingLine.length);
  const caretLine = `${' '.repeat(caretOffset)}^`;

  return {
    reason,
    line: safeLine,
    column,
    offendingLine,
    caretLine,
  };
}

function inspectAndNormalizeForJson(
  value: unknown,
  counters: { dates: number; specialFloats: number }
): unknown {
  if (value instanceof TomlDate || value instanceof Date) {
    counters.dates += 1;
    return value.toISOString();
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    counters.specialFloats += 1;
    return null;
  }
  if (Array.isArray(value)) {
    return value.map((item) => inspectAndNormalizeForJson(item, counters));
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = inspectAndNormalizeForJson(v, counters);
    }
    return out;
  }
  return value;
}

function convertTomlToJson(input: string, indentOption: IndentOption): ConversionResult {
  if (!input.trim()) {
    return {
      status: 'idle',
      json: '',
      error: null,
      dateCount: 0,
      specialFloatCount: 0,
    };
  }

  try {
    const parsed = parse(input);
    const counters = { dates: 0, specialFloats: 0 };
    const normalized = inspectAndNormalizeForJson(parsed, counters);
    const space = indentOption === '0' ? undefined : Number(indentOption);
    const json = JSON.stringify(normalized, null, space);
    return {
      status: 'valid',
      json,
      error: null,
      dateCount: counters.dates,
      specialFloatCount: counters.specialFloats,
    };
  } catch (err) {
    return {
      status: 'invalid',
      json: '',
      error: extractTomlErrorDetail(input, err),
      dateCount: 0,
      specialFloatCount: 0,
    };
  }
}

export function TomlToJsonConverter() {
  const [input, setInput] = useState<string>(SAMPLES.cargo.toml);
  const [activeFilename, setActiveFilename] = useState<string>(SAMPLES.cargo.filename);
  const [indentOption, setIndentOption] = useState<IndentOption>('2');
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const result = useMemo(
    () => convertTomlToJson(input, indentOption),
    [input, indentOption]
  );

  const outputStats = useMemo(() => {
    if (!result.json) return null;
    const bytes =
      typeof TextEncoder !== 'undefined'
        ? new TextEncoder().encode(result.json).length
        : result.json.length;
    const lines = result.json.split('\n').length;
    return {
      bytesFormatted: formatBytes(bytes),
      lines,
    };
  }, [result.json]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  const handleConvertClick = useCallback(() => {
    if (!input.trim()) {
      setNotice('Paste or upload a TOML file to convert to JSON.');
      return;
    }
    if (result.status === 'valid') {
      const modeLabel =
        indentOption === '0' ? 'minified JSON' : `${indentOption}-space indented JSON`;
      setNotice(`Converted TOML 1.0 to ${modeLabel}.`);
    }
  }, [input, result.status, indentOption]);

  const handleCopy = useCallback(async () => {
    if (!result.json) return;
    try {
      await navigator.clipboard.writeText(result.json);
    } catch {
      copy(result.json);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [result.json]);

  const handleDownload = useCallback(() => {
    if (!result.json) return;
    const blob = new Blob([result.json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const baseName = activeFilename.replace(/\.toml$/i, '') || 'converted';
    a.download = `${baseName}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [result.json, activeFilename]);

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
                TOML Input
              </label>
              {result.status === 'valid' && (
                <span
                  className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                  style={{
                    background: 'var(--status-valid-bg)',
                    color: 'var(--accent-green)',
                  }}
                >
                  Valid TOML
                </span>
              )}
              {result.status === 'invalid' && (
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
              Drop <code>.toml</code>
            </span>
          </div>

          <div
            className={`editor-container ${
              result.status === 'valid' ? 'valid' : ''
            } ${result.status === 'invalid' ? 'invalid' : ''}`}
          >
            <LazyJsonEditor
              value={input}
              onChange={setInput}
              height="420px"
              language="plaintext"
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
                JSON Output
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
                disabled={!result.json}
                className="btn-inline"
              >
                {copied ? 'Copied!' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                disabled={!result.json}
                className="btn-inline"
              >
                Download .json
              </button>
            </div>
          </div>

          <div className="editor-container">
            <LazyJsonEditor
              value={
                result.status === 'invalid'
                  ? '// Fix the TOML syntax error on the left to generate JSON output'
                  : result.json
              }
              readOnly
              height="420px"
              language="json"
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
          Convert to JSON
        </button>

        <div className="flex items-center gap-2">
          <label
            htmlFor="toml-to-json-indent"
            className="text-xs font-medium"
            style={{ color: 'var(--text-muted)' }}
          >
            Format:
          </label>
          <select
            id="toml-to-json-indent"
            value={indentOption}
            onChange={(e) => setIndentOption(e.target.value as IndentOption)}
            className="px-2.5 py-2 text-sm rounded-lg border cursor-pointer"
            style={{
              background: 'var(--bg-tertiary)',
              borderColor: 'var(--border-primary)',
              color: 'var(--text-primary)',
            }}
            aria-label="JSON output indentation"
          >
            <option value="2">2 spaces</option>
            <option value="4">4 spaces</option>
            <option value="0">Minified</option>
          </select>
        </div>

        <div className="flex items-center gap-2 ml-auto">
          <button
            type="button"
            onClick={handleCopy}
            disabled={!result.json}
            className="btn btn-secondary disabled:opacity-50"
          >
            {copied ? 'Copied JSON!' : 'Copy JSON'}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            disabled={!result.json}
            className="btn btn-secondary disabled:opacity-50"
          >
            Download .json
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

      {/* Valid status & conversion notes */}
      {result.status === 'valid' && (
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5 rounded-lg text-sm animate-fade-in"
          style={{
            background: 'rgba(16, 185, 129, 0.1)',
            border: '1px solid rgba(16, 185, 129, 0.25)',
          }}
        >
          <CheckCircleIcon className="w-4 h-4 text-accent-green shrink-0" />
          <span className="font-medium text-accent-green">
            Converted TOML 1.0 to valid JSON
          </span>
          {result.dateCount > 0 && (
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {result.dateCount} TOML date/time value
              {result.dateCount === 1 ? '' : 's'} serialized as ISO 8601 string
              {result.dateCount === 1 ? '' : 's'}
            </span>
          )}
          {result.specialFloatCount > 0 && (
            <span className="text-xs" style={{ color: 'var(--accent-amber)' }}>
              {result.specialFloatCount} inf/nan float
              {result.specialFloatCount === 1 ? '' : 's'} mapped to JSON null
            </span>
          )}
        </div>
      )}

      {/* TOML syntax error diagnostic */}
      {result.status === 'invalid' && result.error && (
        <div
          className="space-y-2.5 px-3.5 py-3 rounded-lg animate-fade-in"
          style={{
            background: 'rgba(239, 68, 68, 0.1)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
          }}
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <XCircleIcon className="w-4 h-4 text-accent-red shrink-0" />
            <span className="font-semibold text-accent-red">Invalid TOML Input</span>
            <span
              className="font-mono text-xs px-1.5 py-0.5 rounded"
              style={{
                background: 'var(--bg-tertiary)',
                color: 'var(--accent-red)',
              }}
            >
              line {result.error.line}, col {result.error.column}
            </span>
          </div>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            {result.error.reason}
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
