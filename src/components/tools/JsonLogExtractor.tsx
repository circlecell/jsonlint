import {
  useState,
  useMemo,
  useCallback,
  useRef,
  type ChangeEvent,
  type CSSProperties,
  type DragEvent,
  type ReactNode,
} from 'react';
import copy from 'copy-to-clipboard';

interface ExtractedPayload {
  id: string;
  index: number;
  startLine: number;
  endLine: number;
  prefix: string;
  raw: string;
  formatted: string;
  compact: string;
  parsed: unknown;
  kind: 'object' | 'array';
  itemCount: number;
  bytes: number;
  isEscaped: boolean;
}

interface ScanSummary {
  totalLines: number;
  rawBytes: number;
  extractedBytes: number;
  objectCount: number;
  arrayCount: number;
  escapedCount: number;
  payloads: ExtractedPayload[];
}

interface Preset {
  id: string;
  label: string;
  description: string;
  content: string;
}

const PRESETS: Preset[] = [
  {
    id: 'k8s-cloudwatch',
    label: 'Kubernetes / CloudWatch Logs',
    description: 'Container & CloudWatch logs with timestamps, pod names, and embedded JSON',
    content: `2026-04-12T18:21:58.104Z [api-gateway-7f9b6c-x2k9] INFO  Starting HTTP server on port 8080
2026-04-12T18:21:59.221Z [api-gateway-7f9b6c-x2k9] INFO  Request completed {"requestId":"req_8f2a1c","method":"POST","path":"/v1/checkout","statusCode":201,"latencyMs":84,"userId":"usr_4921","region":"us-east-1"}
START RequestId: 9a44b2e0-7d13-4c8e-a12f-0041c89d11aa Version: $LATEST
2026-04-12T18:22:01.412Z 9a44b2e0-7d13-4c8e-a12f-0041c89d11aa WARN  Slow upstream response {"service":"inventory-svc","sku":"SKU-9042","latencyMs":1482,"retries":2,"cacheHit":false,"userId":"usr_4921"}
2026-04-12T18:22:02.008Z [worker-billing-5d4b-m8q1] ERROR Payment intent failed:
{
  "requestId": "req_8f2a99",
  "level": "error",
  "userId": "usr_7810",
  "error": {
    "code": "PAYMENT_GATEWAY_TIMEOUT",
    "provider": "stripe",
    "retryable": true,
    "timeoutMs": 5000
  },
  "amountCents": 14900,
  "currency": "USD"
}
2026-04-12T18:22:03.519Z [worker-billing-5d4b-m8q1] INFO  Batch pipeline checks [{"step":"schema_check","ok":true,"durationMs":4},{"step":"fraud_score","ok":true,"durationMs":31},{"step":"capture","ok":false,"error":"gateway_timeout"}]
END RequestId: 9a44b2e0-7d13-4c8e-a12f-0041c89d11aa
REPORT RequestId: 9a44b2e0-7d13-4c8e-a12f-0041c89d11aa Duration: 1612.40 ms Billed Duration: 1613 ms Memory Size: 512 MB Max Memory Used: 189 MB`,
  },
  {
    id: 'nginx-error-trace',
    label: 'Nginx + App Error Trace',
    description: 'Mixed Nginx proxy logs, stack traces, and JSON diagnostic payloads',
    content: `2026/04/12 19:04:11 [notice] 1#1: using the "epoll" event method
10.0.14.88 - - [12/Apr/2026:19:04:12 +0000] "POST /api/v2/webhooks/events HTTP/1.1" 502 559 "-" "Stripe/1.0" upstream_meta={"upstream":"10.0.21.4:3000","connectMs":12,"status":502,"requestId":"wh_01JRX9"}
2026/04/12 19:04:12 [error] 29#29: *1842 upstream prematurely closed connection while reading response header from upstream
TypeError: Cannot read properties of undefined (reading 'customerId')
    at handleInvoicePaid (/srv/app/dist/webhooks/invoice.js:84:29)
    at processTicksAndRejections (node:internal/process/task_queues:95:5)
    at async Router.dispatch (/srv/app/dist/http/router.js:142:18)
2026-04-12T19:04:12.605Z [app-node-03] ERROR Unhandled webhook exception context={"eventId":"evt_3P9kLm2eZv","eventType":"invoice.payment_succeeded","error":"Missing customerId on subscription object","userId":null,"attempt":3,"tags":["billing","webhook","p1"]}
2026-04-12T19:04:13.102Z [app-node-03] WARN  Circuit breaker state changed {"service":"billing-webhook-consumer","state":"HALF_OPEN","failureRate":0.42,"windowSec":60,"openUntil":"2026-04-12T19:05:13Z"}`,
  },
  {
    id: 'escaped-console',
    label: 'Escaped JSON Console Dump',
    description: 'Stringified & backslash-escaped JSON from Lambda, Docker, and console logs',
    content: `2026-04-12T20:11:04.011Z [lambda-orders] INFO  Received SQS message body="{\\"event\\":\\"order.created\\",\\"orderId\\":\\"ord_99182\\",\\"userId\\":\\"usr_5512\\",\\"total\\":89.5,\\"items\\":[{\\"sku\\":\\"KB-75\\",\\"qty\\":1},{\\"sku\\":\\"USB-C\\",\\"qty\\":2}]}"
2026-04-12T20:11:04.480Z [lambda-orders] ERROR Downstream validation rejected payload={\\"error\\":\\"INVALID_COUPON\\",\\"code\\":422,\\"coupon\\":\\"SPRING50\\",\\"message\\":\\"Coupon \\\\\\"SPRING50\\\\\\" has expired\\",\\"userId\\":\\"usr_5512\\"}
2026-04-12T20:11:05.120Z [docker-stderr] WARN  Retry queue snapshot: "[{\\"jobId\\":\\"job_104\\",\\"attempt\\":2,\\"nextRunSec\\":30},{\\"jobId\\":\\"job_105\\",\\"attempt\\":4,\\"nextRunSec\\":120}]"
2026-04-12T20:11:06.002Z [lambda-orders] INFO  Metrics flushed {"service":"orders-worker","processed":14,"failed":1,"p99LatencyMs":218}`,
  },
];

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function getUtf8Bytes(str: string): number {
  return new TextEncoder().encode(str).length;
}

