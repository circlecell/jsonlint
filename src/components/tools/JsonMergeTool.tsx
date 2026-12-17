import { useState, useMemo, useCallback } from 'react';
import { LazyJsonEditor } from '@/components/react/LazyJsonEditor';

type MergeMode = 'deep' | 'rfc7396' | 'shallow';
type ArrayStrategy = 'replace' | 'concat' | 'concat-dedupe' | 'merge-index';
type IndentOption = '2' | '4' | '0';
type ChangeKind = 'added' | 'overwritten' | 'deleted';

interface MergeChange {
  path: string;
  kind: ChangeKind;
  detail: string;
}

interface MergeStats {
  added: number;
  overwritten: number;
  deleted: number;
  changes: MergeChange[];
}

interface MergePreset {
  id: string;
  label: string;
  mode: MergeMode;
  arrayStrategy: ArrayStrategy;
  useThird: boolean;
  doc1: string;
  doc2: string;
  doc3: string;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

function cloneJson<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    for (const key of keysA) {
      if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
      if (!deepEqual(a[key], b[key])) return false;
    }
    return true;
  }
  return false;
}

function formatPath(prefix: string, key: string | number): string {
  if (typeof key === 'number') {
    return `${prefix}[${key}]`;
  }
  const safeIdent = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key);
  if (!prefix) {
    return safeIdent ? key : JSON.stringify(key);
  }
  return safeIdent ? `${prefix}.${key}` : `${prefix}[${JSON.stringify(key)}]`;
}

function previewVal(val: unknown): string {
  const raw = JSON.stringify(val);
  if (raw === undefined) return 'undefined';
  return raw.length > 56 ? `${raw.slice(0, 53)}...` : raw;
}

function recordChange(
  changeMap: Map<string, MergeChange>,
  path: string,
  kind: ChangeKind,
  detail: string
) {
  const existing = changeMap.get(path);
  if (!existing) {
    changeMap.set(path, { path, kind, detail });
    return;
  }
  if (kind === 'deleted') {
    if (existing.kind === 'added') {
      changeMap.delete(path);
    } else {
      changeMap.set(path, { path, kind: 'deleted', detail });
    }
  } else if (kind === 'added') {
    if (existing.kind === 'deleted') {
      changeMap.set(path, { path, kind: 'overwritten', detail });
    } else {
      changeMap.set(path, { path, kind: 'added', detail });
    }
  } else {
    if (existing.kind === 'added') {
      changeMap.set(path, { path, kind: 'added', detail });
    } else {
      changeMap.set(path, { path, kind: 'overwritten', detail });
    }
  }
}

function mergeArrays(
  baseArr: unknown[],
  overrideArr: unknown[],
  strategy: ArrayStrategy,
  path: string,
  changeMap: Map<string, MergeChange>
): unknown[] {
  if (strategy === 'replace') {
    const result = cloneJson(overrideArr);
    if (!deepEqual(baseArr, result)) {
      recordChange(
        changeMap,
        path || '(root)',
        'overwritten',
        `Array replaced (${baseArr.length} → ${result.length} items)`
      );
    }
    return result;
  }

  if (strategy === 'concat') {
    const result = [...cloneJson(baseArr), ...cloneJson(overrideArr)];
    if (overrideArr.length > 0) {
      recordChange(
        changeMap,
        path || '(root)',
        'overwritten',
        `Array concatenated (${baseArr.length} + ${overrideArr.length} → ${result.length} items)`
      );
    }
    return result;
  }

  if (strategy === 'concat-dedupe') {
    const result = cloneJson(baseArr);
    let appended = 0;
    for (const item of overrideArr) {
      if (!result.some((existing) => deepEqual(existing, item))) {
        result.push(cloneJson(item));
        appended += 1;
      }
    }
    if (appended > 0) {
      recordChange(
        changeMap,
        path || '(root)',
        'overwritten',
        `Array deduplicated (+${appended} unique ${appended === 1 ? 'item' : 'items'})`
      );
    }
    return result;
  }

  // merge-index
  const maxLen = Math.max(baseArr.length, overrideArr.length);
  const result: unknown[] = [];
  for (let i = 0; i < maxLen; i += 1) {
    const itemPath = formatPath(path, i);
    if (i < baseArr.length && i < overrideArr.length) {
      result.push(
        mergeTwoDeep(baseArr[i], overrideArr[i], strategy, itemPath, changeMap)
      );
    } else if (i < overrideArr.length) {
      result.push(cloneJson(overrideArr[i]));
      recordChange(changeMap, itemPath, 'added', `Appended ${previewVal(overrideArr[i])}`);
    } else {
      result.push(cloneJson(baseArr[i]));
    }
  }
  return result;
}

