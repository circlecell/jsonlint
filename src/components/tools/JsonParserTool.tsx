import {
  useState,
  useMemo,
  useCallback,
  useEffect,
  useRef,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import copy from 'copy-to-clipboard';
import { LazyJsonEditor } from '@/components/react/LazyJsonEditor';
import { lint, type LintDiagnostic } from '@/lib/jsonlint-core-integration';

type OutputView = 'formatted' | 'tree';
type IndentMode = '2' | '4' | 'minify';

interface ParsedStats {
  rootType: 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null';
  totalKeys: number;
  maxDepth: number;
  objects: number;
  arrays: number;
  strings: number;
  numbers: number;
  booleans: number;
  nulls: number;
  utf8Bytes: number;
  bytesFormatted: string;
}

interface UnwrapResult {
  value: unknown;
  unwrappedCount: number;
  unwrappedPaths: Set<string>;
}

const PRESETS: Record<string, { label: string; description: string; json: string }> = {
  doubleStringified: {
    label: 'Double-Stringified Log',
    description: 'CloudWatch / API Gateway log with nested JSON strings',
    json: JSON.stringify(
      {
        timestamp: '2026-12-16T18:42:11.904Z',
        service: 'checkout-lambda',
        requestId: 'req_7c2e91ab',
        level: 'INFO',
        body: JSON.stringify({
          orderId: 'ord_2026_8841',
          customer: { id: 'cus_91a', tier: 'enterprise' },
          totalCents: 14900,
          paid: true,
          metadata: JSON.stringify({
            source: 'web-checkout',
            coupon: null,
            retries: 0,
          }),
        }),
        headers: JSON.stringify({
          'content-type': 'application/json',
          'x-forwarded-for': '198.51.100.24',
        }),
      },
      null,
      2
    ),
  },
  nestedApi: {
    label: 'Nested API Response',
    description: 'Multi-level REST API payload with mixed types',
    json: JSON.stringify(
      {
        status: 'ok',
        apiVersion: '2026-12',
        pagination: {
          page: 1,
          perPage: 25,
          totalItems: 142,
          hasNext: true,
          nextCursor: 'eyJpZCI6MjV9',
        },
        data: [
          {
            id: 'usr_101',
            name: 'Ada Lovelace',
            email: 'ada@analytical.dev',
            active: true,
            roles: ['admin', 'billing'],
            quota: { requestsUsed: 8420, requestsLimit: 50000, overage: false },
            deletedAt: null,
          },
          {
            id: 'usr_102',
            name: 'Grace Hopper',
            email: 'grace@compiler.org',
            active: true,
            roles: ['engineer'],
            quota: { requestsUsed: 19310, requestsLimit: 50000, overage: false },
            deletedAt: null,
          },
        ],
      },
      null,
      2
    ),
  },
  escapedString: {
    label: 'Escaped JSON String',
    description: 'Top-level stringified JSON from Redis or localStorage',
    json: JSON.stringify(
      JSON.stringify({
        event: 'webhook.delivered',
        attempt: 1,
        statusCode: 200,
        latencyMs: 64,
        endpoint: {
          id: 'ep_44f1',
          url: 'https://api.example.com/webhooks/orders',
          verified: true,
        },
        payload: {
          orderId: 'ord_9912',
          currency: 'USD',
          items: [
            { sku: 'PRO-SEAT', qty: 5, unitPrice: 29 },
            { sku: 'SSO-ADDON', qty: 1, unitPrice: 99 },
          ],
          refundedAt: null,
        },
      })
    ),
  },
};

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(2)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function getUtf8Bytes(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return text.length;
}

function formatChildPath(parentPath: string, key: string | number): string {
  if (typeof key === 'number') {
    return `${parentPath}[${key}]`;
  }
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)) {
    return `${parentPath}.${key}`;
  }
  return `${parentPath}[${JSON.stringify(key)}]`;
}

/**
 * Attempts to decode a string that contains a JSON object or array
 * (including multi-layer escaped strings up to maxLayers deep).
 * Never unwraps plain scalar strings like "123", "true", or "null".
 */
