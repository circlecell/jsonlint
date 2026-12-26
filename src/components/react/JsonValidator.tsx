import { useState, useEffect, useCallback, useMemo } from 'react';
import { LazyJsonEditor as JsonEditor } from './LazyJsonEditor';
import { useValidation } from './ValidationContext';
import { useTheme } from './ThemeProvider';
import {
  parseJSON,
  minifyJSON,
  getJSONStats,
  detectFormat,
  sortJSONKeys,
  tryFixJSON,
} from '@/lib/json-utils';
import { lint, type LintDiagnostic } from '@/lib/jsonlint-core-integration';
import { recordValidationSample } from '@/lib/shadow-telemetry';
import {
  buildChartKitSpec,
  buildPlaygroundUrl,
  CHARTKIT_HOME_URL,
  detectChartableJson,
  downloadSvgFile,
  MAX_DONUT_SLICES,
  type ChartableDataset,
} from '@/lib/chartkit-detect';

type InlineChartType = 'bar' | 'line' | 'stacked-area' | 'donut';

const INLINE_CHART_TYPES: Array<{ id: InlineChartType; label: string }> = [
  { id: 'bar', label: 'Bar' },
  { id: 'line', label: 'Line' },
  { id: 'stacked-area', label: 'Stacked Area' },
  { id: 'donut', label: 'Donut' },
];

const SAMPLE_JSON = `{
  "name": "John Doe",
  "email": "john@example.com",
  "age": 30,
  "active": true,
  "roles": ["admin", "user"],
  "address": {
    "street": "123 Main St",
    "city": "New York",
    "country": "USA"
  },
  "projects": [
    {"id": 1, "name": "Website Redesign"},
    {"id": 2, "name": "Mobile App"}
  ]
}`;

type IndentOption = '2' | '4' | 'tab';

