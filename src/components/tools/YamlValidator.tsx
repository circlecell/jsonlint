import {
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { loadAll, dump, YAMLException, CORE_SCHEMA, mergeTag } from 'js-yaml';
import copy from 'copy-to-clipboard';
import { LazyJsonEditor } from '@/components/react/LazyJsonEditor';

const YAML_SCHEMA = CORE_SCHEMA.withTags(mergeTag);

type IndentSpaces = 2 | 4;
type LineWidthOption = -1 | 80 | 100 | 120;
type QuoteStyleOption = 'single' | 'double';

export interface YamlValidatorProps {
  mode?: 'validate' | 'format';
}

interface YamlErrorDetail {
  reason: string;
  message: string;
  line: number;
  column: number;
  snippet: string;
}

interface YamlWarningDetail {
  code: 'TAB_CHARACTER' | 'MULTI_DOCUMENT' | 'PARSER_WARNING';
  message: string;
  line?: number;
}

interface YamlValidationResult {
  status: 'idle' | 'valid' | 'invalid';
  docs: unknown[];
  error: YamlErrorDetail | null;
  warnings: YamlWarningDetail[];
}

const SAMPLES: Record<string, { label: string; yaml: string }> = {
  kubernetes: {
    label: 'Kubernetes',
    yaml: `apiVersion: apps/v1
kind: Deployment
metadata:
  name: jsonlint-web
  namespace: production
  labels:
    app: jsonlint
    tier: frontend
spec:
  replicas: 3
  selector:
    matchLabels:
      app: jsonlint
  template:
    metadata:
      labels:
        app: jsonlint
    spec:
      containers:
        - name: web
          image: ghcr.io/jsonlint/web:3.0.0
          ports:
            - containerPort: 8080
          resources:
            requests:
              cpu: "100m"
              memory: "128Mi"
            limits:
              cpu: "500m"
              memory: "256Mi"
          readinessProbe:
            httpGet:
              path: /healthz
              port: 8080
            initialDelaySeconds: 5
            periodSeconds: 10`,
  },
  dockerCompose: {
    label: 'Docker Compose',
    yaml: `services:
  api:
    image: node:22-alpine
    working_dir: /app
    ports:
      - "3000:3000"
    environment:
      NODE_ENV: production
      DATABASE_URL: postgres://app:secret@db:5432/jsonlint
      REDIS_URL: redis://cache:6379
    depends_on:
      db:
        condition: service_healthy
      cache:
        condition: service_started
    restart: unless-stopped

  db:
    image: postgres:16-alpine
    environment:
      POSTGRES_USER: app
      POSTGRES_PASSWORD: secret
      POSTGRES_DB: jsonlint
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U app -d jsonlint"]
      interval: 10s
      timeout: 5s
      retries: 5

  cache:
    image: redis:7-alpine
    command: ["redis-server", "--appendonly", "yes"]

volumes:
  pgdata:`,
  },
  githubActions: {
    label: 'GitHub Actions',
    yaml: `name: Build and Verify
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

permissions:
  contents: read

jobs:
  verify:
    runs-on: ubuntu-latest
    strategy:
      matrix:
        node-version: [20, 22]
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: \${{ matrix.node-version }}
          cache: npm

      - name: Install dependencies
        run: npm ci

      - name: Typecheck and build
        run: |
          npm run typecheck
          npm run build`,
  },
};

const FORMAT_SAMPLES: Record<string, { label: string; yaml: string }> = {
  messyKubernetes: {
    label: 'Messy Kubernetes Manifest',
    yaml: `kind: Deployment
spec: {replicas: 3, selector: {matchLabels: {app: "jsonlint-api"}}, template: {metadata: {labels: {tier: "backend", app: "jsonlint-api"}}, spec: {containers: [{image: "ghcr.io/jsonlint/api:3.2.0", name: "api", ports: [{containerPort: 8080, name: "http"}], env: [{name: "LOG_FORMAT", value: "json"}, {name: "FEATURE_FLAG", value: "on"}, {name: "ERROR_BANNER", value: "Error: upstream gateway timeout while connecting to cluster"}], resources: {limits: {memory: "512Mi", cpu: "500m"}, requests: {memory: "128Mi", cpu: "100m"}}}]}}}
metadata: {namespace: production, name: jsonlint-api, labels: {env: prod, app: jsonlint-api}}
apiVersion: apps/v1`,
  },
  compactDockerCompose: {
    label: 'Compact Docker Compose',
    yaml: `volumes: {pgdata: null, redisdata: null}
services: {cache: {command: ["redis-server", "--appendonly", "yes"], image: "redis:7-alpine"}, web: {restart: "unless-stopped", depends_on: {db: {condition: "service_healthy"}, cache: {condition: "service_started"}}, ports: ["3000:3000", "8080:80"], environment: {NODE_ENV: "production", APP_DESC: "Client-side JSON, YAML, XML, and SQL validation toolkit running without backend storage", ENABLE_TELEMETRY: "no", API_URL: "https://api.example.com/v2"}, image: "node:22-alpine"}, db: {volumes: ["pgdata:/var/lib/postgresql/data"], environment: {POSTGRES_DB: "jsonlint", POSTGRES_PASSWORD: "secret", POSTGRES_USER: "app"}, image: "postgres:16-alpine"}}`,
  },
  unsortedGithubActions: {
    label: 'Unsorted GitHub Actions',
    yaml: `jobs:
  deploy:
    needs: [verify]
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        name: Checkout code
      - run: npm run deploy
        name: Deploy static assets
  verify:
    runs-on: ubuntu-latest
    strategy: {matrix: {node-version: ["20", "22"]}}
    steps:
      - uses: actions/checkout@v4
        name: Checkout repository
      - with: {cache: npm, node-version: "\${{ matrix.node-version }}"}
        uses: actions/setup-node@v4
        name: Setup Node.js
      - run: "npm ci && npm run typecheck && npm run build"
        name: Verify build pipeline
permissions: {contents: read}
"on": {pull_request: {branches: [main]}, push: {branches: [main]}}
name: CI and Static Deploy`,
  },
};

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(2)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function buildCaretSnippet(source: string, line: number, column: number): string {
  const lines = source.split(/\r\n|\r|\n/);
  const target = lines[line - 1] ?? '';
  const visible = target.slice(0, 200);
  const caretPos = Math.min(Math.max(column - 1, 0), visible.length);
  return `${visible}\n${' '.repeat(caretPos)}^`;
}

function validateYamlText(input: string): YamlValidationResult {
  if (!input.trim()) {
    return { status: 'idle', docs: [], error: null, warnings: [] };
  }

  const warnings: YamlWarningDetail[] = [];
  const lines = input.split(/\r\n|\r|\n/);

  // Detect tab indentation or tab characters
  const tabIndentLines: number[] = [];
  const otherTabLines: number[] = [];
  lines.forEach((line, idx) => {
    if (/^[ ]*\t/.test(line)) {
      tabIndentLines.push(idx + 1);
    } else if (line.includes('\t')) {
      otherTabLines.push(idx + 1);
    }
  });

  if (tabIndentLines.length > 0) {
    const preview = tabIndentLines.slice(0, 5).join(', ');
    const extra = tabIndentLines.length > 5 ? ` (+${tabIndentLines.length - 5} more)` : '';
    warnings.push({
      code: 'TAB_CHARACTER',
      line: tabIndentLines[0],
      message: `Tab indentation detected on line${tabIndentLines.length > 1 ? 's' : ''} ${preview}${extra}. YAML 1.2 forbids tabs for indentation—replace tabs with spaces.`,
    });
  } else if (otherTabLines.length > 0) {
    const preview = otherTabLines.slice(0, 5).join(', ');
    const extra = otherTabLines.length > 5 ? ` (+${otherTabLines.length - 5} more)` : '';
    warnings.push({
      code: 'TAB_CHARACTER',
      line: otherTabLines[0],
      message: `Tab character (\\t) found on line${otherTabLines.length > 1 ? 's' : ''} ${preview}${extra}. Consider replacing tabs with spaces to avoid parser incompatibilities.`,
    });
  }

  try {
    const docs = loadAll(input, { schema: YAML_SCHEMA });

    if (docs.length > 1) {
      warnings.push({
        code: 'MULTI_DOCUMENT',
        message: `Multi-document YAML stream detected (${docs.length} documents separated by ---). Format preserves document separators; Convert to JSON wraps documents in an array.`,
      });
    }

    return {
      status: 'valid',
      docs,
      error: null,
      warnings,
    };
  } catch (err) {
    if (err instanceof YAMLException || (err && typeof err === 'object' && 'mark' in err)) {
      const yamlErr = err as YAMLException;
      const line = yamlErr.mark ? yamlErr.mark.line + 1 : 1;
      const column = yamlErr.mark ? yamlErr.mark.column + 1 : 1;
      const reason = yamlErr.reason || yamlErr.message || 'Invalid YAML syntax';
      const snippet = buildCaretSnippet(input, line, column);
      return {
        status: 'invalid',
        docs: [],
        error: {
          reason,
          message: yamlErr.message,
          line,
          column,
          snippet,
        },
        warnings,
      };
    }

    return {
      status: 'invalid',
      docs: [],
      error: {
        reason: err instanceof Error ? err.message : 'Invalid YAML syntax',
        message: err instanceof Error ? err.message : 'Invalid YAML syntax',
        line: 1,
        column: 1,
        snippet: buildCaretSnippet(input, 1, 1),
      },
      warnings,
    };
  }
}

function countTopLevelKeys(docs: unknown[]): number {
  let count = 0;
  for (const doc of docs) {
    if (doc !== null && typeof doc === 'object' && !Array.isArray(doc)) {
      count += Object.keys(doc as Record<string, unknown>).length;
    }
  }
  return count;
}

export function YamlValidator({ mode = 'validate' }: YamlValidatorProps = {}) {
  const isFormatMode = mode === 'format';
  const activeSamples = isFormatMode ? FORMAT_SAMPLES : SAMPLES;
  const [input, setInput] = useState<string>(
    isFormatMode ? FORMAT_SAMPLES.messyKubernetes.yaml : SAMPLES.kubernetes.yaml
  );
  const [indentSpaces, setIndentSpaces] = useState<IndentSpaces>(2);
  const [sortKeys, setSortKeys] = useState(false);
  const [lineWidth, setLineWidth] = useState<LineWidthOption>(isFormatMode ? 80 : -1);
  const [quoteStyle, setQuoteStyle] = useState<QuoteStyleOption>('double');
  const [showJsonPane, setShowJsonPane] = useState(false);
  const [copiedYaml, setCopiedYaml] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const validation = useMemo(() => validateYamlText(input), [input]);

  const jsonOutput = useMemo(() => {
    if (validation.status !== 'valid') return '';
    if (validation.docs.length === 0) return 'null';
    const payload =
      validation.docs.length === 1 ? validation.docs[0] : validation.docs;
    try {
      return JSON.stringify(payload, null, 2);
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
    return {
      bytesFormatted: formatBytes(bytes),
      lines,
      docs: validation.docs.length,
      topLevelKeys: countTopLevelKeys(validation.docs),
    };
  }, [input, validation.docs]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  const handleValidateClick = useCallback(() => {
    if (!input.trim()) {
      setNotice('Paste or upload YAML to validate.');
      return;
    }
    if (validation.status === 'valid') {
      const docCount = validation.docs.length;
      setNotice(
        `Valid YAML 1.2 (${docCount} document${docCount === 1 ? '' : 's'}).`
      );
    }
  }, [input, validation]);

  const handleFormat = useCallback(
    (overrides?: {
      indent?: IndentSpaces;
      sortKeys?: boolean;
      lineWidth?: LineWidthOption;
      quoteStyle?: QuoteStyleOption;
    }) => {
      if (!input.trim()) {
        setNotice('Paste or upload YAML to format.');
        return;
      }
      if (validation.status !== 'valid') {
        if (validation.error) {
          setNotice(
            `Cannot format invalid YAML — fix syntax error at line ${validation.error.line}, col ${validation.error.column}.`
          );
        }
        return;
      }
      if (validation.docs.length === 0) {
        setNotice('No YAML data nodes to format (comments or whitespace only).');
        return;
      }
      const nextIndent = overrides?.indent ?? indentSpaces;
      const nextSortKeys = overrides?.sortKeys ?? sortKeys;
      const nextLineWidth = overrides?.lineWidth ?? lineWidth;
      const nextQuoteStyle = overrides?.quoteStyle ?? quoteStyle;
      try {
        const hadComments = /(^|\s)#/.test(input);
        const formattedDocs = validation.docs.map((doc) =>
          dump(doc, {
            indent: nextIndent,
            sortKeys: nextSortKeys,
            lineWidth: nextLineWidth,
            quoteStyle: nextQuoteStyle,
            noRefs: true,
          }).trimEnd()
        );
        const result = formattedDocs.join('\n---\n') + '\n';
        setInput(result);
        setNotice(
          hadComments
            ? `Formatted YAML with ${nextIndent}-space indentation (note: inline comments are stripped during AST formatting).`
            : `Formatted YAML with ${nextIndent}-space indentation${nextSortKeys ? ', sorted keys' : ''}${isFormatMode ? `, ${nextQuoteStyle} quotes` : ''}.`
        );
      } catch (e) {
        setNotice(
          `Unable to format YAML: ${e instanceof Error ? e.message : 'Unknown error'}`
        );
      }
    },
    [validation, input, indentSpaces, sortKeys, lineWidth, quoteStyle, isFormatMode]
  );

  const handleConvertToJson = useCallback(() => {
    setShowJsonPane(true);
    if (validation.status === 'valid') {
      setNotice('Converted YAML to formatted JSON.');
    }
  }, [validation.status]);

  const handleCopyYaml = useCallback(async () => {
    if (!input) return;
    try {
      await navigator.clipboard.writeText(input);
    } catch {
      copy(input);
    }
    setCopiedYaml(true);
    setTimeout(() => setCopiedYaml(false), 2000);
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

  const handleDownloadYaml = useCallback(() => {
    if (!input.trim()) return;
    const blob = new Blob([input], { type: 'text/yaml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = isFormatMode ? 'formatted.yaml' : 'config.yaml';
    a.click();
    URL.revokeObjectURL(url);
  }, [input, isFormatMode]);

  const handleDownloadJson = useCallback(() => {
    if (!jsonOutput) return;
    const blob = new Blob([jsonOutput], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'converted.json';
    a.click();
    URL.revokeObjectURL(url);
  }, [jsonOutput]);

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

  const handleContainerDrop = (e: DragEvent<HTMLDivElement>) => {
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    if (/\.(ya?ml|txt)$/i.test(file.name) || file.type.includes('yaml') || file.type === 'text/plain') {
      e.preventDefault();
      e.stopPropagation();
      const reader = new FileReader();
      reader.onload = (ev) => {
        const content = ev.target?.result;
        if (typeof content === 'string') {
          setInput(content);
          setNotice(`Loaded ${file.name}`);
        }
      };
      reader.readAsText(file);
    }
  };

  const handleLoadSample = (key: string) => {
    const sample = activeSamples[key];
    if (!sample) return;
    setInput(sample.yaml);
    setNotice(
      isFormatMode
        ? `Loaded ${sample.label} — click Format / Beautify YAML.`
        : `Loaded ${sample.label} YAML sample.`
    );
  };

  const handleClear = () => {
    setInput('');
    setNotice(null);
  };

  return (
    <div className="space-y-3">
      {/* Sample presets bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
            Samples:
          </span>
          {Object.entries(activeSamples).map(([key, sample]) => (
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
            accept=".yaml,.yml,text/yaml,application/x-yaml,.txt"
            onChange={handleFileUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="btn-inline"
          >
            Upload .yaml
          </button>
          <button
            type="button"
            onClick={handleDownloadYaml}
            disabled={!input.trim()}
            className="btn-inline"
          >
            Download
          </button>
          <button
            type="button"
            onClick={handleCopyYaml}
            disabled={!input.trim()}
            className="btn-inline"
          >
            {copiedYaml ? 'Copied!' : 'Copy'}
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
                {isFormatMode ? 'YAML Editor' : 'YAML Input'}
              </label>
              {validation.status === 'valid' && (
                <span
                  className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                  style={{
                    background: 'var(--status-valid-bg)',
                    color: 'var(--accent-green)',
                  }}
                >
                  Valid YAML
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
              Drop <code>.yaml</code> or <code>.yml</code>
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
              language="yaml"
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
                    : '// Fix YAML syntax errors to preview JSON output'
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
        {isFormatMode ? (
          <>
            <button
              type="button"
              onClick={() => handleFormat()}
              className="btn btn-primary"
            >
              <FormatIcon className="w-4 h-4" />
              Format / Beautify YAML
            </button>

            <select
              value={indentSpaces}
              onChange={(e) => {
                const next = Number(e.target.value) as IndentSpaces;
                setIndentSpaces(next);
                if (validation.status === 'valid' && input.trim()) {
                  handleFormat({ indent: next });
                }
              }}
              className="px-2.5 py-2 text-sm rounded-lg border cursor-pointer"
              style={{
                background: 'var(--bg-tertiary)',
                borderColor: 'var(--border-primary)',
                color: 'var(--text-primary)',
              }}
              aria-label="YAML indentation spaces"
            >
              <option value={2}>2 spaces</option>
              <option value={4}>4 spaces</option>
            </select>

            <select
              value={lineWidth}
              onChange={(e) => {
                const next = Number(e.target.value) as LineWidthOption;
                setLineWidth(next);
                if (validation.status === 'valid' && input.trim()) {
                  handleFormat({ lineWidth: next });
                }
              }}
              className="px-2.5 py-2 text-sm rounded-lg border cursor-pointer"
              style={{
                background: 'var(--bg-tertiary)',
                borderColor: 'var(--border-primary)',
                color: 'var(--text-primary)',
              }}
              aria-label="YAML line width"
            >
              <option value={80}>Width: 80</option>
              <option value={100}>Width: 100</option>
              <option value={120}>Width: 120</option>
              <option value={-1}>No wrap</option>
            </select>

            <select
              value={quoteStyle}
              onChange={(e) => {
                const next = e.target.value as QuoteStyleOption;
                setQuoteStyle(next);
                if (validation.status === 'valid' && input.trim()) {
                  handleFormat({ quoteStyle: next });
                }
              }}
              className="px-2.5 py-2 text-sm rounded-lg border cursor-pointer"
              style={{
                background: 'var(--bg-tertiary)',
                borderColor: 'var(--border-primary)',
                color: 'var(--text-primary)',
              }}
              aria-label="YAML string quoting style"
            >
              <option value="double">Double quotes (&quot;)</option>
              <option value="single">Single quotes (&apos;)</option>
            </select>

            <label
              className="flex items-center gap-1.5 text-sm cursor-pointer select-none px-1"
              style={{ color: 'var(--text-secondary)' }}
            >
              <input
                type="checkbox"
                checked={sortKeys}
                onChange={(e) => {
                  const next = e.target.checked;
                  setSortKeys(next);
                  if (validation.status === 'valid' && input.trim()) {
                    handleFormat({ sortKeys: next });
                  }
                }}
                className="rounded cursor-pointer"
              />
              Sort Keys
            </label>

            <button
              type="button"
              onClick={handleValidateClick}
              disabled={!input.trim()}
              className="btn btn-secondary disabled:opacity-50"
            >
              Validate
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
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={handleValidateClick}
              className="btn btn-primary"
            >
              <CheckIcon className="w-4 h-4" />
              Validate YAML
            </button>

            <button
              type="button"
              onClick={() => handleFormat()}
              disabled={validation.status !== 'valid'}
              className="btn btn-secondary disabled:opacity-50"
            >
              Format / Prettify
            </button>

            <select
              value={indentSpaces}
              onChange={(e) => setIndentSpaces(Number(e.target.value) as IndentSpaces)}
              className="px-2.5 py-2 text-sm rounded-lg border cursor-pointer"
              style={{
                background: 'var(--bg-tertiary)',
                borderColor: 'var(--border-primary)',
                color: 'var(--text-primary)',
              }}
              aria-label="YAML indentation spaces"
            >
              <option value={2}>2 spaces</option>
              <option value={4}>4 spaces</option>
            </select>

            <label
              className="flex items-center gap-1.5 text-sm cursor-pointer select-none px-1"
              style={{ color: 'var(--text-secondary)' }}
            >
              <input
                type="checkbox"
                checked={sortKeys}
                onChange={(e) => setSortKeys(e.target.checked)}
                className="rounded cursor-pointer"
              />
              Sort Keys
            </label>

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
          </>
        )}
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

      {/* Valid status banner */}
      {validation.status === 'valid' && (
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5 rounded-lg text-sm animate-fade-in"
          style={{
            background: 'rgba(16, 185, 129, 0.1)',
            border: '1px solid rgba(16, 185, 129, 0.25)',
          }}
        >
          <CheckCircleIcon className="w-4 h-4 text-accent-green shrink-0" />
          <span className="font-medium text-accent-green">Valid YAML 1.2</span>
          {stats && (
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {stats.docs} document{stats.docs === 1 ? '' : 's'} •{' '}
              {stats.topLevelKeys} top-level key{stats.topLevelKeys === 1 ? '' : 's'} •{' '}
              {stats.lines.toLocaleString()} lines • {stats.bytesFormatted}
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
            <span className="font-semibold text-accent-red">Invalid YAML</span>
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
          {validation.error.snippet && (
            <pre
              className="p-2.5 rounded text-xs font-mono overflow-x-auto"
              style={{
                background: 'var(--bg-secondary)',
                color: 'var(--text-primary)',
                border: '1px solid var(--border-primary)',
              }}
            >
              {validation.error.snippet}
            </pre>
          )}
        </div>
      )}

      {/* Warnings (tabs, multi-doc streams, parser warnings) */}
      {validation.warnings.length > 0 && (
        <div
          className="space-y-2 px-3.5 py-3 rounded-lg animate-fade-in"
          style={{
            background: 'rgba(245, 158, 11, 0.1)',
            border: '1px solid rgba(245, 158, 11, 0.25)',
          }}
        >
          <div className="flex items-center gap-2 text-sm">
            <WarningIcon className="w-4 h-4 text-accent-amber shrink-0" />
            <span className="font-medium text-accent-amber">
              {validation.warnings.length} Notice
              {validation.warnings.length === 1 ? '' : 's'} &amp; Warning
              {validation.warnings.length === 1 ? '' : 's'}
            </span>
          </div>
          <ul className="space-y-1.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
            {validation.warnings.map((w, idx) => (
              <li key={`${w.code}-${idx}`} className="flex items-start gap-2">
                <span
                  className="font-mono px-1.5 py-0.5 rounded text-[11px] shrink-0"
                  style={{
                    background: 'var(--bg-tertiary)',
                    color: 'var(--accent-amber)',
                  }}
                >
                  {w.code === 'TAB_CHARACTER'
                    ? 'TABS'
                    : w.code === 'MULTI_DOCUMENT'
                      ? 'MULTI-DOC'
                      : 'WARN'}
                </span>
                <span>
                  {w.message}
                  {w.line ? ` (line ${w.line})` : ''}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function FormatIcon({ className }: { className?: string }) {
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
      <line x1="21" y1="6" x2="3" y2="6" />
      <line x1="21" y1="12" x2="9" y2="12" />
      <line x1="21" y1="18" x2="7" y2="18" />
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
