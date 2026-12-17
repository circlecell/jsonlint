import {
  useState,
  useMemo,
  useCallback,
  useRef,
  type ChangeEvent,
  type CSSProperties,
} from 'react';
import copy from 'copy-to-clipboard';
import { LazyJsonEditor } from '@/components/react/LazyJsonEditor';
import { parseJSON } from '@/lib/json-utils';

type IssueType = 'missing' | 'placeholder' | 'untranslated' | 'extra' | 'empty';
type FilterTab = 'all' | IssueType;
type MissingStubMode = 'base' | 'empty';

interface FlatEntry {
  key: string;
  segments: (string | number)[];
  value: unknown;
  isString: boolean;
}

interface AuditIssue {
  key: string;
  segments: (string | number)[];
  type: IssueType;
  baseValue: unknown;
  targetValue: unknown;
  basePlaceholders: string[];
  targetPlaceholders: string[];
  missingPlaceholders: string[];
  unexpectedPlaceholders: string[];
}

interface AuditReport {
  baseCount: number;
  targetCount: number;
  cleanCount: number;
  coveragePct: number;
  readyPct: number;
  issues: AuditIssue[];
  counts: Record<IssueType, number>;
  baseEntries: FlatEntry[];
  targetEntries: FlatEntry[];
}

const SAMPLE_BASE_JSON = `{
  "app": {
    "title": "CloudPulse Dashboard"
  },
  "auth": {
    "welcome": "Welcome back, {name}!",
    "login": {
      "title": "Sign in to your account",
      "emailLabel": "Work email",
      "submit": "Continue"
    },
    "sso": {
      "button": "Sign in with SSO"
    }
  },
  "common": {
    "actions": {
      "save": "Save changes",
      "cancel": "Cancel"
    }
  },
  "checkout": {
    "total": "Total due: {currency}{amount}",
    "shippingNotice": "Free express shipping on orders over {threshold}"
  },
  "billing": {
    "invoice": {
      "downloadPdf": "Download PDF receipt ({invoiceId})"
    },
    "plan": {
      "upgradeCta": "Upgrade to Pro"
    }
  },
  "notifications": {
    "badge": "{{count}} new alerts",
    "inboxSummary": "You have {{count}} unread messages in {{folder}}."
  },
  "files": {
    "uploadProgress": "Uploaded %d files to %s"
  },
  "settings": {
    "language": "Display language",
    "profile": {
      "bioPlaceholder": "Tell your team what you work on..."
    },
    "security": {
      "passkeyHint": "Use Touch ID or a hardware security key to sign in faster."
    }
  },
  "errors": {
    "network": {
      "timeout": "The request timed out. Please try again."
    }
  }
}`;

const SAMPLE_TARGET_JSON = `{
  "app": {
    "title": "Panel de CloudPulse"
  },
  "auth": {
    "welcome": "¡Bienvenido de nuevo, {nombre}!",
    "login": {
      "title": "Inicia sesión en tu cuenta",
      "emailLabel": "Correo electrónico laboral",
      "submit": "Continuar",
      "rememberMeLegacy": "Recordarme por 30 días"
    }
  },
  "common": {
    "actions": {
      "save": "Guardar cambios",
      "cancel": "Cancelar"
    }
  },
  "checkout": {
    "total": "Total a pagar: {currency}{amount}",
    "shippingNotice": "Free express shipping on orders over {threshold}"
  },
  "billing": {
    "plan": {
      "upgradeCta": ""
    }
  },
  "notifications": {
    "badge": "{{count}} nuevas alertas",
    "inboxSummary": "Tienes {{count}} mensajes sin leer."
  },
  "files": {
    "uploadProgress": "Subidos %s archivos"
  },
  "settings": {
    "language": "Idioma de visualización",
    "profile": {
      "bioPlaceholder": "Tell your team what you work on..."
    }
  },
  "errors": {
    "network": {
      "timeout": ""
    }
  },
  "legacy": {
    "promoBanner": "Prueba el plan clásico gratis"
  }
}`;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function flattenLocale(
  node: unknown,
  prefix: string = '',
  segments: (string | number)[] = [],
  out: FlatEntry[] = []
): FlatEntry[] {
  if (isPlainObject(node)) {
    const entries = Object.entries(node);
    for (const [k, v] of entries) {
      const nextKey = prefix ? `${prefix}.${k}` : k;
      const nextSegments = [...segments, k];
      if (isPlainObject(v) && Object.keys(v).length > 0) {
        flattenLocale(v, nextKey, nextSegments, out);
      } else if (Array.isArray(v) && v.length > 0) {
        flattenLocale(v, nextKey, nextSegments, out);
      } else {
        out.push({
          key: nextKey,
          segments: nextSegments,
          value: v,
          isString: typeof v === 'string',
        });
      }
    }
  } else if (Array.isArray(node)) {
    node.forEach((item, idx) => {
      const nextKey = `${prefix}[${idx}]`;
      const nextSegments = [...segments, idx];
      if ((isPlainObject(item) && Object.keys(item).length > 0) || (Array.isArray(item) && item.length > 0)) {
        flattenLocale(item, nextKey, nextSegments, out);
      } else {
        out.push({
          key: nextKey,
          segments: nextSegments,
          value: item,
          isString: typeof item === 'string',
        });
      }
    });
  }
  return out;
}