function tryUnwrapJsonString(raw: string, maxLayers = 6): { decoded: unknown; layers: number } | null {
  let current: unknown = raw;
  let layers = 0;

  while (typeof current === 'string' && layers < maxLayers) {
    const trimmed = current.trim();
    if (!trimmed) break;
    const first = trimmed[0];
    if (first !== '{' && first !== '[' && first !== '"') {
      break;
    }
    try {
      const next = JSON.parse(trimmed);
      if (next !== null && typeof next === 'object') {
        return { decoded: next, layers: layers + 1 };
      }
      if (typeof next === 'string') {
        current = next;
        layers++;
        continue;
      }
      break;
    } catch {
      break;
    }
  }

  return null;
}

function unwrapDoubleStringified(root: unknown): UnwrapResult {
  let unwrappedCount = 0;
  const unwrappedPaths = new Set<string>();

  function walk(val: unknown, path: string, depth: number): unknown {
    if (depth > 64) return val;

    if (typeof val === 'string') {
      const attempt = tryUnwrapJsonString(val);
      if (attempt) {
        unwrappedCount += attempt.layers;
        unwrappedPaths.add(path);
        return walk(attempt.decoded, path, depth + 1);
      }
      return val;
    }

    if (Array.isArray(val)) {
      return val.map((item, idx) => walk(item, formatChildPath(path, idx), depth + 1));
    }

    if (val !== null && typeof val === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        out[k] = walk(v, formatChildPath(path, k), depth + 1);
      }
      return out;
    }

    return val;
  }

  const value = walk(root, '$', 0);
  return { value, unwrappedCount, unwrappedPaths };
}

function computeStats(value: unknown, rawSource: string): ParsedStats {
  const rootType: ParsedStats['rootType'] =
    value === null
      ? 'null'
      : Array.isArray(value)
        ? 'array'
        : (typeof value as ParsedStats['rootType']);

  let totalKeys = 0;
  let maxDepth = 0;
  let objects = 0;
  let arrays = 0;
  let strings = 0;
  let numbers = 0;
  let booleans = 0;
  let nulls = 0;

  function visit(node: unknown, depth: number) {
    if (depth > maxDepth) maxDepth = depth;
    if (node === null) {
      nulls++;
      return;
    }
    if (Array.isArray(node)) {
      arrays++;
      for (let i = 0; i < node.length; i++) {
        visit(node[i], depth + 1);
      }
      return;
    }
    if (typeof node === 'object') {
      objects++;
      const entries = Object.entries(node as Record<string, unknown>);
      totalKeys += entries.length;
      for (let i = 0; i < entries.length; i++) {
        visit(entries[i][1], depth + 1);
      }
      return;
    }
    if (typeof node === 'string') strings++;
    else if (typeof node === 'number') numbers++;
    else if (typeof node === 'boolean') booleans++;
  }

  visit(value, 0);
  const utf8Bytes = getUtf8Bytes(rawSource);

  return {
    rootType,
    totalKeys,
    maxDepth,
    objects,
    arrays,
    strings,
    numbers,
    booleans,
    nulls,
    utf8Bytes,
    bytesFormatted: formatBytes(utf8Bytes),
  };
}

function getValueTypeTag(val: unknown): string {
  if (val === null) return 'null';
  if (Array.isArray(val)) return `array[${val.length}]`;
  if (typeof val === 'object') return `object{${Object.keys(val as Record<string, unknown>).length}}`;
  return typeof val;
}

interface TreeNodeProps {
  nodeKey: string | number | null;
  value: unknown;
  path: string;
  depth: number;
  expandAll: boolean;
  expandVersion: number;
  filterQuery: string;
  unwrappedPaths: Set<string>;
  copiedPath: string | null;
  onCopyPath: (path: string) => void;
}

function nodeMatchesFilter(
  nodeKey: string | number | null,
  value: unknown,
  path: string,
  queryLower: string
): boolean {
  if (!queryLower) return true;
  if (path.toLowerCase().includes(queryLower)) return true;
  if (nodeKey !== null && String(nodeKey).toLowerCase().includes(queryLower)) return true;
  if (value === null) return 'null'.includes(queryLower);
  if (typeof value !== 'object') {
    return String(value).toLowerCase().includes(queryLower);
  }
  if (Array.isArray(value)) {
    return value.some((item, idx) =>
      nodeMatchesFilter(idx, item, formatChildPath(path, idx), queryLower)
    );
  }
  return Object.entries(value as Record<string, unknown>).some(([k, v]) =>
    nodeMatchesFilter(k, v, formatChildPath(path, k), queryLower)
  );
}

