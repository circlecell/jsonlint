import { useState, useMemo, useCallback, useRef, type ChangeEvent, type DragEvent } from 'react';
import { LazyJsonEditor } from '@/components/react/LazyJsonEditor';

type ParseMode = 'lines' | 'table' | 'key-value' | 'paragraphs' | 'regex';
type TableDelimiterPreset = 'tab' | 'pipe' | 'semicolon' | 'comma' | 'whitespace' | 'custom';
type KvSeparatorMode = 'auto' | 'colon' | 'equals';

interface TxtPreset {
  id: string;
  label: string;
  mode: ParseMode;
  tableDelimiter?: TableDelimiterPreset;
  hasHeader?: boolean;
  kvSeparator?: KvSeparatorMode;
  paragraphTitle?: boolean;
  regexPattern?: string;
  content: string;
}

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function autoDetectValue(raw: string, enabled: boolean): unknown {
  if (!enabled) return raw;
  const v = raw.trim();
  if (v === '') return raw;
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (v === 'null') return null;
  if (/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/.test(v)) {
    const num = Number(v);
    if (Number.isFinite(num)) return num;
  }
  return raw;
}

function splitDelimitedLine(line: string, delimiter: string, trimCells: boolean): string[] {
  if (delimiter === '__WHITESPACE__') {
    const trimmed = line.trim();
    return trimmed ? trimmed.split(/\s+/) : [];
  }

  if (delimiter.length > 1) {
    return line.split(delimiter).map((cell) => (trimCells ? cell.trim() : cell));
  }

  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    const next = line[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        current += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      cells.push(trimCells ? current.trim() : current);
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(trimCells ? current.trim() : current);
  return cells;
}

function resolveDelimiter(preset: TableDelimiterPreset, custom: string): string {
  switch (preset) {
    case 'tab':
      return '\t';
    case 'pipe':
      return '|';
    case 'semicolon':
      return ';';
    case 'comma':
      return ',';
    case 'whitespace':
      return '__WHITESPACE__';
    case 'custom':
      return custom || ',';
  }
}

const REGEX_HELPERS = [
  {
    label: 'App Log Line',
    pattern: '^(?<timestamp>\\S+)\\s+\\[(?<level>\\w+)\\]\\s+(?<service>[^:]+):\\s+(?<message>.+)$',
  },
  {
    label: 'IP + Status',
    pattern: '^(?<ip>\\d+\\.\\d+\\.\\d+\\.\\d+)\\s+"(?<method>\\w+)\\s+(?<path>\\S+)"\\s+(?<status>\\d{3})\\s+(?<ms>\\d+)ms$',
  },
  {
    label: 'Name <Email>',
    pattern: '^(?<name>[^<]+?)\\s*<(?<email>[^>]+)>$',
  },
];

const PRESETS: TxtPreset[] = [
  {
    id: 'tsv-table',
    label: 'Tab-Delimited Table',
    mode: 'table',
    tableDelimiter: 'tab',
    hasHeader: true,
    content: `sku\tproduct\tcategory\tprice\tinStock
KB-01\tMechanical Keyboard\tHardware\t129.99\ttrue
MS-02\tErgonomic Mouse\tHardware\t79.50\ttrue
MN-03\t27-inch 4K Display\tMonitors\t449.00\tfalse
HB-04\tUSB-C Dock\tAccessories\t89.00\ttrue`,
  },
  {
    id: 'server-logs',
    label: 'Server Logs (Regex)',
    mode: 'regex',
    regexPattern:
      '^(?<timestamp>\\S+)\\s+\\[(?<level>\\w+)\\]\\s+(?<service>[^:]+):\\s+(?<message>.+)$',
    content: `2026-04-14T09:12:01Z [INFO] api-gateway: Server listening on port 8080
2026-04-14T09:12:04Z [WARN] auth-svc: Token near expiry for usr_4012
2026-04-14T09:12:09Z [ERROR] billing-worker: Upstream Stripe timeout after 5000ms
2026-04-14T09:12:15Z [INFO] billing-worker: Retry succeeded on attempt 2`,
  },
  {
    id: 'key-value',
    label: 'Key-Value Pairs',
    mode: 'key-value',
    kvSeparator: 'auto',
    content: `# Service runtime metadata
service: payments-api
version: 2.8.4
port = 8443
tls_enabled: true
max_connections = 250
fallback_region: null
tag: production
tag: pci-dss`,
  },
  {
    id: 'paragraphs',
    label: 'Paragraph Blocks',
    mode: 'paragraphs',
    paragraphTitle: true,
    content: `Release v3.4.0 — Streaming JSON Parser
Added zero-copy incremental token scanning for files above 10 MB.
Reduced peak browser memory footprint by 42%.

Release v3.3.0 — RFC 6902 Patch Builder
Introduced side-by-side diff generation with atomic execution tracing.
Supports full RFC 6901 pointer escaping for slashes and tildes.

Release v3.2.0 — Dark Mode Syntax Tokens
Updated high-contrast color palettes for Monaco and inline code blocks.`,
  },
  {
    id: 'plain-lines',
    label: 'Lines to Array',
    mode: 'lines',
    content: `us-east-1
us-west-2
eu-west-1
eu-central-1
ap-northeast-1`,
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

export function TxtToJsonConverter() {
  const [mode, setMode] = useState<ParseMode>('table');
  const [input, setInput] = useState<string>(PRESETS[0].content);

  // Common options
  const [trimWhitespace, setTrimWhitespace] = useState<boolean>(true);
  const [skipEmptyLines, setSkipEmptyLines] = useState<boolean>(true);
  const [autoTypes, setAutoTypes] = useState<boolean>(true);
  const [minified, setMinified] = useState<boolean>(false);

  // Mode-specific options
  const [tableDelimiter, setTableDelimiter] = useState<TableDelimiterPreset>('tab');
  const [customDelimiter, setCustomDelimiter] = useState<string>('|');
  const [hasHeaderRow, setHasHeaderRow] = useState<boolean>(true);
  const [kvSeparator, setKvSeparator] = useState<KvSeparatorMode>('auto');
  const [skipComments, setSkipComments] = useState<boolean>(true);
  const [paragraphTitle, setParagraphTitle] = useState<boolean>(true);
  const [regexPattern, setRegexPattern] = useState<string>(REGEX_HELPERS[0].pattern);
  const [regexCaseInsensitive, setRegexCaseInsensitive] = useState<boolean>(false);

  const [copied, setCopied] = useState<boolean>(false);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const conversion = useMemo(() => {
    const normalized = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    if (!normalized.trim()) {
      return {
        status: 'empty' as const,
        output: '',
        statsText: '',
        error: null as string | null,
      };
    }

    const rawLines = normalized.split('\n');
    const prepareLines = () =>
      rawLines
        .map((line) => (trimWhitespace ? line.trim() : line))
        .filter((line) => (skipEmptyLines ? line.trim().length > 0 : true));

    let resultData: unknown;
    let statsText = '';

    if (mode === 'lines') {
      const lines = prepareLines();
      resultData = lines.map((line) => autoDetectValue(line, autoTypes));
      statsText = `${lines.length} ${lines.length === 1 ? 'line' : 'lines'}`;
    } else if (mode === 'table') {
      const lines = rawLines.filter((line) => (skipEmptyLines ? line.trim().length > 0 : true));
      if (lines.length === 0) {
        resultData = [];
        statsText = '0 rows';
      } else {
        const delim = resolveDelimiter(tableDelimiter, customDelimiter);
        const rows = lines.map((line) => splitDelimitedLine(line, delim, trimWhitespace));
        if (hasHeaderRow && rows.length >= 1) {
          const headers = rows[0].map((h, idx) => h.trim() || `column_${idx + 1}`);
          const dataRows = rows.slice(1).map((cells) => {
            const obj: Record<string, unknown> = {};
            headers.forEach((header, idx) => {
              if (UNSAFE_KEYS.has(header)) return;
              const rawCell = cells[idx] ?? '';
              obj[header] = autoDetectValue(rawCell, autoTypes);
            });
            return obj;
          });
          resultData = dataRows;
          statsText = `${dataRows.length} rows × ${headers.length} columns`;
        } else {
          const matrix = rows.map((cells) =>
            cells.map((cell) => autoDetectValue(cell, autoTypes))
          );
          resultData = matrix;
          statsText = `${matrix.length} rows (array of arrays)`;
        }
      }
    } else if (mode === 'key-value') {
      const lines = prepareLines();
      const obj: Record<string, unknown> = {};
      let parsedPairs = 0;
      let skipped = 0;

      for (const line of lines) {
        const trimmedLine = line.trim();
        if (!trimmedLine) continue;
        if (skipComments && (trimmedLine.startsWith('#') || trimmedLine.startsWith(';'))) {
          skipped += 1;
          continue;
        }

        let sepIdx = -1;
        if (kvSeparator === 'colon') {
          sepIdx = line.indexOf(':');
        } else if (kvSeparator === 'equals') {
          sepIdx = line.indexOf('=');
        } else {
          const colonIdx = line.indexOf(':');
          const eqIdx = line.indexOf('=');
          if (colonIdx !== -1 && eqIdx !== -1) sepIdx = Math.min(colonIdx, eqIdx);
          else sepIdx = colonIdx !== -1 ? colonIdx : eqIdx;
        }

        if (sepIdx === -1) {
          skipped += 1;
          continue;
        }

        const key = line.slice(0, sepIdx).trim();
        if (!key || UNSAFE_KEYS.has(key)) {
          skipped += 1;
          continue;
        }
        const rawVal = line.slice(sepIdx + 1);
        const valStr = trimWhitespace ? rawVal.trim() : rawVal;
        const typedVal = autoDetectValue(valStr, autoTypes);

        if (!Object.prototype.hasOwnProperty.call(obj, key)) {
          obj[key] = typedVal;
        } else if (Array.isArray(obj[key])) {
          (obj[key] as unknown[]).push(typedVal);
        } else {
          obj[key] = [obj[key], typedVal];
        }
        parsedPairs += 1;
      }

      resultData = obj;
      statsText = `${parsedPairs} pairs (${Object.keys(obj).length} keys${
        skipped > 0 ? `, ${skipped} skipped` : ''
      })`;
    } else if (mode === 'paragraphs') {
      const blocks = normalized
        .split(/\n[ \t]*\n+/)
        .map((block) => {
          const lines = block.split('\n').map((l) => (trimWhitespace ? l.trim() : l));
          const filtered = skipEmptyLines ? lines.filter((l) => l.trim().length > 0) : lines;
          return filtered;
        })
        .filter((lines) => lines.length > 0);

      if (paragraphTitle) {
        resultData = blocks.map((lines, idx) => ({
          index: idx + 1,
          title: lines[0],
          body: lines.slice(1).join('\n'),
        }));
      } else {
        resultData = blocks.map((lines) => lines.join('\n'));
      }
      statsText = `${blocks.length} ${blocks.length === 1 ? 'paragraph block' : 'paragraph blocks'}`;
    } else {
      // Regex Capture Groups
      if (!regexPattern.trim()) {
        return {
          status: 'error' as const,
          output: '',
          statsText: '',
          error: 'Enter a regular expression with capture groups (e.g. (?<key>\\w+)=(?<val>.*)).',
        };
      }

      let regex: RegExp;
      try {
        regex = new RegExp(regexPattern, regexCaseInsensitive ? 'i' : '');
      } catch (err) {
        return {
          status: 'error' as const,
          output: '',
          statsText: '',
          error: `Invalid regex: ${err instanceof Error ? err.message : 'Syntax error'}`,
        };
      }

      const lines = prepareLines();
      const matched: Record<string, unknown>[] = [];
      let unmatchedCount = 0;

      for (const line of lines) {
        const m = regex.exec(line);
        if (!m) {
          unmatchedCount += 1;
          continue;
        }
        if (m.groups && Object.keys(m.groups).length > 0) {
          const record: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(m.groups)) {
            if (UNSAFE_KEYS.has(k)) continue;
            const str = v ?? '';
            record[k] = autoDetectValue(trimWhitespace ? str.trim() : str, autoTypes);
          }
          matched.push(record);
        } else if (m.length > 1) {
          const record: Record<string, unknown> = {};
          for (let g = 1; g < m.length; g += 1) {
            const str = m[g] ?? '';
            record[`group${g}`] = autoDetectValue(trimWhitespace ? str.trim() : str, autoTypes);
          }
          matched.push(record);
        } else {
          matched.push({ match: autoDetectValue(m[0], autoTypes) });
        }
      }

      resultData = matched;
      statsText = `${matched.length} matched / ${lines.length} lines${
        unmatchedCount > 0 ? ` (${unmatchedCount} unmatched)` : ''
      }`;
    }

    const output = minified ? JSON.stringify(resultData) : JSON.stringify(resultData, null, 2);
    return {
      status: 'ok' as const,
      output,
      statsText,
      error: null as string | null,
    };
  }, [
    input,
    mode,
    trimWhitespace,
    skipEmptyLines,
    autoTypes,
    minified,
    tableDelimiter,
    customDelimiter,
    hasHeaderRow,
    kvSeparator,
    skipComments,
    paragraphTitle,
    regexPattern,
    regexCaseInsensitive,
  ]);

  const handleLoadPreset = (preset: TxtPreset) => {
    setMode(preset.mode);
    setInput(preset.content);
    if (preset.tableDelimiter) setTableDelimiter(preset.tableDelimiter);
    if (preset.hasHeader !== undefined) setHasHeaderRow(preset.hasHeader);
    if (preset.kvSeparator) setKvSeparator(preset.kvSeparator);
    if (preset.paragraphTitle !== undefined) setParagraphTitle(preset.paragraphTitle);
    if (preset.regexPattern) setRegexPattern(preset.regexPattern);
  };

  const loadFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const content = typeof ev.target?.result === 'string' ? ev.target.result : '';
      setInput(content);
      if (file.name.toLowerCase().endsWith('.tsv')) {
        setMode('table');
        setTableDelimiter('tab');
      }
    };
    reader.readAsText(file);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) loadFile(file);
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) loadFile(file);
  };

  const handleCopy = useCallback(async () => {
    if (!conversion.output) return;
    const ok = await copyTextFallback(conversion.output);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  }, [conversion.output]);

  const handleDownload = useCallback(() => {
    if (!conversion.output) return;
    const blob = new Blob([conversion.output], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'converted.json';
    a.click();
    URL.revokeObjectURL(url);
  }, [conversion.output]);

  return (
    <div className="space-y-3">
      {/* Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex flex-wrap rounded-lg p-0.5 border"
          style={{
            background: 'var(--bg-tertiary)',
            borderColor: 'var(--border-primary)',
          }}
          role="tablist"
          aria-label="Plain text parsing mode"
        >
          {(
            [
              { id: 'lines', label: 'Lines → Array' },
              { id: 'table', label: 'Delimited Table' },
              { id: 'key-value', label: 'Key-Value Pairs' },
              { id: 'paragraphs', label: 'Paragraph Blocks' },
              { id: 'regex', label: 'Regex Groups' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={mode === tab.id}
              onClick={() => setMode(tab.id)}
              className="px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer"
              style={{
                background: mode === tab.id ? 'var(--accent-primary)' : 'transparent',
                color: mode === tab.id ? '#ffffff' : 'var(--text-secondary)',
              }}
            >
              {tab.label}
            </button>
          ))}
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

      {/* Mode-Specific + Common Options Bar */}
      <div
        className="p-3 rounded-lg border text-xs space-y-2.5"
        style={{
          background: 'var(--bg-secondary)',
          borderColor: 'var(--border-primary)',
        }}
      >
        {/* Mode-specific controls */}
        {mode === 'table' && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pb-2 border-b" style={{ borderColor: 'var(--border-primary)' }}>
            <label className="flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
              <span className="font-medium">Delimiter:</span>
              <select
                value={tableDelimiter}
                onChange={(e) => setTableDelimiter(e.target.value as TableDelimiterPreset)}
                className="px-2 py-1 rounded text-xs cursor-pointer"
                style={{
                  background: 'var(--bg-tertiary)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border-primary)',
                }}
              >
                <option value="tab">Tab (\t / TSV)</option>
                <option value="pipe">Pipe (|)</option>
                <option value="semicolon">Semicolon (;)</option>
                <option value="comma">Comma (,)</option>
                <option value="whitespace">Whitespace (spaces/tabs)</option>
                <option value="custom">Custom...</option>
              </select>
            </label>
            {tableDelimiter === 'custom' && (
              <input
                type="text"
                value={customDelimiter}
                onChange={(e) => setCustomDelimiter(e.target.value)}
                aria-label="Custom delimiter"
                placeholder="e.g. ::"
                className="input-base !py-1 !px-2 !text-xs font-mono w-20"
              />
            )}
            <label
              className="inline-flex items-center gap-1.5 cursor-pointer select-none"
              style={{ color: 'var(--text-secondary)' }}
            >
              <input
                type="checkbox"
                checked={hasHeaderRow}
                onChange={(e) => setHasHeaderRow(e.target.checked)}
                className="rounded cursor-pointer"
              />
              <span>First row is header (output objects)</span>
            </label>
          </div>
        )}

        {mode === 'key-value' && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pb-2 border-b" style={{ borderColor: 'var(--border-primary)' }}>
            <label className="flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
              <span className="font-medium">Key-Value Separator:</span>
              <select
                value={kvSeparator}
                onChange={(e) => setKvSeparator(e.target.value as KvSeparatorMode)}
                className="px-2 py-1 rounded text-xs cursor-pointer"
                style={{
                  background: 'var(--bg-tertiary)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border-primary)',
                }}
              >
                <option value="auto">Auto (: or =)</option>
                <option value="colon">Colon (key: value)</option>
                <option value="equals">Equals (key=value)</option>
              </select>
            </label>
            <label
              className="inline-flex items-center gap-1.5 cursor-pointer select-none"
              style={{ color: 'var(--text-secondary)' }}
            >
              <input
                type="checkbox"
                checked={skipComments}
                onChange={(e) => setSkipComments(e.target.checked)}
                className="rounded cursor-pointer"
              />
              <span>Skip <code>#</code> and <code>;</code> comment lines</span>
            </label>
          </div>
        )}

        {mode === 'paragraphs' && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pb-2 border-b" style={{ borderColor: 'var(--border-primary)' }}>
            <label
              className="inline-flex items-center gap-1.5 cursor-pointer select-none"
              style={{ color: 'var(--text-secondary)' }}
            >
              <input
                type="checkbox"
                checked={paragraphTitle}
                onChange={(e) => setParagraphTitle(e.target.checked)}
                className="rounded cursor-pointer"
              />
              <span>Extract first line of each block as <code>title</code> + remaining lines as <code>body</code></span>
            </label>
          </div>
        )}

        {mode === 'regex' && (
          <div className="space-y-2 pb-2 border-b" style={{ borderColor: 'var(--border-primary)' }}>
            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor="txt-regex-input"
                className="font-medium shrink-0"
                style={{ color: 'var(--text-secondary)' }}
              >
                Regex Pattern:
              </label>
              <input
                id="txt-regex-input"
                type="text"
                value={regexPattern}
                onChange={(e) => setRegexPattern(e.target.value)}
                spellCheck={false}
                placeholder="^(?<key>[^=]+)=(?<value>.*)$"
                className="input-base flex-1 font-mono !py-1 !text-xs min-w-[220px]"
              />
              <label
                className="inline-flex items-center gap-1.5 cursor-pointer select-none"
                style={{ color: 'var(--text-secondary)' }}
              >
                <input
                  type="checkbox"
                  checked={regexCaseInsensitive}
                  onChange={(e) => setRegexCaseInsensitive(e.target.checked)}
                  className="rounded cursor-pointer"
                />
                <span>Case-insensitive (<code>/i</code>)</span>
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span style={{ color: 'var(--text-muted)' }}>Quick patterns:</span>
              {REGEX_HELPERS.map((h) => (
                <button
                  key={h.label}
                  type="button"
                  onClick={() => setRegexPattern(h.pattern)}
                  className="px-2 py-0.5 rounded text-[11px] cursor-pointer hover:bg-[var(--bg-tertiary)]"
                  style={{
                    background: 'var(--bg-tertiary)',
                    color: 'var(--text-secondary)',
                    border: '1px solid var(--border-primary)',
                  }}
                >
                  {h.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Common Options Row */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <label
            className="inline-flex items-center gap-1.5 cursor-pointer select-none"
            style={{ color: 'var(--text-secondary)' }}
          >
            <input
              type="checkbox"
              checked={trimWhitespace}
              onChange={(e) => setTrimWhitespace(e.target.checked)}
              className="rounded cursor-pointer"
            />
            <span>Trim whitespace</span>
          </label>

          <label
            className="inline-flex items-center gap-1.5 cursor-pointer select-none"
            style={{ color: 'var(--text-secondary)' }}
          >
            <input
              type="checkbox"
              checked={skipEmptyLines}
              onChange={(e) => setSkipEmptyLines(e.target.checked)}
              className="rounded cursor-pointer"
            />
            <span>Skip empty lines</span>
          </label>

          <label
            className="inline-flex items-center gap-1.5 cursor-pointer select-none"
            style={{ color: 'var(--text-secondary)' }}
          >
            <input
              type="checkbox"
              checked={autoTypes}
              onChange={(e) => setAutoTypes(e.target.checked)}
              className="rounded cursor-pointer"
            />
            <span>Auto-detect numbers, booleans &amp; null</span>
          </label>

          <label
            className="inline-flex items-center gap-1.5 cursor-pointer select-none ml-auto"
            style={{ color: 'var(--text-secondary)' }}
          >
            <input
              type="checkbox"
              checked={minified}
              onChange={(e) => setMinified(e.target.checked)}
              className="rounded cursor-pointer"
            />
            <span>Minified JSON</span>
          </label>
        </div>
      </div>

      {/* Error Banner */}
      {conversion.error && (
        <div
          className="px-3.5 py-2.5 rounded-lg text-sm font-mono animate-fade-in"
          style={{
            background: 'rgba(239, 68, 68, 0.1)',
            color: 'var(--accent-red)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
          }}
        >
          {conversion.error}
        </div>
      )}

      {/* Dual Editors */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="min-w-0">
          <div className="editor-panel-header">
            <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
              Plain Text Input (.txt, .log, .tsv)
            </label>
            <div className="flex items-center gap-1.5">
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.log,.tsv,.csv,.ini,.conf,text/plain"
                onChange={handleFileChange}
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
            className="editor-container transition-colors"
            style={
              isDragging
                ? { borderColor: 'var(--accent-primary)', boxShadow: '0 0 0 1px var(--accent-primary)' }
                : undefined
            }
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
          >
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              spellCheck={false}
              placeholder="Paste or drop a .txt, .log, or .tsv file here..."
              aria-label="Plain text input"
              className="font-mono text-[13px] leading-relaxed p-4 w-full h-[380px] resize-none focus:outline-none"
              style={{
                background: 'var(--bg-secondary)',
                color: 'var(--text-primary)',
              }}
            />
          </div>
        </div>

        <div className="min-w-0">
          <div className="editor-panel-header">
            <div className="flex items-center gap-2">
              <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
                JSON Output
              </label>
              {conversion.status === 'ok' && conversion.statsText && (
                <span
                  className="text-[11px] font-mono px-2 py-0.5 rounded-full"
                  style={{
                    background: 'var(--status-valid-bg)',
                    color: 'var(--accent-green)',
                  }}
                >
                  {conversion.statsText}
                </span>
              )}
            </div>
          </div>
          <div
            className={`editor-container ${
              conversion.status === 'ok'
                ? 'valid'
                : conversion.status === 'error'
                  ? 'invalid'
                  : ''
            }`}
          >
            <LazyJsonEditor
              value={conversion.output}
              readOnly
              height="380px"
              language="json"
            />
          </div>
        </div>
      </div>

      {/* Action Toolbar */}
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
          disabled={!conversion.output}
          className="btn btn-primary !py-1.5 !px-3.5 !text-xs disabled:opacity-50"
        >
          {copied ? 'Copied!' : 'Copy JSON'}
        </button>

        <button
          type="button"
          onClick={handleDownload}
          disabled={!conversion.output}
          className="btn btn-secondary !py-1.5 !px-3 !text-xs disabled:opacity-50"
        >
          Download .json
        </button>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="btn btn-secondary !py-1.5 !px-3 !text-xs"
        >
          Upload .txt / .log / .tsv
        </button>

        <button
          type="button"
          onClick={() => setInput('')}
          className="btn btn-secondary !py-1.5 !px-3 !text-xs ml-auto"
        >
          Clear
        </button>
      </div>
    </div>
  );
}
