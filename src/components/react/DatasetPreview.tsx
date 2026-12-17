import { useState, useEffect, useMemo } from 'react';
import { JSONPath } from 'jsonpath-plus';
import { MonacoEditorClient as Editor } from './MonacoEditorClient';
import { useTheme } from './ThemeProvider';
import copy from 'copy-to-clipboard';

interface DatasetPreviewProps {
  datasetPath: string;
  datasetName: string;
}

type FilterMode = 'search' | 'jsonpath';

type DatasetCollection =
  | {
      kind: 'root-array';
      records: unknown[];
      unit: 'records' | 'items';
    }
  | {
      kind: 'wrapped-array';
      key: string;
      records: unknown[];
      wrapper: Record<string, unknown>;
      unit: 'records' | 'items';
    }
  | {
      kind: 'multi-array';
      keys: string[];
      wrapper: Record<string, unknown>;
      totalCount: number;
      unit: 'items';
    }
  | {
      kind: 'object';
      entries: [string, unknown][];
      unit: 'properties';
    };

function formatByteSize(text: string): string {
  const bytes = new Blob([text]).size;
  return bytes > 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function detectCollection(data: unknown): DatasetCollection {
  if (Array.isArray(data)) {
    const hasObjects = data.some((item) => isPlainObject(item));
    return {
      kind: 'root-array',
      records: data,
      unit: hasObjects ? 'records' : 'items',
    };
  }

  if (isPlainObject(data)) {
    const keys = Object.keys(data);
    const arrayKeys = keys.filter((k) => Array.isArray(data[k]));

    if (arrayKeys.length === 1) {
      const key = arrayKeys[0];
      const records = data[key] as unknown[];
      const hasObjects = records.some((item) => isPlainObject(item));
      return {
        kind: 'wrapped-array',
        key,
        records,
        wrapper: data,
        unit: hasObjects ? 'records' : 'items',
      };
    }

    if (arrayKeys.length > 1) {
      // Prefer the largest array of objects if one clearly dominates (e.g. { items: [...], metadata: {...} })
      const objectArrayKeys = arrayKeys.filter((k) => {
        const arr = data[k] as unknown[];
        return arr.length > 0 && isPlainObject(arr[0]);
      });

      if (objectArrayKeys.length === 1) {
        const key = objectArrayKeys[0];
        return {
          kind: 'wrapped-array',
          key,
          records: data[key] as unknown[],
          wrapper: data,
          unit: 'records',
        };
      }

      const totalCount = arrayKeys.reduce(
        (sum, k) => sum + (data[k] as unknown[]).length,
        0
      );
      return {
        kind: 'multi-array',
        keys: arrayKeys,
        wrapper: data,
        totalCount,
        unit: 'items',
      };
    }

    return {
      kind: 'object',
      entries: Object.entries(data),
      unit: 'properties',
    };
  }

  return {
    kind: 'root-array',
    records: data === undefined ? [] : [data],
    unit: 'items',
  };
}

function getCollectionTotalCount(collection: DatasetCollection): number {
  switch (collection.kind) {
    case 'root-array':
    case 'wrapped-array':
      return collection.records.length;
    case 'multi-array':
      return collection.totalCount;
    case 'object':
      return collection.entries.length;
  }
}

function matchesSearchTerms(value: unknown, terms: string[]): boolean {
  const text =
    typeof value === 'string'
      ? value.toLowerCase()
      : JSON.stringify(value).toLowerCase();
  return terms.every((term) => text.includes(term));
}

function buildJsonPathExamples(collection: DatasetCollection): string[] {
  const preferredIdKeys = [
    'code',
    'id',
    'name',
    'mime_type',
    'expression',
    'extension',
    'title',
  ];
  const preferredFilterKeys = [
    'category',
    'provider',
    'continent',
    'direction',
    'tier',
    'type',
    'region',
    'status',
    'open_weights',
    'compressible',
    'supports_json_schema',
    'security_sensitive',
  ];

  const extractSuggestionsFromRecords = (
    records: unknown[],
    prefix: string
  ): string[] => {
    const suggestions: string[] = [];
    const firstObj = records.find((r) => isPlainObject(r)) as
      | Record<string, unknown>
      | undefined;

    if (firstObj) {
      const keys = Object.keys(firstObj);
      const idKey =
        preferredIdKeys.find((k) => k in firstObj) ||
        keys.find(
          (k) =>
            typeof firstObj[k] === 'string' || typeof firstObj[k] === 'number'
        );

      if (idKey) {
        suggestions.push(`$..${idKey}`);
      }

      const filterKey =
        preferredFilterKeys.find(
          (k) =>
            k in firstObj &&
            (typeof firstObj[k] === 'string' || typeof firstObj[k] === 'boolean')
        ) ||
        keys.find(
          (k) =>
            k !== idKey &&
            (typeof firstObj[k] === 'string' || typeof firstObj[k] === 'boolean')
        );

      if (filterKey) {
        const sampleVal = firstObj[filterKey];
        const literal =
          typeof sampleVal === 'string'
            ? JSON.stringify(sampleVal)
            : String(sampleVal);
        suggestions.push(`${prefix}[?(@.${filterKey}==${literal})]`);
      }
    }

    if (records.length >= 3) {
      suggestions.push(`${prefix}[0:3]`);
    } else if (records.length > 0) {
      suggestions.push(`${prefix}[0]`);
    }

    return suggestions.slice(0, 3);
  };

  if (collection.kind === 'wrapped-array') {
    return extractSuggestionsFromRecords(
      collection.records,
      `$.${collection.key}`
    );
  }

  if (collection.kind === 'root-array') {
    return extractSuggestionsFromRecords(collection.records, '$');
  }

  if (collection.kind === 'multi-array' && collection.keys.length > 0) {
    return [`$.${collection.keys[0]}`, '$..*'];
  }

  if (collection.kind === 'object' && collection.entries.length > 0) {
    return [`$.${collection.entries[0][0]}`, '$..*'];
  }

  return ['$..*'];
}

function validateJsonPathSyntax(expr: string): string | null {
  if (!expr.startsWith('$')) {
    return 'JSONPath expressions must start with "$" (for example: $..name).';
  }

  let squareDepth = 0;
  let parenDepth = 0;
  let inSingle = false;
  let inDouble = false;
  let escaped = false;

  for (let i = 0; i < expr.length; i += 1) {
    const ch = expr[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if ((inSingle || inDouble) && ch === '\\') {
      escaped = true;
      continue;
    }
    if (!inDouble && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (inSingle || inDouble) continue;

    if (ch === '[') squareDepth += 1;
    else if (ch === ']') squareDepth -= 1;
    else if (ch === '(') parenDepth += 1;
    else if (ch === ')') parenDepth -= 1;

    if (squareDepth < 0 || parenDepth < 0) {
      return 'Unmatched closing bracket or parenthesis in JSONPath expression.';
    }
  }

  if (inSingle || inDouble) {
    return 'Unclosed string quote in JSONPath expression.';
  }
  if (squareDepth > 0 || parenDepth > 0) {
    return 'Incomplete JSONPath expression — close any open "[" or "(".';
  }
  if (expr.endsWith('.') && !expr.endsWith('..')) {
    return 'Incomplete JSONPath expression — enter a property name after ".".';
  }

  return null;
}

export function DatasetPreview({ datasetPath, datasetName }: DatasetPreviewProps) {
  const { resolvedTheme } = useTheme();
  const [parsedData, setParsedData] = useState<unknown>(null);
  const [rawContent, setRawContent] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [rawSize, setRawSize] = useState<string>('');

  // Interactive filter & JSONPath state
  const [filterMode, setFilterMode] = useState<FilterMode>('search');
  const [searchQuery, setSearchQuery] = useState('');
  const [jsonPathQuery, setJsonPathQuery] = useState('');

  useEffect(() => {
    let cancelled = false;

    async function loadDataset() {
      try {
        const response = await fetch(datasetPath);
        if (!response.ok) throw new Error('Failed to load dataset');
        const text = await response.text();
        const data = JSON.parse(text);

        if (cancelled) return;

        setRawSize(formatByteSize(text));
        setParsedData(data);
        setRawContent(JSON.stringify(data, null, 2));
        setLoading(false);
      } catch (e) {
        if (cancelled) return;
        setError((e as Error).message);
        setLoading(false);
      }
    }

    loadDataset();
    return () => {
      cancelled = true;
    };
  }, [datasetPath]);

  const collection = useMemo(
    () => (parsedData !== null ? detectCollection(parsedData) : null),
    [parsedData]
  );

  const totalItems = useMemo(
    () => (collection ? getCollectionTotalCount(collection) : 0),
    [collection]
  );

  const jsonPathExamples = useMemo(
    () => (collection ? buildJsonPathExamples(collection) : ['$..*']),
    [collection]
  );

  const filterResult = useMemo(() => {
    if (!collection || parsedData === null) {
      return {
        displayContent: rawContent,
        displaySize: rawSize,
        isFiltered: false,
        matchedCount: 0,
        totalCount: 0,
        unit: 'records' as const,
        queryError: null as string | null,
        rootWrapperHint: null as string | null,
      };
    }

    // Search Filter mode
    if (filterMode === 'search') {
      const trimmed = searchQuery.trim();
      if (!trimmed) {
        return {
          displayContent: rawContent,
          displaySize: rawSize,
          isFiltered: false,
          matchedCount: totalItems,
          totalCount: totalItems,
          unit: collection.unit,
          queryError: null,
          rootWrapperHint: null,
        };
      }

      const terms = trimmed.toLowerCase().split(/\s+/).filter(Boolean);

      if (collection.kind === 'root-array') {
        const filtered = collection.records.filter((item) =>
          matchesSearchTerms(item, terms)
        );
        const formatted = JSON.stringify(filtered, null, 2);
        return {
          displayContent: formatted,
          displaySize: formatByteSize(formatted),
          isFiltered: true,
          matchedCount: filtered.length,
          totalCount: collection.records.length,
          unit: collection.unit,
          queryError: null,
          rootWrapperHint: null,
        };
      }

      if (collection.kind === 'wrapped-array') {
        const filtered = collection.records.filter((item) =>
          matchesSearchTerms(item, terms)
        );
        const output = { ...collection.wrapper, [collection.key]: filtered };
        const formatted = JSON.stringify(output, null, 2);
        return {
          displayContent: formatted,
          displaySize: formatByteSize(formatted),
          isFiltered: true,
          matchedCount: filtered.length,
          totalCount: collection.records.length,
          unit: collection.unit,
          queryError: null,
          rootWrapperHint: null,
        };
      }

      if (collection.kind === 'multi-array') {
        const output: Record<string, unknown> = {};
        let matched = 0;
        for (const [k, v] of Object.entries(collection.wrapper)) {
          if (Array.isArray(v)) {
            const filtered = v.filter((item) =>
              matchesSearchTerms(item, terms)
            );
            output[k] = filtered;
            matched += filtered.length;
          } else {
            output[k] = v;
          }
        }
        const formatted = JSON.stringify(output, null, 2);
        return {
          displayContent: formatted,
          displaySize: formatByteSize(formatted),
          isFiltered: true,
          matchedCount: matched,
          totalCount: collection.totalCount,
          unit: collection.unit,
          queryError: null,
          rootWrapperHint: null,
        };
      }

      // Plain object fallback
      const filteredEntries = collection.entries.filter(([k, v]) =>
        matchesSearchTerms({ [k]: v }, terms)
      );
      const output = Object.fromEntries(filteredEntries);
      const formatted = JSON.stringify(output, null, 2);
      return {
        displayContent: formatted,
        displaySize: formatByteSize(formatted),
        isFiltered: true,
        matchedCount: filteredEntries.length,
        totalCount: collection.entries.length,
        unit: collection.unit,
        queryError: null,
        rootWrapperHint: null,
      };
    }

    // JSONPath Query mode
    const trimmed = jsonPathQuery.trim();
    if (!trimmed || trimmed === '$') {
      return {
        displayContent: rawContent,
        displaySize: rawSize,
        isFiltered: false,
        matchedCount: totalItems,
        totalCount: totalItems,
        unit: collection.unit,
        queryError: null,
        rootWrapperHint: null,
      };
    }

    const syntaxError = validateJsonPathSyntax(trimmed);
    if (syntaxError) {
      return {
        displayContent: rawContent,
        displaySize: rawSize,
        isFiltered: false,
        matchedCount: 0,
        totalCount: totalItems,
        unit: collection.unit,
        queryError: syntaxError,
        rootWrapperHint: null,
      };
    }

    try {
      const result = JSONPath({
        path: trimmed,
        json: parsedData as object,
      });
      const matches = Array.isArray(result) ? result : [result];
      const formatted = JSON.stringify(matches, null, 2);

      // Helpful hint when user writes `$[?(...)]` against a wrapped-array dataset
      const rootWrapperHint =
        matches.length === 0 &&
        collection.kind === 'wrapped-array' &&
        /^\$\[\?\(/.test(trimmed)
          ? `$.${collection.key}${trimmed.slice(1)}`
          : null;

      return {
        displayContent: formatted,
        displaySize: formatByteSize(formatted),
        isFiltered: true,
        matchedCount: matches.length,
        totalCount: totalItems,
        unit: collection.unit,
        queryError: null,
        rootWrapperHint,
      };
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Invalid JSONPath query';
      return {
        displayContent: rawContent,
        displaySize: rawSize,
        isFiltered: false,
        matchedCount: 0,
        totalCount: totalItems,
        unit: collection.unit,
        queryError: `Invalid JSONPath expression: ${message}`,
        rootWrapperHint: null,
      };
    }
  }, [collection, filterMode, jsonPathQuery, parsedData, rawContent, rawSize, searchQuery, totalItems]);

  const activeQuery = filterMode === 'search' ? searchQuery : jsonPathQuery;
  const hasAnyInput = activeQuery.trim().length > 0;

  const handleReset = () => {
    if (filterMode === 'search') {
      setSearchQuery('');
    } else {
      setJsonPathQuery('');
    }
  };

  const handleCopy = () => {
    copy(filterResult.displayContent);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    const blob = new Blob([filterResult.displayContent], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filterResult.isFiltered
      ? `${datasetName}-filtered.json`
      : `${datasetName}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleOpenInValidator = () => {
    const encoded = encodeURIComponent(filterResult.displayContent);
    window.open(`/?json=${encoded}`, '_blank', 'noopener,noreferrer');
  };

  if (loading) {
    return (
      <div
        className="rounded-lg p-8 flex items-center justify-center"
        style={{ background: 'var(--bg-secondary)', height: '300px' }}
      >
        <div className="animate-pulse" style={{ color: 'var(--text-muted)' }}>
          Loading dataset...
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div
        className="rounded-lg p-8"
        style={{ background: 'var(--status-error-bg)' }}
      >
        <span className="text-accent-red">Error loading dataset: {error}</span>
      </div>
    );
  }

  const displayHeight = expanded ? '500px' : '300px';
  const lineCount = filterResult.displayContent.split('\n').length;

  return (
    <div className="space-y-3">
      {/* Top Stats & Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          {filterResult.isFiltered ? (
            <span
              className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium"
              style={{
                background: 'var(--bg-tertiary)',
                color: 'var(--accent-blue)',
              }}
            >
              {filterMode === 'search' ? (
                <>
                  Showing <strong>{filterResult.matchedCount}</strong> of{' '}
                  <strong>{filterResult.totalCount}</strong> {filterResult.unit}
                </>
              ) : (
                <>
                  <strong>{filterResult.matchedCount}</strong>{' '}
                  {filterResult.matchedCount === 1 ? 'match' : 'matches'}
                </>
              )}
            </span>
          ) : (
            <span style={{ color: 'var(--text-muted)' }}>
              <strong style={{ color: 'var(--text-primary)' }}>
                {totalItems}
              </strong>{' '}
              items
            </span>
          )}
          <span style={{ color: 'var(--text-muted)' }}>
            <strong style={{ color: 'var(--text-primary)' }}>
              {filterResult.displaySize}
            </strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="btn btn-secondary text-sm"
          >
            {copied ? (
              <>
                <CheckIcon className="w-4 h-4" />
                Copied!
              </>
            ) : (
              <>
                <CopyIcon className="w-4 h-4" />
                {filterResult.isFiltered ? 'Copy Filtered' : 'Copy'}
              </>
            )}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="btn btn-secondary text-sm"
          >
            <DownloadIcon className="w-4 h-4" />
            {filterResult.isFiltered ? 'Download Filtered' : 'Download'}
          </button>
          <button
            type="button"
            onClick={handleOpenInValidator}
            className="btn btn-primary text-sm"
          >
            <ExternalIcon className="w-4 h-4" />
            Open in JSONLint
          </button>
        </div>
      </div>

      {/* Interactive Filter / JSONPath Toolbar + Editor Container */}
      <div
        className="rounded-lg border overflow-hidden"
        style={{
          background: 'var(--bg-secondary)',
          borderColor: 'var(--border-primary)',
        }}
      >
        {/* Compact Filter Bar */}
        <div
          className="px-3 py-2.5 border-b space-y-2"
          style={{
            background: 'var(--bg-tertiary)',
            borderColor: 'var(--border-primary)',
          }}
        >
          <div className="flex flex-wrap items-center gap-2">
            {/* Mode Switcher */}
            <div
              className="inline-flex rounded-md p-0.5 border shrink-0"
              role="tablist"
              aria-label="Dataset filter mode"
              style={{
                background: 'var(--bg-secondary)',
                borderColor: 'var(--border-primary)',
              }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={filterMode === 'search'}
                onClick={() => setFilterMode('search')}
                className="px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer flex items-center gap-1.5"
                style={
                  filterMode === 'search'
                    ? {
                        background: 'var(--accent-blue)',
                        color: '#ffffff',
                      }
                    : {
                        color: 'var(--text-secondary)',
                      }
                }
              >
                <SearchIcon className="w-3.5 h-3.5" />
                Filter
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filterMode === 'jsonpath'}
                onClick={() => setFilterMode('jsonpath')}
                className="px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer flex items-center gap-1.5"
                style={
                  filterMode === 'jsonpath'
                    ? {
                        background: 'var(--accent-blue)',
                        color: '#ffffff',
                      }
                    : {
                        color: 'var(--text-secondary)',
                      }
                }
              >
                <CodeIcon className="w-3.5 h-3.5" />
                JSONPath
              </button>
            </div>

            {/* Query Input */}
            <div className="relative flex-1 min-w-[200px]">
              <input
                type="text"
                value={activeQuery}
                onChange={(e) =>
                  filterMode === 'search'
                    ? setSearchQuery(e.target.value)
                    : setJsonPathQuery(e.target.value)
                }
                aria-label={
                  filterMode === 'search'
                    ? 'Search and filter dataset records'
                    : 'Run JSONPath query against dataset'
                }
                placeholder={
                  filterMode === 'search'
                    ? 'Search records (case-insensitive, space-separated terms)...'
                    : `Enter JSONPath query (e.g. ${jsonPathExamples[0] || '$..*'})`
                }
                spellCheck={false}
                className={`w-full rounded-md pl-3 pr-8 py-1.5 text-xs sm:text-sm border focus:outline-none focus:ring-2 focus:ring-accent-blue/50 ${
                  filterMode === 'jsonpath' ? 'font-mono' : ''
                }`}
                style={{
                  background: 'var(--bg-secondary)',
                  borderColor: filterResult.queryError
                    ? 'var(--accent-red)'
                    : 'var(--border-primary)',
                  color: 'var(--text-primary)',
                }}
              />
              {hasAnyInput && (
                <button
                  type="button"
                  onClick={handleReset}
                  aria-label="Clear query"
                  title="Clear query"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded hover:bg-[var(--bg-tertiary)] transition-colors cursor-pointer"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <CloseIcon className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Reset Action */}
            {hasAnyInput && (
              <button
                type="button"
                onClick={handleReset}
                className="btn-inline shrink-0"
              >
                Reset
              </button>
            )}
          </div>

          {/* JSONPath Quick Examples */}
          {filterMode === 'jsonpath' && jsonPathExamples.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span style={{ color: 'var(--text-muted)' }}>Try:</span>
              {jsonPathExamples.map((example) => (
                <button
                  key={example}
                  type="button"
                  onClick={() => setJsonPathQuery(example)}
                  className="px-2 py-0.5 rounded font-mono text-[11px] border transition-colors hover:border-[var(--accent-blue)] cursor-pointer"
                  style={{
                    background: 'var(--bg-secondary)',
                    borderColor:
                      jsonPathQuery === example
                        ? 'var(--accent-blue)'
                        : 'var(--border-primary)',
                    color:
                      jsonPathQuery === example
                        ? 'var(--accent-blue)'
                        : 'var(--text-secondary)',
                  }}
                >
                  {example}
                </button>
              ))}
            </div>
          )}

          {/* Error Feedback for Incomplete/Invalid JSONPath */}
          {filterResult.queryError && (
            <div
              role="alert"
              className="text-xs px-2.5 py-1.5 rounded border flex items-center gap-2"
              style={{
                background: 'var(--status-error-bg)',
                borderColor: 'rgba(239, 68, 68, 0.3)',
                color: 'var(--accent-red)',
              }}
            >
              <span>{filterResult.queryError}</span>
            </div>
          )}

          {/* Helpful Wrapper Tip for JSONPath */}
          {filterResult.rootWrapperHint && (
            <div
              className="text-xs flex flex-wrap items-center gap-2"
              style={{ color: 'var(--text-secondary)' }}
            >
              <span>No matches at root. This dataset wraps records inside an object — try</span>
              <button
                type="button"
                onClick={() => setJsonPathQuery(filterResult.rootWrapperHint!)}
                className="font-mono underline cursor-pointer"
                style={{ color: 'var(--accent-blue)' }}
              >
                {filterResult.rootWrapperHint}
              </button>
            </div>
          )}

          {/* Zero-match notice in Search mode */}
          {filterMode === 'search' &&
            filterResult.isFiltered &&
            filterResult.matchedCount === 0 && (
              <div
                className="text-xs flex items-center gap-2"
                style={{ color: 'var(--text-muted)' }}
              >
                <span>
                  No {filterResult.unit} matched &ldquo;{searchQuery.trim()}&rdquo;.
                </span>
                <button
                  type="button"
                  onClick={handleReset}
                  className="underline cursor-pointer"
                  style={{ color: 'var(--accent-blue)' }}
                >
                  Reset filter
                </button>
              </div>
            )}
        </div>

        {/* Read-Only Monaco JSON Preview */}
        <Editor
          height={displayHeight}
          language="json"
          value={filterResult.displayContent}
          theme={resolvedTheme === 'dark' ? 'vs-dark' : 'light'}
          options={{
            readOnly: true,
            minimap: { enabled: false },
            fontSize: 13,
            fontFamily: 'JetBrains Mono, Fira Code, monospace',
            lineNumbers: 'on',
            folding: true,
            scrollBeyondLastLine: false,
            wordWrap: 'on',
            tabSize: 2,
            padding: { top: 12, bottom: 12 },
          }}
        />
      </div>

      {lineCount > 20 && (
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          className="text-sm flex items-center gap-1 transition-colors hover:text-[var(--text-primary)] cursor-pointer"
          style={{ color: 'var(--accent-blue)' }}
        >
          {expanded ? (
            <>
              <ChevronUpIcon className="w-4 h-4" />
              Show less
            </>
          ) : (
            <>
              <ChevronDownIcon className="w-4 h-4" />
              {filterResult.isFiltered
                ? `Show full result (${lineCount} lines)`
                : `Show full dataset (${lineCount} lines)`}
            </>
          )}
        </button>
      )}
    </div>
  );
}

function SearchIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="8" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </svg>
  );
}

function CodeIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <polyline points="16 18 22 12 16 6" />
      <polyline points="8 6 2 12 8 18" />
    </svg>
  );
}

function CloseIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

function CopyIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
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
      aria-hidden="true"
    >
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

function DownloadIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  );
}

function ExternalIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <polyline points="15 3 21 3 21 9" />
      <line x1="10" y1="14" x2="21" y2="3" />
    </svg>
  );
}

function ChevronDownIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <polyline points="6 9 12 15 18 9" />
    </svg>
  );
}

function ChevronUpIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <polyline points="18 15 12 9 6 15" />
    </svg>
  );
}
