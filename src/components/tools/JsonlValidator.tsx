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

type ToolTab = 'jsonl' | 'array-to-jsonl';
type ConversionFormat = 'json-array' | 'csv' | 'compact-jsonl';

interface LineValidationError {
  lineNumber: number;
  column: number;
  code: string;
  severity: 'error' | 'warning';
  message: string;
  hint: string | null;
  snippet: string;
  caret: string;
}

interface LineRecord {
  lineNumber: number;
  raw: string;
  valid: boolean;
  value?: unknown;
  errors: LineValidationError[];
  warnings: LineValidationError[];
}

interface JsonlAnalysis {
  totalLines: number;
  nonEmptyLines: number;
  validCount: number;
  invalidCount: number;
  warningCount: number;
  totalBytes: number;
  bytesFormatted: string;
  records: LineRecord[];
  errors: LineValidationError[];
  warnings: LineValidationError[];
  validValues: unknown[];
  looksLikePrettyJson: boolean;
  hasBom: boolean;
}

const PRESETS: Record<string, { label: string; description: string; content: string }> = {
  openaiBatch: {
    label: 'OpenAI Batch API',
    description: 'Chat Completions batch requests',
    content: [
      JSON.stringify({
        custom_id: 'req-001',
        method: 'POST',
        url: '/v1/chat/completions',
        body: {
          model: 'gpt-4o-mini',
          temperature: 0.2,
          max_tokens: 256,
          messages: [
            { role: 'system', content: 'Classify the customer support ticket into billing, bug, or feature.' },
            { role: 'user', content: 'My invoice PDF still shows last month address.' },
          ],
        },
      }),
      JSON.stringify({
        custom_id: 'req-002',
        method: 'POST',
        url: '/v1/chat/completions',
        body: {
          model: 'gpt-4o-mini',
          temperature: 0.2,
          max_tokens: 256,
          messages: [
            { role: 'system', content: 'Classify the customer support ticket into billing, bug, or feature.' },
            { role: 'user', content: 'Export to CSV crashes when a field contains a double quote.' },
          ],
        },
      }),
      JSON.stringify({
        custom_id: 'req-003',
        method: 'POST',
        url: '/v1/chat/completions',
        body: {
          model: 'gpt-4o-mini',
          temperature: 0.2,
          max_tokens: 256,
          messages: [
            { role: 'system', content: 'Classify the customer support ticket into billing, bug, or feature.' },
            { role: 'user', content: 'Can we add webhook retries with exponential backoff?' },
          ],
        },
      }),
      JSON.stringify({
        custom_id: 'req-004',
        method: 'POST',
        url: '/v1/chat/completions',
        body: {
          model: 'gpt-4o-mini',
          temperature: 0.2,
          max_tokens: 256,
          messages: [
            { role: 'system', content: 'Classify the customer support ticket into billing, bug, or feature.' },
            { role: 'user', content: 'Need to switch our annual plan from 10 seats to 25 seats.' },
          ],
        },
      }),
    ].join('\n'),
  },
  llmFineTuning: {
    label: 'LLM Fine-Tuning',
    description: 'Supervised chat training examples',
    content: [
      JSON.stringify({
        messages: [
          { role: 'system', content: 'You are a concise SQL assistant that outputs read-only PostgreSQL queries.' },
          { role: 'user', content: 'Count active users who signed up in the last 30 days.' },
          { role: 'assistant', content: "SELECT COUNT(*) FROM users WHERE active = TRUE AND created_at >= NOW() - INTERVAL '30 days';" },
        ],
      }),
      JSON.stringify({
        messages: [
          { role: 'system', content: 'You are a concise SQL assistant that outputs read-only PostgreSQL queries.' },
          { role: 'user', content: 'Find the top 5 customers by total paid invoice amount.' },
          { role: 'assistant', content: "SELECT customer_id, SUM(amount_cents) AS total_cents FROM invoices WHERE status = 'paid' GROUP BY customer_id ORDER BY total_cents DESC LIMIT 5;" },
        ],
      }),
      JSON.stringify({
        messages: [
          { role: 'system', content: 'You are a concise SQL assistant that outputs read-only PostgreSQL queries.' },
          { role: 'user', content: 'List organizations that have no active API keys.' },
          { role: 'assistant', content: 'SELECT o.id, o.name FROM organizations o LEFT JOIN api_keys k ON k.org_id = o.id AND k.revoked_at IS NULL WHERE k.id IS NULL;' },
        ],
      }),
      JSON.stringify({
        messages: [
          { role: 'system', content: 'You are a concise SQL assistant that outputs read-only PostgreSQL queries.' },
          { role: 'user', content: 'Average API latency by endpoint over the past 24 hours.' },
          { role: 'assistant', content: "SELECT endpoint, ROUND(AVG(latency_ms)::numeric, 2) AS avg_ms FROM request_logs WHERE created_at >= NOW() - INTERVAL '24 hours' GROUP BY endpoint ORDER BY avg_ms DESC;" },
        ],
      }),
    ].join('\n'),
  },
  appLogs: {
    label: 'App Logs (NDJSON)',
    description: 'Structured production log stream',
    content: [
      JSON.stringify({
        ts: '2026-12-16T14:21:03.118Z',
        level: 'info',
        service: 'api-gateway',
        request_id: 'req_9f8a12c0',
        method: 'POST',
        path: '/v2/orders',
        status: 201,
        latency_ms: 42,
        region: 'us-east-1',
      }),
      JSON.stringify({
        ts: '2026-12-16T14:21:03.409Z',
        level: 'info',
        service: 'billing-worker',
        request_id: 'req_9f8a12c0',
        event: 'payment.authorized',
        amount_cents: 4900,
        currency: 'USD',
        latency_ms: 118,
      }),
      JSON.stringify({
        ts: '2026-12-16T14:21:04.015Z',
        level: 'warn',
        service: 'rate-limiter',
        request_id: 'req_9f8a12d4',
        client_ip: '203.0.113.42',
        remaining: 3,
        limit: 100,
        msg: 'Client approaching burst quota',
      }),
      JSON.stringify({
        ts: '2026-12-16T14:21:05.782Z',
        level: 'error',
        service: 'webhook-dispatcher',
        request_id: 'req_9f8a12f1',
        target_host: 'hooks.partner.example',
        status: 504,
        attempt: 3,
        retry_in_sec: 60,
        msg: 'Upstream webhook timed out after 5000ms',
      }),
      JSON.stringify({
        ts: '2026-12-16T14:21:06.104Z',
        level: 'info',
        service: 'api-gateway',
        request_id: 'req_9f8a1302',
        method: 'GET',
        path: '/v2/health',
        status: 200,
        latency_ms: 3,
        region: 'us-east-1',
      }),
    ].join('\n'),
  },
  brokenSample: {
    label: 'Broken JSONL (Demo)',
    description: 'Sample with syntax errors across lines',
    content: [
      '{"id": 1, "event": "signup", "plan": "pro"}',
      '{"id": 2, "event": "checkout", "amount": 49.99,}',
      "{'id': 3, 'event': 'renewal', 'active': True}",
      '{"id": 4, "event": "upgrade", "seats": 10}',
      '{"id": 5, "event": "cancel", "reason": "unterminated string}',
    ].join('\n'),
  },
};