/**
 * Extracts interpolation placeholders across major i18n formats:
 * {{var}}, ${var}, %{var}, {var} (and ICU {var, plural/select/number/...}), and printf %s/%d/%1$s.
 */
function extractPlaceholders(text: string): string[] {
  const tokens: string[] = [];
  const pattern =
    /%%|(\{\{\s*[^{}\s][^}]*?\s*\}\})|(\$\{\s*[^{}\s][^}]*?\s*\})|(%\{\s*[^{}\s][^}]*?\s*\})|(%(?:\d+\$)?[-+0 #']*(?:\d+|\*)?(?:\.(?:\d+|\*))?[sdifuxXoebB])|(\{([a-zA-Z0-9_][a-zA-Z0-9_.-]*)\})|(\{([a-zA-Z_][a-zA-Z0-9_.-]*)\s*,\s*(?:number|date|time|plural|select|selectordinal)\b)/g;

  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match[0] === '%%') {
      continue;
    }
    if (match[1]) {
      tokens.push(match[1].replace(/^\{\{\s*/, '{{').replace(/\s*\}\}$/, '}}'));
    } else if (match[2]) {
      tokens.push(match[2].replace(/^\$\{\s*/, '${').replace(/\s*\}$/, '}'));
    } else if (match[3]) {
      tokens.push(match[3].replace(/^%\{\s*/, '%{').replace(/\s*\}$/, '}'));
    } else if (match[4]) {
      // Avoid false positives like "50%off" when preceded directly by a digit
      if (match.index > 0 && /\d/.test(text[match.index - 1])) {
        continue;
      }
      tokens.push(match[4]);
    } else if (match[5] && match[6]) {
      tokens.push(`{${match[6]}}`);
    } else if (match[7] && match[8]) {
      tokens.push(`{${match[8]}}`);
    }
  }

  return tokens;
}

function diffPlaceholders(
  baseTokens: string[],
  targetTokens: string[]
): { missing: string[]; unexpected: string[] } {
  const baseCounts = new Map<string, number>();
  const targetCounts = new Map<string, number>();

  for (const t of baseTokens) {
    baseCounts.set(t, (baseCounts.get(t) ?? 0) + 1);
  }
  for (const t of targetTokens) {
    targetCounts.set(t, (targetCounts.get(t) ?? 0) + 1);
  }

  const missing: string[] = [];
  const unexpected: string[] = [];

  for (const [token, count] of baseCounts.entries()) {
    const targetCount = targetCounts.get(token) ?? 0;
    for (let i = 0; i < count - targetCount; i++) {
      missing.push(token);
    }
  }

  for (const [token, count] of targetCounts.entries()) {
    const baseCount = baseCounts.get(token) ?? 0;
    for (let i = 0; i < count - baseCount; i++) {
      unexpected.push(token);
    }
  }

  return { missing, unexpected };
}