function mergeTwoDeep(
  base: unknown,
  override: unknown,
  arrayStrategy: ArrayStrategy,
  path: string,
  changeMap: Map<string, MergeChange>
): unknown {
  if (isPlainObject(base) && isPlainObject(override)) {
    const result: Record<string, unknown> = cloneJson(base);
    for (const [key, val] of Object.entries(override)) {
      const nextPath = formatPath(path, key);
      if (!Object.prototype.hasOwnProperty.call(result, key)) {
        result[key] = cloneJson(val);
        recordChange(changeMap, nextPath, 'added', `Added ${previewVal(val)}`);
      } else {
        result[key] = mergeTwoDeep(result[key], val, arrayStrategy, nextPath, changeMap);
      }
    }
    return result;
  }

  if (Array.isArray(base) && Array.isArray(override)) {
    return mergeArrays(base, override, arrayStrategy, path, changeMap);
  }

  const nextVal = cloneJson(override);
  if (!deepEqual(base, nextVal)) {
    recordChange(
      changeMap,
      path || '(root)',
      'overwritten',
      `${previewVal(base)} → ${previewVal(nextVal)}`
    );
  }
  return nextVal;
}

function mergeTwoRfc7396(
  target: unknown,
  patch: unknown,
  path: string,
  changeMap: Map<string, MergeChange>
): unknown {
  if (!isPlainObject(patch)) {
    const nextVal = cloneJson(patch);
    if (!deepEqual(target, nextVal)) {
      recordChange(
        changeMap,
        path || '(root)',
        'overwritten',
        `${previewVal(target)} → ${previewVal(nextVal)}`
      );
    }
    return nextVal;
  }

  const result: Record<string, unknown> = isPlainObject(target) ? cloneJson(target) : {};
  if (!isPlainObject(target) && path) {
    recordChange(
      changeMap,
      path,
      'overwritten',
      `${previewVal(target)} → object`
    );
  }

  for (const [key, val] of Object.entries(patch)) {
    const nextPath = formatPath(path, key);
    const hadKey = Object.prototype.hasOwnProperty.call(result, key);

    if (val === null) {
      if (hadKey) {
        const prev = result[key];
        delete result[key];
        recordChange(
          changeMap,
          nextPath,
          'deleted',
          `Deleted ${previewVal(prev)} (RFC 7396 null)`
        );
      }
    } else if (!hadKey) {
      // RFC 7396 strips nulls inside newly added nested objects too
      const cleanVal = mergeTwoRfc7396({}, val, nextPath, new Map());
      result[key] = isPlainObject(val) ? cleanVal : cloneJson(val);
      recordChange(changeMap, nextPath, 'added', `Added ${previewVal(result[key])}`);
    } else if (isPlainObject(result[key]) && isPlainObject(val)) {
      result[key] = mergeTwoRfc7396(result[key], val, nextPath, changeMap);
    } else {
      const nextVal = isPlainObject(val)
        ? mergeTwoRfc7396({}, val, nextPath, new Map())
        : cloneJson(val);
      if (!deepEqual(result[key], nextVal)) {
        recordChange(
          changeMap,
          nextPath,
          'overwritten',
          `${previewVal(result[key])} → ${previewVal(nextVal)}`
        );
      }
      result[key] = nextVal;
    }
  }

  return result;
}