interface JsonValidatorProps {
  initialJson?: string;
  initialUrl?: string;
  mode?: 'validate' | 'format';
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function formatWithIndent(jsonText: string, option: IndentOption): string | null {
  const parsed = parseJSON(jsonText);
  if (!parsed.valid) return null;
  const indent = option === 'tab' ? '\t' : parseInt(option, 10);
  return JSON.stringify(parsed.data, null, indent);
}

export function JsonValidator({
  initialJson,
  initialUrl,
  mode = 'validate',
}: JsonValidatorProps) {
  const isFormatMode = mode === 'format';
  const [input, setInput] = useState('');
  const [isFormatted, setIsFormatted] = useState(true);
  const [copied, setCopied] = useState(false);
  const [diagnostics, setDiagnostics] = useState<LintDiagnostic[]>([]);
  const [indentOption, setIndentOption] = useState<IndentOption>('2');
  const [showChart, setShowChart] = useState(false);
  const { status, setStatus, setErrorMessage, errorLine, setErrorLine } =
    useValidation();

  const handleValidate = useCallback(
    (jsonToValidate: string = input) => {
      if (!jsonToValidate.trim()) {
        setStatus('idle');
        setErrorMessage(null);
        setErrorLine(null);
        setDiagnostics([]);
        setShowChart(false);
        return;
      }

      const result = lint(jsonToValidate);
      setDiagnostics(result.diagnostics);
      recordValidationSample(result, jsonToValidate.length);

      const firstError = result.diagnostics.find((d) => d.severity === 'error');

      if (result.ok) {
        setStatus('valid');
        setErrorMessage(null);
        setErrorLine(null);
        setIsFormatted(detectFormat(jsonToValidate) === 'formatted');
      } else {
        setStatus('invalid');
        setErrorMessage(firstError?.message || 'Invalid JSON');
        setErrorLine(firstError?.line || null);
        setShowChart(false);
      }
    },
    [input, setStatus, setErrorMessage, setErrorLine]
  );

  const handleValidateAndFormat = useCallback(
    (jsonToFormat: string = input, option: IndentOption = indentOption) => {
      if (!jsonToFormat.trim()) {
        setStatus('idle');
        setErrorMessage(null);
        setErrorLine(null);
        setDiagnostics([]);
        return;
      }

      const result = lint(jsonToFormat);
      setDiagnostics(result.diagnostics);
      recordValidationSample(result, jsonToFormat.length);

      const firstError = result.diagnostics.find((d) => d.severity === 'error');

      if (result.ok) {
        const formatted = formatWithIndent(jsonToFormat, option);
        if (formatted !== null) {
          setInput(formatted);
          setIsFormatted(true);
        } else {
          setIsFormatted(detectFormat(jsonToFormat) === 'formatted');
        }
        setStatus('valid');
        setErrorMessage(null);
        setErrorLine(null);
      } else {
        setStatus('invalid');
        setErrorMessage(firstError?.message || 'Invalid JSON');
        setErrorLine(firstError?.line || null);
        setShowChart(false);
      }
    },
    [indentOption, input, setErrorLine, setErrorMessage, setStatus]
  );

  const fetchFromUrl = useCallback(
    async (url: string) => {
      try {
        const response = await fetch(url);
        const data = await response.json();
        const indent = isFormatMode
          ? indentOption === 'tab'
            ? '\t'
            : parseInt(indentOption, 10)
          : 2;
        const formatted = JSON.stringify(data, null, indent);
        setInput(formatted);
        if (isFormatMode) {
          handleValidateAndFormat(formatted, indentOption);
        } else {
          handleValidate(formatted);
        }
      } catch (e) {
        setStatus('invalid');
        setErrorMessage(`Failed to fetch JSON from URL: ${(e as Error).message}`);
      }
    },
    [
      handleValidate,
      handleValidateAndFormat,
      indentOption,
      isFormatMode,
      setErrorMessage,
      setStatus,
    ]
  );

  // Load initial data from props or URL query parameters (?json=... or ?url=...)
  useEffect(() => {
    let jsonParam = initialJson;
    let urlParam = initialUrl;

    if (!jsonParam && !urlParam && typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      jsonParam = params.get('json') || undefined;
      urlParam = params.get('url') || undefined;
    }

    if (jsonParam) {
      const decoded = safeDecode(jsonParam);
      setInput(decoded);
      if (isFormatMode) {
        handleValidateAndFormat(decoded);
      } else {
        handleValidate(decoded);
      }
    } else if (urlParam) {
      fetchFromUrl(safeDecode(urlParam));
    }
    // Only run on mount or explicit prop changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialJson, initialUrl]);

  const handleFormat = useCallback(() => {
    if (status !== 'valid') return;

    try {
      if (isFormatted) {
        setInput(minifyJSON(input));
        setIsFormatted(false);
      } else {
        const formatted = formatWithIndent(input, indentOption);
        if (formatted !== null) {
          setInput(formatted);
          setIsFormatted(true);
        }
      }
    } catch {
      // Ignore formatting errors
    }
  }, [indentOption, input, isFormatted, status]);

  const handleMinify = useCallback(() => {
    if (!input.trim()) return;

    const result = lint(input);
    setDiagnostics(result.diagnostics);
    recordValidationSample(result, input.length);

    const firstError = result.diagnostics.find((d) => d.severity === 'error');

    if (result.ok) {
      try {
        setInput(minifyJSON(input));
        setStatus('valid');
        setErrorMessage(null);
        setErrorLine(null);
        setIsFormatted(false);
      } catch {
        // Ignore minify errors
      }
    } else {
      setStatus('invalid');
      setErrorMessage(firstError?.message || 'Invalid JSON');
      setErrorLine(firstError?.line || null);
    }
  }, [input, setErrorLine, setErrorMessage, setStatus]);

  const handleIndentChange = useCallback(
    (nextOption: IndentOption) => {
      setIndentOption(nextOption);
      if (isFormatMode && status === 'valid' && input.trim()) {
        const formatted = formatWithIndent(input, nextOption);
        if (formatted !== null) {
          setInput(formatted);
          setIsFormatted(true);
        }
      }
    },
    [input, isFormatMode, status]
  );

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        if (isFormatMode) {
          handleValidateAndFormat();
        } else {
          handleValidate();
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        if (isFormatMode) {
          handleValidateAndFormat();
        } else if (status === 'valid') {
          handleFormat();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleFormat, handleValidate, handleValidateAndFormat, isFormatMode, status]);

  const handleClear = () => {
    setInput('');
    setStatus('idle');
    setErrorMessage(null);
    setErrorLine(null);
    setDiagnostics([]);
    setShowChart(false);
  };

  const handleSort = () => {
    if (isFormatMode) {
      if (!input.trim()) return;
      const result = lint(input);
      setDiagnostics(result.diagnostics);
      recordValidationSample(result, input.length);
      const firstError = result.diagnostics.find((d) => d.severity === 'error');
      if (result.ok) {
        try {
          const sorted = sortJSONKeys(input);
          const formatted = formatWithIndent(sorted, indentOption) ?? sorted;
          setInput(formatted);
          setStatus('valid');
          setErrorMessage(null);
          setErrorLine(null);
          setIsFormatted(true);
        } catch {
          // Ignore errors
        }
      } else {
        setStatus('invalid');
        setErrorMessage(firstError?.message || 'Invalid JSON');
        setErrorLine(firstError?.line || null);
        setShowChart(false);
      }
      return;
    }

    try {
      setInput(sortJSONKeys(input));
    } catch {
      // Ignore errors
    }
  };

  const handleFix = () => {
    const fixed = tryFixJSON(input);
    setInput(fixed);
    if (isFormatMode) {
      handleValidateAndFormat(fixed);
    } else {
      handleValidate(fixed);
    }
  };

  const handleDrop = (content: string) => {
    setInput(content);
    if (isFormatMode) {
      handleValidateAndFormat(content);
    } else {
      handleValidate(content);
    }
  };

  const handleLoadSample = () => {
    setInput(SAMPLE_JSON);
    if (isFormatMode) {
      handleValidateAndFormat(SAMPLE_JSON);
    } else {
      handleValidate(SAMPLE_JSON);
    }
  };

  const handleCopy = async () => {
    await navigator.clipboard.writeText(input);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const stats = status === 'valid' ? getJSONStats(input) : null;
  const chartDataset = useMemo<ChartableDataset | null>(() => {
    if (status !== 'valid' || !input.trim()) return null;
    const parsed = parseJSON(input);
    if (!parsed.valid) return null;
    return detectChartableJson(parsed.data);
  }, [input, status]);
  const errors = diagnostics.filter((d) => d.severity === 'error');
  const warnings = diagnostics.filter((d) => d.severity === 'warning');

  return (
    <div className="space-y-3">
      <div
        className={`editor-container ${status === 'valid' ? 'valid' : ''} ${
          status === 'invalid' ? 'invalid' : ''
        }`}
      >
        <JsonEditor
          value={input}
          onChange={setInput}
          height="380px"
          errorLine={errorLine}
          onDrop={handleDrop}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {isFormatMode ? (
          <>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => handleValidateAndFormat()}
              title="Ctrl/Cmd + Enter or Ctrl/Cmd + Shift + F"
            >
              <FormatIcon className="w-4 h-4" />
              Format JSON
            </button>
            <select
              value={indentOption}
              onChange={(e) => handleIndentChange(e.target.value as IndentOption)}
              aria-label="Indentation"
              className="px-2 py-1.5 text-sm rounded-lg"
              style={{
                background: 'var(--bg-tertiary)',
                border: '1px solid var(--border-primary)',
                color: 'var(--text-primary)',
              }}
              title="Indentation style"
            >
              <option value="2">2 spaces</option>
              <option value="4">4 spaces</option>
              <option value="tab">Tab</option>
            </select>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleMinify}
              disabled={!input.trim()}
            >
              Minify
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => handleValidate()}
              disabled={!input.trim()}
            >
              Validate
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleSort}
              disabled={!input.trim()}
            >
              Sort Keys
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleCopy}
              disabled={!input.trim()}
            >
              {copied ? 'Copied!' : 'Copy'}
            </button>
            <button type="button" className="btn btn-secondary" onClick={handleClear}>
              Clear
            </button>
            {status === 'invalid' && (
              <button type="button" className="btn btn-secondary" onClick={handleFix}>
                Try Fix
              </button>
            )}
            {!input.trim() && (
              <button
                type="button"
                className="btn btn-ghost text-sm"
                onClick={handleLoadSample}
                style={{ color: 'var(--accent-blue)' }}
              >
                Load Sample
              </button>
            )}
          </>
        ) : (
          <>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => handleValidate()}
              title="Ctrl/Cmd + Enter"
            >
              <CheckIcon className="w-4 h-4" />
              Validate
            </button>
            <button type="button" className="btn btn-secondary" onClick={handleClear}>
              Clear
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleFormat}
              disabled={status !== 'valid'}
              title="Ctrl/Cmd + Shift + F"
            >
              {isFormatted ? 'Compress' : 'Prettify'}
            </button>
            {!isFormatted && status === 'valid' && (
              <select
                value={indentOption}
                onChange={(e) => setIndentOption(e.target.value as IndentOption)}
                aria-label="Indentation style for Prettify"
                className="px-2 py-1.5 text-sm rounded-lg"
                style={{
                  background: 'var(--bg-tertiary)',
                  border: '1px solid var(--border-primary)',
                  color: 'var(--text-primary)',
                }}
                title="Indentation style for Prettify"
              >
                <option value="2">2 spaces</option>
                <option value="4">4 spaces</option>
                <option value="tab">Tab</option>
              </select>
            )}
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleSort}
              disabled={status !== 'valid'}
            >
              Sort Keys
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleCopy}
              disabled={!input.trim()}
            >
              {copied ? 'Copied!' : 'Copy'}
            </button>
            {status === 'invalid' && (
              <button type="button" className="btn btn-secondary" onClick={handleFix}>
                Try Fix
              </button>
            )}
            {!input.trim() && (
              <button
                type="button"
                className="btn btn-ghost text-sm"
                onClick={handleLoadSample}
                style={{ color: 'var(--accent-blue)' }}
              >
                Load Sample
              </button>
            )}
          </>
        )}
      </div>

      {!input.trim() && (
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
          Tip: Press{' '}
          <kbd className="px-1 py-0.5 rounded text-xs" style={{ background: 'var(--bg-tertiary)' }}>
            Ctrl
          </kbd>
          +
          <kbd className="px-1 py-0.5 rounded text-xs" style={{ background: 'var(--bg-tertiary)' }}>
            Enter
          </kbd>{' '}
          {isFormatMode ? 'to format and validate' : 'to validate'}
        </p>
      )}

      {status === 'valid' && (
        <div className="space-y-2">
          <div
            className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-md text-sm animate-fade-in"
            style={{ background: 'rgba(16, 185, 129, 0.1)' }}
          >
            <CheckCircleIcon className="w-4 h-4 text-accent-green shrink-0" />
            <span className="font-medium text-accent-green">Valid JSON</span>
            {stats && (
              <span className="ml-1" style={{ color: 'var(--text-muted)' }}>
                {stats.sizeFormatted} • {stats.keys} keys • depth {stats.depth} •{' '}
                {stats.objects} objects • {stats.arrays} arrays
              </span>
            )}
            {chartDataset && (
              <button
                type="button"
                onClick={() => setShowChart((prev) => !prev)}
                className="ml-auto inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer"
                style={{
                  background: showChart ? 'var(--accent-blue)' : 'var(--bg-secondary)',
                  borderColor: showChart ? 'var(--accent-blue)' : 'var(--border-primary)',
                  color: showChart ? '#ffffff' : 'var(--text-primary)',
                }}
                aria-expanded={showChart}
              >
                <ChartIcon className="w-3.5 h-3.5" />
                {showChart ? 'Hide chart' : 'Visualize as chart'}
              </button>
            )}
          </div>
          {chartDataset && showChart && (
            <InlineChartPreview dataset={chartDataset} />
          )}
          {warnings.length > 0 && (
            <div
              className="space-y-3 px-3 py-2 rounded-md animate-fade-in"
              style={{ background: 'rgba(245, 158, 11, 0.1)' }}
            >
              {warnings.map((d, i) => (
                <DiagnosticCard key={`w${i}`} d={d} sourceText={input} />
              ))}
            </div>
          )}
        </div>
      )}

      {status === 'invalid' && (
        <div
          className="space-y-3 px-3 py-2 rounded-md animate-fade-in"
          style={{ background: 'rgba(239, 68, 68, 0.1)' }}
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <XCircleIcon className="w-4 h-4 text-accent-red shrink-0" />
            <span className="font-medium text-accent-red text-sm">Invalid JSON</span>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {errors.length} error{errors.length === 1 ? '' : 's'}
              {warnings.length > 0 &&
                ` • ${warnings.length} warning${warnings.length === 1 ? '' : 's'}`}
            </span>
          </div>
          <div className="space-y-3">
            {errors.map((d, i) => (
              <DiagnosticCard key={`e${i}`} d={d} sourceText={input} />
            ))}
            {warnings.map((d, i) => (
              <DiagnosticCard key={`w${i}`} d={d} sourceText={input} />
            ))}
          </div>
        </div>
      )}

      <div
        className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs pt-1"
        style={{ color: 'var(--text-muted)' }}
      >
        <span>
          Validated by{' '}
          <a
            href="https://github.com/toddynho/jsonlint-core"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:underline"
            style={{ color: 'var(--text-secondary)' }}
          >
            @jsonlint/core
          </a>
        </span>
        <span aria-hidden="true">·</span>
        <code
          className="px-1.5 py-0.5 rounded font-mono"
          style={{ background: 'var(--bg-tertiary)' }}
        >
          npm install @jsonlint/core
        </code>
        <span aria-hidden="true">·</span>
        <a
          href="/errors"
          className="hover:underline"
          style={{ color: 'var(--text-secondary)' }}
        >
          Error code reference
        </a>
      </div>
    </div>
  );
}