const SAMPLE_JSON_ARRAY = JSON.stringify(
  [
    { id: 101, name: 'Ada Lovelace', role: 'admin', active: true },
    { id: 102, name: 'Grace Hopper', role: 'engineer', active: true },
    { id: 103, name: 'Alan Turing', role: 'researcher', active: false },
  ],
  null,
  2
);

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(2)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function getUtf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return text.length;
}

function makeSnippet(rawLine: string, column: number): { snippet: string; caret: string } {
  const maxLen = 140;
  const colIdx = Math.max(column - 1, 0);
  if (rawLine.length <= maxLen) {
    return {
      snippet: rawLine,
      caret: `${' '.repeat(Math.min(colIdx, rawLine.length))}^`,
    };
  }
  const windowStart = Math.max(0, colIdx - 50);
  const windowEnd = Math.min(rawLine.length, windowStart + maxLen);
  const prefix = windowStart > 0 ? '…' : '';
  const suffix = windowEnd < rawLine.length ? '…' : '';
  const snippet = `${prefix}${rawLine.slice(windowStart, windowEnd)}${suffix}`;
  const caretOffset = colIdx - windowStart + (windowStart > 0 ? 1 : 0);
  return {
    snippet,
    caret: `${' '.repeat(Math.max(0, Math.min(caretOffset, snippet.length)))}^`,
  };
}

