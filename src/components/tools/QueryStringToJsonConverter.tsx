import { useState, useMemo, useCallback } from 'react';
import { LazyJsonEditor } from '@/components/react/LazyJsonEditor';

type Direction = 'qs-to-json' | 'json-to-qs';
type ArrayFormat = 'brackets' | 'repeat' | 'indices' | 'comma';
type SpaceEncoding = 'percent' | 'plus';

interface DecodedParamRow {
  index: number;
  rawKey: string;
  rawValue: string;
  decodedKey: string;
  decodedValue: string;
  typedValue: unknown;
}

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const INDEX_RE = /^(?:0|[1-9][0-9]*)$/;

function safeDecodeComponent(raw: string): string {
  const plusAsSpace = raw.replace(/\+/g, '%20');
  try {
    return decodeURIComponent(plusAsSpace);
  } catch {
    return plusAsSpace.replace(/%[0-9A-Fa-f]{2}/g, (hex) => {
      try {
        return decodeURIComponent(hex);
      } catch {
        return hex;
      }
    });
  }
}

function encodePart(value: string, spaceEncoding: SpaceEncoding, encodeBrackets: boolean): string {
  let encoded = encodeURIComponent(value);
  if (!encodeBrackets) {
    encoded = encoded.replace(/%5B/gi, '[').replace(/%5D/gi, ']');
  }
  if (spaceEncoding === 'plus') {
    encoded = encoded.replace(/%20/g, '+');
  }
  return encoded;
}

function splitUrlAndQuery(input: string): { baseUrl: string; rawQuery: string; hash: string } {
  const trimmed = input.trim();
  if (!trimmed) return { baseUrl: '', rawQuery: '', hash: '' };

  let beforeHash = trimmed;
  let hash = '';
  const hashIdx = trimmed.indexOf('#');
  if (hashIdx !== -1) {
    beforeHash = trimmed.slice(0, hashIdx);
    hash = trimmed.slice(hashIdx);
  }

  const qIdx = beforeHash.indexOf('?');
  if (qIdx !== -1) {
    return {
      baseUrl: beforeHash.slice(0, qIdx),
      rawQuery: beforeHash.slice(qIdx + 1),
      hash,
    };
  }

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(beforeHash)) {
    return { baseUrl: beforeHash, rawQuery: '', hash };
  }

  return { baseUrl: '', rawQuery: beforeHash, hash };
}

function coerceQueryValue(val: string, parseTypes: boolean): unknown {
  if (!parseTypes) return val;
  if (val === '') return '';
  if (val === 'true') return true;
  if (val === 'false') return false;
  if (val === 'null') return null;
  if (/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/.test(val)) {
    const num = Number(val);
    if (Number.isFinite(num)) return num;
  }
  return val;
}

function parseBracketTokens(key: string): string[] {
  const firstOpen = key.indexOf('[');
  if (firstOpen === -1) return [key];

  const root = key.slice(0, firstOpen);
  if (!root) return [key];

  const tokens: string[] = [root];
  let idx = firstOpen;
  while (idx < key.length) {
    if (key[idx] !== '[') {
      return [key];
    }
    const closeIdx = key.indexOf(']', idx + 1);
    if (closeIdx === -1) {
      return [key];
    }
    tokens.push(key.slice(idx + 1, closeIdx));
    idx = closeIdx + 1;
  }
  return tokens;
}