function mergeTwoShallow(
  base: unknown,
  override: unknown,
  changeMap: Map<string, MergeChange>
): unknown {
  if (isPlainObject(base) && isPlainObject(override)) {
    const result: Record<string, unknown> = cloneJson(base);
    for (const [key, val] of Object.entries(override)) {
      const nextPath = formatPath('', key);
      const hadKey = Object.prototype.hasOwnProperty.call(result, key);
      const cloned = cloneJson(val);
      if (!hadKey) {
        recordChange(changeMap, nextPath, 'added', `Added ${previewVal(cloned)}`);
      } else if (!deepEqual(result[key], cloned)) {
        recordChange(
          changeMap,
          nextPath,
          'overwritten',
          `${previewVal(result[key])} → ${previewVal(cloned)}`
        );
      }
      result[key] = cloned;
    }
    return result;
  }

  const nextVal = cloneJson(override);
  if (!deepEqual(base, nextVal)) {
    recordChange(
      changeMap,
      '(root)',
      'overwritten',
      `${previewVal(base)} → ${previewVal(nextVal)}`
    );
  }
  return nextVal;
}

function mergeDocuments(
  docs: unknown[],
  mode: MergeMode,
  arrayStrategy: ArrayStrategy
): { result: unknown; stats: MergeStats } {
  const changeMap = new Map<string, MergeChange>();
  let acc = cloneJson(docs[0]);

  for (let i = 1; i < docs.length; i += 1) {
    if (mode === 'deep') {
      acc = mergeTwoDeep(acc, docs[i], arrayStrategy, '', changeMap);
    } else if (mode === 'rfc7396') {
      acc = mergeTwoRfc7396(acc, docs[i], '', changeMap);
    } else {
      acc = mergeTwoShallow(acc, docs[i], changeMap);
    }
  }

  const changes = Array.from(changeMap.values());
  let added = 0;
  let overwritten = 0;
  let deleted = 0;
  for (const ch of changes) {
    if (ch.kind === 'added') added += 1;
    else if (ch.kind === 'overwritten') overwritten += 1;
    else deleted += 1;
  }

  return {
    result: acc,
    stats: { added, overwritten, deleted, changes },
  };
}