function setNestedValue(
  root: Record<string, unknown>,
  segments: (string | number)[],
  value: unknown
) {
  let cursor: Record<string, unknown> | unknown[] = root;

  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i];
    const nextSeg = segments[i + 1];
    const shouldBeArray = typeof nextSeg === 'number';

    if (Array.isArray(cursor)) {
      const idx = Number(seg);
      if (cursor[idx] === undefined || typeof cursor[idx] !== 'object' || cursor[idx] === null) {
        cursor[idx] = shouldBeArray ? [] : {};
      }
      cursor = cursor[idx] as Record<string, unknown> | unknown[];
    } else {
      const key = String(seg);
      const existing = Object.prototype.hasOwnProperty.call(cursor, key) ? cursor[key] : undefined;
      if (existing === undefined || typeof existing !== 'object' || existing === null) {
        Object.defineProperty(cursor, key, {
          value: shouldBeArray ? [] : {},
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      cursor = cursor[key] as Record<string, unknown> | unknown[];
    }
  }

  const leaf = segments[segments.length - 1];
  if (Array.isArray(cursor)) {
    cursor[Number(leaf)] = value;
  } else {
    Object.defineProperty(cursor, String(leaf), {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
}

function escapeCsvCell(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n') || value.includes('\r')) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function formatDisplayValue(value: unknown): string {
  if (value === undefined) return '';
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

function runI18nAudit(baseData: unknown, targetData: unknown): AuditReport {
  const baseEntries = flattenLocale(baseData);
  const targetEntries = flattenLocale(targetData);

  const baseMap = new Map<string, FlatEntry>();
  for (const entry of baseEntries) {
    baseMap.set(entry.key, entry);
  }

  const targetMap = new Map<string, FlatEntry>();
  for (const entry of targetEntries) {
    targetMap.set(entry.key, entry);
  }

  const issues: AuditIssue[] = [];
  const counts: Record<IssueType, number> = {
    missing: 0,
    placeholder: 0,
    untranslated: 0,
    extra: 0,
    empty: 0,
  };

  let cleanCount = 0;

  for (const baseEntry of baseEntries) {
    const targetEntry = targetMap.get(baseEntry.key);

    if (!targetEntry) {
      counts.missing++;
      const basePlaceholders = baseEntry.isString
        ? extractPlaceholders(baseEntry.value as string)
        : [];
      issues.push({
        key: baseEntry.key,
        segments: baseEntry.segments,
        type: 'missing',
        baseValue: baseEntry.value,
        targetValue: undefined,
        basePlaceholders,
        targetPlaceholders: [],
        missingPlaceholders: basePlaceholders,
        unexpectedPlaceholders: [],
      });
      continue;
    }

    if (baseEntry.isString && targetEntry.isString) {
      const baseStr = baseEntry.value as string;
      const targetStr = targetEntry.value as string;

      if (baseStr.trim().length > 0 && targetStr.trim().length === 0) {
        counts.empty++;
        const basePlaceholders = extractPlaceholders(baseStr);
        issues.push({
          key: baseEntry.key,
          segments: baseEntry.segments,
          type: 'empty',
          baseValue: baseStr,
          targetValue: targetStr,
          basePlaceholders,
          targetPlaceholders: [],
          missingPlaceholders: basePlaceholders,
          unexpectedPlaceholders: [],
        });
        continue;
      }

      const basePlaceholders = extractPlaceholders(baseStr);
      const targetPlaceholders = extractPlaceholders(targetStr);
      const { missing, unexpected } = diffPlaceholders(basePlaceholders, targetPlaceholders);

      if (missing.length > 0 || unexpected.length > 0) {
        counts.placeholder++;
        issues.push({
          key: baseEntry.key,
          segments: baseEntry.segments,
          type: 'placeholder',
          baseValue: baseStr,
          targetValue: targetStr,
          basePlaceholders,
          targetPlaceholders,
          missingPlaceholders: missing,
          unexpectedPlaceholders: unexpected,
        });
        continue;
      }

      if (baseStr.trim().length > 0 && targetStr === baseStr) {
        counts.untranslated++;
        issues.push({
          key: baseEntry.key,
          segments: baseEntry.segments,
          type: 'untranslated',
          baseValue: baseStr,
          targetValue: targetStr,
          basePlaceholders,
          targetPlaceholders,
          missingPlaceholders: [],
          unexpectedPlaceholders: [],
        });
        continue;
      }

      cleanCount++;
    } else {
      // Non-string leaf values (booleans, numbers, nulls)
      cleanCount++;
    }
  }

  for (const targetEntry of targetEntries) {
    if (!baseMap.has(targetEntry.key)) {
      counts.extra++;
      issues.push({
        key: targetEntry.key,
        segments: targetEntry.segments,
        type: 'extra',
        baseValue: undefined,
        targetValue: targetEntry.value,
        basePlaceholders: [],
        targetPlaceholders: targetEntry.isString
          ? extractPlaceholders(targetEntry.value as string)
          : [],
        missingPlaceholders: [],
        unexpectedPlaceholders: [],
      });
    }
  }

  const baseCount = baseEntries.length;
  const populatedCount = Math.max(0, baseCount - counts.missing - counts.empty);
  const coveragePct = baseCount === 0 ? 100 : Math.round((populatedCount / baseCount) * 100);
  const readyPct = baseCount === 0 ? 100 : Math.round((cleanCount / baseCount) * 100);

  return {
    baseCount,
    targetCount: targetEntries.length,
    cleanCount,
    coveragePct,
    readyPct,
    issues,
    counts,
    baseEntries,
    targetEntries,
  };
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

const ISSUE_BADGE_STYLES: Record<
  IssueType,
  { label: string; bg: string; color: string; border: string }
> = {
  missing: {
    label: 'Missing Key',
    bg: 'rgba(239, 68, 68, 0.14)',
    color: 'var(--accent-red)',
    border: 'rgba(239, 68, 68, 0.35)',
  },
  placeholder: {
    label: 'Placeholder Mismatch',
    bg: 'rgba(139, 92, 246, 0.16)',
    color: '#a855f7',
    border: 'rgba(139, 92, 246, 0.38)',
  },
  untranslated: {
    label: 'Untranslated',
    bg: 'rgba(255, 159, 10, 0.14)',
    color: 'var(--accent-amber)',
    border: 'rgba(255, 159, 10, 0.35)',
  },
  extra: {
    label: 'Extra / Orphan',
    bg: 'rgba(10, 132, 255, 0.14)',
    color: 'var(--accent-blue)',
    border: 'rgba(10, 132, 255, 0.35)',
  },
  empty: {
    label: 'Empty Value',
    bg: 'rgba(249, 115, 22, 0.14)',
    color: '#f97316',
    border: 'rgba(249, 115, 22, 0.35)',
  },
};

export function JsonI18nDiff() {
  const [baseInput, setBaseInput] = useState<string>(SAMPLE_BASE_JSON);
  const [targetInput, setTargetInput] = useState<string>(SAMPLE_TARGET_JSON);
  const [baseFileName, setBaseFileName] = useState<string>('en.json');
  const [targetFileName, setTargetFileName] = useState<string>('es.json');
  const [activeTab, setActiveTab] = useState<FilterTab>('all');
  const [searchFilter, setSearchFilter] = useState<string>('');
  const [missingStubMode, setMissingStubMode] = useState<MissingStubMode>('base');
  const [dropExtraKeys, setDropExtraKeys] = useState<boolean>(true);
  const [copiedAction, setCopiedAction] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const baseFileRef = useRef<HTMLInputElement>(null);
  const targetFileRef = useRef<HTMLInputElement>(null);

  const baseParsed = useMemo(() => {
    if (!baseInput.trim()) return { valid: false, error: 'Base locale JSON is empty' } as const;
    const res = parseJSON(baseInput);
    if (!res.valid) return { valid: false, error: res.error ?? 'Invalid JSON', line: res.line } as const;
    if (!isPlainObject(res.data)) {
      return { valid: false, error: 'Base locale must be a JSON object ({ ... })' } as const;
    }
    return { valid: true, data: res.data } as const;
  }, [baseInput]);

  const targetParsed = useMemo(() => {
    if (!targetInput.trim()) return { valid: false, error: 'Target locale JSON is empty' } as const;
    const res = parseJSON(targetInput);
    if (!res.valid) return { valid: false, error: res.error ?? 'Invalid JSON', line: res.line } as const;
    if (!isPlainObject(res.data)) {
      return { valid: false, error: 'Target locale must be a JSON object ({ ... })' } as const;
    }
    return { valid: true, data: res.data } as const;
  }, [targetInput]);

  const report = useMemo<AuditReport | null>(() => {
    if (!baseParsed.valid || !targetParsed.valid) return null;
    return runI18nAudit(baseParsed.data, targetParsed.data);
  }, [baseParsed, targetParsed]);

  const filteredIssues = useMemo(() => {
    if (!report) return [];
    const q = searchFilter.trim().toLowerCase();
    return report.issues.filter((issue) => {
      if (activeTab !== 'all' && issue.type !== activeTab) return false;
      if (!q) return true;
      return (
        issue.key.toLowerCase().includes(q) ||
        formatDisplayValue(issue.baseValue).toLowerCase().includes(q) ||
        formatDisplayValue(issue.targetValue).toLowerCase().includes(q)
      );
    });
  }, [report, activeTab, searchFilter]);

  const handleUpload = useCallback(
    (side: 'base' | 'target') => (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (event) => {
        const content = typeof event.target?.result === 'string' ? event.target.result : '';
        if (side === 'base') {
          setBaseInput(content);
          setBaseFileName(file.name);
        } else {
          setTargetInput(content);
          setTargetFileName(file.name);
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    },
    []
  );

  const handleLoadSample = useCallback(() => {
    setBaseInput(SAMPLE_BASE_JSON);
    setTargetInput(SAMPLE_TARGET_JSON);
    setBaseFileName('en.json');
    setTargetFileName('es.json');
    setActiveTab('all');
    setSearchFilter('');
  }, []);

  const handleSwap = useCallback(() => {
    setBaseInput(targetInput);
    setTargetInput(baseInput);
    setBaseFileName(targetFileName);
    setTargetFileName(baseFileName);
  }, [baseInput, targetInput, baseFileName, targetFileName]);

  const handleClear = useCallback(() => {
    setBaseInput('');
    setTargetInput('');
    setSearchFilter('');
  }, []);

  const triggerActionFeedback = useCallback((action: string) => {
    setCopiedAction(action);
    window.setTimeout(() => {
      setCopiedAction((curr) => (curr === action ? null : curr));
    }, 2000);
  }, []);

  const handleCopyKeyPath = useCallback((keyPath: string) => {
    copy(keyPath);
    setCopiedKey(keyPath);
    window.setTimeout(() => {
      setCopiedKey((curr) => (curr === keyPath ? null : curr));
    }, 1500);
  }, []);

  const handleCopyMissingNestedJson = useCallback(() => {
    if (!report) return;
    const missingIssues = report.issues.filter((i) => i.type === 'missing');
    if (missingIssues.length === 0) return;

    const nested: Record<string, unknown> = {};
    for (const issue of missingIssues) {
      const stubValue = missingStubMode === 'empty' ? '' : issue.baseValue;
      setNestedValue(nested, issue.segments, stubValue);
    }

    copy(JSON.stringify(nested, null, 2));
    triggerActionFeedback('missing-json');
  }, [report, missingStubMode, triggerActionFeedback]);

  const handleDownloadTranslatorCsv = useCallback(() => {
    if (!report) return;
    const rowsToExport = report.issues.filter(
      (i) => i.type === 'missing' || i.type === 'empty'
    );
    if (rowsToExport.length === 0) return;

    const header = ['key', 'status', 'base_value', 'target_translation', 'placeholders'];
    const lines = [header.join(',')];

    for (const item of rowsToExport) {
      const row = [
        escapeCsvCell(item.key),
        escapeCsvCell(item.type),
        escapeCsvCell(formatDisplayValue(item.baseValue)),
        escapeCsvCell(''),
        escapeCsvCell(item.basePlaceholders.join(' ')),
      ];
      lines.push(row.join(','));
    }

    // Include UTF-8 BOM so Excel preserves accented and non-Latin characters cleanly
    const csvContent = `\uFEFF${lines.join('\r\n')}\r\n`;
    const baseStem = targetFileName.replace(/\.json$/i, '') || 'target';
    downloadFile(csvContent, `${baseStem}-missing-translations.csv`, 'text/csv;charset=utf-8');
  }, [report, targetFileName]);

  const buildSyncedTargetJson = useCallback((): string | null => {
    if (!report) return null;

    const targetMap = new Map<string, FlatEntry>();
    for (const entry of report.targetEntries) {
      targetMap.set(entry.key, entry);
    }

    const baseKeySet = new Set(report.baseEntries.map((e) => e.key));
    const synced: Record<string, unknown> = {};

    // Preserve base locale key order
    for (const baseEntry of report.baseEntries) {
      const existingTarget = targetMap.get(baseEntry.key);
      if (existingTarget !== undefined) {
        setNestedValue(synced, baseEntry.segments, existingTarget.value);
      } else {
        const stubValue = missingStubMode === 'empty' ? '' : baseEntry.value;
        setNestedValue(synced, baseEntry.segments, stubValue);
      }
    }

    // Optionally keep extra/orphan keys from target
    if (!dropExtraKeys) {
      for (const targetEntry of report.targetEntries) {
        if (!baseKeySet.has(targetEntry.key)) {
          setNestedValue(synced, targetEntry.segments, targetEntry.value);
        }
      }
    }

    return JSON.stringify(synced, null, 2) + '\n';
  }, [report, missingStubMode, dropExtraKeys]);

  const handleDownloadSyncedJson = useCallback(() => {
    const content = buildSyncedTargetJson();
    if (!content) return;
    const stem = targetFileName.replace(/\.json$/i, '') || 'target';
    downloadFile(content, `${stem}.synced.json`, 'application/json;charset=utf-8');
  }, [buildSyncedTargetJson, targetFileName]);

  const handleCopySyncedJson = useCallback(() => {
    const content = buildSyncedTargetJson();
    if (!content) return;
    copy(content);
    triggerActionFeedback('synced-json');
  }, [buildSyncedTargetJson, triggerActionFeedback]);

  const tabs: { id: FilterTab; label: string; count: number }[] = report
    ? [
        { id: 'all', label: 'All Issues', count: report.issues.length },
        { id: 'missing', label: 'Missing', count: report.counts.missing },
        { id: 'placeholder', label: 'Placeholders', count: report.counts.placeholder },
        { id: 'untranslated', label: 'Untranslated', count: report.counts.untranslated },
        { id: 'extra', label: 'Extra', count: report.counts.extra },
        { id: 'empty', label: 'Empty', count: report.counts.empty },
      ]
    : [];

  const csvExportCount = report ? report.counts.missing + report.counts.empty : 0;

  // Progress bar segment percentages
  const cleanPctBar =
    report && report.baseCount > 0 ? (report.cleanCount / report.baseCount) * 100 : 0;
  const warnPctBar =
    report && report.baseCount > 0
      ? ((report.counts.untranslated + report.counts.placeholder) / report.baseCount) * 100
      : 0;
  const missingPctBar =
    report && report.baseCount > 0
      ? ((report.counts.missing + report.counts.empty) / report.baseCount) * 100
      : 0;

  return (
    <div className="space-y-4">
      {/* Top Action Toolbar */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg"
        style={{
          background: 'var(--bg-secondary)',
          border: '1px solid var(--border-primary)',
        }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleLoadSample}
            className="btn-inline inline-flex items-center gap-1.5"
          >
            Load Sample (en.json vs es.json)
          </button>
          <button
            type="button"
            onClick={handleSwap}
            className="btn-inline inline-flex items-center gap-1.5"
          >
            <SwapIcon className="w-3.5 h-3.5" />
            Swap Base ↔ Target
          </button>
          <button
            type="button"
            onClick={handleClear}
            className="btn-inline"
          >
            Clear
          </button>
        </div>

        {report && (
          <div className="flex items-center gap-2 text-xs font-medium">
            {report.issues.length === 0 ? (
              <span
                className="px-2.5 py-1 rounded-full"
                style={{
                  background: 'var(--status-valid-bg)',
                  color: 'var(--accent-green)',
                }}
              >
                100% Synced · 0 issues
              </span>
            ) : (
              <span
                className="px-2.5 py-1 rounded-full"
                style={{
                  background: 'var(--status-warning-bg)',
                  color: 'var(--accent-amber)',
                }}
              >
                {report.issues.length} issue{report.issues.length !== 1 ? 's' : ''} across{' '}
                {report.baseCount} base keys
              </span>
            )}
          </div>
        )}
      </div>

      {/* Side-by-Side Locale Editors */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Base / Source Locale */}
        <div>
          <div className="editor-panel-header">
            <div className="flex items-center gap-2 min-w-0">
              <label
                className="text-sm font-medium truncate"
                style={{ color: 'var(--text-secondary)' }}
              >
                Base / Source Locale
              </label>
              <span
                className="text-xs font-mono px-2 py-0.5 rounded"
                style={{
                  background: 'var(--bg-tertiary)',
                  color: 'var(--accent-blue)',
                }}
              >
                {baseFileName}
              </span>
              {report && (
                <span className="text-xs font-mono" style={{ color: 'var(--text-muted)' }}>
                  ({report.baseCount} keys)
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <input
                ref={baseFileRef}
                type="file"
                accept=".json,application/json"
                onChange={handleUpload('base')}
                className="hidden"
                aria-label="Upload base locale JSON file"
              />
              <button
                type="button"
                onClick={() => baseFileRef.current?.click()}
                className="btn-inline inline-flex items-center gap-1"
              >
                <UploadIcon className="w-3.5 h-3.5" />
                Upload .json
              </button>
            </div>
          </div>

          <div
            className={`editor-container ${
              baseInput.trim() ? (baseParsed.valid ? '' : 'invalid') : ''
            }`}
          >
            <LazyJsonEditor
              value={baseInput}
              onChange={setBaseInput}
              height="320px"
              language="json"
              errorLine={!baseParsed.valid && 'line' in baseParsed ? baseParsed.line : null}
            />
          </div>

          {!baseParsed.valid && baseInput.trim() && (
            <div
              className="mt-2 px-3 py-2 rounded-md text-xs font-mono"
              style={{
                background: 'var(--status-error-bg)',
                color: 'var(--accent-red)',
              }}
            >
              Base JSON error: {baseParsed.error}
            </div>
          )}
        </div>

        {/* Target Locale */}
        <div>
          <div className="editor-panel-header">
            <div className="flex items-center gap-2 min-w-0">
              <label
                className="text-sm font-medium truncate"
                style={{ color: 'var(--text-secondary)' }}
              >
                Target Locale
              </label>
              <span
                className="text-xs font-mono px-2 py-0.5 rounded"
                style={{
                  background: 'var(--bg-tertiary)',
                  color: 'var(--accent-green)',
                }}
              >
                {targetFileName}
              </span>
              {report && (
                <span className="text-xs font-mono" style={{ color: 'var(--text-muted)' }}>
                  ({report.targetCount} keys)
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <input
                ref={targetFileRef}
                type="file"
                accept=".json,application/json"
                onChange={handleUpload('target')}
                className="hidden"
                aria-label="Upload target locale JSON file"
              />
              <button
                type="button"
                onClick={() => targetFileRef.current?.click()}
                className="btn-inline inline-flex items-center gap-1"
              >
                <UploadIcon className="w-3.5 h-3.5" />
                Upload .json
              </button>
            </div>
          </div>

          <div
            className={`editor-container ${
              targetInput.trim() ? (targetParsed.valid ? '' : 'invalid') : ''
            }`}
          >
            <LazyJsonEditor
              value={targetInput}
              onChange={setTargetInput}
              height="320px"
              language="json"
              errorLine={!targetParsed.valid && 'line' in targetParsed ? targetParsed.line : null}
            />
          </div>

          {!targetParsed.valid && targetInput.trim() && (
            <div
              className="mt-2 px-3 py-2 rounded-md text-xs font-mono"
              style={{
                background: 'var(--status-error-bg)',
                color: 'var(--accent-red)',
              }}
            >
              Target JSON error: {targetParsed.error}
            </div>
          )}
        </div>
      </div>

      {/* Audit Summary + Completion Percentage Bar */}
      {report && (
        <div
          className="p-4 rounded-lg space-y-3"
          style={{
            background: 'var(--bg-secondary)',
            border: '1px solid var(--border-primary)',
          }}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                Translation Readiness
              </span>
              <span className="ml-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                {report.cleanCount} of {report.baseCount} base keys translated cleanly ({report.coveragePct}% key coverage)
              </span>
            </div>
            <span
              className="text-lg font-bold font-mono"
              style={{
                color:
                  report.readyPct === 100
                    ? 'var(--accent-green)'
                    : report.readyPct >= 70
                      ? 'var(--accent-blue)'
                      : 'var(--accent-amber)',
              }}
            >
              {report.readyPct}% Ready
            </span>
          </div>

          {/* Stacked Progress Bar */}
          <div
            className="w-full h-3 rounded-full overflow-hidden flex"
            style={{ background: 'var(--bg-tertiary)' }}
            role="progressbar"
            aria-valuenow={report.readyPct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Translation completion percentage"
          >
            {cleanPctBar > 0 && (
              <div
                style={{
                  width: `${cleanPctBar}%`,
                  background: 'var(--accent-green)',
                }}
                title={`Translated cleanly: ${report.cleanCount}`}
              />
            )}
            {warnPctBar > 0 && (
              <div
                style={{
                  width: `${warnPctBar}%`,
                  background: 'var(--accent-amber)',
                }}
                title={`Needs review (placeholder/untranslated): ${
                  report.counts.placeholder + report.counts.untranslated
                }`}
              />
            )}
            {missingPctBar > 0 && (
              <div
                style={{
                  width: `${missingPctBar}%`,
                  background: 'var(--accent-red)',
                }}
                title={`Missing or empty: ${report.counts.missing + report.counts.empty}`}
              />
            )}
          </div>

          {/* Legend */}
          <div className="flex flex-wrap items-center gap-4 text-xs" style={{ color: 'var(--text-muted)' }}>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: 'var(--accent-green)' }} />
              Clean: <strong style={{ color: 'var(--text-primary)' }}>{report.cleanCount}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: 'var(--accent-amber)' }} />
              Placeholders / Untranslated:{' '}
              <strong style={{ color: 'var(--text-primary)' }}>
                {report.counts.placeholder + report.counts.untranslated}
              </strong>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: 'var(--accent-red)' }} />
              Missing / Empty:{' '}
              <strong style={{ color: 'var(--text-primary)' }}>
                {report.counts.missing + report.counts.empty}
              </strong>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: 'var(--accent-blue)' }} />
              Extra / Orphan:{' '}
              <strong style={{ color: 'var(--text-primary)' }}>{report.counts.extra}</strong>
            </span>
          </div>
        </div>
      )}

      {/* One-Click Exports + Synced Target Options */}
      {report && (
        <div
          className="p-3.5 rounded-lg space-y-3"
          style={{
            background: 'var(--bg-secondary)',
            border: '1px solid var(--border-primary)',
          }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyMissingNestedJson}
              disabled={report.counts.missing === 0}
              className="btn btn-primary !px-3 !py-1.5 !text-xs disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {copiedAction === 'missing-json' ? (
                <>
                  <CheckIcon className="w-3.5 h-3.5" />
                  Copied Missing JSON!
                </>
              ) : (
                <>
                  <CopyIcon className="w-3.5 h-3.5" />
                  Copy Missing Keys (Nested JSON)
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleDownloadTranslatorCsv}
              disabled={csvExportCount === 0}
              className="btn btn-secondary !px-3 !py-1.5 !text-xs disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <DownloadIcon className="w-3.5 h-3.5" />
              Download Missing Keys for Translators (CSV)
            </button>

            <button
              type="button"
              onClick={handleDownloadSyncedJson}
              className="btn btn-secondary !px-3 !py-1.5 !text-xs"
            >
              <DownloadIcon className="w-3.5 h-3.5" />
              Download Synced Target JSON
            </button>

            <button
              type="button"
              onClick={handleCopySyncedJson}
              className="btn btn-secondary !px-3 !py-1.5 !text-xs"
            >
              {copiedAction === 'synced-json' ? (
                <>
                  <CheckIcon className="w-3.5 h-3.5 text-accent-green" />
                  Copied Synced!
                </>
              ) : (
                <>
                  <CopyIcon className="w-3.5 h-3.5" />
                  Copy Synced JSON
                </>
              )}
            </button>
          </div>

          <div
            className="flex flex-wrap items-center gap-4 pt-2 text-xs"
            style={{
              borderTop: '1px solid var(--border-hairline)',
              color: 'var(--text-secondary)',
            }}
          >
            <label className="inline-flex items-center gap-2">
              <span style={{ color: 'var(--text-muted)' }}>Stub missing keys with:</span>
              <select
                value={missingStubMode}
                onChange={(e) => setMissingStubMode(e.target.value as MissingStubMode)}
                className="px-2 py-1 rounded text-xs"
                style={{
                  background: 'var(--bg-primary)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border-primary)',
                }}
              >
                <option value="base">Base locale text (recommended)</option>
                <option value="empty">Empty string (&quot;&quot;)</option>
              </select>
            </label>

            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={dropExtraKeys}
                onChange={(e) => setDropExtraKeys(e.target.checked)}
                className="rounded cursor-pointer"
              />
              <span>Drop extra / orphan keys in Synced Target JSON</span>
            </label>
          </div>
        </div>
      )}

      {/* Filter Tabs + Diff Audit Table */}
      {report && (
        <div
          className="rounded-lg overflow-hidden"
          style={{
            background: 'var(--bg-secondary)',
            border: '1px solid var(--border-primary)',
          }}
        >
          {/* Tabs & Key Search Header */}
          <div
            className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 p-3"
            style={{
              background: 'var(--bg-tertiary)',
              borderBottom: '1px solid var(--border-primary)',
            }}
          >
            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filter i18n issues">
              {tabs.map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setActiveTab(tab.id)}
                    className="px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer inline-flex items-center gap-1.5"
                    style={{
                      background: isActive ? 'var(--accent-primary)' : 'var(--bg-secondary)',
                      color: isActive ? '#ffffff' : 'var(--text-secondary)',
                      border: `1px solid ${isActive ? 'var(--accent-primary)' : 'var(--border-primary)'}`,
                    }}
                  >
                    <span>{tab.label}</span>
                    <span
                      className="px-1.5 py-0.2 rounded-full text-[11px] font-mono"
                      style={{
                        background: isActive ? 'rgba(255,255,255,0.22)' : 'var(--bg-tertiary)',
                        color: isActive ? '#ffffff' : 'var(--text-primary)',
                      }}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="relative w-full lg:w-64">
              <SearchIcon
                className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                style={{ color: 'var(--text-muted)' }}
              />
              <input
                type="text"
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                placeholder="Filter keys or values..."
                className="w-full pl-8 pr-7 py-1.5 rounded-md text-xs focus:outline-none"
                style={{
                  background: 'var(--bg-primary)',
                  border: '1px solid var(--border-primary)',
                  color: 'var(--text-primary)',
                }}
                aria-label="Filter diff table by key or translation text"
              />
              {searchFilter && (
                <button
                  type="button"
                  onClick={() => setSearchFilter('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-xs cursor-pointer"
                  style={{ color: 'var(--text-muted)' }}
                  aria-label="Clear table filter"
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          {/* Diff Table Body */}
          {report.issues.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm font-semibold mb-1" style={{ color: 'var(--accent-green)' }}>
                No localization issues found
              </p>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Every key in {baseFileName} is present, translated, non-empty, and has matching interpolation placeholders in {targetFileName}.
              </p>
            </div>
          ) : filteredIssues.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm font-medium mb-1" style={{ color: 'var(--text-primary)' }}>
                No issues in this view
              </p>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {searchFilter
                  ? `No keys match "${searchFilter}".`
                  : 'Switch to another tab to inspect remaining localization issues.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr
                    style={{
                      background: 'var(--bg-primary)',
                      borderBottom: '1px solid var(--border-primary)',
                      color: 'var(--text-muted)',
                    }}
                  >
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Key Path</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Issue</th>
                    <th className="py-2.5 px-3 font-semibold">Base ({baseFileName})</th>
                    <th className="py-2.5 px-3 font-semibold">Target ({targetFileName})</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredIssues.map((issue) => {
                    const badge = ISSUE_BADGE_STYLES[issue.type];
                    return (
                      <tr
                        key={`${issue.type}-${issue.key}`}
                        className="align-top transition-colors hover:bg-[var(--bg-tertiary)]"
                        style={{ borderBottom: '1px solid var(--border-hairline)' }}
                      >
                        {/* Key Path */}
                        <td className="py-3 px-3 font-mono whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleCopyKeyPath(issue.key)}
                            className="text-left hover:underline cursor-pointer"
                            style={{ color: 'var(--accent-blue)' }}
                            title="Click to copy key path"
                          >
                            {issue.key}
                          </button>
                          {copiedKey === issue.key && (
                            <span
                              className="ml-1.5 text-[10px] font-sans"
                              style={{ color: 'var(--accent-green)' }}
                            >
                              Copied
                            </span>
                          )}
                        </td>

                        {/* Issue Badge + Placeholder Diff Details */}
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className="inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold"
                            style={{
                              background: badge.bg,
                              color: badge.color,
                              border: `1px solid ${badge.border}`,
                            }}
                          >
                            {badge.label}
                          </span>
                          {issue.type === 'placeholder' && (
                            <div className="mt-1.5 space-y-1 font-mono text-[11px] whitespace-normal max-w-[240px]">
                              {issue.missingPlaceholders.length > 0 && (
                                <div style={{ color: 'var(--accent-red)' }}>
                                  Missing: {issue.missingPlaceholders.join(', ')}
                                </div>
                              )}
                              {issue.unexpectedPlaceholders.length > 0 && (
                                <div style={{ color: 'var(--accent-amber)' }}>
                                  Unexpected: {issue.unexpectedPlaceholders.join(', ')}
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        {/* Base Value */}
                        <td
                          className="py-3 px-3 max-w-[300px] break-words"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {issue.baseValue === undefined ? (
                            <span className="italic" style={{ color: 'var(--text-muted)' }}>
                              (not in base)
                            </span>
                          ) : (
                            <span className="font-mono text-xs">{formatDisplayValue(issue.baseValue)}</span>
                          )}
                        </td>

                        {/* Target Value */}
                        <td
                          className="py-3 px-3 max-w-[300px] break-words"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {issue.targetValue === undefined ? (
                            <span className="italic" style={{ color: 'var(--accent-red)' }}>
                              (missing)
                            </span>
                          ) : typeof issue.targetValue === 'string' && issue.targetValue.trim() === '' ? (
                            <span className="italic" style={{ color: '#f97316' }}>
                              {issue.targetValue === '' ? '"" (empty string)' : '(whitespace only)'}
                            </span>
                          ) : (
                            <span className="font-mono text-xs">{formatDisplayValue(issue.targetValue)}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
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

function SwapIcon({ className }: { className?: string }) {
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
      <polyline points="17 1 21 5 17 9" />
      <path d="M3 11V9a4 4 0 0 1 4-4h14" />
      <polyline points="7 23 3 19 7 15" />
      <path d="M21 13v2a4 4 0 0 1-4 4H3" />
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