function TreeNode({
  nodeKey,
  value,
  path,
  depth,
  expandAll,
  expandVersion,
  filterQuery,
  unwrappedPaths,
  copiedPath,
  onCopyPath,
}: TreeNodeProps) {
  const [expanded, setExpanded] = useState(expandAll || depth < 2);

  useEffect(() => {
    setExpanded(expandAll);
  }, [expandAll, expandVersion]);

  const queryLower = filterQuery.trim().toLowerCase();
  const isContainer = value !== null && typeof value === 'object';
  const isArray = Array.isArray(value);
  const entries = isContainer
    ? isArray
      ? (value as unknown[]).map((v, i) => [i, v] as const)
      : Object.entries(value as Record<string, unknown>)
    : [];
  const isEmpty = isContainer && entries.length === 0;
  const wasUnwrapped = unwrappedPaths.has(path);

  if (queryLower && !nodeMatchesFilter(nodeKey, value, path, queryLower)) {
    return null;
  }

  const effectiveExpanded = queryLower ? true : expanded;

  const renderPrimitive = () => {
    if (value === null) {
      return <span style={{ color: 'var(--syntax-null)' }}>null</span>;
    }
    if (typeof value === 'boolean') {
      return <span style={{ color: 'var(--syntax-boolean)' }}>{String(value)}</span>;
    }
    if (typeof value === 'number') {
      return <span style={{ color: 'var(--syntax-number)' }}>{String(value)}</span>;
    }
    if (typeof value === 'string') {
      const display = value.length > 140 ? `${value.slice(0, 140)}…` : value;
      return (
        <span style={{ color: 'var(--syntax-string)' }} title={value}>
          {JSON.stringify(display)}
        </span>
      );
    }
    return null;
  };

  return (
    <div style={{ marginLeft: depth > 0 ? '18px' : '0px' }}>
      <div className="group flex items-center gap-1.5 py-0.5 px-1.5 -mx-1 rounded hover:bg-[var(--bg-tertiary)]">
        {isContainer && !isEmpty ? (
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="w-4 h-4 flex items-center justify-center text-[10px] shrink-0 cursor-pointer"
            style={{ color: 'var(--text-muted)' }}
            aria-label={effectiveExpanded ? 'Collapse node' : 'Expand node'}
          >
            {effectiveExpanded ? '▼' : '▶'}
          </button>
        ) : (
          <span className="w-4 shrink-0" />
        )}

        <div
          className={`flex flex-wrap items-baseline gap-1 min-w-0 flex-1 ${
            isContainer && !isEmpty ? 'cursor-pointer' : ''
          }`}
          onClick={() => {
            if (isContainer && !isEmpty) setExpanded((prev) => !prev);
          }}
        >
          {nodeKey === null ? (
            <span className="font-semibold" style={{ color: 'var(--syntax-key)' }}>
              $
            </span>
          ) : typeof nodeKey === 'number' ? (
            <span style={{ color: 'var(--text-muted)' }}>[{nodeKey}]</span>
          ) : (
            <span style={{ color: 'var(--syntax-key)' }}>{JSON.stringify(nodeKey)}</span>
          )}

          <span style={{ color: 'var(--text-muted)' }}>:</span>

          {isContainer ? (
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {isArray ? '[' : '{'}
              {(!effectiveExpanded || isEmpty) && (
                <>
                  {!isEmpty && ` ${entries.length} ${entries.length === 1 ? 'item' : 'items'} `}
                  {isArray ? ']' : '}'}
                </>
              )}
            </span>
          ) : (
            <span className="break-all">{renderPrimitive()}</span>
          )}

          <span
            className="text-[10px] px-1.5 py-0.2 rounded font-sans ml-1"
            style={{
              background: 'var(--bg-tertiary)',
              color: 'var(--text-muted)',
            }}
          >
            {getValueTypeTag(value)}
          </span>

          {wasUnwrapped && (
            <span
              className="text-[10px] px-1.5 py-0.2 rounded font-sans font-medium"
              style={{
                background: 'rgba(10, 132, 255, 0.14)',
                color: 'var(--accent-blue)',
              }}
              title="Auto-unwrapped from a JSON-encoded string"
            >
              unwrapped
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onCopyPath(path);
          }}
          className="shrink-0 px-1.5 py-0.5 text-[10px] font-mono rounded border opacity-75 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
          style={{
            background: 'var(--bg-secondary)',
            borderColor: 'var(--border-primary)',
            color: copiedPath === path ? 'var(--accent-green)' : 'var(--text-secondary)',
          }}
          title={`Copy path: ${path}`}
        >
          {copiedPath === path ? 'Copied!' : path}
        </button>
      </div>

      {isContainer && effectiveExpanded && !isEmpty && (
        <div
          className="border-l pl-1"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          {entries.map(([k, v]) => {
            const childPath = formatChildPath(path, k);
            return (
              <TreeNode
                key={String(k)}
                nodeKey={k}
                value={v}
                path={childPath}
                depth={depth + 1}
                expandAll={expandAll}
                expandVersion={expandVersion}
                filterQuery={filterQuery}
                unwrappedPaths={unwrappedPaths}
                copiedPath={copiedPath}
                onCopyPath={onCopyPath}
              />
            );
          })}
          <div
            className="text-xs pl-5"
            style={{ color: 'var(--text-muted)' }}
          >
            {isArray ? ']' : '}'}
          </div>
        </div>
      )}
    </div>
  );
}

