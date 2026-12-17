import {
  useState,
  useMemo,
  useEffect,
  useRef,
  useCallback,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { LazyJsonEditor } from '@/components/react/LazyJsonEditor';
import {
  encodeToon,
  decodeToon,
  ToonParseError,
  countTokens,
  loadTiktokenEncoder,
  TOON_PRESETS,
  type ToonDelimiter,
  type TokenizerEncoding,
} from '@/lib/toon';

type JsonIndentOption = 2 | 4 | 0;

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

function formatBytes(str: string): string {
  const bytes = new TextEncoder().encode(str).length;
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function calcPctSaved(baseline: number, target: number): number {
  if (baseline <= 0) return 0;
  return Math.round(((baseline - target) / baseline) * 1000) / 10;
}

const DELIMITER_OPTIONS: Array<{ value: ToonDelimiter; label: string }> = [
  { value: ',', label: 'Comma (,)' },
  { value: '\t', label: 'Tab (\\t)' },
  { value: '|', label: 'Pipe (|)' },
];

export function ToonToJsonConverter() {
  const [defaultDelimiter, setDefaultDelimiter] = useState<ToonDelimiter>(',');
  const [input, setInput] = useState<string>(() =>
    encodeToon(TOON_PRESETS[0].data, { delimiter: ',', indent: 2 })
  );
  const [jsonIndent, setJsonIndent] = useState<JsonIndentOption>(2);
  const [strictMode, setStrictMode] = useState<boolean>(true);
  const [encoding, setEncoding] = useState<TokenizerEncoding>('o200k_base');
  const [encoderReady, setEncoderReady] = useState<Record<TokenizerEncoding, boolean>>({
    o200k_base: false,
    cl100k_base: false,
  });
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadTiktokenEncoder(encoding).then((enc) => {
      if (!cancelled && enc) {
        setEncoderReady((prev) =>
          prev[encoding] ? prev : { ...prev, [encoding]: true }
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [encoding]);

  const result = useMemo(() => {
    const trimmed = input.trim();
    if (!trimmed) {
      return {
        status: 'empty' as const,
        jsonOutput: '',
        prettyJson: '',
        minifiedJson: '',
        error: null as string | null,
        errorLine: null as number | null,
      };
    }
    try {
      const decoded = decodeToon(input, {
        defaultDelimiter,
        strict: strictMode,
      });
      const prettyJson = JSON.stringify(decoded, null, 2);
      const minifiedJson = JSON.stringify(decoded);
      const jsonOutput =
        jsonIndent === 0 ? minifiedJson : JSON.stringify(decoded, null, jsonIndent);
      return {
        status: 'valid' as const,
        jsonOutput,
        prettyJson,
        minifiedJson,
        error: null as string | null,
        errorLine: null as number | null,
      };
    } catch (err) {
      const errorLine = err instanceof ToonParseError ? err.line : null;
      return {
        status: 'invalid' as const,
        jsonOutput: '',
        prettyJson: '',
        minifiedJson: '',
        error: err instanceof Error ? err.message : 'Invalid TOON input',
        errorLine,
      };
    }
  }, [input, defaultDelimiter, jsonIndent, strictMode]);

  const tokenMetrics = useMemo(() => {
    const isReady = encoderReady[encoding];
    if (result.status !== 'valid') return null;

    const pretty = countTokens(result.prettyJson, encoding);
    const minified = countTokens(result.minifiedJson, encoding);
    const toon = countTokens(input.trim(), encoding);
    const exact = isReady && pretty.exact && minified.exact && toon.exact;

    const maxTokens = Math.max(pretty.tokens, minified.tokens, toon.tokens, 1);
    const savedVsPretty = calcPctSaved(pretty.tokens, toon.tokens);
    const savedVsMinified = calcPctSaved(minified.tokens, toon.tokens);
    const miniSavedVsPretty = calcPctSaved(pretty.tokens, minified.tokens);

    return {
      exact,
      prettyTokens: pretty.tokens,
      minifiedTokens: minified.tokens,
      toonTokens: toon.tokens,
      prettyBytes: formatBytes(result.prettyJson),
      minifiedBytes: formatBytes(result.minifiedJson),
      toonBytes: formatBytes(input.trim()),
      prettyPctWidth: Math.round((pretty.tokens / maxTokens) * 100),
      minifiedPctWidth: Math.round((minified.tokens / maxTokens) * 100),
      toonPctWidth: Math.round((toon.tokens / maxTokens) * 100),
      savedVsPretty,
      savedVsMinified,
      miniSavedVsPretty,
      tokensSavedVsPretty: pretty.tokens - toon.tokens,
    };
  }, [result, input, encoding, encoderReady]);

  const handleLoadPreset = (presetId: string) => {
    const preset = TOON_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setInput(encodeToon(preset.data, { delimiter: defaultDelimiter, indent: 2 }));
    setNotice(`Loaded "${preset.label}" TOON sample.`);
  };

  const handleDelimiterChange = (nextDelim: ToonDelimiter) => {
    setDefaultDelimiter(nextDelim);
    // If current input parses cleanly, re-encode with the chosen delimiter for instant preview
    if (result.status === 'valid') {
      try {
        const parsed = decodeToon(input, { defaultDelimiter, strict: strictMode });
        setInput(encodeToon(parsed, { delimiter: nextDelim, indent: 2 }));
      } catch {
        // Keep user input untouched if re-encode fails
      }
    }
  };

  const handleCopy = useCallback(async () => {
    if (!result.jsonOutput) return;
    const ok = await copyTextFallback(result.jsonOutput);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  }, [result.jsonOutput]);

  const handleDownload = useCallback(() => {
    if (!result.jsonOutput) return;
    const blob = new Blob([result.jsonOutput], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'decoded.json';
    a.click();
    URL.revokeObjectURL(url);
  }, [result.jsonOutput]);

  const handleUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = ev.target?.result;
      if (typeof text === 'string') {
        setInput(text);
        setNotice(`Loaded ${file.name}`);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleContainerDrop = (e: DragEvent<HTMLDivElement>) => {
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    if (
      file.name.endsWith('.toon') ||
      file.name.endsWith('.txt') ||
      file.type === 'text/plain'
    ) {
      e.preventDefault();
      e.stopPropagation();
      const reader = new FileReader();
      reader.onload = (ev) => {
        const text = ev.target?.result;
        if (typeof text === 'string') {
          setInput(text);
          setNotice(`Loaded ${file.name}`);
        }
      };
      reader.readAsText(file);
    }
  };

  const handleClear = () => {
    setInput('');
    setNotice(null);
  };

  return (
    <div className="space-y-3">
      {/* Presets & file actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
            Presets:
          </span>
          {TOON_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => handleLoadPreset(preset.id)}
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

        <div className="flex flex-wrap items-center gap-1.5">
          <a
            href="/json-to-toon"
            className="btn-inline no-underline"
            style={{ color: 'var(--accent-blue)' }}
          >
            Switch to JSON → TOON
          </a>
          <input
            ref={fileInputRef}
            type="file"
            accept=".toon,.txt,text/plain"
            onChange={handleUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="btn-inline"
          >
            Upload .toon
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

      {/* Options bar */}
      <div
        className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 p-3 rounded-lg border"
        style={{
          background: 'var(--bg-secondary)',
          borderColor: 'var(--border-primary)',
        }}
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {/* Delimiter */}
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              Delimiter:
            </span>
            <div
              className="inline-flex rounded-md p-0.5 border"
              style={{
                background: 'var(--bg-tertiary)',
                borderColor: 'var(--border-primary)',
              }}
              role="group"
              aria-label="Default TOON delimiter"
            >
              {DELIMITER_OPTIONS.map((opt) => {
                const active = defaultDelimiter === opt.value;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => handleDelimiterChange(opt.value)}
                    className="px-2.5 py-1 text-xs font-semibold rounded transition-colors cursor-pointer"
                    style={{
                      background: active ? 'var(--accent-blue)' : 'transparent',
                      color: active ? '#ffffff' : 'var(--text-secondary)',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* JSON Indentation */}
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              JSON indent:
            </span>
            <div
              className="inline-flex rounded-md p-0.5 border"
              style={{
                background: 'var(--bg-tertiary)',
                borderColor: 'var(--border-primary)',
              }}
              role="group"
              aria-label="JSON output indentation"
            >
              {(
                [
                  { value: 2 as const, label: '2 spaces' },
                  { value: 4 as const, label: '4 spaces' },
                  { value: 0 as const, label: 'Minified' },
                ] as const
              ).map((opt) => {
                const active = jsonIndent === opt.value;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => setJsonIndent(opt.value)}
                    className="px-2.5 py-1 text-xs font-semibold rounded transition-colors cursor-pointer"
                    style={{
                      background: active ? 'var(--accent-blue)' : 'transparent',
                      color: active ? '#ffffff' : 'var(--text-secondary)',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Strict length check */}
          <label
            className="flex items-center gap-1.5 text-xs cursor-pointer select-none"
            style={{ color: 'var(--text-secondary)' }}
          >
            <input
              type="checkbox"
              checked={strictMode}
              onChange={(e) => setStrictMode(e.target.checked)}
              className="rounded cursor-pointer"
            />
            <span>Strict array lengths</span>
          </label>
        </div>

        {/* Tokenizer selector */}
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
            Tokenizer:
          </span>
          <div
            className="inline-flex rounded-md p-0.5 border"
            style={{
              background: 'var(--bg-tertiary)',
              borderColor: 'var(--border-primary)',
            }}
            role="group"
            aria-label="Tiktoken encoding"
          >
            {(
              [
                { id: 'o200k_base', label: 'o200k (GPT-4o)' },
                { id: 'cl100k_base', label: 'cl100k (GPT-4)' },
              ] as const
            ).map((tok) => {
              const active = encoding === tok.id;
              return (
                <button
                  key={tok.id}
                  type="button"
                  onClick={() => setEncoding(tok.id)}
                  className="px-2.5 py-1 text-xs font-semibold rounded transition-colors cursor-pointer"
                  style={{
                    background: active ? 'var(--accent-blue)' : 'transparent',
                    color: active ? '#ffffff' : 'var(--text-secondary)',
                  }}
                >
                  {tok.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Live Token Savings Meter */}
      {tokenMetrics && (
        <div
          className="p-4 rounded-lg border space-y-3"
          style={{
            background: 'var(--bg-secondary)',
            borderColor: 'var(--border-primary)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-primary)' }}>
                Live Token Savings Meter
              </span>
              <span
                className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                style={{
                  background: tokenMetrics.exact
                    ? 'var(--status-valid-bg)'
                    : 'var(--bg-tertiary)',
                  color: tokenMetrics.exact ? 'var(--accent-green)' : 'var(--text-muted)',
                }}
              >
                {tokenMetrics.exact ? `Exact · ${encoding}` : `Estimating · loading ${encoding}...`}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                className="font-semibold px-2.5 py-0.5 rounded-full"
                style={{
                  background:
                    tokenMetrics.savedVsPretty > 0
                      ? 'var(--status-valid-bg)'
                      : 'var(--status-warning-bg)',
                  color:
                    tokenMetrics.savedVsPretty > 0
                      ? 'var(--accent-green)'
                      : 'var(--accent-amber)',
                }}
              >
                {tokenMetrics.savedVsPretty >= 0
                  ? `TOON saves ${tokenMetrics.savedVsPretty}% vs Pretty JSON`
                  : `TOON uses ${Math.abs(tokenMetrics.savedVsPretty)}% more vs Pretty JSON`}
              </span>
              <span
                className="font-medium px-2.5 py-0.5 rounded-full"
                style={{
                  background: 'var(--bg-tertiary)',
                  color:
                    tokenMetrics.savedVsMinified > 0
                      ? 'var(--accent-green)'
                      : 'var(--text-secondary)',
                }}
              >
                {tokenMetrics.savedVsMinified >= 0
                  ? `${tokenMetrics.savedVsMinified}% vs Minified`
                  : `+${Math.abs(tokenMetrics.savedVsMinified)}% vs Minified`}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {/* TOON Input */}
            <div
              className="p-3 rounded-md border"
              style={{
                background: 'var(--bg-primary)',
                borderColor:
                  tokenMetrics.savedVsPretty > 0
                    ? 'var(--accent-green)'
                    : 'var(--border-primary)',
              }}
            >
              <div className="flex items-baseline justify-between mb-1.5">
                <span className="text-xs font-semibold" style={{ color: 'var(--accent-green)' }}>
                  TOON Input
                </span>
                <span className="text-[11px] font-mono" style={{ color: 'var(--text-muted)' }}>
                  {tokenMetrics.toonBytes}
                </span>
              </div>
              <div className="flex items-baseline justify-between mb-2">
                <span className="text-xl font-bold font-mono" style={{ color: 'var(--accent-green)' }}>
                  {tokenMetrics.toonTokens.toLocaleString()}
                </span>
                <span className="text-xs font-mono font-semibold" style={{ color: 'var(--accent-green)' }}>
                  {tokenMetrics.tokensSavedVsPretty >= 0
                    ? `-${tokenMetrics.tokensSavedVsPretty.toLocaleString()} tok (-${tokenMetrics.savedVsPretty}%)`
                    : `+${Math.abs(tokenMetrics.tokensSavedVsPretty).toLocaleString()} tok`}
                </span>
              </div>
              <div
                className="h-1.5 rounded-full overflow-hidden"
                style={{ background: 'var(--bg-tertiary)' }}
              >
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${tokenMetrics.toonPctWidth}%`,
                    background: 'var(--accent-green)',
                  }}
                />
              </div>
            </div>

            {/* Minified JSON */}
            <div
              className="p-3 rounded-md border"
              style={{
                background: 'var(--bg-primary)',
                borderColor: 'var(--border-primary)',
              }}
            >
              <div className="flex items-baseline justify-between mb-1.5">
                <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Minified JSON
                </span>
                <span className="text-[11px] font-mono" style={{ color: 'var(--text-muted)' }}>
                  {tokenMetrics.minifiedBytes}
                </span>
              </div>
              <div className="flex items-baseline justify-between mb-2">
                <span className="text-xl font-bold font-mono" style={{ color: 'var(--accent-blue)' }}>
                  {tokenMetrics.minifiedTokens.toLocaleString()}
                </span>
                <span className="text-xs font-mono" style={{ color: 'var(--accent-blue)' }}>
                  {tokenMetrics.miniSavedVsPretty >= 0
                    ? `-${tokenMetrics.miniSavedVsPretty}%`
                    : `+${Math.abs(tokenMetrics.miniSavedVsPretty)}%`}
                </span>
              </div>
              <div
                className="h-1.5 rounded-full overflow-hidden"
                style={{ background: 'var(--bg-tertiary)' }}
              >
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${tokenMetrics.minifiedPctWidth}%`,
                    background: 'var(--accent-blue)',
                  }}
                />
              </div>
            </div>

            {/* Pretty JSON */}
            <div
              className="p-3 rounded-md border"
              style={{
                background: 'var(--bg-primary)',
                borderColor: 'var(--border-primary)',
              }}
            >
              <div className="flex items-baseline justify-between mb-1.5">
                <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Pretty JSON
                </span>
                <span className="text-[11px] font-mono" style={{ color: 'var(--text-muted)' }}>
                  {tokenMetrics.prettyBytes}
                </span>
              </div>
              <div className="flex items-baseline justify-between mb-2">
                <span className="text-xl font-bold font-mono" style={{ color: 'var(--text-primary)' }}>
                  {tokenMetrics.prettyTokens.toLocaleString()}
                </span>
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  baseline
                </span>
              </div>
              <div
                className="h-1.5 rounded-full overflow-hidden"
                style={{ background: 'var(--bg-tertiary)' }}
              >
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${tokenMetrics.prettyPctWidth}%`,
                    background: 'var(--text-muted)',
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Dual editors */}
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
                TOON Input
              </label>
              {result.status === 'valid' && (
                <span
                  className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                  style={{
                    background: 'var(--status-valid-bg)',
                    color: 'var(--accent-green)',
                  }}
                >
                  Valid TOON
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
              Drop <code>.toon</code> file
            </span>
          </div>

          <div
            className={`editor-container ${
              result.status === 'valid' ? 'valid' : ''
            } ${result.status === 'invalid' ? 'invalid' : ''}`}
          >
            <LazyJsonEditor
              value={input}
              onChange={(val) => {
                setInput(val);
                setNotice(null);
              }}
              height="420px"
              language="plaintext"
              errorLine={result.errorLine}
              onDrop={setInput}
            />
          </div>
        </div>

        <div className="min-w-0">
          <div className="editor-panel-header">
            <div className="flex items-center gap-2">
              <label
                className="text-sm font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                JSON Output
              </label>
              {result.status === 'valid' && (
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  {result.jsonOutput.split('\n').length} lines
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleCopy}
                disabled={!result.jsonOutput}
                className="btn-inline"
              >
                {copied ? 'Copied!' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                disabled={!result.jsonOutput}
                className="btn-inline"
              >
                Download .json
              </button>
            </div>
          </div>

          <div className="editor-container">
            <LazyJsonEditor
              value={
                result.status === 'valid'
                  ? result.jsonOutput
                  : result.status === 'invalid'
                    ? '// Fix TOON syntax errors on the left to decode JSON'
                    : '// Paste TOON on the left to decode back into JSON'
              }
              readOnly
              height="420px"
              language="json"
            />
          </div>
        </div>
      </div>

      {/* Notices & errors */}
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

      {result.error && (
        <div
          className="px-3.5 py-2.5 rounded-lg text-sm animate-fade-in"
          style={{
            background: 'rgba(239, 68, 68, 0.1)',
            color: 'var(--accent-red)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
          }}
        >
          <strong>TOON Parse Error:</strong> {result.error}
        </div>
      )}
    </div>
  );
}