function buildLineStarts(text: string): number[] {
  const starts: number[] = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function getLineInfo(lineStarts: number[], offset: number): { line: number; lineStart: number } {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (lineStarts[mid] <= offset) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const idx = Math.max(0, hi);
  return { line: idx + 1, lineStart: lineStarts[idx] };
}

function nextNonWhitespaceChar(text: string, from: number): string {
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (ch !== ' ' && ch !== '\t' && ch !== '\n' && ch !== '\r') {
      return ch;
    }
  }
  return '';
}

function nextNonWhitespaceIndex(text: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (ch !== ' ' && ch !== '\t' && ch !== '\n' && ch !== '\r') {
      return i;
    }
  }
  return -1;
}

/**
 * Balanced brace/bracket string-aware scanner for standard JSON containers.
 * Returns the inclusive end index if balanced, or -1 if malformed/unclosed.
 */
function scanBalancedJsonContainer(text: string, start: number): number {
  const opener = text[start];
  if (opener !== '{' && opener !== '[') return -1;

  // Quick O(1) RFC 8259 lookahead filter to skip non-JSON log prefixes like [ERROR] or {anon}
  const peek = nextNonWhitespaceChar(text, start + 1);
  if (opener === '{') {
    if (peek !== '"' && peek !== '}') return -1;
  } else {
    if (
      peek !== '"' &&
      peek !== '{' &&
      peek !== '[' &&
      peek !== ']' &&
      peek !== '-' &&
      peek !== 't' &&
      peek !== 'f' &&
      peek !== 'n' &&
      !(peek >= '0' && peek <= '9')
    ) {
      return -1;
    }
  }

  const stack: string[] = [opener === '{' ? '}' : ']'];
  let inString = false;
  let escaped = false;

  for (let j = start + 1; j < text.length; j++) {
    const ch = text[j];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      } else if (ch === '\n' || ch === '\r') {
        // RFC 8259 forbids raw unescaped newlines inside JSON strings
        return -1;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === '{') {
      stack.push('}');
    } else if (ch === '[') {
      stack.push(']');
    } else if (ch === '}' || ch === ']') {
      const expected = stack.pop();
      if (expected !== ch) {
        return -1;
      }
      if (stack.length === 0) {
        return j;
      }
    }
  }

  return -1;
}

/**
 * Scans a quoted JSON string literal (e.g. "{\"a\":1}") and tries to unwrap escaped JSON inside it.
 */