function assignNested(
  root: Record<string, unknown>,
  tokens: string[],
  value: unknown
): void {
  if (tokens.some((t) => UNSAFE_KEYS.has(t))) return;

  if (tokens.length === 1) {
    const k = tokens[0];
    if (!Object.prototype.hasOwnProperty.call(root, k)) {
      root[k] = value;
    } else if (Array.isArray(root[k])) {
      (root[k] as unknown[]).push(value);
    } else {
      root[k] = [root[k], value];
    }
    return;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let cursor: any = root;

  for (let i = 0; i < tokens.length - 1; i += 1) {
    const seg = tokens[i];
    const nextSeg = tokens[i + 1];
    const nextWantsArray = nextSeg === '' || INDEX_RE.test(nextSeg);

    if (Array.isArray(cursor)) {
      const idx = seg === '' ? cursor.length : Number(seg);
      if (cursor[idx] === undefined || cursor[idx] === null || typeof cursor[idx] !== 'object') {
        cursor[idx] = nextWantsArray ? [] : {};
      }
      cursor = cursor[idx];
    } else {
      const currentVal = cursor[seg];
      if (currentVal === undefined || currentVal === null || typeof currentVal !== 'object') {
        cursor[seg] = nextWantsArray ? [] : {};
      } else if (nextWantsArray && !Array.isArray(currentVal) && nextSeg === '') {
        cursor[seg] = [currentVal];
      }
      cursor = cursor[seg];
    }
  }

  const leaf = tokens[tokens.length - 1];
  if (Array.isArray(cursor)) {
    if (leaf === '') {
      cursor.push(value);
    } else if (INDEX_RE.test(leaf)) {
      const idx = Number(leaf);
      if (cursor[idx] === undefined) {
        cursor[idx] = value;
      } else if (Array.isArray(cursor[idx])) {
        (cursor[idx] as unknown[]).push(value);
      } else {
        cursor[idx] = [cursor[idx], value];
      }
    } else {
      cursor.push(value);
    }
  } else if (cursor && typeof cursor === 'object') {
    if (!Object.prototype.hasOwnProperty.call(cursor, leaf)) {
      cursor[leaf] = value;
    } else if (Array.isArray(cursor[leaf])) {
      (cursor[leaf] as unknown[]).push(value);
    } else {
      cursor[leaf] = [cursor[leaf], value];
    }
  }
}

function parseQueryStringToJson(
  input: string,
  options: { parseBrackets: boolean; parseTypes: boolean }
): {
  baseUrl: string;
  hash: string;
  data: Record<string, unknown>;
  rows: DecodedParamRow[];
} {
  const { baseUrl, rawQuery, hash } = splitUrlAndQuery(input);
  const data: Record<string, unknown> = {};
  const rows: DecodedParamRow[] = [];

  if (!rawQuery) {
    return { baseUrl, hash, data, rows };
  }

  const pairs = rawQuery.split('&').filter((segment) => segment.length > 0);
  pairs.forEach((pair, index) => {
    const eqIdx = pair.indexOf('=');
    const rawKey = eqIdx === -1 ? pair : pair.slice(0, eqIdx);
    const rawValue = eqIdx === -1 ? '' : pair.slice(eqIdx + 1);
    const decodedKey = safeDecodeComponent(rawKey);
    const decodedValue = safeDecodeComponent(rawValue);
    const typedValue = coerceQueryValue(decodedValue, options.parseTypes);

    rows.push({
      index,
      rawKey,
      rawValue,
      decodedKey,
      decodedValue,
      typedValue,
    });

    const tokens = options.parseBrackets ? parseBracketTokens(decodedKey) : [decodedKey];
    assignNested(data, tokens, typedValue);
  });

  return { baseUrl, hash, data, rows };
}

function serializeJsonToQueryPairs(
  obj: Record<string, unknown>,
  options: {
    arrayFormat: ArrayFormat;
    spaceEncoding: SpaceEncoding;
    encodeBrackets: boolean;
    skipNulls: boolean;
  }
): string[] {
  const pairs: string[] = [];

  const pushPair = (key: string, val: unknown) => {
    if (val === undefined) return;
    if (val === null) {
      if (options.skipNulls) return;
      pairs.push(`${encodePart(key, options.spaceEncoding, options.encodeBrackets)}=`);
      return;
    }
    pairs.push(
      `${encodePart(key, options.spaceEncoding, options.encodeBrackets)}=${encodePart(
        String(val),
        options.spaceEncoding,
        true
      )}`
    );
  };

  const walk = (prefix: string, value: unknown) => {
    if (value === undefined) return;
    if (value === null) {
      pushPair(prefix, null);
      return;
    }

    if (Array.isArray(value)) {
      if (value.length === 0) return;

      const allPrimitives = value.every(
        (v) => v === null || (typeof v !== 'object' && v !== undefined)
      );

      if (options.arrayFormat === 'comma' && allPrimitives) {
        const joined = value
          .filter((v) => !(options.skipNulls && v === null))
          .map((v) => (v === null ? '' : String(v)))
          .join(',');
        pushPair(prefix, joined);
        return;
      }

      value.forEach((item, idx) => {
        if (item !== null && typeof item === 'object') {
          walk(`${prefix}[${idx}]`, item);
        } else if (options.arrayFormat === 'brackets') {
          pushPair(`${prefix}[]`, item);
        } else if (options.arrayFormat === 'repeat') {
          pushPair(prefix, item);
        } else {
          pushPair(`${prefix}[${idx}]`, item);
        }
      });
      return;
    }

    if (typeof value === 'object') {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        const nextKey = prefix ? `${prefix}[${k}]` : k;
        walk(nextKey, v);
      }
      return;
    }

    pushPair(prefix, value);
  };

  for (const [k, v] of Object.entries(obj)) {
    walk(k, v);
  }

  return pairs;
}