const PRESETS: MergePreset[] = [
  {
    id: 'base-prod',
    label: 'Base + Production Config',
    mode: 'deep',
    arrayStrategy: 'concat-dedupe',
    useThird: false,
    doc1: JSON.stringify(
      {
        app: {
          name: 'billing-api',
          port: 3000,
          debug: true,
        },
        database: {
          host: 'localhost',
          port: 5432,
          pool: { min: 2, max: 10 },
          ssl: false,
        },
        cors: {
          origins: ['http://localhost:3000', 'https://staging.example.com'],
        },
        features: {
          webhooks: true,
          betaBilling: false,
        },
      },
      null,
      2
    ),
    doc2: JSON.stringify(
      {
        app: {
          port: 8080,
          debug: false,
          region: 'us-east-1',
        },
        database: {
          host: 'prod-db.internal',
          pool: { max: 40 },
          ssl: true,
        },
        cors: {
          origins: ['https://app.example.com', 'https://staging.example.com'],
        },
        features: {
          betaBilling: true,
        },
      },
      null,
      2
    ),
    doc3: JSON.stringify(
      {
        app: {
          region: 'eu-west-1',
        },
        database: {
          pool: { max: 60 },
        },
      },
      null,
      2
    ),
  },
  {
    id: 'package-json',
    label: 'package.json Override',
    mode: 'deep',
    arrayStrategy: 'concat-dedupe',
    useThird: false,
    doc1: JSON.stringify(
      {
        name: '@acme/web-app',
        version: '1.4.0',
        private: true,
        scripts: {
          dev: 'astro dev',
          build: 'astro build',
          lint: 'eslint .',
        },
        dependencies: {
          astro: '^7.5.0',
          react: '^18.3.1',
        },
        keywords: ['json', 'developer-tools', 'astro'],
      },
      null,
      2
    ),
    doc2: JSON.stringify(
      {
        version: '1.5.0',
        scripts: {
          build: 'astro build && node scripts/verify.mjs',
          typecheck: 'tsc --noEmit',
        },
        dependencies: {
          astro: '^7.5.2',
          tailwindcss: '^4.3.5',
        },
        keywords: ['astro', 'formatter', 'validator'],
      },
      null,
      2
    ),
    doc3: '',
  },
  {
    id: 'rfc7396-null',
    label: 'RFC 7396 Null Delete',
    mode: 'rfc7396',
    arrayStrategy: 'replace',
    useThird: false,
    doc1: JSON.stringify(
      {
        title: 'API Gateway Config',
        version: 2,
        author: {
          givenName: 'Ada',
          familyName: 'Lovelace',
        },
        legacyAuth: {
          basicEnabled: true,
          cookieDomain: 'old.example.com',
        },
        tags: ['v1', 'internal'],
        rateLimit: {
          requestsPerMin: 120,
          burst: 30,
          deprecatedHeader: 'X-Old-Limit',
        },
      },
      null,
      2
    ),
    doc2: JSON.stringify(
      {
        version: 3,
        author: {
          familyName: null,
          handle: '@ada',
        },
        legacyAuth: null,
        tags: ['v2', 'public'],
        rateLimit: {
          requestsPerMin: 600,
          deprecatedHeader: null,
        },
      },
      null,
      2
    ),
    doc3: '',
  },
  {
    id: 'three-layer',
    label: '3-Layer (Base → Staging → Prod)',
    mode: 'deep',
    arrayStrategy: 'merge-index',
    useThird: true,
    doc1: JSON.stringify(
      {
        env: 'base',
        logLevel: 'debug',
        retries: 2,
        endpoints: [
          { name: 'primary', timeoutMs: 2000, tls: false },
          { name: 'fallback', timeoutMs: 3000, tls: false },
        ],
      },
      null,
      2
    ),
    doc2: JSON.stringify(
      {
        env: 'staging',
        logLevel: 'info',
        endpoints: [
          { timeoutMs: 4000, tls: true },
          { timeoutMs: 5000 },
        ],
      },
      null,
      2
    ),
    doc3: JSON.stringify(
      {
        env: 'production',
        logLevel: 'warn',
        retries: 5,
        endpoints: [
          { host: 'api.example.com' },
          { host: 'api-eu.example.com', tls: true },
        ],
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

export function JsonMergeTool() {
  const [mode, setMode] = useState<MergeMode>('deep');
  const [arrayStrategy, setArrayStrategy] = useState<ArrayStrategy>('concat-dedupe');
  const [indent, setIndent] = useState<IndentOption>('2');
  const [useThird, setUseThird] = useState<boolean>(false);
  const [doc1, setDoc1] = useState<string>(PRESETS[0].doc1);
  const [doc2, setDoc2] = useState<string>(PRESETS[0].doc2);
  const [doc3, setDoc3] = useState<string>(PRESETS[0].doc3);
  const [showChanges, setShowChanges] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  const [notice, setNotice] = useState<string | null>(null);

  const merged = useMemo(() => {
    const inputs = useThird ? [doc1, doc2, doc3] : [doc1, doc2];
    const labels = useThird
      ? ['Base JSON (Doc 1)', 'Override JSON (Doc 2)', '3rd JSON (Doc 3)']
      : ['Base JSON (Doc 1)', 'Override JSON (Doc 2)'];

    if (inputs.every((s) => !s.trim())) {
      return { status: 'empty' as const, output: '', stats: null, error: null };
    }

    const parsedDocs: unknown[] = [];
    for (let i = 0; i < inputs.length; i += 1) {
      const trimmed = inputs[i].trim();
      if (!trimmed) {
        return {
          status: 'invalid' as const,
          output: '',
          stats: null,
          error: `${labels[i]} is empty. Enter valid JSON or remove the extra panel.`,
        };
      }
      try {
        parsedDocs.push(JSON.parse(trimmed));
      } catch (err) {
        return {
          status: 'invalid' as const,
          output: '',
          stats: null,
          error: `${labels[i]} error: ${err instanceof Error ? err.message : 'Invalid JSON'}`,
        };
      }
    }

    const { result, stats } = mergeDocuments(parsedDocs, mode, arrayStrategy);
    const space = indent === '0' ? undefined : Number(indent);
    return {
      status: 'valid' as const,
      output: JSON.stringify(result, null, space),
      stats,
      error: null,
    };
  }, [doc1, doc2, doc3, useThird, mode, arrayStrategy, indent]);

  const handleLoadPreset = (preset: MergePreset) => {
    setMode(preset.mode);
    setArrayStrategy(preset.arrayStrategy);
    setUseThird(preset.useThird);
    setDoc1(preset.doc1);
    setDoc2(preset.doc2);
    if (preset.doc3) {
      setDoc3(preset.doc3);
    } else if (preset.useThird) {
      setDoc3('{}');
    }
    setNotice(`Loaded "${preset.label}" preset.`);
  };

  const handleSwap = () => {
    setDoc1(doc2);
    setDoc2(doc1);
    setNotice('Swapped Doc 1 and Doc 2.');
  };

  const handleCopy = useCallback(async () => {
    if (!merged.output) return;
    const ok = await copyTextFallback(merged.output);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  }, [merged.output]);

  const handleDownload = useCallback(() => {
    if (!merged.output) return;
    const blob = new Blob([merged.output], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'merged.json';
    a.click();
    URL.revokeObjectURL(url);
  }, [merged.output]);

  const handleClear = () => {
    setDoc1('');
    setDoc2('');
    if (useThird) setDoc3('');
    setNotice(null);
  };

  const handleToggleThird = () => {
    if (!useThird && !doc3.trim()) {
      setDoc3('{\n  \n}');
    }
    setUseThird((prev) => !prev);
    setNotice(null);
  };

  return (
    <div className="space-y-3">
      {/* Mode switcher & Presets */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex flex-wrap rounded-lg p-0.5 border"
          style={{
            background: 'var(--bg-tertiary)',
            borderColor: 'var(--border-primary)',
          }}
          role="tablist"
          aria-label="JSON Merge mode"
        >
          {(
            [
              { id: 'deep', label: 'Deep Merge' },
              { id: 'rfc7396', label: 'RFC 7396 Merge Patch' },
              { id: 'shallow', label: 'Shallow Merge' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={mode === item.id}
              onClick={() => {
                setMode(item.id);
                setNotice(null);
              }}
              className="px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer"
              style={{
                background: mode === item.id ? 'var(--accent-primary)' : 'transparent',
                color: mode === item.id ? '#ffffff' : 'var(--text-secondary)',
              }}
            >
              {item.label}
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

      {/* Strategy & Formatting options */}
      <div
        className="flex flex-wrap items-center gap-3 px-3 py-2.5 rounded-lg border text-xs"
        style={{
          background: 'var(--bg-secondary)',
          borderColor: 'var(--border-primary)',
        }}
      >
        {mode === 'deep' ? (
          <label className="flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
            <span className="font-medium">Array Strategy:</span>
            <select
              value={arrayStrategy}
              onChange={(e) => setArrayStrategy(e.target.value as ArrayStrategy)}
              className="px-2 py-1 rounded text-xs cursor-pointer"
              style={{
                background: 'var(--bg-tertiary)',
                color: 'var(--text-primary)',
                border: '1px solid var(--border-primary)',
              }}
            >
              <option value="replace">Replace array</option>
              <option value="concat">Concatenate</option>
              <option value="concat-dedupe">Concatenate &amp; Deduplicate</option>
              <option value="merge-index">Merge by Index</option>
            </select>
          </label>
        ) : mode === 'rfc7396' ? (
          <span style={{ color: 'var(--text-secondary)' }}>
            <strong>RFC 7396:</strong> <code>null</code> values delete keys from the target object; arrays replace wholesale.
          </span>
        ) : (
          <span style={{ color: 'var(--text-secondary)' }}>
            <strong>Shallow Merge:</strong> Top-level keys from later objects overwrite earlier keys (like <code>Object.assign</code>).
          </span>
        )}

        <label className="flex items-center gap-2 ml-auto" style={{ color: 'var(--text-secondary)' }}>
          <span className="font-medium">Format:</span>
          <select
            value={indent}
            onChange={(e) => setIndent(e.target.value as IndentOption)}
            className="px-2 py-1 rounded text-xs cursor-pointer"
            style={{
              background: 'var(--bg-tertiary)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border-primary)',
            }}
          >
            <option value="2">2 Spaces</option>
            <option value="4">4 Spaces</option>
            <option value="0">Minified</option>
          </select>
        </label>

        <button
          type="button"
          onClick={handleToggleThird}
          className="btn-inline"
        >
          {useThird ? '− Remove 3rd JSON' : '+ Add 3rd JSON'}
        </button>
      </div>

      {/* Input JSON Editors */}
      <div
        className={`grid grid-cols-1 gap-4 ${
          useThird ? 'lg:grid-cols-3' : 'lg:grid-cols-2'
        }`}
      >
        <div className="min-w-0">
          <div className="editor-panel-header">
            <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
              Base JSON (Doc 1)
            </label>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Lowest priority
            </span>
          </div>
          <div className="editor-container">
            <LazyJsonEditor
              value={doc1}
              onChange={(val) => {
                setDoc1(val);
                setNotice(null);
              }}
              height="300px"
              language="json"
              onDrop={setDoc1}
            />
          </div>
        </div>

        <div className="min-w-0">
          <div className="editor-panel-header">
            <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
              {mode === 'rfc7396' ? 'Merge Patch (Doc 2)' : 'Override JSON (Doc 2)'}
            </label>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {useThird ? 'Middle priority' : 'Highest priority'}
            </span>
          </div>
          <div className="editor-container">
            <LazyJsonEditor
              value={doc2}
              onChange={(val) => {
                setDoc2(val);
                setNotice(null);
              }}
              height="300px"
              language="json"
              onDrop={setDoc2}
            />
          </div>
        </div>

        {useThird && (
          <div className="min-w-0">
            <div className="editor-panel-header">
              <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
                {mode === 'rfc7396' ? '2nd Merge Patch (Doc 3)' : 'Final Override (Doc 3)'}
              </label>
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Highest priority
              </span>
            </div>
            <div className="editor-container">
              <LazyJsonEditor
                value={doc3}
                onChange={(val) => {
                  setDoc3(val);
                  setNotice(null);
                }}
                height="300px"
                language="json"
                onDrop={setDoc3}
              />
            </div>
          </div>
        )}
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
          disabled={!merged.output}
          className="btn btn-primary !py-1.5 !px-3.5 !text-xs disabled:opacity-50"
        >
          {copied ? 'Copied!' : 'Copy Merged JSON'}
        </button>

        <button
          type="button"
          onClick={handleDownload}
          disabled={!merged.output}
          className="btn btn-secondary !py-1.5 !px-3 !text-xs disabled:opacity-50"
        >
          Download .json
        </button>

        <button
          type="button"
          onClick={handleSwap}
          className="btn btn-secondary !py-1.5 !px-3 !text-xs"
        >
          Swap Doc 1 ↔ Doc 2
        </button>

        {merged.stats && merged.stats.changes.length > 0 && (
          <button
            type="button"
            onClick={() => setShowChanges((prev) => !prev)}
            className="btn btn-secondary !py-1.5 !px-3 !text-xs"
          >
            {showChanges
              ? 'Hide Change Log'
              : `Inspect ${merged.stats.changes.length} Key Changes`}
          </button>
        )}

        <button
          type="button"
          onClick={handleClear}
          className="btn btn-secondary !py-1.5 !px-3 !text-xs ml-auto"
        >
          Clear
        </button>
      </div>

      {/* Transient Notice */}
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

      {/* Error */}
      {merged.error && (
        <div
          className="px-3.5 py-2.5 rounded-lg text-sm animate-fade-in"
          style={{
            background: 'rgba(239, 68, 68, 0.1)',
            color: 'var(--accent-red)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
          }}
        >
          {merged.error}
        </div>
      )}

      {/* Stats + Merged Output */}
      {merged.status === 'valid' && merged.stats && (
        <div className="space-y-3">
          <div
            className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg text-xs"
            style={{
              background: 'rgba(16, 185, 129, 0.1)',
              border: '1px solid rgba(16, 185, 129, 0.25)',
            }}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-sm" style={{ color: 'var(--accent-green)' }}>
                Merged {useThird ? '3' : '2'} JSON documents
              </span>
              <span
                className="px-2 py-0.5 rounded-full font-mono font-medium"
                style={{
                  background: 'rgba(16, 185, 129, 0.16)',
                  color: 'var(--accent-green)',
                }}
              >
                +{merged.stats.added} added
              </span>
              <span
                className="px-2 py-0.5 rounded-full font-mono font-medium"
                style={{
                  background: 'rgba(10, 132, 255, 0.16)',
                  color: 'var(--accent-blue)',
                }}
              >
                ~{merged.stats.overwritten} overwritten
              </span>
              <span
                className="px-2 py-0.5 rounded-full font-mono font-medium"
                style={{
                  background: 'rgba(239, 68, 68, 0.16)',
                  color: 'var(--accent-red)',
                }}
              >
                −{merged.stats.deleted} deleted
              </span>
            </div>
            <span style={{ color: 'var(--text-muted)' }}>
              {new TextEncoder().encode(merged.output).length.toLocaleString()} bytes
            </span>
          </div>

          {showChanges && merged.stats.changes.length > 0 && (
            <div className="card overflow-hidden">
              <div
                className="px-3.5 py-2 border-b text-xs font-semibold flex items-center justify-between"
                style={{
                  background: 'var(--bg-tertiary)',
                  borderColor: 'var(--border-primary)',
                  color: 'var(--text-primary)',
                }}
              >
                <span>Merge Change Summary</span>
                <span style={{ color: 'var(--text-muted)' }}>
                  {merged.stats.changes.length} paths modified
                </span>
              </div>
              <div
                className="divide-y max-h-60 overflow-y-auto"
                style={{ borderColor: 'var(--border-primary)' }}
              >
                {merged.stats.changes.map((ch) => {
                  const badgeStyle =
                    ch.kind === 'added'
                      ? { background: 'rgba(16, 185, 129, 0.16)', color: 'var(--accent-green)' }
                      : ch.kind === 'deleted'
                        ? { background: 'rgba(239, 68, 68, 0.16)', color: 'var(--accent-red)' }
                        : { background: 'rgba(10, 132, 255, 0.16)', color: 'var(--accent-blue)' };
                  return (
                    <div
                      key={ch.path}
                      className="px-3.5 py-2 text-xs flex flex-wrap items-center gap-2.5"
                    >
                      <span
                        className="px-1.5 py-0.5 rounded font-mono font-semibold uppercase text-[10px]"
                        style={badgeStyle}
                      >
                        {ch.kind}
                      </span>
                      <code className="font-mono" style={{ color: 'var(--text-primary)' }}>
                        {ch.path}
                      </code>
                      <span className="ml-auto font-mono" style={{ color: 'var(--text-secondary)' }}>
                        {ch.detail}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <div className="editor-panel-header">
              <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
                Merged JSON Output
              </label>
            </div>
            <div className="editor-container valid">
              <LazyJsonEditor
                value={merged.output}
                readOnly
                height="320px"
                language="json"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