function tryScanQuotedEscapedJson(
  text: string,
  start: number
): { end: number; parsed: unknown } | null {
  if (text[start] !== '"') return null;

  // Quick lookahead: must look like escaped JSON object or array
  const firstIdx = nextNonWhitespaceIndex(text, start + 1);
  if (firstIdx === -1) return null;
  const firstCh = text[firstIdx];
  const startsObject = firstCh === '{';
  const startsArray = firstCh === '[';
  const startsEscapedQuote = firstCh === '\\' && text[firstIdx + 1] === '"';
  if (!startsObject && !startsArray && !startsEscapedQuote) {
    return null;
  }

  // Scan to closing unescaped quote on the same line
  let escaped = false;
  let endQuote = -1;
  for (let j = start + 1; j < text.length; j++) {
    const ch = text[j];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '\n' || ch === '\r') {
      return null;
    }
    if (ch === '"') {
      endQuote = j;
      break;
    }
  }

  if (endQuote === -1) return null;
  const rawLiteral = text.slice(start, endQuote + 1);

  try {
    let current: unknown = JSON.parse(rawLiteral);
    // Unwrap up to 2 levels of stringification (escaped or double-escaped)
    for (let depth = 0; depth < 2 && typeof current === 'string'; depth++) {
      const trimmed = current.trim();
      const validStart =
        trimmed.startsWith('{') ||
        trimmed.startsWith('[') ||
        trimmed.startsWith('"');
      if (!validStart) return null;
      current = JSON.parse(trimmed);
    }

    if (current !== null && typeof current === 'object') {
      return { end: endQuote, parsed: current };
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Scans bare (unquoted) backslash-escaped JSON like payload={\"a\":1,\"msg\":\"hi \\\"there\\\"\"}
 */
function tryScanBareEscapedJson(
  text: string,
  start: number
): { end: number; parsed: unknown } | null {
  const opener = text[start];
  if (opener !== '{' && opener !== '[') return null;

  const peekIdx = nextNonWhitespaceIndex(text, start + 1);
  if (peekIdx === -1) return null;

  // Must actually have escaped quotes right after opener to distinguish from normal JSON
  const looksEscaped =
    (opener === '{' && text[peekIdx] === '\\' && text[peekIdx + 1] === '"') ||
    (opener === '[' &&
      ((text[peekIdx] === '\\' && text[peekIdx + 1] === '"') ||
        text[peekIdx] === '{'));

  if (!looksEscaped) return null;

  const stack: string[] = [opener === '{' ? '}' : ']'];
  let inEscapedString = false;
  let endIdx = -1;

  for (let j = start + 1; j < text.length; j++) {
    const ch = text[j];

    if (ch === '\n' || ch === '\r') {
      if (inEscapedString) return null;
    }

    if (inEscapedString) {
      if (ch === '\\') {
        // Count consecutive backslashes before a quote
        let slashCount = 1;
        while (j + slashCount < text.length && text[j + slashCount] === '\\') {
          slashCount++;
        }
        const afterSlashes = text[j + slashCount];
        if (afterSlashes === '"') {
          if (slashCount === 1) {
            // Single \" ends the escaped JSON string
            inEscapedString = false;
            j += 1;
            continue;
          }
          // Odd count >= 3 (e.g. \\\") is an escaped quote inside the escaped string
          // Even count >= 2 (e.g. \\\\") is escaped backslash(es) + bare quote
          j += slashCount;
          continue;
        }
        // Other escape sequence (e.g. \\n, \\t, \\\\)
        j += slashCount - 1;
        continue;
      }
      continue;
    }

    // Outside escaped string
    if (ch === '\\' && text[j + 1] === '"') {
      inEscapedString = true;
      j += 1;
      continue;
    }

    if (ch === '{') {
      stack.push('}');
    } else if (ch === '[') {
      stack.push(']');
    } else if (ch === '}' || ch === ']') {
      const expected = stack.pop();
      if (expected !== ch) return null;
      if (stack.length === 0) {
        endIdx = j;
        break;
      }
    }
  }

  if (endIdx === -1) return null;

  const rawSlice = text.slice(start, endIdx + 1);
  // Must actually contain at least one escaped quote to count as escaped JSON
  if (!rawSlice.includes('\\"')) return null;

  try {
    const safeForStringParse = rawSlice
      .replace(/\r/g, '\\r')
      .replace(/\n/g, '\\n')
      .replace(/\t/g, '\\t');
    const unescaped = JSON.parse(`"${safeForStringParse}"`);
    if (typeof unescaped !== 'string') return null;
    const parsed: unknown = JSON.parse(unescaped);
    if (parsed !== null && typeof parsed === 'object') {
      return { end: endIdx, parsed };
    }
  } catch {
    return null;
  }

  return null;
}

function extractJsonPayloads(
  input: string,
  options: { detectEscaped: boolean; includeArrays: boolean }
): ScanSummary {
  const totalLines = input.length === 0 ? 0 : input.split(/\r\n|\r|\n/).length;
  const rawBytes = getUtf8Bytes(input);

  if (!input.trim()) {
    return {
      totalLines,
      rawBytes,
      extractedBytes: 0,
      objectCount: 0,
      arrayCount: 0,
      escapedCount: 0,
      payloads: [],
    };
  }

  const lineStarts = buildLineStarts(input);
  const payloads: ExtractedPayload[] = [];
  let extractedBytes = 0;
  let objectCount = 0;
  let arrayCount = 0;
  let escapedCount = 0;

  let i = 0;
  while (i < input.length) {
    const ch = input[i];

    // 1. Check quoted escaped JSON strings first when enabled (e.g. body="{\"a\":1}")
    if (options.detectEscaped && ch === '"') {
      const escapedMatch = tryScanQuotedEscapedJson(input, i);
      if (escapedMatch) {
        const isArr = Array.isArray(escapedMatch.parsed);
        if (isArr && !options.includeArrays) {
          i = escapedMatch.end + 1;
          continue;
        }
        const startInfo = getLineInfo(lineStarts, i);
        const endInfo = getLineInfo(lineStarts, escapedMatch.end);
        const raw = input.slice(i, escapedMatch.end + 1);
        const formatted = JSON.stringify(escapedMatch.parsed, null, 2);
        const compact = JSON.stringify(escapedMatch.parsed);
        const bytes = getUtf8Bytes(compact);
        const prefix = input.slice(startInfo.lineStart, i).trim();

        payloads.push({
          id: `payload-${payloads.length + 1}-${i}`,
          index: payloads.length + 1,
          startLine: startInfo.line,
          endLine: endInfo.line,
          prefix,
          raw,
          formatted,
          compact,
          parsed: escapedMatch.parsed,
          kind: isArr ? 'array' : 'object',
          itemCount: isArr
            ? (escapedMatch.parsed as unknown[]).length
            : Object.keys(escapedMatch.parsed as Record<string, unknown>).length,
          bytes,
          isEscaped: true,
        });

        extractedBytes += bytes;
        if (isArr) arrayCount++;
        else objectCount++;
        escapedCount++;
        i = escapedMatch.end + 1;
        continue;
      }
    }

    // 2. Check standard JSON object or array
    if (ch === '{' || ch === '[') {
      const end = scanBalancedJsonContainer(input, i);
      if (end !== -1) {
        const candidate = input.slice(i, end + 1);
        try {
          const parsed: unknown = JSON.parse(candidate);
          if (parsed !== null && typeof parsed === 'object') {
            const isArr = Array.isArray(parsed);
            if (isArr && !options.includeArrays) {
              // Skip valid top-level array without breaking out inner objects
              i = end + 1;
              continue;
            }
            const startInfo = getLineInfo(lineStarts, i);
            const endInfo = getLineInfo(lineStarts, end);
            const formatted = JSON.stringify(parsed, null, 2);
            const compact = JSON.stringify(parsed);
            const bytes = getUtf8Bytes(compact);
            const prefix = input.slice(startInfo.lineStart, i).trim();

            payloads.push({
              id: `payload-${payloads.length + 1}-${i}`,
              index: payloads.length + 1,
              startLine: startInfo.line,
              endLine: endInfo.line,
              prefix,
              raw: candidate,
              formatted,
              compact,
              parsed,
              kind: isArr ? 'array' : 'object',
              itemCount: isArr
                ? parsed.length
                : Object.keys(parsed as Record<string, unknown>).length,
              bytes,
              isEscaped: false,
            });

            extractedBytes += bytes;
            if (isArr) arrayCount++;
            else objectCount++;
            i = end + 1;
            continue;
          }
        } catch {
          // Fall through to check bare escaped JSON or continue scanning
        }
      }

      // 3. Check bare escaped JSON (e.g. payload={\"a\":1})
      if (options.detectEscaped) {
        const bareMatch = tryScanBareEscapedJson(input, i);
        if (bareMatch) {
          const isArr = Array.isArray(bareMatch.parsed);
          if (isArr && !options.includeArrays) {
            i = bareMatch.end + 1;
            continue;
          }
          const startInfo = getLineInfo(lineStarts, i);
          const endInfo = getLineInfo(lineStarts, bareMatch.end);
          const raw = input.slice(i, bareMatch.end + 1);
          const formatted = JSON.stringify(bareMatch.parsed, null, 2);
          const compact = JSON.stringify(bareMatch.parsed);
          const bytes = getUtf8Bytes(compact);
          const prefix = input.slice(startInfo.lineStart, i).trim();

          payloads.push({
            id: `payload-${payloads.length + 1}-${i}`,
            index: payloads.length + 1,
            startLine: startInfo.line,
            endLine: endInfo.line,
            prefix,
            raw,
            formatted,
            compact,
            parsed: bareMatch.parsed,
            kind: isArr ? 'array' : 'object',
            itemCount: isArr
              ? (bareMatch.parsed as unknown[]).length
              : Object.keys(bareMatch.parsed as Record<string, unknown>).length,
            bytes,
            isEscaped: true,
          });

          extractedBytes += bytes;
          if (isArr) arrayCount++;
          else objectCount++;
          escapedCount++;
          i = bareMatch.end + 1;
          continue;
        }
      }
    }

    i += 1;
  }

  return {
    totalLines,
    rawBytes,
    extractedBytes,
    objectCount,
    arrayCount,
    escapedCount,
    payloads,
  };
}

function highlightMatches(text: string, query: string): ReactNode {
  const trimmed = query.trim();
  if (!trimmed) return text;
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const parts = text.split(regex);
  if (parts.length === 1) return text;

  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark
        key={idx}
        className="rounded px-0.5"
        style={{
          background: 'rgba(255, 159, 10, 0.35)',
          color: 'var(--text-primary)',
        }}
      >
        {part}
      </mark>
    ) : (
      part
    )
  );
}

function downloadFile(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function JsonLogExtractor() {
  const [input, setInput] = useState<string>(PRESETS[0].content);
  const [activePreset, setActivePreset] = useState<string>(PRESETS[0].id);
  const [detectEscaped, setDetectEscaped] = useState<boolean>(true);
  const [includeArrays, setIncludeArrays] = useState<boolean>(true);
  const [filterQuery, setFilterQuery] = useState<string>('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [bulkFeedback, setBulkFeedback] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const summary = useMemo(
    () => extractJsonPayloads(input, { detectEscaped, includeArrays }),
    [input, detectEscaped, includeArrays]
  );

  const filteredPayloads = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return summary.payloads;
    return summary.payloads.filter(
      (item) =>
        item.formatted.toLowerCase().includes(q) ||
        item.compact.toLowerCase().includes(q) ||
        item.prefix.toLowerCase().includes(q)
    );
  }, [summary.payloads, filterQuery]);

  // Payloads targeted by bulk export (selected subset within filtered results, or all filtered results)
  const exportPayloads = useMemo(() => {
    const activeSelected = filteredPayloads.filter((p) => selectedIds.has(p.id));
    return activeSelected.length > 0 ? activeSelected : filteredPayloads;
  }, [filteredPayloads, selectedIds]);

  const selectedInFilteredCount = useMemo(
    () => filteredPayloads.filter((p) => selectedIds.has(p.id)).length,
    [filteredPayloads, selectedIds]
  );

  const handleLoadPreset = useCallback((preset: Preset) => {
    setInput(preset.content);
    setActivePreset(preset.id);
    setSelectedIds(new Set());
    setExpandedIds(new Set());
    setUploadedFileName(null);
  }, []);

  const handleClear = useCallback(() => {
    setInput('');
    setActivePreset('');
    setFilterQuery('');
    setSelectedIds(new Set());
    setExpandedIds(new Set());
    setUploadedFileName(null);
  }, []);

  const readLogFile = useCallback((file: File) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      const text = typeof event.target?.result === 'string' ? event.target.result : '';
      setInput(text);
      setActivePreset('');
      setSelectedIds(new Set());
      setExpandedIds(new Set());
      setUploadedFileName(file.name);
    };
    reader.readAsText(file);
  }, []);

  const handleFileChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) {
        readLogFile(file);
      }
      e.target.value = '';
    },
    [readLogFile]
  );

  const handleDragOver = useCallback((e: DragEvent<HTMLDivElement>) => {
    if (e.dataTransfer.types.includes('Files')) {
      e.preventDefault();
      setIsDragging(true);
    }
  }, []);

  const handleDragLeave = useCallback(() => {
    setIsDragging(false);
  }, []);

  const handleDrop = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setIsDragging(false);
      const file = e.dataTransfer.files?.[0];
      if (file) {
        readLogFile(file);
      }
    },
    [readLogFile]
  );

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const toggleSelectAllFiltered = useCallback(() => {
    if (selectedInFilteredCount === filteredPayloads.length && filteredPayloads.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredPayloads.map((p) => p.id)));
    }
  }, [filteredPayloads, selectedInFilteredCount]);

  const toggleExpand = useCallback((id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const handleCopyItem = useCallback((item: ExtractedPayload) => {
    copy(item.formatted);
    setCopiedId(item.id);
    window.setTimeout(() => {
      setCopiedId((curr) => (curr === item.id ? null : curr));
    }, 2000);
  }, []);

  const triggerBulkFeedback = useCallback((key: string) => {
    setBulkFeedback(key);
    window.setTimeout(() => {
      setBulkFeedback((curr) => (curr === key ? null : curr));
    }, 2000);
  }, []);

  const handleCopyAllJsonArray = useCallback(() => {
    if (exportPayloads.length === 0) return;
    const output = JSON.stringify(
      exportPayloads.map((p) => p.parsed),
      null,
      2
    );
    copy(output);
    triggerBulkFeedback('array');
  }, [exportPayloads, triggerBulkFeedback]);

  const handleCopyAllJsonl = useCallback(() => {
    if (exportPayloads.length === 0) return;
    const output = exportPayloads.map((p) => p.compact).join('\n');
    copy(output);
    triggerBulkFeedback('jsonl');
  }, [exportPayloads, triggerBulkFeedback]);

  const handleDownloadJson = useCallback(() => {
    if (exportPayloads.length === 0) return;
    const output = JSON.stringify(
      exportPayloads.map((p) => p.parsed),
      null,
      2
    );
    downloadFile(output, 'extracted-logs.json', 'application/json;charset=utf-8');
  }, [exportPayloads]);

  const handleDownloadJsonl = useCallback(() => {
    if (exportPayloads.length === 0) return;
    const output = exportPayloads.map((p) => p.compact).join('\n') + '\n';
    downloadFile(output, 'extracted-logs.jsonl', 'application/x-ndjson;charset=utf-8');
  }, [exportPayloads]);

  const exportScopeLabel =
    selectedInFilteredCount > 0
      ? `Selected (${exportPayloads.length})`
      : `All (${exportPayloads.length})`;

  return (
    <div className="space-y-4">
      {/* Presets & Upload Toolbar */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg"
        style={{
          background: 'var(--bg-secondary)',
          border: '1px solid var(--border-primary)',
        }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="text-xs font-semibold uppercase tracking-wide mr-1"
            style={{ color: 'var(--text-muted)' }}
          >
            Presets:
          </span>
          {PRESETS.map((preset) => {
            const isActive = activePreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleLoadPreset(preset)}
                className="px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer"
                style={{
                  background: isActive ? 'var(--accent-primary)' : 'var(--bg-tertiary)',
                  color: isActive ? '#ffffff' : 'var(--text-secondary)',
                  border: `1px solid ${isActive ? 'var(--accent-primary)' : 'var(--border-primary)'}`,
                }}
                title={preset.description}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".log,.txt,.json,.jsonl,.ndjson,.out,text/plain,application/json"
            onChange={handleFileChange}
            className="hidden"
            aria-label="Upload log file"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="btn-inline inline-flex items-center gap-1.5"
          >
            <UploadIcon className="w-3.5 h-3.5" />
            Upload .log / .txt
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

      {/* Raw Log Input Panel */}
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <div className="editor-panel-header">
          <div className="flex items-center gap-2">
            <label
              htmlFor="log-extractor-input"
              className="text-sm font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              Raw Log Input
            </label>
            {uploadedFileName && (
              <span
                className="text-xs px-2 py-0.5 rounded font-mono"
                style={{
                  background: 'var(--bg-tertiary)',
                  color: 'var(--accent-blue)',
                }}
              >
                {uploadedFileName}
              </span>
            )}
          </div>
          <span className="text-xs font-mono" style={{ color: 'var(--text-muted)' }}>
            {summary.totalLines.toLocaleString()} lines · {formatBytes(summary.rawBytes)} · Drag &amp; drop supported
          </span>
        </div>

        <div
          className="rounded-lg overflow-hidden transition-colors"
          style={{
            background: 'var(--bg-secondary)',
            border: isDragging
              ? '2px dashed var(--accent-primary)'
              : '1px solid var(--border-primary)',
          }}
        >
          <textarea
            id="log-extractor-input"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setActivePreset('');
              setSelectedIds(new Set());
            }}
            placeholder="Paste Kubernetes, CloudWatch, Docker, Nginx, or application logs containing embedded JSON..."
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            className="w-full h-[250px] p-4 font-mono text-[13px] leading-relaxed resize-y focus:outline-none"
            style={{
              background: 'var(--bg-secondary)',
              color: 'var(--text-primary)',
            }}
          />
        </div>
      </div>

      {/* Scanner Options + Metrics */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto] gap-3 items-center">
        {/* Scanner Toggles */}
        <div
          className="flex flex-wrap items-center gap-5 px-4 py-3 rounded-lg"
          style={{
            background: 'var(--bg-secondary)',
            border: '1px solid var(--border-primary)',
          }}
        >
          <label
            className="flex items-center gap-2 text-sm cursor-pointer select-none"
            style={{ color: 'var(--text-primary)' }}
          >
            <input
              type="checkbox"
              checked={detectEscaped}
              onChange={(e) => setDetectEscaped(e.target.checked)}
              className="rounded cursor-pointer"
            />
            <span>
              Also detect escaped JSON{' '}
              <code
                className="text-xs px-1.5 py-0.5 rounded font-mono"
                style={{
                  background: 'var(--bg-tertiary)',
                  color: 'var(--accent-amber)',
                }}
              >
                {'{\\"a\\":1}'}
              </code>
            </span>
          </label>

          <label
            className="flex items-center gap-2 text-sm cursor-pointer select-none"
            style={{ color: 'var(--text-primary)' }}
          >
            <input
              type="checkbox"
              checked={includeArrays}
              onChange={(e) => setIncludeArrays(e.target.checked)}
              className="rounded cursor-pointer"
            />
            <span>Include top-level arrays</span>
          </label>
        </div>

        {/* Summary Metrics Pills */}
        <div className="grid grid-cols-3 gap-2">
          <div
            className="px-3.5 py-2 rounded-lg text-center"
            style={{
              background: 'var(--bg-secondary)',
              border: '1px solid var(--border-primary)',
            }}
          >
            <div className="text-lg font-bold font-mono" style={{ color: 'var(--text-primary)' }}>
              {summary.totalLines.toLocaleString()}
            </div>
            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Lines Scanned
            </div>
          </div>

          <div
            className="px-3.5 py-2 rounded-lg text-center"
            style={{
              background: 'var(--bg-secondary)',
              border: '1px solid var(--border-primary)',
            }}
          >
            <div
              className="text-lg font-bold font-mono"
              style={{
                color: summary.payloads.length > 0 ? 'var(--accent-green)' : 'var(--text-muted)',
              }}
            >
              {summary.payloads.length.toLocaleString()}
            </div>
            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              JSON Extracted
            </div>
          </div>

          <div
            className="px-3.5 py-2 rounded-lg text-center"
            style={{
              background: 'var(--bg-secondary)',
              border: '1px solid var(--border-primary)',
            }}
          >
            <div className="text-lg font-bold font-mono" style={{ color: 'var(--accent-blue)' }}>
              {formatBytes(summary.extractedBytes)}
            </div>
            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Payload Bytes
            </div>
          </div>
        </div>
      </div>

      {/* Live Filter + Bulk Export Bar */}
      <div
        className="p-3.5 rounded-lg space-y-3"
        style={{
          background: 'var(--bg-secondary)',
          border: '1px solid var(--border-primary)',
        }}
      >
        <div className="flex flex-col lg:flex-row lg:flex-wrap gap-3 items-stretch lg:items-center justify-between">
          {/* Filter Search Input */}
          <div className="relative flex-1 min-w-[260px]">
            <SearchIcon
              className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: 'var(--text-muted)' }}
            />
            <input
              type="text"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="Filter extracted payloads by key, value, or prefix (e.g. error, userId, 502)..."
              className="w-full pl-9 pr-8 py-2 rounded-md text-sm focus:outline-none"
              style={{
                background: 'var(--bg-primary)',
                border: '1px solid var(--border-primary)',
                color: 'var(--text-primary)',
              }}
              aria-label="Filter extracted JSON payloads"
            />
            {filterQuery && (
              <button
                type="button"
                onClick={() => setFilterQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs px-1 rounded cursor-pointer"
                style={{ color: 'var(--text-muted)' }}
                aria-label="Clear filter"
              >
                ✕
              </button>
            )}
          </div>

          {/* Bulk Export Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyAllJsonArray}
              disabled={exportPayloads.length === 0}
              className="btn btn-primary !px-3 !py-1.5 !text-xs disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {bulkFeedback === 'array' ? (
                <>
                  <CheckIcon className="w-3.5 h-3.5" />
                  Copied Array!
                </>
              ) : (
                <>
                  <CopyIcon className="w-3.5 h-3.5" />
                  Copy {selectedInFilteredCount > 0 ? 'Selected' : 'All'} as JSON Array
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleCopyAllJsonl}
              disabled={exportPayloads.length === 0}
              className="btn btn-secondary !px-3 !py-1.5 !text-xs disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {bulkFeedback === 'jsonl' ? (
                <>
                  <CheckIcon className="w-3.5 h-3.5 text-accent-green" />
                  Copied JSONL!
                </>
              ) : (
                <>
                  <CopyIcon className="w-3.5 h-3.5" />
                  Copy {selectedInFilteredCount > 0 ? 'Selected' : 'All'} as JSONL
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleDownloadJson}
              disabled={exportPayloads.length === 0}
              className="btn btn-secondary !px-3 !py-1.5 !text-xs disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <DownloadIcon className="w-3.5 h-3.5" />
              Download .json
            </button>

            <button
              type="button"
              onClick={handleDownloadJsonl}
              disabled={exportPayloads.length === 0}
              className="btn btn-secondary !px-3 !py-1.5 !text-xs disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <DownloadIcon className="w-3.5 h-3.5" />
              Download .jsonl
            </button>
          </div>
        </div>

        {/* Selection & Filter Status Strip */}
        {summary.payloads.length > 0 && (
          <div
            className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs"
            style={{
              borderTop: '1px solid var(--border-hairline)',
              color: 'var(--text-muted)',
            }}
          >
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={toggleSelectAllFiltered}
                className="font-medium hover:underline cursor-pointer"
                style={{ color: 'var(--accent-blue)' }}
              >
                {selectedInFilteredCount === filteredPayloads.length && filteredPayloads.length > 0
                  ? 'Deselect all'
                  : `Select all visible (${filteredPayloads.length})`}
              </button>
              <span>
                Showing <strong style={{ color: 'var(--text-primary)' }}>{filteredPayloads.length}</strong> of{' '}
                {summary.payloads.length} extracted payload{summary.payloads.length !== 1 ? 's' : ''}
                {summary.escapedCount > 0 && (
                  <span> · {summary.escapedCount} escaped</span>
                )}
              </span>
            </div>
            <span>
              Export target: <strong style={{ color: 'var(--text-primary)' }}>{exportScopeLabel}</strong>
            </span>
          </div>
        )}
      </div>

      {/* Extracted Payload Cards */}
      {!input.trim() ? (
        <div
          className="p-8 rounded-lg text-center"
          style={{
            background: 'var(--bg-secondary)',
            border: '1px solid var(--border-primary)',
          }}
        >
          <p className="text-sm font-medium mb-1" style={{ color: 'var(--text-primary)' }}>
            Paste logs or upload a file to extract embedded JSON
          </p>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Or click one of the realistic log presets above to test Kubernetes, Nginx, or escaped console dumps.
          </p>
        </div>
      ) : summary.payloads.length === 0 ? (
        <div
          className="p-8 rounded-lg text-center"
          style={{
            background: 'var(--bg-secondary)',
            border: '1px solid var(--border-primary)',
          }}
        >
          <p className="text-sm font-medium mb-1" style={{ color: 'var(--text-primary)' }}>
            No valid JSON payloads found in the input
          </p>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {!detectEscaped
              ? 'Tip: Enable "Also detect escaped JSON" if your logs contain backslash-escaped strings like {\\"key\\":\\"val\\"}.'
              : 'Make sure embedded payloads use valid JSON syntax (double-quoted keys and strings). Broken JSON snippets can be fixed with JSON Repair.'}
          </p>
        </div>
      ) : filteredPayloads.length === 0 ? (
        <div
          className="p-8 rounded-lg text-center"
          style={{
            background: 'var(--bg-secondary)',
            border: '1px solid var(--border-primary)',
          }}
        >
          <p className="text-sm font-medium mb-1" style={{ color: 'var(--text-primary)' }}>
            No payloads match &ldquo;{filterQuery}&rdquo;
          </p>
          <button
            type="button"
            onClick={() => setFilterQuery('')}
            className="text-xs mt-1 hover:underline cursor-pointer"
            style={{ color: 'var(--accent-blue)' }}
          >
            Clear filter to view all {summary.payloads.length} payloads
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredPayloads.map((item) => {
            const isSelected = selectedIds.has(item.id);
            const lines = item.formatted.split('\n');
            const isTall = lines.length > 14;
            const isExpanded = expandedIds.has(item.id);
            const displayedCode =
              isTall && !isExpanded ? `${lines.slice(0, 12).join('\n')}\n  ...` : item.formatted;
            const lineLabel =
              item.startLine === item.endLine
                ? `Line ${item.startLine}`
                : `Lines ${item.startLine}–${item.endLine}`;

            return (
              <div
                key={item.id}
                className="rounded-lg overflow-hidden transition-colors"
                style={{
                  background: 'var(--bg-secondary)',
                  border: isSelected
                    ? '1px solid var(--accent-primary)'
                    : '1px solid var(--border-primary)',
                  boxShadow: isSelected ? '0 0 0 1px var(--accent-primary)' : undefined,
                }}
              >
                {/* Card Header */}
                <div
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 cursor-pointer select-none"
                  style={{
                    background: isSelected
                      ? 'rgba(10, 132, 255, 0.08)'
                      : 'var(--bg-tertiary)',
                    borderBottom: '1px solid var(--border-primary)',
                  }}
                  onClick={() => toggleSelect(item.id)}
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleSelect(item.id)}
                      onClick={(e) => e.stopPropagation()}
                      className="rounded cursor-pointer shrink-0"
                      aria-label={`Select extracted payload #${item.index}`}
                    />

                    <span
                      className="text-xs font-bold font-mono px-1.5 py-0.5 rounded shrink-0"
                      style={{
                        background: 'var(--bg-primary)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      #{item.index}
                    </span>

                    <span
                      className="text-xs font-mono px-2 py-0.5 rounded shrink-0"
                      style={{
                        background: 'rgba(10, 132, 255, 0.14)',
                        color: 'var(--accent-blue)',
                      }}
                    >
                      {lineLabel}
                    </span>

                    <span
                      className="text-xs px-2 py-0.5 rounded shrink-0"
                      style={{
                        background: 'var(--bg-secondary)',
                        color: 'var(--text-secondary)',
                        border: '1px solid var(--border-primary)',
                      }}
                    >
                      {item.kind === 'array'
                        ? `Array · ${item.itemCount} item${item.itemCount !== 1 ? 's' : ''}`
                        : `Object · ${item.itemCount} key${item.itemCount !== 1 ? 's' : ''}`}
                    </span>

                    {item.isEscaped && (
                      <span
                        className="text-xs font-medium px-2 py-0.5 rounded shrink-0"
                        style={{
                          background: 'var(--status-warning-bg)',
                          color: 'var(--accent-amber)',
                        }}
                      >
                        Escaped JSON
                      </span>
                    )}

                    {item.prefix && (
                      <span
                        className="text-xs font-mono truncate max-w-full sm:max-w-[420px]"
                        style={{ color: 'var(--text-muted)' }}
                        title={item.prefix}
                      >
                        {highlightMatches(item.prefix, filterQuery)}
                      </span>
                    )}
                  </div>

                  <div
                    className="flex items-center gap-2 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="text-xs font-mono" style={{ color: 'var(--text-muted)' }}>
                      {formatBytes(item.bytes)}
                    </span>

                    {isTall && (
                      <button
                        type="button"
                        onClick={() => toggleExpand(item.id)}
                        className="btn-inline"
                      >
                        {isExpanded ? 'Collapse' : `Expand (${lines.length} lines)`}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleCopyItem(item)}
                      className="btn-inline inline-flex items-center gap-1"
                    >
                      {copiedId === item.id ? (
                        <>
                          <CheckIcon className="w-3.5 h-3.5 text-accent-green" />
                          Copied!
                        </>
                      ) : (
                        <>
                          <CopyIcon className="w-3.5 h-3.5" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Formatted JSON Body */}
                <pre
                  className="p-3.5 font-mono text-xs leading-relaxed overflow-x-auto m-0"
                  style={{
                    background: 'var(--bg-secondary)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <code>{highlightMatches(displayedCode, filterQuery)}</code>
                </pre>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function SearchIcon({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <circle cx="11" cy="11" r="8" />
      <path d="M21 21l-4.35-4.35" />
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
    >
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  );
}

function UploadIcon({ className }: { className?: string }) {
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
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="17 8 12 3 7 8" />
      <line x1="12" y1="3" x2="12" y2="15" />
    </svg>
  );
}