interface QsPreset {
  id: string;
  label: string;
  direction: Direction;
  query: string;
  baseUrl: string;
  json: string;
}

const PRESETS: QsPreset[] = [
  {
    id: 'api-search',
    label: 'Full API Search URL',
    direction: 'qs-to-json',
    query:
      'https://api.example.com/v2/search?q=json+formatter&page=2&limit=25&tags[]=developer&tags[]=tools&filter[active]=true&filter[minScore]=4.5#results',
    baseUrl: 'https://api.example.com/v2/search',
    json: JSON.stringify(
      {
        q: 'json formatter',
        page: 2,
        limit: 25,
        tags: ['developer', 'tools'],
        filter: { active: true, minScore: 4.5 },
      },
      null,
      2
    ),
  },
  {
    id: 'nested-brackets',
    label: 'Nested Bracket Filters',
    direction: 'qs-to-json',
    query:
      'user[name]=Ada+Lovelace&user[address][city]=London&filters[0][field]=status&filters[0][op]=eq&filters[0][value]=open&filters[1][field]=priority&filters[1][op]=gte&filters[1][value]=2',
    baseUrl: 'https://api.example.com/v1/tickets',
    json: JSON.stringify(
      {
        user: { name: 'Ada Lovelace', address: { city: 'London' } },
        filters: [
          { field: 'status', op: 'eq', value: 'open' },
          { field: 'priority', op: 'gte', value: 2 },
        ],
      },
      null,
      2
    ),
  },
  {
    id: 'utm-oauth',
    label: 'UTM / Repeated Keys',
    direction: 'qs-to-json',
    query:
      'https://jsonlint.com/tools?utm_source=github&utm_medium=readme&utm_campaign=launch_2026&scope=read&scope=write&scope=admin&redirect_uri=https%3A%2F%2Fapp.example.com%2Fcallback',
    baseUrl: 'https://jsonlint.com/tools',
    json: JSON.stringify(
      {
        utm_source: 'github',
        utm_medium: 'readme',
        utm_campaign: 'launch_2026',
        scope: ['read', 'write', 'admin'],
        redirect_uri: 'https://app.example.com/callback',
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

export function QueryStringToJsonConverter() {
  const [direction, setDirection] = useState<Direction>('qs-to-json');
  const [queryInput, setQueryInput] = useState<string>(PRESETS[0].query);
  const [jsonInput, setJsonInput] = useState<string>(PRESETS[0].json);
  const [baseUrlInput, setBaseUrlInput] = useState<string>(PRESETS[0].baseUrl);
  const [hashFragment, setHashFragment] = useState<string>('#results');

  // Parse options
  const [parseBrackets, setParseBrackets] = useState<boolean>(true);
  const [parseTypes, setParseTypes] = useState<boolean>(true);

  // Encode options
  const [arrayFormat, setArrayFormat] = useState<ArrayFormat>('brackets');
  const [spaceEncoding, setSpaceEncoding] = useState<SpaceEncoding>('percent');
  const [encodeBrackets, setEncodeBrackets] = useState<boolean>(false);
  const [includeQuestionMark, setIncludeQuestionMark] = useState<boolean>(true);
  const [skipNulls, setSkipNulls] = useState<boolean>(false);

  const [showTable, setShowTable] = useState<boolean>(true);
  const [copied, setCopied] = useState<boolean>(false);

  const parsedResult = useMemo(() => {
    if (direction !== 'qs-to-json') return null;
    if (!queryInput.trim()) {
      return {
        baseUrl: '',
        hash: '',
        jsonText: '',
        rows: [] as DecodedParamRow[],
      };
    }
    const res = parseQueryStringToJson(queryInput, { parseBrackets, parseTypes });
    return {
      baseUrl: res.baseUrl,
      hash: res.hash,
      jsonText: JSON.stringify(res.data, null, 2),
      rows: res.rows,
    };
  }, [direction, queryInput, parseBrackets, parseTypes]);

  const encodedResult = useMemo(() => {
    if (direction !== 'json-to-qs') return null;
    const trimmed = jsonInput.trim();
    if (!trimmed) {
      return { output: '', pairCount: 0, error: null as string | null };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      return {
        output: '',
        pairCount: 0,
        error: `Invalid JSON: ${err instanceof Error ? err.message : 'Parse error'}`,
      };
    }

    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        output: '',
        pairCount: 0,
        error: 'Root JSON must be an object (e.g. {"q": "json", "page": 1}) to build a query string.',
      };
    }

    const pairs = serializeJsonToQueryPairs(parsed as Record<string, unknown>, {
      arrayFormat,
      spaceEncoding,
      encodeBrackets,
      skipNulls,
    });
    const qs = pairs.join('&');
    const cleanBase = baseUrlInput.trim().replace(/\?$/, '');
    let output = qs;
    if (cleanBase) {
      output = qs ? `${cleanBase}?${qs}${hashFragment}` : `${cleanBase}${hashFragment}`;
    } else if (qs && includeQuestionMark) {
      output = `?${qs}${hashFragment}`;
    } else {
      output = `${qs}${hashFragment}`;
    }

    return { output, pairCount: pairs.length, error: null as string | null };
  }, [
    direction,
    jsonInput,
    baseUrlInput,
    hashFragment,
    arrayFormat,
    spaceEncoding,
    encodeBrackets,
    includeQuestionMark,
    skipNulls,
  ]);

  const activeOutput =
    direction === 'qs-to-json' ? parsedResult?.jsonText ?? '' : encodedResult?.output ?? '';

  const handleLoadPreset = (preset: QsPreset) => {
    setDirection(preset.direction);
    setQueryInput(preset.query);
    setJsonInput(preset.json);
    setBaseUrlInput(preset.baseUrl);
    const { hash } = splitUrlAndQuery(preset.query);
    setHashFragment(hash);
  };

  const handleSwap = () => {
    if (direction === 'qs-to-json') {
      if (parsedResult) {
        if (parsedResult.jsonText) setJsonInput(parsedResult.jsonText);
        setBaseUrlInput(parsedResult.baseUrl);
        setHashFragment(parsedResult.hash);
      }
      setDirection('json-to-qs');
    } else {
      if (encodedResult?.output) {
        setQueryInput(encodedResult.output);
      }
      setDirection('qs-to-json');
    }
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
    const isJson = direction === 'qs-to-json';
    const blob = new Blob([activeOutput], {
      type: isJson ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = isJson ? 'query-params.json' : 'query-string.txt';
    a.click();
    URL.revokeObjectURL(url);
  }, [activeOutput, direction]);

  return (
    <div className="space-y-3">
      {/* Mode Switcher & Presets */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex rounded-lg p-0.5 border"
          style={{
            background: 'var(--bg-tertiary)',
            borderColor: 'var(--border-primary)',
          }}
          role="tablist"
          aria-label="Query String conversion direction"
        >
          <button
            type="button"
            role="tab"
            aria-selected={direction === 'qs-to-json'}
            onClick={() => setDirection('qs-to-json')}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer"
            style={{
              background: direction === 'qs-to-json' ? 'var(--accent-primary)' : 'transparent',
              color: direction === 'qs-to-json' ? '#ffffff' : 'var(--text-secondary)',
            }}
          >
            Query String / URL → JSON
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={direction === 'json-to-qs'}
            onClick={() => setDirection('json-to-qs')}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer"
            style={{
              background: direction === 'json-to-qs' ? 'var(--accent-primary)' : 'transparent',
              color: direction === 'json-to-qs' ? '#ffffff' : 'var(--text-secondary)',
            }}
          >
            JSON → Query String / URL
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
        {direction === 'qs-to-json' ? (
          <>
            <label
              className="inline-flex items-center gap-1.5 cursor-pointer select-none"
              style={{ color: 'var(--text-secondary)' }}
            >
              <input
                type="checkbox"
                checked={parseBrackets}
                onChange={(e) => setParseBrackets(e.target.checked)}
                className="rounded cursor-pointer"
              />
              <span>
                Parse bracket notation (<code>user[name]</code>, <code>tags[]</code>)
              </span>
            </label>

            <label
              className="inline-flex items-center gap-1.5 cursor-pointer select-none"
              style={{ color: 'var(--text-secondary)' }}
            >
              <input
                type="checkbox"
                checked={parseTypes}
                onChange={(e) => setParseTypes(e.target.checked)}
                className="rounded cursor-pointer"
              />
              <span>Parse numbers, booleans &amp; null</span>
            </label>
          </>
        ) : (
          <>
            <label className="flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
              <span className="font-medium">Array Format:</span>
              <select
                value={arrayFormat}
                onChange={(e) => setArrayFormat(e.target.value as ArrayFormat)}
                className="px-2 py-1 rounded text-xs cursor-pointer"
                style={{
                  background: 'var(--bg-tertiary)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border-primary)',
                }}
              >
                <option value="brackets">Brackets (tags[]=a&amp;tags[]=b)</option>
                <option value="repeat">Repeated (tags=a&amp;tags=b)</option>
                <option value="indices">Indexed (tags[0]=a&amp;tags[1]=b)</option>
                <option value="comma">Comma (tags=a,b)</option>
              </select>
            </label>

            <label className="flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
              <span className="font-medium">Spaces:</span>
              <select
                value={spaceEncoding}
                onChange={(e) => setSpaceEncoding(e.target.value as SpaceEncoding)}
                className="px-2 py-1 rounded text-xs cursor-pointer"
                style={{
                  background: 'var(--bg-tertiary)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border-primary)',
                }}
              >
                <option value="percent">%20 (RFC 3986)</option>
                <option value="plus">+ (form-urlencoded)</option>
              </select>
            </label>

            <label
              className="inline-flex items-center gap-1.5 cursor-pointer select-none"
              style={{ color: 'var(--text-secondary)' }}
            >
              <input
                type="checkbox"
                checked={encodeBrackets}
                onChange={(e) => setEncodeBrackets(e.target.checked)}
                className="rounded cursor-pointer"
              />
              <span>Encode brackets (<code>%5B%5D</code>)</span>
            </label>

            <label
              className="inline-flex items-center gap-1.5 cursor-pointer select-none"
              style={{ color: 'var(--text-secondary)' }}
            >
              <input
                type="checkbox"
                checked={skipNulls}
                onChange={(e) => setSkipNulls(e.target.checked)}
                className="rounded cursor-pointer"
              />
              <span>Omit null keys</span>
            </label>

            {!baseUrlInput.trim() && (
              <label
                className="inline-flex items-center gap-1.5 cursor-pointer select-none"
                style={{ color: 'var(--text-secondary)' }}
              >
                <input
                  type="checkbox"
                  checked={includeQuestionMark}
                  onChange={(e) => setIncludeQuestionMark(e.target.checked)}
                  className="rounded cursor-pointer"
                />
                <span>Prefix <code>?</code></span>
              </label>
            )}
          </>
        )}
      </div>

      {/* Optional Base URL field in JSON -> Query String mode */}
      {direction === 'json-to-qs' && (
        <div
          className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg border"
          style={{
            background: 'var(--bg-secondary)',
            borderColor: 'var(--border-primary)',
          }}
        >
          <label
            htmlFor="qs-base-url"
            className="text-xs font-medium shrink-0"
            style={{ color: 'var(--text-secondary)' }}
          >
            Base URL (optional):
          </label>
          <input
            id="qs-base-url"
            type="text"
            value={baseUrlInput}
            onChange={(e) => setBaseUrlInput(e.target.value)}
            placeholder="https://api.example.com/search"
            spellCheck={false}
            className="input-base flex-1 font-mono text-xs !py-1.5 min-w-[200px]"
          />
          {baseUrlInput && (
            <button
              type="button"
              onClick={() => {
                setBaseUrlInput('');
                setHashFragment('');
              }}
              className="btn-inline"
            >
              Clear Base URL
            </button>
          )}
        </div>
      )}

      {/* Dual Panes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="min-w-0">
          <div className="editor-panel-header">
            <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
              {direction === 'qs-to-json'
                ? 'Full URL or Query String Input'
                : 'JSON Object Input'}
            </label>
            {direction === 'qs-to-json' && parsedResult?.baseUrl && (
              <span
                className="text-[11px] font-mono px-2 py-0.5 rounded truncate max-w-[260px]"
                style={{
                  background: 'var(--bg-tertiary)',
                  color: 'var(--accent-blue)',
                }}
                title={`Detected base URL: ${parsedResult.baseUrl}`}
              >
                Base: {parsedResult.baseUrl}
              </span>
            )}
          </div>

          {direction === 'qs-to-json' ? (
            <div className="editor-container">
              <textarea
                value={queryInput}
                onChange={(e) => setQueryInput(e.target.value)}
                spellCheck={false}
                placeholder="https://api.example.com/search?q=json&tags[]=a&tags[]=b&filter[active]=true"
                aria-label="URL or query string input"
                className="font-mono text-[13px] leading-relaxed p-4 w-full h-[320px] resize-none focus:outline-none break-all"
                style={{
                  background: 'var(--bg-secondary)',
                  color: 'var(--text-primary)',
                }}
              />
            </div>
          ) : (
            <div className={`editor-container ${encodedResult?.error ? 'invalid' : ''}`}>
              <LazyJsonEditor
                value={jsonInput}
                onChange={setJsonInput}
                height="320px"
                language="json"
                onDrop={setJsonInput}
              />
            </div>
          )}
        </div>

        <div className="min-w-0">
          <div className="editor-panel-header">
            <div className="flex items-center gap-2">
              <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
                {direction === 'qs-to-json' ? 'Parsed JSON Output' : 'Encoded URL / Query String'}
              </label>
              {direction === 'qs-to-json' && parsedResult && parsedResult.rows.length > 0 && (
                <span
                  className="text-[11px] font-mono px-2 py-0.5 rounded-full"
                  style={{
                    background: 'var(--status-valid-bg)',
                    color: 'var(--accent-green)',
                  }}
                >
                  {parsedResult.rows.length}{' '}
                  {parsedResult.rows.length === 1 ? 'parameter' : 'parameters'}
                </span>
              )}
              {direction === 'json-to-qs' && encodedResult && !encodedResult.error && encodedResult.pairCount > 0 && (
                <span
                  className="text-[11px] font-mono px-2 py-0.5 rounded-full"
                  style={{
                    background: 'var(--status-valid-bg)',
                    color: 'var(--accent-green)',
                  }}
                >
                  {encodedResult.pairCount}{' '}
                  {encodedResult.pairCount === 1 ? 'pair' : 'pairs'}
                </span>
              )}
            </div>
          </div>

          {direction === 'qs-to-json' ? (
            <div className={`editor-container ${activeOutput ? 'valid' : ''}`}>
              <LazyJsonEditor
                value={activeOutput}
                readOnly
                height="320px"
                language="json"
              />
            </div>
          ) : (
            <div className={`editor-container ${activeOutput ? 'valid' : ''}`}>
              <textarea
                value={activeOutput}
                readOnly
                spellCheck={false}
                aria-label="Encoded query string output"
                className="font-mono text-[13px] leading-relaxed p-4 w-full h-[320px] resize-none focus:outline-none break-all"
                style={{
                  background: 'var(--bg-secondary)',
                  color: 'var(--text-primary)',
                }}
              />
            </div>
          )}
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
          disabled={!activeOutput}
          className="btn btn-primary !py-1.5 !px-3.5 !text-xs disabled:opacity-50"
        >
          {copied ? 'Copied!' : direction === 'qs-to-json' ? 'Copy JSON' : 'Copy Query String'}
        </button>

        <button
          type="button"
          onClick={handleDownload}
          disabled={!activeOutput}
          className="btn btn-secondary !py-1.5 !px-3 !text-xs disabled:opacity-50"
        >
          Download {direction === 'qs-to-json' ? '.json' : '.txt'}
        </button>

        <button
          type="button"
          onClick={handleSwap}
          className="btn btn-secondary !py-1.5 !px-3 !text-xs"
        >
          Swap Direction ↔
        </button>

        {direction === 'qs-to-json' && parsedResult && parsedResult.rows.length > 0 && (
          <button
            type="button"
            onClick={() => setShowTable((prev) => !prev)}
            className="btn btn-secondary !py-1.5 !px-3 !text-xs"
          >
            {showTable ? 'Hide Parameter Table' : 'Show Parameter Table'}
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            if (direction === 'qs-to-json') setQueryInput('');
            else setJsonInput('');
          }}
          className="btn btn-secondary !py-1.5 !px-3 !text-xs ml-auto"
        >
          Clear
        </button>
      </div>

      {/* Error */}
      {direction === 'json-to-qs' && encodedResult?.error && (
        <div
          className="px-3.5 py-2.5 rounded-lg text-sm animate-fade-in"
          style={{
            background: 'rgba(239, 68, 68, 0.1)',
            color: 'var(--accent-red)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
          }}
        >
          {encodedResult.error}
        </div>
      )}

      {/* Decoded Parameter Table */}
      {direction === 'qs-to-json' && showTable && parsedResult && parsedResult.rows.length > 0 && (
        <div className="card overflow-hidden">
          <div
            className="px-3.5 py-2 border-b text-xs font-semibold flex items-center justify-between"
            style={{
              background: 'var(--bg-tertiary)',
              borderColor: 'var(--border-primary)',
              color: 'var(--text-primary)',
            }}
          >
            <span>Decoded URL Parameters</span>
            <span style={{ color: 'var(--text-muted)' }}>
              {parsedResult.hash ? `Fragment: ${parsedResult.hash}` : 'application/x-www-form-urlencoded'}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr
                  className="border-b text-left"
                  style={{
                    borderColor: 'var(--border-primary)',
                    color: 'var(--text-muted)',
                  }}
                >
                  <th className="py-2 px-3 font-semibold">#</th>
                  <th className="py-2 px-3 font-semibold">Decoded Key</th>
                  <th className="py-2 px-3 font-semibold">Decoded Value</th>
                  <th className="py-2 px-3 font-semibold">JSON Type</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border-primary)' }}>
                {parsedResult.rows.map((row) => {
                  const valType = row.typedValue === null ? 'null' : typeof row.typedValue;
                  return (
                    <tr key={row.index}>
                      <td className="py-1.5 px-3 font-mono" style={{ color: 'var(--text-muted)' }}>
                        {row.index + 1}
                      </td>
                      <td className="py-1.5 px-3 font-mono font-medium" style={{ color: 'var(--syntax-key)' }}>
                        {row.decodedKey}
                      </td>
                      <td className="py-1.5 px-3 font-mono break-all" style={{ color: 'var(--text-primary)' }}>
                        {row.decodedValue || <span style={{ color: 'var(--text-muted)' }}>(empty)</span>}
                      </td>
                      <td className="py-1.5 px-3 font-mono">
                        <span
                          className="px-1.5 py-0.5 rounded text-[10px]"
                          style={{
                            background: 'var(--bg-tertiary)',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          {valType}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