export function JsonParserTool() {
  const [input, setInput] = useState<string>(PRESETS.doubleStringified.json);
  const [autoUnwrap, setAutoUnwrap] = useState<boolean>(true);
  const [outputView, setOutputView] = useState<OutputView>('formatted');
  const [indentMode, setIndentMode] = useState<IndentMode>('2');
  const [treeExpandAll, setTreeExpandAll] = useState<boolean>(true);
  const [treeExpandVersion, setTreeExpandVersion] = useState<number>(0);
  const [treeFilter, setTreeFilter] = useState<string>('');
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [copiedInput, setCopiedInput] = useState<boolean>(false);
  const [copiedOutput, setCopiedOutput] = useState<boolean>(false);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const parseState = useMemo<{
    status: 'idle' | 'valid' | 'invalid';
    parsedValue: unknown;
    unwrappedCount: number;
    unwrappedPaths: Set<string>;
    diagnostics: LintDiagnostic[];
    errors: LintDiagnostic[];
    warnings: LintDiagnostic[];
    stats: ParsedStats | null;
    parseMs: number;
  }>(() => {
    if (!input.trim()) {
      return {
        status: 'idle',
        parsedValue: undefined,
        unwrappedCount: 0,
        unwrappedPaths: new Set(),
        diagnostics: [],
        errors: [],
        warnings: [],
        stats: null,
        parseMs: 0,
      };
    }

    const lintRes = lint(input, { mode: 'strict' });
    const errors = lintRes.diagnostics.filter((d) => d.severity === 'error');
    const warnings = lintRes.diagnostics.filter((d) => d.severity === 'warning');

    if (!lintRes.ok) {
      return {
        status: 'invalid',
        parsedValue: undefined,
        unwrappedCount: 0,
        unwrappedPaths: new Set(),
        diagnostics: lintRes.diagnostics,
        errors,
        warnings,
        stats: null,
        parseMs: lintRes.ms,
      };
    }

    try {
      const rawParsed = JSON.parse(input);
      if (autoUnwrap) {
        const unwrapped = unwrapDoubleStringified(rawParsed);
        return {
          status: 'valid',
          parsedValue: unwrapped.value,
          unwrappedCount: unwrapped.unwrappedCount,
          unwrappedPaths: unwrapped.unwrappedPaths,
          diagnostics: lintRes.diagnostics,
          errors: [],
          warnings,
          stats: computeStats(unwrapped.value, input),
          parseMs: lintRes.ms,
        };
      }

      return {
        status: 'valid',
        parsedValue: rawParsed,
        unwrappedCount: 0,
        unwrappedPaths: new Set(),
        diagnostics: lintRes.diagnostics,
        errors: [],
        warnings,
        stats: computeStats(rawParsed, input),
        parseMs: lintRes.ms,
      };
    } catch (e) {
      const fallbackErr: LintDiagnostic = {
        code: 'E001',
        severity: 'error',
        message: e instanceof Error ? e.message : 'Unable to parse JSON',
        start: 0,
        end: 0,
        line: 1,
        column: 1,
        hint: undefined,
        related: null,
      };
      return {
        status: 'invalid',
        parsedValue: undefined,
        unwrappedCount: 0,
        unwrappedPaths: new Set(),
        diagnostics: [fallbackErr],
        errors: [fallbackErr],
        warnings,
        stats: null,
        parseMs: lintRes.ms,
      };
    }
  }, [input, autoUnwrap]);

  const formattedOutput = useMemo(() => {
    if (parseState.status !== 'valid') return '';
    try {
      if (indentMode === 'minify') {
        return JSON.stringify(parseState.parsedValue);
      }
      return JSON.stringify(parseState.parsedValue, null, parseInt(indentMode, 10));
    } catch {
      return '';
    }
  }, [parseState.status, parseState.parsedValue, indentMode]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  const copyText = useCallback(async (text: string, setter: (v: boolean) => void) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      copy(text);
    }
    setter(true);
    setTimeout(() => setter(false), 2000);
  }, []);

  const handleCopyPath = useCallback(async (path: string) => {
    try {
      await navigator.clipboard.writeText(path);
    } catch {
      copy(path);
    }
    setCopiedPath(path);
    setTimeout(() => setCopiedPath((prev) => (prev === path ? null : prev)), 2000);
  }, []);

  const handleDownloadOutput = useCallback(() => {
    const content = formattedOutput || input;
    if (!content.trim()) return;
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'parsed.json';
    a.click();
    URL.revokeObjectURL(url);
  }, [formattedOutput, input]);

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const content = ev.target?.result;
      if (typeof content === 'string') {
        setInput(content);
        setNotice(`Loaded ${file.name} (${formatBytes(file.size)})`);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleDropFile = (e: DragEvent<HTMLDivElement>) => {
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    if (/\.(json|txt|log)$/i.test(file.name) || file.type.includes('json') || file.type === 'text/plain') {
      e.preventDefault();
      e.stopPropagation();
      const reader = new FileReader();
      reader.onload = (ev) => {
        const content = ev.target?.result;
        if (typeof content === 'string') {
          setInput(content);
          setNotice(`Loaded ${file.name} (${formatBytes(file.size)})`);
        }
      };
      reader.readAsText(file);
    }
  };

  const handleLoadPreset = (key: keyof typeof PRESETS) => {
    setInput(PRESETS[key].json);
    setNotice(`Loaded ${PRESETS[key].label} preset.`);
  };

  const firstError = parseState.errors[0] ?? null;

  return (
    <div className="space-y-3">
      {/* Presets & file controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
            Presets:
          </span>
          {Object.entries(PRESETS).map(([key, preset]) => (
            <button
              key={key}
              type="button"
              onClick={() => handleLoadPreset(key as keyof typeof PRESETS)}
              title={preset.description}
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
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.txt,.log,application/json,text/plain"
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
            onClick={handleDownloadOutput}
            disabled={!input.trim()}
            className="btn-inline"
          >
            Download
          </button>
          <button
            type="button"
            onClick={() => copyText(input, setCopiedInput)}
            disabled={!input.trim()}
            className="btn-inline"
          >
            {copiedInput ? 'Copied!' : 'Copy Input'}
          </button>
          <button
            type="button"
            onClick={() => {
              setInput('');
              setTreeFilter('');
              setNotice(null);
            }}
            disabled={!input}
            className="btn-inline"
          >
            Clear
          </button>
        </div>
      </div>

      {/* Auto-Unwrap & View Toolbar */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg border"
        style={{
          background: 'var(--bg-secondary)',
          borderColor: 'var(--border-primary)',
        }}
      >
        <label className="flex items-center gap-2.5 text-sm cursor-pointer select-none">
          <input
            type="checkbox"
            checked={autoUnwrap}
            onChange={(e) => setAutoUnwrap(e.target.checked)}
            className="w-4 h-4 rounded accent-[var(--accent-primary)] cursor-pointer"
          />
          <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
            Auto-Unwrap Double-Stringified JSON
          </span>
          {autoUnwrap && parseState.status === 'valid' && parseState.unwrappedCount > 0 && (
            <span
              className="text-xs font-medium px-2 py-0.5 rounded-full"
              style={{
                background: 'rgba(10, 132, 255, 0.14)',
                color: 'var(--accent-blue)',
              }}
            >
              Unwrapped {parseState.unwrappedCount}{' '}
              {parseState.unwrappedCount === 1 ? 'nested string' : 'nested strings'}
            </span>
          )}
        </label>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-lg p-0.5 border"
            style={{
              background: 'var(--bg-tertiary)',
              borderColor: 'var(--border-primary)',
            }}
            role="tablist"
            aria-label="Parsed output view"
          >
            <button
              type="button"
              role="tab"
              aria-selected={outputView === 'formatted'}
              onClick={() => setOutputView('formatted')}
              className="px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer"
              style={
                outputView === 'formatted'
                  ? { background: 'var(--accent-primary)', color: '#fff' }
                  : { color: 'var(--text-secondary)' }
              }
            >
              Formatted JSON
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={outputView === 'tree'}
              onClick={() => setOutputView('tree')}
              className="px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer"
              style={
                outputView === 'tree'
                  ? { background: 'var(--accent-primary)', color: '#fff' }
                  : { color: 'var(--text-secondary)' }
              }
            >
              Tree Inspector
            </button>
          </div>

          {outputView === 'formatted' && (
            <select
              value={indentMode}
              onChange={(e) => setIndentMode(e.target.value as IndentMode)}
              aria-label="Output formatting"
              className="px-2 py-1.5 text-xs rounded-md border cursor-pointer"
              style={{
                background: 'var(--bg-tertiary)',
                borderColor: 'var(--border-primary)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="2">2 spaces</option>
              <option value="4">4 spaces</option>
              <option value="minify">Minified</option>
            </select>
          )}
        </div>
      </div>

      {/* Main Split Panes: Raw Input + Parsed Output / Tree Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Input pane */}
        <div
          className="min-w-0"
          onDragOver={(e) => e.preventDefault()}
          onDropCapture={handleDropFile}
        >
          <div className="editor-panel-header">
            <div className="flex items-center gap-2">
              <label
                className="text-sm font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                Raw JSON Input
              </label>
              {parseState.status === 'valid' && (
                <span
                  className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                  style={{
                    background: 'var(--status-valid-bg)',
                    color: 'var(--accent-green)',
                  }}
                >
                  Parsed OK
                </span>
              )}
              {parseState.status === 'invalid' && (
                <span
                  className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                  style={{
                    background: 'var(--status-error-bg)',
                    color: 'var(--accent-red)',
                  }}
                >
                  {parseState.errors.length} {parseState.errors.length === 1 ? 'Error' : 'Errors'}
                </span>
              )}
            </div>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Drop <code>.json</code> file
            </span>
          </div>

          <div
            className={`editor-container ${
              parseState.status === 'valid' ? 'valid' : ''
            } ${parseState.status === 'invalid' ? 'invalid' : ''}`}
          >
            <LazyJsonEditor
              value={input}
              onChange={setInput}
              height="400px"
              language="json"
              errorLine={firstError?.line ?? null}
              onDrop={setInput}
            />
          </div>
        </div>

        {/* Output / Tree Inspector pane */}
        <div className="min-w-0">
          <div className="editor-panel-header">
            <span
              className="text-sm font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              {outputView === 'formatted' ? 'Parsed JSON Output' : 'Interactive Tree Inspector'}
            </span>
            <div className="flex items-center gap-1.5">
              {outputView === 'formatted' ? (
                <>
                  <button
                    type="button"
                    onClick={() => copyText(formattedOutput, setCopiedOutput)}
                    disabled={!formattedOutput}
                    className="btn-inline"
                  >
                    {copiedOutput ? 'Copied!' : 'Copy Parsed'}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadOutput}
                    disabled={!formattedOutput}
                    className="btn-inline"
                  >
                    Download .json
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setTreeExpandAll(true);
                      setTreeExpandVersion((v) => v + 1);
                    }}
                    disabled={parseState.status !== 'valid'}
                    className="btn-inline"
                  >
                    Expand All
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTreeExpandAll(false);
                      setTreeExpandVersion((v) => v + 1);
                    }}
                    disabled={parseState.status !== 'valid'}
                    className="btn-inline"
                  >
                    Collapse All
                  </button>
                </>
              )}
            </div>
          </div>

          {outputView === 'formatted' ? (
            <div className="editor-container">
              <LazyJsonEditor
                value={
                  parseState.status === 'valid'
                    ? formattedOutput
                    : parseState.status === 'invalid'
                      ? `// Fix JSON syntax errors to view parsed output\n// ${firstError?.code ?? 'Error'}: ${firstError?.message ?? 'Invalid JSON'}`
                      : ''
                }
                readOnly
                height="400px"
                language="json"
              />
            </div>
          ) : (
            <div
              className="rounded-lg border flex flex-col"
              style={{
                height: '400px',
                background: 'var(--bg-secondary)',
                borderColor: 'var(--border-primary)',
              }}
            >
              {parseState.status === 'valid' && (
                <div
                  className="p-2 border-b flex items-center gap-2"
                  style={{ borderColor: 'var(--border-primary)' }}
                >
                  <input
                    type="text"
                    value={treeFilter}
                    onChange={(e) => setTreeFilter(e.target.value)}
                    placeholder="Filter by key, value, or path (e.g. $.body.orderId)..."
                    aria-label="Filter JSON tree"
                    className="input-base w-full py-1 text-xs"
                  />
                  {treeFilter && (
                    <button
                      type="button"
                      onClick={() => setTreeFilter('')}
                      className="btn-inline shrink-0"
                    >
                      Reset
                    </button>
                  )}
                </div>
              )}

              <div className="flex-1 overflow-auto p-3 font-mono text-xs leading-6">
                {parseState.status === 'valid' ? (
                  <TreeNode
                    nodeKey={null}
                    value={parseState.parsedValue}
                    path="$"
                    depth={0}
                    expandAll={treeExpandAll}
                    expandVersion={treeExpandVersion}
                    filterQuery={treeFilter}
                    unwrappedPaths={parseState.unwrappedPaths}
                    copiedPath={copiedPath}
                    onCopyPath={handleCopyPath}
                  />
                ) : parseState.status === 'invalid' ? (
                  <div style={{ color: 'var(--accent-red)' }}>
                    Unable to render tree — fix JSON syntax errors below.
                  </div>
                ) : (
                  <div style={{ color: 'var(--text-muted)' }}>
                    Paste JSON on the left to inspect its parsed structure and copy JSONPaths.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Transient notice */}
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

      {/* Valid Parse Status + Structure Breakdown Cards */}
      {parseState.status === 'valid' && parseState.stats && (
        <div className="space-y-2.5 animate-fade-in">
          <div
            className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg text-sm"
            style={{
              background: 'rgba(16, 185, 129, 0.1)',
              border: '1px solid rgba(16, 185, 129, 0.25)',
            }}
          >
            <div className="flex flex-wrap items-center gap-2">
              <CheckCircleIcon className="w-4 h-4 text-accent-green shrink-0" />
              <span className="font-semibold text-accent-green">Parsed Successfully</span>
              <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Root <code>{parseState.stats.rootType}</code> • {parseState.stats.bytesFormatted}
                {parseState.unwrappedCount > 0 &&
                  ` • Unwrapped ${parseState.unwrappedCount} nested JSON ${
                    parseState.unwrappedCount === 1 ? 'string' : 'strings'
                  }`}
              </span>
            </div>

            {outputView === 'formatted' && (
              <button
                type="button"
                onClick={() => setOutputView('tree')}
                className="text-xs font-semibold text-accent-blue hover:underline cursor-pointer"
              >
                Inspect in Tree View →
              </button>
            )}
          </div>

          {/* 10 Structure Breakdown Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            <MetricCard label="Root Type" value={parseState.stats.rootType} accent="blue" />
            <MetricCard label="Total Keys" value={parseState.stats.totalKeys.toLocaleString()} />
            <MetricCard label="Max Depth" value={parseState.stats.maxDepth.toLocaleString()} />
            <MetricCard label="Objects" value={parseState.stats.objects.toLocaleString()} />
            <MetricCard label="Arrays" value={parseState.stats.arrays.toLocaleString()} />
            <MetricCard
              label="Strings"
              value={parseState.stats.strings.toLocaleString()}
              accent="green"
            />
            <MetricCard
              label="Numbers"
              value={parseState.stats.numbers.toLocaleString()}
              accent="amber"
            />
            <MetricCard
              label="Booleans"
              value={parseState.stats.booleans.toLocaleString()}
              accent="purple"
            />
            <MetricCard
              label="Nulls"
              value={parseState.stats.nulls.toLocaleString()}
              accent="red"
            />
            <MetricCard label="UTF-8 Size" value={parseState.stats.bytesFormatted} />
          </div>

          {parseState.warnings.length > 0 && (
            <div
              className="rounded-lg border px-3.5 py-3 space-y-2"
              style={{
                background: 'rgba(245, 158, 11, 0.08)',
                borderColor: 'rgba(245, 158, 11, 0.28)',
              }}
            >
              <div className="text-sm font-semibold text-accent-amber">
                Parser Warnings ({parseState.warnings.length})
              </div>
              {parseState.warnings.map((w, idx) => (
                <DiagnosticRow key={`w-${idx}`} d={w} source={input} />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Error Diagnostics */}
      {parseState.status === 'invalid' && parseState.errors.length > 0 && (
        <div
          className="rounded-lg border px-3.5 py-3 space-y-3 animate-fade-in"
          style={{
            background: 'rgba(239, 68, 68, 0.08)',
            borderColor: 'rgba(239, 68, 68, 0.28)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm">
              <XCircleIcon className="w-4 h-4 text-accent-red shrink-0" />
              <span className="font-semibold text-accent-red">
                JSON Parse Failed ({parseState.errors.length}{' '}
                {parseState.errors.length === 1 ? 'error' : 'errors'})
              </span>
            </div>
            <a href="/json-repair" className="text-xs font-medium text-accent-blue hover:underline">
              Try Auto-Repair in JSON Repair →
            </a>
          </div>

          <div className="space-y-2.5">
            {parseState.errors.map((err, idx) => (
              <DiagnosticRow key={`e-${idx}`} d={err} source={input} />
            ))}
          </div>
        </div>
      )}

      {/* Attribution */}
      <div
        className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs pt-0.5"
        style={{ color: 'var(--text-muted)' }}
      >
        <span>
          Diagnostics powered by{' '}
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
        <span>100% browser-based — your JSON is never sent to any server</span>
        <span aria-hidden="true">·</span>
        <a href="/errors" className="hover:underline" style={{ color: 'var(--text-secondary)' }}>
          Error code reference
        </a>
      </div>
    </div>
  );
}

function MetricCard({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: 'blue' | 'green' | 'amber' | 'purple' | 'red';
}) {
  const colorMap: Record<NonNullable<typeof accent>, string> = {
    blue: 'var(--accent-blue)',
    green: 'var(--syntax-string)',
    amber: 'var(--syntax-number)',
    purple: 'var(--syntax-boolean)',
    red: 'var(--syntax-null)',
  };

  return (
    <div
      className="px-3 py-2 rounded-lg border"
      style={{
        background: 'var(--bg-secondary)',
        borderColor: 'var(--border-primary)',
      }}
    >
      <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
        {label}
      </div>
      <div
        className="text-sm font-semibold font-mono mt-0.5"
        style={{ color: accent ? colorMap[accent] : 'var(--text-primary)' }}
      >
        {value}
      </div>
    </div>
  );
}

function DiagnosticRow({ d, source }: { d: LintDiagnostic; source: string }) {
  const isError = d.severity === 'error';
  const colorClass = isError ? 'text-accent-red' : 'text-accent-amber';
  const srcLine = source.split(/\r\n|\r|\n/)[d.line - 1] ?? '';
  const caret = `${' '.repeat(Math.min(Math.max(d.column - 1, 0), 160))}^`;

  return (
    <div
      className="p-2.5 rounded-md border space-y-1.5"
      style={{
        background: 'var(--bg-secondary)',
        borderColor: 'var(--border-primary)',
      }}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <a
          href={`/errors/${d.code}`}
          className={`font-mono font-semibold px-1.5 py-0.5 rounded hover:underline ${colorClass}`}
          style={{ background: 'var(--bg-tertiary)' }}
        >
          {d.code}
        </a>
        <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
          {d.message}
        </span>
        <span style={{ color: 'var(--text-muted)' }}>
          line {d.line}, col {d.column}
        </span>
      </div>

      {srcLine && (
        <pre
          className="p-2 rounded text-xs font-mono overflow-x-auto"
          style={{
            background: 'var(--bg-tertiary)',
            color: 'var(--text-secondary)',
          }}
        >
          {srcLine.slice(0, 160)}
          {'\n'}
          {caret}
        </pre>
      )}

      {d.hint && (
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
          Hint: {d.hint}
        </p>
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