function analyzeJsonl(input: string): JsonlAnalysis {
  const totalBytes = getUtf8ByteLength(input);
  const bytesFormatted = formatBytes(totalBytes);
  if (!input.length) {
    return {
      totalLines: 0,
      nonEmptyLines: 0,
      validCount: 0,
      invalidCount: 0,
      warningCount: 0,
      totalBytes: 0,
      bytesFormatted: '0 B',
      records: [],
      errors: [],
      warnings: [],
      validValues: [],
      looksLikePrettyJson: false,
      hasBom: false,
    };
  }

  const hasBom = input.charCodeAt(0) === 0xfeff;
  const rawLines = input.split(/\r\n|\r|\n/);
  const records: LineRecord[] = [];
  const allErrors: LineValidationError[] = [];
  const allWarnings: LineValidationError[] = [];
  const validValues: unknown[] = [];

  let nonEmptyLines = 0;
  let validCount = 0;
  let invalidCount = 0;

  for (let idx = 0; idx < rawLines.length; idx++) {
    const rawLine = rawLines[idx];
    const lineNumber = idx + 1;

    if (!rawLine.trim()) {
      continue;
    }

    nonEmptyLines++;
    const result = lint(rawLine, { mode: 'strict' });
    const lineErrors: LineValidationError[] = [];
    const lineWarnings: LineValidationError[] = [];

    for (const d of result.diagnostics) {
      const { snippet, caret } = makeSnippet(rawLine, d.column);
      const entry: LineValidationError = {
        lineNumber,
        column: d.column,
        code: d.code,
        severity: d.severity,
        message: d.message,
        hint: d.hint ?? null,
        snippet,
        caret,
      };
      if (d.severity === 'error') {
        lineErrors.push(entry);
        allErrors.push(entry);
      } else {
        lineWarnings.push(entry);
        allWarnings.push(entry);
      }
    }

    if (result.ok) {
      try {
        const parsed = JSON.parse(rawLine);
        validCount++;
        validValues.push(parsed);
        records.push({
          lineNumber,
          raw: rawLine,
          valid: true,
          value: parsed,
          errors: [],
          warnings: lineWarnings,
        });
      } catch (e) {
        invalidCount++;
        const { snippet, caret } = makeSnippet(rawLine, 1);
        const fallback: LineValidationError = {
          lineNumber,
          column: 1,
          code: 'E001',
          severity: 'error',
          message: e instanceof Error ? e.message : 'Unable to parse JSON line',
          hint: null,
          snippet,
          caret,
        };
        lineErrors.push(fallback);
        allErrors.push(fallback);
        records.push({
          lineNumber,
          raw: rawLine,
          valid: false,
          errors: lineErrors,
          warnings: lineWarnings,
        });
      }
    } else {
      invalidCount++;
      records.push({
        lineNumber,
        raw: rawLine,
        valid: false,
        errors: lineErrors,
        warnings: lineWarnings,
      });
    }
  }

  let looksLikePrettyJson = false;
  if (invalidCount > 0 && validCount === 0 && nonEmptyLines > 1) {
    try {
      JSON.parse(input.replace(/^\uFEFF/, ''));
      looksLikePrettyJson = true;
    } catch {
      looksLikePrettyJson = false;
    }
  }

  return {
    totalLines: rawLines.length,
    nonEmptyLines,
    validCount,
    invalidCount,
    warningCount: allWarnings.length,
    totalBytes,
    bytesFormatted,
    records,
    errors: allErrors,
    warnings: allWarnings,
    validValues,
    looksLikePrettyJson,
    hasBom,
  };
}

function escapeCsvCell(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n') || value.includes('\r')) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function valuesToCsv(values: unknown[]): string {
  if (values.length === 0) return '';

  const hasObjects = values.some(
    (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
  );

  if (!hasObjects) {
    const rows = ['value'];
    for (const v of values) {
      if (v === null || v === undefined) {
        rows.push('');
      } else if (typeof v === 'object') {
        rows.push(escapeCsvCell(JSON.stringify(v)));
      } else {
        rows.push(escapeCsvCell(String(v)));
      }
    }
    return rows.join('\n');
  }

  const keySet = new Set<string>();
  let hasNonObjectRow = false;
  for (const v of values) {
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      for (const k of Object.keys(v as Record<string, unknown>)) {
        keySet.add(k);
      }
    } else {
      hasNonObjectRow = true;
    }
  }
  if (hasNonObjectRow) {
    keySet.add('_value');
  }

  const headers = Array.from(keySet);
  const rows: string[] = [headers.map(escapeCsvCell).join(',')];

  for (const v of values) {
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      const obj = v as Record<string, unknown>;
      const row = headers.map((header) => {
        const cell = obj[header];
        if (cell === null || cell === undefined) return '';
        if (typeof cell === 'object') return escapeCsvCell(JSON.stringify(cell));
        return escapeCsvCell(String(cell));
      });
      rows.push(row.join(','));
    } else {
      const row = headers.map((header) => {
        if (header !== '_value') return '';
        if (v === null || v === undefined) return '';
        if (typeof v === 'object') return escapeCsvCell(JSON.stringify(v));
        return escapeCsvCell(String(v));
      });
      rows.push(row.join(','));
    }
  }

  return rows.join('\n');
}