const JSONC_CODES = new Set(['E008', 'E020', 'E021']);

function DiagnosticCard({ d, sourceText }: { d: LintDiagnostic; sourceText: string }) {
  const isError = d.severity === 'error';
  const color = isError ? 'text-accent-red' : 'text-accent-amber';
  const srcLine = sourceText.split(/\r\n|\r|\n/)[d.line - 1] ?? '';
  const caret = ' '.repeat(Math.min(Math.max(d.column - 1, 0), 200)) + '^';

  return (
    <div className="flex items-start gap-2">
      {isError ? (
        <XCircleIcon className={`w-4 h-4 ${color} shrink-0 mt-0.5`} />
      ) : (
        <WarningIcon className={`w-4 h-4 ${color} shrink-0 mt-0.5`} />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
          <a
            href={`/errors/${d.code}`}
            className={`font-mono text-xs px-1.5 py-0.5 rounded hover:underline ${color}`}
            style={{ background: 'var(--bg-tertiary)' }}
            title={`What does ${d.code} mean?`}
          >
            {d.code}
          </a>
          <span style={{ color: 'var(--text-secondary)' }}>{d.message}</span>
          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
            line {d.line}, col {d.column}
          </span>
        </div>
        {srcLine && (
          <pre className="mt-1 text-xs font-mono overflow-x-auto" style={{ color: 'var(--text-muted)' }}>
            {srcLine.slice(0, 200)}
            {'\n'}
            {caret}
          </pre>
        )}
        {d.related && (
          <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
            first occurrence at line {d.related.line}, col {d.related.column}
          </p>
        )}
        {d.hint && (
          <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
            <LightBulbIcon className="w-3.5 h-3.5 inline-block mr-1 text-accent-amber" />
            {d.hint}
          </p>
        )}
        {JSONC_CODES.has(d.code) && (
          <p className="mt-1 text-xs">
            <a href="/jsonc-to-json" className="text-accent-blue hover:underline">
              Convert with the JSONC to JSON tool
            </a>
          </p>
        )}
      </div>
    </div>
  );
}

function CheckIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

function FormatIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <line x1="21" y1="6" x2="3" y2="6" />
      <line x1="21" y1="12" x2="9" y2="12" />
      <line x1="21" y1="18" x2="7" y2="18" />
    </svg>
  );
}

function CheckCircleIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
      <polyline points="22 4 12 14.01 9 11.01" />
    </svg>
  );
}

function XCircleIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <circle cx="12" cy="12" r="10" />
      <line x1="15" y1="9" x2="9" y2="15" />
      <line x1="9" y1="9" x2="15" y2="15" />
    </svg>
  );
}

function LightBulbIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M9 18h6" />
      <path d="M10 22h4" />
      <path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5A4.61 4.61 0 0 1 8.91 14" />
    </svg>
  );
}

function WarningIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}

function ChartIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <line x1="18" y1="20" x2="18" y2="10" />
      <line x1="12" y1="20" x2="12" y2="4" />
      <line x1="6" y1="20" x2="6" y2="14" />
    </svg>
  );
}

function InlineChartPreview({ dataset }: { dataset: ChartableDataset }) {
  const { resolvedTheme } = useTheme();
  const [chartType, setChartType] = useState<InlineChartType>(dataset.suggestedType);
  const [svg, setSvg] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [copiedSvg, setCopiedSvg] = useState(false);

  const themePreset = resolvedTheme === 'dark' ? 'midnight' : 'soft';

  useEffect(() => {
    setChartType(dataset.suggestedType);
  }, [dataset.suggestedX, dataset.suggestedType]);

  const spec = useMemo(
    () =>
      buildChartKitSpec(dataset, {
        type: chartType,
        xField: dataset.suggestedX,
        yFields: chartType === 'donut' ? dataset.suggestedY.slice(0, 1) : dataset.suggestedY,
        theme: themePreset,
      }),
    [dataset, chartType, themePreset]
  );

  const playgroundUrl = useMemo(() => buildPlaygroundUrl(spec), [spec]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setRenderError(null);

    import('@chartkitdev/core/all')
      .then((mod) => {
        if (cancelled) return;
        const output = mod.render(spec);
        setSvg(output);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setRenderError(err instanceof Error ? err.message : 'Unable to load chart renderer.');
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [spec]);

  const handleCopySvg = async () => {
    if (!svg) return;
    await navigator.clipboard.writeText(svg);
    setCopiedSvg(true);
    setTimeout(() => setCopiedSvg(false), 2000);
  };

  return (
    <div
      className="rounded-lg border p-3 sm:p-4 space-y-3 animate-fade-in"
      style={{
        background: 'var(--bg-secondary)',
        borderColor: 'var(--border-primary)',
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Chart type">
          {INLINE_CHART_TYPES.map((ct) => {
            const active = chartType === ct.id;
            return (
              <button
                key={ct.id}
                type="button"
                onClick={() => setChartType(ct.id)}
                className="px-2.5 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer"
                style={{
                  background: active ? 'var(--accent-blue)' : 'var(--bg-tertiary)',
                  borderColor: active ? 'var(--accent-blue)' : 'var(--border-primary)',
                  color: active ? '#ffffff' : 'var(--text-secondary)',
                }}
              >
                {ct.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopySvg}
            disabled={!svg}
            className="btn btn-secondary text-xs py-1 px-2.5"
          >
            {copiedSvg ? 'SVG Copied!' : 'Copy SVG'}
          </button>
          <button
            type="button"
            onClick={() => svg && downloadSvgFile(svg, `jsonlint-${chartType}-chart.svg`)}
            disabled={!svg}
            className="btn btn-secondary text-xs py-1 px-2.5"
          >
            Download SVG
          </button>
          {playgroundUrl && (
            <a
              href={playgroundUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-secondary text-xs py-1 px-2.5 inline-flex items-center gap-1"
            >
              Open in ChartKit Playground ↗
            </a>
          )}
        </div>
      </div>

      <div
        className="rounded-md border p-3 min-h-[220px] flex items-center justify-center overflow-x-auto"
        style={{
          background: resolvedTheme === 'dark' ? '#0f172a' : '#ffffff',
          borderColor: 'var(--border-primary)',
        }}
      >
        {loading && !svg ? (
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Rendering chart…
          </p>
        ) : renderError ? (
          <p className="text-xs" style={{ color: 'var(--accent-red)' }}>
            {renderError}
          </p>
        ) : (
          <div
            className="w-full max-w-full [&_svg]:w-full [&_svg]:h-auto [&_svg]:block"
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        )}
      </div>

      <div
        className="flex flex-wrap items-center justify-between gap-2 text-xs"
        style={{ color: 'var(--text-muted)' }}
      >
        <span>
          {dataset.sourceKey ? `Detected ${dataset.sourceKey}[] · ` : ''}
          {chartType === 'donut' && dataset.rows.length > MAX_DONUT_SLICES
            ? `Showing first ${MAX_DONUT_SLICES} of ${dataset.totalRows} rows`
            : `${dataset.rows.length}${dataset.truncated ? ` of ${dataset.totalRows}` : ''} rows`}{' '}
          · X: <code className="font-mono">{dataset.suggestedX}</code>
        </span>
        <span className="flex flex-wrap items-center gap-x-2">
          <a href="/json-to-chart" className="hover:underline" style={{ color: 'var(--accent-blue)' }}>
            Customize fields &amp; PNG export
          </a>
          <span aria-hidden="true">·</span>
          <span>
            Powered by{' '}
            <a
              href={CHARTKIT_HOME_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:underline"
              style={{ color: 'var(--text-secondary)' }}
            >
              ChartKit
            </a>
          </span>
        </span>
      </div>
    </div>
  );
}