export function JsonlValidator() {
  const [activeTab, setActiveTab] = useState<ToolTab>('jsonl');
  const [input, setInput] = useState<string>(PRESETS.openaiBatch.content);
  const [arrayInput, setArrayInput] = useState<string>(SAMPLE_JSON_ARRAY);
  const [selectedConversion, setSelectedConversion] = useState<ConversionFormat | null>(null);
  const [focusedErrorLine, setFocusedErrorLine] = useState<number | null>(null);
  const [copiedInput, setCopiedInput] = useState(false);
  const [copiedOutput, setCopiedOutput] = useState(false);
  const [copiedArrayOut, setCopiedArrayOut] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const analysis = useMemo(() => analyzeJsonl(input), [input]);

  // Reverse conversion: JSON Array -> JSONL
  const arrayConversion = useMemo<{
    status: 'idle' | 'valid' | 'invalid';
    jsonl: string;
    itemCount: number;
    wasSingleObject: boolean;
    diagnostics: LintDiagnostic[];
    errorMsg: string | null;
  }>(() => {
    if (!arrayInput.trim()) {
      return {
        status: 'idle',
        jsonl: '',
        itemCount: 0,
        wasSingleObject: false,
        diagnostics: [],
        errorMsg: null,
      };
    }

    const lintRes = lint(arrayInput, { mode: 'strict' });
    if (!lintRes.ok) {
      const firstErr = lintRes.diagnostics.find((d) => d.severity === 'error');
      return {
        status: 'invalid',
        jsonl: '',
        itemCount: 0,
        wasSingleObject: false,
        diagnostics: lintRes.diagnostics,
        errorMsg: firstErr?.message ?? 'Invalid JSON input',
      };
    }

    try {
      const parsed = JSON.parse(arrayInput);
      if (Array.isArray(parsed)) {
        const lines = parsed.map((item) => JSON.stringify(item));
        return {
          status: 'valid',
          jsonl: lines.join('\n'),
          itemCount: parsed.length,
          wasSingleObject: false,
          diagnostics: lintRes.diagnostics,
          errorMsg: null,
        };
      }
      return {
        status: 'valid',
        jsonl: JSON.stringify(parsed),
        itemCount: 1,
        wasSingleObject: true,
        diagnostics: lintRes.diagnostics,
        errorMsg: null,
      };
    } catch (e) {
      return {
        status: 'invalid',
        jsonl: '',
        itemCount: 0,
        wasSingleObject: false,
        diagnostics: lintRes.diagnostics,
        errorMsg: e instanceof Error ? e.message : 'Unable to parse JSON',
      };
    }
  }, [arrayInput]);

  // Forward conversion output for JSONL tab
  const conversionOutput = useMemo<{
    content: string;
    label: string;
    language: 'json' | 'plaintext';
    filename: string;
    mimeType: string;
  } | null>(() => {
    if (!selectedConversion || analysis.validValues.length === 0) return null;

    if (selectedConversion === 'json-array') {
      return {
        content: JSON.stringify(analysis.validValues, null, 2),
        label: `JSON Array (${analysis.validValues.length} ${analysis.validValues.length === 1 ? 'record' : 'records'})`,
        language: 'json',
        filename: 'converted.json',
        mimeType: 'application/json;charset=utf-8',
      };
    }

    if (selectedConversion === 'csv') {
      return {
        content: valuesToCsv(analysis.validValues),
        label: `CSV Output (${analysis.validValues.length} ${analysis.validValues.length === 1 ? 'row' : 'rows'})`,
        language: 'plaintext',
        filename: 'converted.csv',
        mimeType: 'text/csv;charset=utf-8',
      };
    }

    return {
      content: analysis.validValues.map((v) => JSON.stringify(v)).join('\n'),
      label: `Compact Valid JSONL (${analysis.validValues.length} ${analysis.validValues.length === 1 ? 'line' : 'lines'})`,
      language: 'plaintext',
      filename: 'compacted.jsonl',
      mimeType: 'application/x-ndjson;charset=utf-8',
    };
  }, [selectedConversion, analysis.validValues]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  const activeErrorLine = useMemo(() => {
    if (focusedErrorLine !== null) return focusedErrorLine;
    return analysis.errors[0]?.lineNumber ?? null;
  }, [focusedErrorLine, analysis.errors]);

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

  const downloadText = useCallback((content: string, filename: string, mimeType: string) => {
    if (!content) return;
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }, []);

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const content = ev.target?.result;
      if (typeof content === 'string') {
        if (activeTab === 'array-to-jsonl') {
          setArrayInput(content);
        } else {
          setInput(content);
          setFocusedErrorLine(null);
        }
        setNotice(`Loaded ${file.name} (${formatBytes(file.size)})`);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleDropFile = (e: DragEvent<HTMLDivElement>) => {
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    if (
      /\.(jsonl|ndjson|json|txt|log)$/i.test(file.name) ||
      file.type.includes('json') ||
      file.type === 'text/plain'
    ) {
      e.preventDefault();
      e.stopPropagation();
      const reader = new FileReader();
      reader.onload = (ev) => {
        const content = ev.target?.result;
        if (typeof content === 'string') {
          if (activeTab === 'array-to-jsonl') {
            setArrayInput(content);
          } else {
            setInput(content);
            setFocusedErrorLine(null);
          }
          setNotice(`Loaded ${file.name} (${formatBytes(file.size)})`);
        }
      };
      reader.readAsText(file);
    }
  };

  const handleLoadPreset = (key: keyof typeof PRESETS) => {
    setActiveTab('jsonl');
    setInput(PRESETS[key].content);
    setFocusedErrorLine(null);
    setNotice(`Loaded ${PRESETS[key].label} preset.`);
  };

  const handleConvertClick = (fmt: ConversionFormat) => {
    if (analysis.validValues.length === 0) {
      setNotice('Fix JSONL errors first so at least one valid JSON line can be converted.');
      return;
    }
    setSelectedConversion(fmt);
    if (fmt === 'json-array') {
      setNotice(`Converted ${analysis.validValues.length} valid lines to a JSON array.`);
    } else if (fmt === 'csv') {
      setNotice(`Converted ${analysis.validValues.length} valid lines to CSV.`);
    } else {
      setNotice(`Compacted ${analysis.validValues.length} valid JSONL lines.`);
    }
  };

  const handleSendToArrayTab = () => {
    setArrayInput(input.replace(/^\uFEFF/, ''));
    setActiveTab('array-to-jsonl');
    setNotice('Switched to JSON Array → JSONL converter with your current input.');
  };

  const handleOpenGeneratedInValidator = () => {
    if (!arrayConversion.jsonl) return;
    setInput(arrayConversion.jsonl);
    setFocusedErrorLine(null);
    setSelectedConversion(null);
    setActiveTab('jsonl');
    setNotice(`Loaded ${arrayConversion.itemCount} generated JSONL lines into validator.`);
  };

  const handleStripBom = () => {
    setInput((prev) => prev.replace(/^\uFEFF/, ''));
    setNotice('Removed leading UTF-8 BOM (U+FEFF).');
  };

  const statusState: 'idle' | 'valid' | 'invalid' =
    analysis.nonEmptyLines === 0
      ? 'idle'
      : analysis.invalidCount === 0
        ? 'valid'
        : 'invalid';

  const arrayFirstError = arrayConversion.diagnostics.find((d) => d.severity === 'error');

  return (
    <div className="space-y-3">
      {/* Mode switcher + presets + quick file controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex rounded-lg p-0.5 border"
          style={{
            background: 'var(--bg-secondary)',
            borderColor: 'var(--border-primary)',
          }}
          role="tablist"
          aria-label="JSONL tool mode"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'jsonl'}
            onClick={() => setActiveTab('jsonl')}
            className="px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer"
            style={
              activeTab === 'jsonl'
                ? { background: 'var(--accent-primary)', color: '#fff' }
                : { color: 'var(--text-secondary)' }
            }
          >
            Validate &amp; Convert JSONL
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'array-to-jsonl'}
            onClick={() => setActiveTab('array-to-jsonl')}
            className="px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer"
            style={
              activeTab === 'array-to-jsonl'
                ? { background: 'var(--accent-primary)', color: '#fff' }
                : { color: 'var(--text-secondary)' }
            }
          >
            JSON Array → JSONL
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".jsonl,.ndjson,.json,.log,.txt,application/json,application/x-ndjson,text/plain"
            onChange={handleFileUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="btn-inline"
          >
            Upload File
          </button>
          <button
            type="button"
            onClick={() =>
              activeTab === 'jsonl'
                ? downloadText(input, 'data.jsonl', 'application/x-ndjson;charset=utf-8')
                : downloadText(arrayInput, 'data.json', 'application/json;charset=utf-8')
            }
            disabled={activeTab === 'jsonl' ? !input.trim() : !arrayInput.trim()}
            className="btn-inline"
          >
            Download
          </button>
          <button
            type="button"
            onClick={() =>
              copyText(activeTab === 'jsonl' ? input : arrayInput, setCopiedInput)
            }
            disabled={activeTab === 'jsonl' ? !input.trim() : !arrayInput.trim()}
            className="btn-inline"
          >
            {copiedInput ? 'Copied!' : 'Copy'}
          </button>
          <button
            type="button"
            onClick={() => {
              if (activeTab === 'jsonl') {
                setInput('');
                setSelectedConversion(null);
                setFocusedErrorLine(null);
              } else {
                setArrayInput('');
              }
              setNotice(null);
            }}
            disabled={activeTab === 'jsonl' ? !input : !arrayInput}
            className="btn-inline"
          >
            Clear
          </button>
        </div>
      </div>

      {/* Presets bar (JSONL mode) */}
      {activeTab === 'jsonl' && (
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
      )}

      {/* TAB 1: JSONL Validator & Forward Converter */}
      {activeTab === 'jsonl' ? (
        <>
          <div
            className={`grid grid-cols-1 gap-4 ${conversionOutput ? 'lg:grid-cols-2' : ''}`}
          >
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
                    JSONL / NDJSON Input
                  </label>
                  {statusState === 'valid' && (
                    <span
                      className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                      style={{
                        background: 'var(--status-valid-bg)',
                        color: 'var(--accent-green)',
                      }}
                    >
                      All {analysis.validCount} lines valid
                    </span>
                  )}
                  {statusState === 'invalid' && (
                    <span
                      className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                      style={{
                        background: 'var(--status-error-bg)',
                        color: 'var(--accent-red)',
                      }}
                    >
                      {analysis.invalidCount} invalid {analysis.invalidCount === 1 ? 'line' : 'lines'}
                    </span>
                  )}
                </div>
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Drop <code>.jsonl</code> / <code>.ndjson</code>
                </span>
              </div>

              <div
                className={`editor-container ${
                  statusState === 'valid' ? 'valid' : ''
                } ${statusState === 'invalid' ? 'invalid' : ''}`}
              >
                <LazyJsonEditor
                  value={input}
                  onChange={(val) => {
                    setInput(val);
                    setFocusedErrorLine(null);
                  }}
                  height="380px"
                  language="plaintext"
                  errorLine={activeErrorLine}
                  onDrop={(content) => {
                    setInput(content);
                    setFocusedErrorLine(null);
                  }}
                />
              </div>
            </div>

            {conversionOutput && (
              <div className="min-w-0">
                <div className="editor-panel-header">
                  <span
                    className="text-sm font-medium"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {conversionOutput.label}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => copyText(conversionOutput.content, setCopiedOutput)}
                      className="btn-inline"
                    >
                      {copiedOutput ? 'Copied!' : 'Copy'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadText(
                          conversionOutput.content,
                          conversionOutput.filename,
                          conversionOutput.mimeType
                        )
                      }
                      className="btn-inline"
                    >
                      Download
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedConversion(null)}
                      className="btn-inline"
                      aria-label="Close output panel"
                    >
                      Close
                    </button>
                  </div>
                </div>
                <div className="editor-container">
                  <LazyJsonEditor
                    value={conversionOutput.content}
                    readOnly
                    height="380px"
                    language={conversionOutput.language}
                  />
                </div>
              </div>
            )}
          </div>

          {/* 1-click conversion toolbar */}
          <div
            className="flex flex-wrap items-center gap-2 p-3 rounded-lg border"
            style={{
              background: 'var(--bg-secondary)',
              borderColor: 'var(--border-primary)',
            }}
          >
            <button
              type="button"
              onClick={() => handleConvertClick('json-array')}
              disabled={analysis.validValues.length === 0}
              className="btn btn-primary disabled:opacity-50"
            >
              Convert to JSON Array
            </button>

            <button
              type="button"
              onClick={() => handleConvertClick('csv')}
              disabled={analysis.validValues.length === 0}
              className="btn btn-secondary disabled:opacity-50"
              style={
                selectedConversion === 'csv'
                  ? { borderColor: 'var(--accent-blue)', color: 'var(--accent-blue)' }
                  : undefined
              }
            >
              Convert to CSV
            </button>

            <button
              type="button"
              onClick={() => handleConvertClick('compact-jsonl')}
              disabled={analysis.validValues.length === 0}
              className="btn btn-secondary disabled:opacity-50"
              style={
                selectedConversion === 'compact-jsonl'
                  ? { borderColor: 'var(--accent-blue)', color: 'var(--accent-blue)' }
                  : undefined
              }
            >
              Compact Valid Lines (JSONL)
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('array-to-jsonl')}
              className="btn btn-secondary ml-auto"
            >
              JSON Array → JSONL
            </button>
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

          {/* Summary banner */}
          {analysis.totalLines > 0 && (
            <div
              className="rounded-lg border px-3.5 py-3 animate-fade-in"
              style={{
                background:
                  statusState === 'valid'
                    ? 'rgba(16, 185, 129, 0.08)'
                    : statusState === 'invalid'
                      ? 'rgba(239, 68, 68, 0.08)'
                      : 'var(--bg-secondary)',
                borderColor:
                  statusState === 'valid'
                    ? 'rgba(16, 185, 129, 0.28)'
                    : statusState === 'invalid'
                      ? 'rgba(239, 68, 68, 0.28)'
                      : 'var(--border-primary)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <div className="flex items-center gap-2 text-sm">
                  {statusState === 'valid' ? (
                    <>
                      <CheckCircleIcon className="w-4 h-4 text-accent-green shrink-0" />
                      <span className="font-semibold text-accent-green">
                        Valid JSONL / NDJSON
                      </span>
                    </>
                  ) : statusState === 'invalid' ? (
                    <>
                      <XCircleIcon className="w-4 h-4 text-accent-red shrink-0" />
                      <span className="font-semibold text-accent-red">
                        Invalid JSONL — {analysis.invalidCount} broken{' '}
                        {analysis.invalidCount === 1 ? 'line' : 'lines'} found
                      </span>
                    </>
                  ) : (
                    <span className="font-medium" style={{ color: 'var(--text-muted)' }}>
                      Empty input
                    </span>
                  )}
                </div>

                {analysis.hasBom && (
                  <button
                    type="button"
                    onClick={handleStripBom}
                    className="btn-inline"
                  >
                    Strip UTF-8 BOM
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                <StatPill label="Total Lines" value={analysis.totalLines.toLocaleString()} />
                <StatPill
                  label="JSON Lines"
                  value={analysis.nonEmptyLines.toLocaleString()}
                />
                <StatPill
                  label="Valid"
                  value={analysis.validCount.toLocaleString()}
                  tone="green"
                />
                <StatPill
                  label="Invalid"
                  value={analysis.invalidCount.toLocaleString()}
                  tone={analysis.invalidCount > 0 ? 'red' : 'muted'}
                />
                <StatPill label="Size" value={analysis.bytesFormatted} />
              </div>

              {analysis.looksLikePrettyJson && (
                <div
                  className="mt-2.5 flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md text-xs"
                  style={{
                    background: 'rgba(245, 158, 11, 0.12)',
                    border: '1px solid rgba(245, 158, 11, 0.3)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <span>
                    This looks like multi-line formatted JSON rather than one JSON value per line.
                    Convert a JSON array to JSONL in one click:
                  </span>
                  <button
                    type="button"
                    onClick={handleSendToArrayTab}
                    className="font-semibold text-accent-blue hover:underline cursor-pointer"
                  >
                    Switch to JSON Array → JSONL →
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Per-line Error List */}
          {analysis.errors.length > 0 && (
            <div
              className="rounded-lg border p-3.5 space-y-2.5 animate-fade-in"
              style={{
                background: 'rgba(239, 68, 68, 0.06)',
                borderColor: 'rgba(239, 68, 68, 0.25)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold text-accent-red">
                  Per-Line Syntax Errors ({analysis.errors.length})
                </div>
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Click a line badge to highlight it in the editor
                </span>
              </div>

              <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                {analysis.errors.slice(0, 100).map((err, i) => (
                  <div
                    key={`${err.lineNumber}-${err.column}-${err.code}-${i}`}
                    className="p-2.5 rounded-md border"
                    style={{
                      background: 'var(--bg-secondary)',
                      borderColor:
                        activeErrorLine === err.lineNumber
                          ? 'var(--accent-red)'
                          : 'var(--border-primary)',
                    }}
                  >
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                      <button
                        type="button"
                        onClick={() => setFocusedErrorLine(err.lineNumber)}
                        className="font-mono font-semibold px-1.5 py-0.5 rounded cursor-pointer hover:opacity-80"
                        style={{
                          background: 'var(--status-error-bg)',
                          color: 'var(--accent-red)',
                        }}
                      >
                        Line {err.lineNumber}, Col {err.column}
                      </button>

                      <a
                        href={`/errors/${err.code}`}
                        className="font-mono font-medium px-1.5 py-0.5 rounded text-accent-red hover:underline"
                        style={{ background: 'var(--bg-tertiary)' }}
                        title={`Learn about JSON error ${err.code}`}
                      >
                        {err.code}
                      </a>

                      <span style={{ color: 'var(--text-primary)' }}>{err.message}</span>
                    </div>

                    {err.snippet && (
                      <pre
                        className="mt-1.5 p-2 rounded text-xs font-mono overflow-x-auto"
                        style={{
                          background: 'var(--bg-tertiary)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        {err.snippet}
                        {'\n'}
                        {err.caret}
                      </pre>
                    )}

                    {err.hint && (
                      <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                        Hint: {err.hint}
                      </p>
                    )}
                  </div>
                ))}
                {analysis.errors.length > 100 && (
                  <p className="text-xs px-1" style={{ color: 'var(--text-muted)' }}>
                    Showing first 100 errors of {analysis.errors.length.toLocaleString()}.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Warnings panel (e.g. W050 precision loss, W060 duplicate keys) */}
          {analysis.warnings.length > 0 && (
            <div
              className="rounded-lg border p-3.5 space-y-2 animate-fade-in"
              style={{
                background: 'rgba(245, 158, 11, 0.08)',
                borderColor: 'rgba(245, 158, 11, 0.28)',
              }}
            >
              <div className="text-sm font-semibold text-accent-amber">
                Warnings ({analysis.warnings.length})
              </div>
              <div className="space-y-1.5 max-h-[200px] overflow-y-auto">
                {analysis.warnings.slice(0, 50).map((w, i) => (
                  <div
                    key={`${w.lineNumber}-${w.column}-${w.code}-${i}`}
                    className="flex flex-wrap items-center gap-2 text-xs"
                  >
                    <span
                      className="font-mono px-1.5 py-0.5 rounded"
                      style={{
                        background: 'var(--status-warning-bg)',
                        color: 'var(--accent-amber)',
                      }}
                    >
                      Line {w.lineNumber}, Col {w.column}
                    </span>
                    <a
                      href={`/errors/${w.code}`}
                      className="font-mono px-1.5 py-0.5 rounded text-accent-amber hover:underline"
                      style={{ background: 'var(--bg-tertiary)' }}
                    >
                      {w.code}
                    </a>
                    <span style={{ color: 'var(--text-secondary)' }}>{w.message}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      ) : (
        /* TAB 2: JSON Array -> JSONL */
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div
              className="min-w-0"
              onDragOver={(e) => e.preventDefault()}
              onDropCapture={handleDropFile}
            >
              <div className="editor-panel-header">
                <label
                  className="text-sm font-medium"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  JSON Array Input
                </label>
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Paste a JSON array <code>[...]</code>
                </span>
              </div>
              <div
                className={`editor-container ${
                  arrayConversion.status === 'valid' ? 'valid' : ''
                } ${arrayConversion.status === 'invalid' ? 'invalid' : ''}`}
              >
                <LazyJsonEditor
                  value={arrayInput}
                  onChange={setArrayInput}
                  height="380px"
                  language="json"
                  errorLine={arrayFirstError?.line ?? null}
                  onDrop={setArrayInput}
                />
              </div>
            </div>

            <div className="min-w-0">
              <div className="editor-panel-header">
                <span
                  className="text-sm font-medium"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  JSONL Output
                  {arrayConversion.status === 'valid' &&
                    ` (${arrayConversion.itemCount} ${
                      arrayConversion.itemCount === 1 ? 'line' : 'lines'
                    })`}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => copyText(arrayConversion.jsonl, setCopiedArrayOut)}
                    disabled={!arrayConversion.jsonl}
                    className="btn-inline"
                  >
                    {copiedArrayOut ? 'Copied!' : 'Copy JSONL'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadText(
                        arrayConversion.jsonl,
                        'output.jsonl',
                        'application/x-ndjson;charset=utf-8'
                      )
                    }
                    disabled={!arrayConversion.jsonl}
                    className="btn-inline"
                  >
                    Download .jsonl
                  </button>
                </div>
              </div>
              <div className="editor-container">
                <LazyJsonEditor
                  value={
                    arrayConversion.status === 'valid'
                      ? arrayConversion.jsonl
                      : arrayConversion.status === 'invalid'
                        ? `// Fix JSON syntax error to generate JSONL:\n// ${arrayConversion.errorMsg}`
                        : ''
                  }
                  readOnly
                  height="380px"
                  language="plaintext"
                />
              </div>
            </div>
          </div>

          <div
            className="flex flex-wrap items-center gap-2 p-3 rounded-lg border"
            style={{
              background: 'var(--bg-secondary)',
              borderColor: 'var(--border-primary)',
            }}
          >
            <button
              type="button"
              onClick={handleOpenGeneratedInValidator}
              disabled={arrayConversion.status !== 'valid' || !arrayConversion.jsonl}
              className="btn btn-primary disabled:opacity-50"
            >
              Open Output in JSONL Validator
            </button>
            <button
              type="button"
              onClick={() => setArrayInput(SAMPLE_JSON_ARRAY)}
              className="btn btn-secondary"
            >
              Load Sample Array
            </button>
            {arrayConversion.status === 'valid' && arrayConversion.wasSingleObject && (
              <span className="text-xs ml-auto" style={{ color: 'var(--text-muted)' }}>
                Single JSON value serialized as 1 JSONL line. Wrap items in <code>[...]</code> for multiple lines.
              </span>
            )}
          </div>

          {arrayConversion.status === 'invalid' && arrayFirstError && (
            <div
              className="rounded-lg border px-3.5 py-3 space-y-1.5"
              style={{
                background: 'rgba(239, 68, 68, 0.08)',
                borderColor: 'rgba(239, 68, 68, 0.28)',
              }}
            >
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <XCircleIcon className="w-4 h-4 text-accent-red shrink-0" />
                <a
                  href={`/errors/${arrayFirstError.code}`}
                  className="font-mono text-xs px-1.5 py-0.5 rounded text-accent-red hover:underline"
                  style={{ background: 'var(--bg-tertiary)' }}
                >
                  {arrayFirstError.code}
                </a>
                <span style={{ color: 'var(--text-primary)' }}>{arrayFirstError.message}</span>
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  line {arrayFirstError.line}, col {arrayFirstError.column}
                </span>
              </div>
            </div>
          )}
        </>
      )}

      {/* Attribution footer */}
      <div
        className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs pt-0.5"
        style={{ color: 'var(--text-muted)' }}
      >
        <span>
          Line-by-line validation powered by{' '}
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
        <span>100% client-side — files never leave your browser</span>
        <span aria-hidden="true">·</span>
        <a href="/errors" className="hover:underline" style={{ color: 'var(--text-secondary)' }}>
          Error code reference
        </a>
      </div>
    </div>
  );
}

function StatPill({
  label,
  value,
  tone = 'default',
}: {
  label: string;
  value: string;
  tone?: 'default' | 'green' | 'red' | 'muted';
}) {
  const valueColor =
    tone === 'green'
      ? 'var(--accent-green)'
      : tone === 'red'
        ? 'var(--accent-red)'
        : tone === 'muted'
          ? 'var(--text-muted)'
          : 'var(--text-primary)';

  return (
    <div
      className="px-2.5 py-1.5 rounded-md border"
      style={{
        background: 'var(--bg-secondary)',
        borderColor: 'var(--border-primary)',
      }}
    >
      <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
        {label}
      </div>
      <div className="text-sm font-semibold font-mono" style={{ color: valueColor }}>
        {value}
      </div>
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
