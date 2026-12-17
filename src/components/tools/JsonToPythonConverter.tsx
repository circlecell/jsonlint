import {
  useState,
  useMemo,
  useRef,
  useCallback,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { LazyJsonEditor } from '@/components/react/LazyJsonEditor';

type PythonFormat = 'pydantic_v2' | 'dataclass' | 'typeddict' | 'pydantic_v1';

interface PythonOptions {
  rootClassName: string;
  format: PythonFormat;
  snakeCase: boolean;
  useOptional: boolean;
  strictExtra: boolean;
}

type InferredNode =
  | { kind: 'str' }
  | { kind: 'int' }
  | { kind: 'float' }
  | { kind: 'bool' }
  | { kind: 'null' }
  | { kind: 'any' }
  | { kind: 'array'; element: InferredNode }
  | {
      kind: 'object';
      properties: Map<string, { node: InferredNode; optional: boolean }>;
    }
  | { kind: 'union'; members: InferredNode[] };

interface PresetItem {
  id: string;
  label: string;
  rootClassName: string;
  json: string;
}

const PRESETS: PresetItem[] = [
  {
    id: 'fastapi',
    label: 'FastAPI User',
    rootClassName: 'UserProfile',
    json: JSON.stringify(
      {
        id: 42,
        userName: 'elena_vance',
        email: 'elena@acme.dev',
        isActive: true,
        trustScore: 98.5,
        avatarUrl: null,
        tags: ['python', 'fastapi', 'pydantic'],
        profile: {
          firstName: 'Elena',
          lastName: 'Vance',
          age: 31,
          timezone: 'America/Chicago',
        },
        sessions: [
          {
            sessionId: 'sess_01',
            ipAddress: '198.51.100.42',
            userAgent: 'macOS Chrome',
            revokedAt: null,
          },
          {
            sessionId: 'sess_02',
            ipAddress: '203.0.113.19',
            revokedAt: '2026-12-16T00:00:00Z',
          },
        ],
      },
      null,
      2
    ),
  },
  {
    id: 'llm',
    label: 'OpenAI / LLM Extraction',
    rootClassName: 'InvoiceExtraction',
    json: JSON.stringify(
      {
        invoiceNumber: 'INV-2026-0891',
        vendorName: 'Northstar Cloud Inc.',
        currency: 'USD',
        totalAmount: 1420.5,
        isPaid: false,
        purchaseOrder: null,
        lineItems: [
          {
            description: 'GPU Inference Cluster (H100)',
            quantity: 4,
            unitPrice: 325.0,
            taxExempt: false,
          },
          {
            description: 'Enterprise Support SLA',
            quantity: 1,
            unitPrice: 120.5,
            taxExempt: true,
            notes: 'Annual discount applied',
          },
        ],
      },
      null,
      2
    ),
  },
  {
    id: 'webhook',
    label: 'Stripe Webhook Event',
    rootClassName: 'WebhookEvent',
    json: JSON.stringify(
      {
        eventId: 'evt_1Q9x2KLkdIwHu7ix',
        eventType: 'checkout.session.completed',
        apiVersion: '2026-01-28',
        liveMode: true,
        createdTimestamp: 1765972800,
        data: {
          customerId: 'cus_R482kP9',
          amountTotal: 4900,
          paymentStatus: 'paid',
          couponCode: null,
          metadata: {
            planTier: 'pro',
            referralSource: 'docs',
          },
        },
      },
      null,
      2
    ),
  },
];

const PYTHON_KEYWORDS = new Set([
  'False',
  'None',
  'True',
  'and',
  'as',
  'assert',
  'async',
  'await',
  'break',
  'class',
  'continue',
  'def',
  'del',
  'elif',
  'else',
  'except',
  'finally',
  'for',
  'from',
  'global',
  'if',
  'import',
  'in',
  'is',
  'lambda',
  'nonlocal',
  'not',
  'or',
  'pass',
  'raise',
  'return',
  'try',
  'while',
  'with',
  'yield',
]);

function toSnakeCase(raw: string): string {
  const snake = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/[^a-zA-Z0-9_]+/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();
  return sanitizePythonIdentifier(snake || 'field');
}

function sanitizePythonIdentifier(raw: string): string {
  let cleaned = raw.replace(/[^a-zA-Z0-9_]/g, '_');
  if (!cleaned) cleaned = 'field';
  if (/^[0-9]/.test(cleaned)) cleaned = `field_${cleaned}`;
  if (PYTHON_KEYWORDS.has(cleaned)) cleaned = `${cleaned}_`;
  return cleaned;
}

function toPascalCase(raw: string, fallback = 'Root'): string {
  const words = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return fallback;
  const joined = words
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join('');
  return /^[0-9]/.test(joined) ? `Model${joined}` : joined;
}

function singularize(word: string): string {
  const pascal = toPascalCase(word, 'Item');
  if (pascal.length <= 3) return pascal;
  if (pascal.endsWith('ies') && pascal.length > 4) {
    return `${pascal.slice(0, -3)}y`;
  }
  if (/(ses|xes|zes|ches|shes)$/i.test(pascal) && pascal.length > 4) {
    return pascal.slice(0, -2);
  }
  if (pascal.endsWith('s') && !pascal.endsWith('ss') && !pascal.endsWith('us')) {
    return pascal.slice(0, -1);
  }
  return pascal;
}

function inferNode(value: unknown): InferredNode {
  if (value === null) return { kind: 'null' };
  if (typeof value === 'string') return { kind: 'str' };
  if (typeof value === 'boolean') return { kind: 'bool' };
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { kind: 'int' } : { kind: 'float' };
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return { kind: 'array', element: { kind: 'any' } };
    }
    let merged = inferNode(value[0]);
    for (let i = 1; i < value.length; i += 1) {
      merged = mergeNodes(merged, inferNode(value[i]));
    }
    return { kind: 'array', element: merged };
  }
  if (typeof value === 'object') {
    const properties = new Map<string, { node: InferredNode; optional: boolean }>();
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      properties.set(k, { node: inferNode(v), optional: false });
    }
    return { kind: 'object', properties };
  }
  return { kind: 'any' };
}

function mergeDirect(a: InferredNode, b: InferredNode): InferredNode | null {
  if (a.kind === 'any') return b;
  if (b.kind === 'any') return a;
  if (a.kind === b.kind) {
    if (a.kind === 'array' && b.kind === 'array') {
      return { kind: 'array', element: mergeNodes(a.element, b.element) };
    }
    if (a.kind === 'object' && b.kind === 'object') {
      const merged = new Map<string, { node: InferredNode; optional: boolean }>();
      const allKeys = new Set([...a.properties.keys(), ...b.properties.keys()]);
      for (const key of allKeys) {
        const pa = a.properties.get(key);
        const pb = b.properties.get(key);
        if (pa && pb) {
          merged.set(key, {
            node: mergeNodes(pa.node, pb.node),
            optional: pa.optional || pb.optional,
          });
        } else if (pa) {
          merged.set(key, { node: pa.node, optional: true });
        } else if (pb) {
          merged.set(key, { node: pb.node, optional: true });
        }
      }
      return { kind: 'object', properties: merged };
    }
    if (a.kind !== 'union') return a;
  }
  if (
    (a.kind === 'int' && b.kind === 'float') ||
    (a.kind === 'float' && b.kind === 'int')
  ) {
    return { kind: 'float' };
  }
  return null;
}

function mergeNodes(a: InferredNode, b: InferredNode): InferredNode {
  const direct = mergeDirect(a, b);
  if (direct) return direct;

  const rawMembers: InferredNode[] = [
    ...(a.kind === 'union' ? a.members : [a]),
    ...(b.kind === 'union' ? b.members : [b]),
  ];

  const mergedMembers: InferredNode[] = [];
  for (const candidate of rawMembers) {
    let absorbed = false;
    for (let i = 0; i < mergedMembers.length; i += 1) {
      const combined = mergeDirect(mergedMembers[i], candidate);
      if (combined) {
        mergedMembers[i] = combined;
        absorbed = true;
        break;
      }
    }
    if (!absorbed) {
      mergedMembers.push(candidate);
    }
  }

  return mergedMembers.length === 1
    ? mergedMembers[0]
    : { kind: 'union', members: mergedMembers };
}

function generatePythonCode(
  parsed: unknown,
  options: PythonOptions
): { code: string; classCount: number } {
  const rootName = toPascalCase(options.rootClassName, 'Root');
  const rootNode = inferNode(parsed);
  const modernTyping = options.format !== 'pydantic_v1';

  const classes: Array<{ name: string; code: string }> = [];
  const usedNames = new Set<string>([rootName]);
  const typingImports = new Set<string>();
  const pydanticImports = new Set<string>();
  let needsDataclass = false;

  function allocateClassName(hint: string, parentHint?: string): string {
    const base = toPascalCase(hint, 'Item');
    if (!usedNames.has(base)) {
      usedNames.add(base);
      return base;
    }
    if (parentHint) {
      const scoped = `${toPascalCase(parentHint)}${base}`;
      if (!usedNames.has(scoped)) {
        usedNames.add(scoped);
        return scoped;
      }
    }
    let idx = 2;
    while (usedNames.has(`${base}${idx}`)) {
      idx += 1;
    }
    const candidate = `${base}${idx}`;
    usedNames.add(candidate);
    return candidate;
  }

  function wrapOptional(typeExpr: string): string {
    if (typeExpr === 'None') return 'None';
    if (modernTyping) {
      if (typeExpr.endsWith(' | None') || typeExpr.includes(' | None |')) {
        return typeExpr;
      }
      return `${typeExpr} | None`;
    }
    typingImports.add('Optional');
    if (typeExpr.startsWith('Optional[')) return typeExpr;
    return `Optional[${typeExpr}]`;
  }

  function wrapList(elemType: string): string {
    if (modernTyping) {
      return `list[${elemType}]`;
    }
    typingImports.add('List');
    return `List[${elemType}]`;
  }

  function formatUnion(members: string[]): string {
    const unique = Array.from(new Set(members));
    if (unique.length === 1) return unique[0];
    if (modernTyping) {
      return unique.join(' | ');
    }
    const hasNull = unique.includes('None');
    const nonNull = unique.filter((m) => m !== 'None');
    if (nonNull.length === 0) return 'None';
    if (nonNull.length === 1) {
      return hasNull ? wrapOptional(nonNull[0]) : nonNull[0];
    }
    typingImports.add('Union');
    const unionExpr = `Union[${nonNull.join(', ')}]`;
    return hasNull ? wrapOptional(unionExpr) : unionExpr;
  }

  function resolveType(
    node: InferredNode,
    hint: string,
    parentHint: string
  ): { typeExpr: string; isNullable: boolean } {
    switch (node.kind) {
      case 'str':
        return { typeExpr: 'str', isNullable: false };
      case 'int':
        return { typeExpr: 'int', isNullable: false };
      case 'float':
        return { typeExpr: 'float', isNullable: false };
      case 'bool':
        return { typeExpr: 'bool', isNullable: false };
      case 'null':
        if (options.useOptional) {
          typingImports.add('Any');
          return { typeExpr: wrapOptional('Any'), isNullable: true };
        }
        return { typeExpr: 'None', isNullable: true };
      case 'any':
        typingImports.add('Any');
        return { typeExpr: 'Any', isNullable: false };
      case 'array': {
        const elemHint = singularize(hint);
        const elem = resolveType(node.element, elemHint, hint);
        return { typeExpr: wrapList(elem.typeExpr), isNullable: false };
      }
      case 'object': {
        if (node.properties.size === 0) {
          typingImports.add('Any');
          if (!modernTyping) typingImports.add('Dict');
          return {
            typeExpr: modernTyping ? 'dict[str, Any]' : 'Dict[str, Any]',
            isNullable: false,
          };
        }
        const clsName = allocateClassName(hint, parentHint);
        emitClass(node, clsName);
        return { typeExpr: clsName, isNullable: false };
      }
      case 'union': {
        const hasNull = node.members.some((m) => m.kind === 'null');
        const nonNull = node.members.filter((m) => m.kind !== 'null');
        if (nonNull.length === 0) {
          return resolveType({ kind: 'null' }, hint, parentHint);
        }
        const rendered = nonNull.map((m, idx) =>
          resolveType(m, nonNull.length === 1 ? hint : `${hint}Variant${idx + 1}`, parentHint).typeExpr
        );
        const combined = formatUnion(rendered);
        return {
          typeExpr: hasNull ? wrapOptional(combined) : combined,
          isNullable: hasNull,
        };
      }
    }
  }

  function emitClass(
    objNode: Extract<InferredNode, { kind: 'object' }>,
    className: string
  ): void {
    const entries = Array.from(objNode.properties.entries());

    interface FieldRow {
      origKey: string;
      fieldName: string;
      typeExpr: string;
      isOptionalOrNull: boolean;
      needsAlias: boolean;
    }

    const rows: FieldRow[] = entries.map(([origKey, prop]) => {
      const fieldName = options.snakeCase
        ? toSnakeCase(origKey)
        : sanitizePythonIdentifier(origKey);
      const resolved = resolveType(prop.node, origKey, className);
      const isOptionalOrNull =
        prop.optional || (resolved.isNullable && options.useOptional);
      const typeExpr =
        prop.optional && !resolved.isNullable
          ? wrapOptional(resolved.typeExpr)
          : resolved.typeExpr;
      const needsAlias = fieldName !== origKey;
      return {
        origKey,
        fieldName,
        typeExpr,
        isOptionalOrNull,
        needsAlias,
      };
    });

    if (options.format === 'pydantic_v2') {
      pydanticImports.add('BaseModel');
      const hasAliases = rows.some((r) => r.needsAlias);
      const lines: string[] = [`class ${className}(BaseModel):`];

      if (hasAliases || options.strictExtra) {
        pydanticImports.add('ConfigDict');
        const configParts: string[] = [];
        if (hasAliases) configParts.push('populate_by_name=True');
        if (options.strictExtra) configParts.push('extra="forbid"');
        lines.push(`    model_config = ConfigDict(${configParts.join(', ')})`);
        lines.push('');
      }

      if (rows.length === 0) {
        lines.push('    pass');
      } else {
        for (const r of rows) {
          if (r.needsAlias) {
            pydanticImports.add('Field');
            const escapedAlias = JSON.stringify(r.origKey);
            if (r.isOptionalOrNull) {
              lines.push(
                `    ${r.fieldName}: ${r.typeExpr} = Field(default=None, alias=${escapedAlias})`
              );
            } else {
              lines.push(
                `    ${r.fieldName}: ${r.typeExpr} = Field(alias=${escapedAlias})`
              );
            }
          } else if (r.isOptionalOrNull) {
            lines.push(`    ${r.fieldName}: ${r.typeExpr} = None`);
          } else {
            lines.push(`    ${r.fieldName}: ${r.typeExpr}`);
          }
        }
      }

      classes.push({ name: className, code: lines.join('\n') });
      return;
    }

    if (options.format === 'pydantic_v1') {
      pydanticImports.add('BaseModel');
      const hasAliases = rows.some((r) => r.needsAlias);
      const lines: string[] = [`class ${className}(BaseModel):`];

      if (rows.length === 0) {
        lines.push('    pass');
      } else {
        for (const r of rows) {
          if (r.needsAlias) {
            pydanticImports.add('Field');
            const escapedAlias = JSON.stringify(r.origKey);
            if (r.isOptionalOrNull) {
              lines.push(
                `    ${r.fieldName}: ${r.typeExpr} = Field(None, alias=${escapedAlias})`
              );
            } else {
              lines.push(
                `    ${r.fieldName}: ${r.typeExpr} = Field(..., alias=${escapedAlias})`
              );
            }
          } else if (r.isOptionalOrNull) {
            lines.push(`    ${r.fieldName}: ${r.typeExpr} = None`);
          } else {
            lines.push(`    ${r.fieldName}: ${r.typeExpr}`);
          }
        }
      }

      if (hasAliases || options.strictExtra) {
        lines.push('');
        lines.push('    class Config:');
        if (hasAliases) {
          lines.push('        allow_population_by_field_name = True');
        }
        if (options.strictExtra) {
          lines.push('        extra = "forbid"');
        }
      }

      classes.push({ name: className, code: lines.join('\n') });
      return;
    }

    if (options.format === 'dataclass') {
      needsDataclass = true;
      const lines: string[] = ['@dataclass', `class ${className}:`];
      if (rows.length === 0) {
        lines.push('    pass');
      } else {
        // Dataclasses require non-default fields before defaulted (= None) fields
        const requiredRows = rows.filter((r) => !r.isOptionalOrNull);
        const optionalRows = rows.filter((r) => r.isOptionalOrNull);
        for (const r of requiredRows) {
          lines.push(`    ${r.fieldName}: ${r.typeExpr}`);
        }
        for (const r of optionalRows) {
          lines.push(`    ${r.fieldName}: ${r.typeExpr} = None`);
        }
      }
      classes.push({ name: className, code: lines.join('\n') });
      return;
    }

    // TypedDict
    typingImports.add('TypedDict');
    const canUseClassSyntax = rows.every((r) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(r.fieldName) && !PYTHON_KEYWORDS.has(r.fieldName));
    if (canUseClassSyntax) {
      const lines: string[] = [`class ${className}(TypedDict):`];
      if (rows.length === 0) {
        lines.push('    pass');
      } else {
        for (const r of rows) {
          if (r.isOptionalOrNull) {
            typingImports.add('NotRequired');
            lines.push(`    ${r.fieldName}: NotRequired[${r.typeExpr}]`);
          } else {
            lines.push(`    ${r.fieldName}: ${r.typeExpr}`);
          }
        }
      }
      classes.push({ name: className, code: lines.join('\n') });
    } else {
      const lines: string[] = [`${className} = TypedDict(`, `    ${JSON.stringify(className)},`, '    {'];
      for (const r of rows) {
        lines.push(`        ${JSON.stringify(r.origKey)}: ${r.typeExpr},`);
      }
      lines.push('    },', ')');
      classes.push({ name: className, code: lines.join('\n') });
    }
  }

  let rootAliasLine: string | null = null;

  if (rootNode.kind === 'object') {
    emitClass(rootNode, rootName);
  } else {
    const resolvedRoot = resolveType(rootNode, rootName, '');
    rootAliasLine = `${rootName} = ${resolvedRoot.typeExpr}`;
  }

  const importLines: string[] = [];
  if (needsDataclass) {
    importLines.push('from dataclasses import dataclass');
  }
  if (typingImports.size > 0) {
    const sortedTyping = Array.from(typingImports).sort();
    importLines.push(`from typing import ${sortedTyping.join(', ')}`);
  }
  if (pydanticImports.size > 0) {
    const sortedPydantic = Array.from(pydanticImports).sort();
    importLines.push(`from pydantic import ${sortedPydantic.join(', ')}`);
  }

  const sections: string[] = [];
  if (importLines.length > 0) {
    sections.push(importLines.join('\n'));
  }
  for (const cls of classes) {
    sections.push(cls.code);
  }
  if (rootAliasLine) {
    sections.push(rootAliasLine);
  }

  return {
    code: sections.join('\n\n') + '\n',
    classCount: classes.length + (rootAliasLine ? 1 : 0),
  };
}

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

const FORMAT_OPTIONS: Array<{ value: PythonFormat; label: string }> = [
  { value: 'pydantic_v2', label: 'Pydantic v2' },
  { value: 'dataclass', label: 'dataclass' },
  { value: 'typeddict', label: 'TypedDict' },
  { value: 'pydantic_v1', label: 'Pydantic v1' },
];

export function JsonToPythonConverter() {
  const [input, setInput] = useState<string>(PRESETS[0].json);
  const [options, setOptions] = useState<PythonOptions>({
    rootClassName: PRESETS[0].rootClassName,
    format: 'pydantic_v2',
    snakeCase: true,
    useOptional: true,
    strictExtra: false,
  });
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const result = useMemo(() => {
    const trimmed = input.trim();
    if (!trimmed) {
      return {
        status: 'empty' as const,
        code: '',
        classCount: 0,
        lineCount: 0,
        error: null as string | null,
      };
    }
    try {
      const parsed: unknown = JSON.parse(trimmed);
      const { code, classCount } = generatePythonCode(parsed, options);
      return {
        status: 'valid' as const,
        code,
        classCount,
        lineCount: code.trimEnd().split('\n').length,
        error: null as string | null,
      };
    } catch (err) {
      return {
        status: 'invalid' as const,
        code: '',
        classCount: 0,
        lineCount: 0,
        error: err instanceof Error ? err.message : 'Invalid JSON input',
      };
    }
  }, [input, options]);

  const handleLoadPreset = (presetId: string) => {
    const preset = PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setInput(preset.json);
    setOptions((prev) => ({ ...prev, rootClassName: preset.rootClassName }));
    setNotice(`Loaded "${preset.label}" sample.`);
  };

  const handleCopy = useCallback(async () => {
    if (!result.code) return;
    const ok = await copyTextFallback(result.code);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  }, [result.code]);

  const handleDownload = useCallback(() => {
    if (!result.code) return;
    const filename = `${toSnakeCase(options.rootClassName || 'models')}.py`;
    const blob = new Blob([result.code], { type: 'text/x-python;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }, [result.code, options.rootClassName]);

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
      file.name.endsWith('.json') ||
      file.type === 'application/json' ||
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

  const handleFormatInput = () => {
    try {
      const parsed: unknown = JSON.parse(input);
      setInput(JSON.stringify(parsed, null, 2));
      setNotice('Formatted JSON input.');
    } catch {
      setNotice('Cannot format invalid JSON.');
    }
  };

  const handleClear = () => {
    setInput('');
    setNotice(null);
  };

  const isPydantic =
    options.format === 'pydantic_v2' || options.format === 'pydantic_v1';

  return (
    <div className="space-y-3">
      {/* Presets & file actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
            Presets:
          </span>
          {PRESETS.map((preset) => (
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
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json,.txt"
            onChange={handleUpload}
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
            onClick={handleFormatInput}
            disabled={!input.trim()}
            className="btn-inline"
          >
            Format JSON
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
        className="flex flex-wrap items-center gap-x-4 gap-y-2.5 p-3 rounded-lg border"
        style={{
          background: 'var(--bg-secondary)',
          borderColor: 'var(--border-primary)',
        }}
      >
        {/* Format selector */}
        <div
          className="inline-flex flex-wrap rounded-md p-0.5 border"
          style={{
            background: 'var(--bg-tertiary)',
            borderColor: 'var(--border-primary)',
          }}
          role="group"
          aria-label="Python target format"
        >
          {FORMAT_OPTIONS.map((fmt) => {
            const active = options.format === fmt.value;
            return (
              <button
                key={fmt.value}
                type="button"
                onClick={() =>
                  setOptions((prev) => ({ ...prev, format: fmt.value }))
                }
                className="px-2.5 py-1 text-xs font-semibold rounded transition-colors cursor-pointer"
                style={{
                  background: active ? 'var(--accent-blue)' : 'transparent',
                  color: active ? '#ffffff' : 'var(--text-secondary)',
                }}
              >
                {fmt.label}
              </button>
            );
          })}
        </div>

        {/* Root class name */}
        <label
          className="flex items-center gap-2 text-xs font-medium"
          style={{ color: 'var(--text-secondary)' }}
        >
          <span>Root class:</span>
          <input
            type="text"
            value={options.rootClassName}
            onChange={(e) =>
              setOptions((prev) => ({ ...prev, rootClassName: e.target.value }))
            }
            placeholder="Root"
            className="px-2 py-1 rounded text-xs font-mono w-40 focus:outline-none focus:ring-2 focus:ring-accent-blue/50"
            style={{
              background: 'var(--bg-tertiary)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border-primary)',
            }}
          />
        </label>

        {/* Checkboxes */}
        <label
          className="flex items-center gap-1.5 text-xs cursor-pointer select-none"
          style={{ color: 'var(--text-secondary)' }}
        >
          <input
            type="checkbox"
            checked={options.snakeCase}
            onChange={(e) =>
              setOptions((prev) => ({ ...prev, snakeCase: e.target.checked }))
            }
            className="rounded cursor-pointer"
          />
          <span>
            <code>snake_case</code> fields
          </span>
        </label>

        <label
          className="flex items-center gap-1.5 text-xs cursor-pointer select-none"
          style={{ color: 'var(--text-secondary)' }}
        >
          <input
            type="checkbox"
            checked={options.useOptional}
            onChange={(e) =>
              setOptions((prev) => ({ ...prev, useOptional: e.target.checked }))
            }
            className="rounded cursor-pointer"
          />
          <span>Optional nulls</span>
        </label>

        {isPydantic && (
          <label
            className="flex items-center gap-1.5 text-xs cursor-pointer select-none"
            style={{ color: 'var(--text-secondary)' }}
          >
            <input
              type="checkbox"
              checked={options.strictExtra}
              onChange={(e) =>
                setOptions((prev) => ({ ...prev, strictExtra: e.target.checked }))
              }
              className="rounded cursor-pointer"
            />
            <span>
              Forbid extra keys (<code>extra=&quot;forbid&quot;</code>)
            </span>
          </label>
        )}
      </div>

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
                JSON Input
              </label>
              {result.status === 'valid' && (
                <span
                  className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                  style={{
                    background: 'var(--status-valid-bg)',
                    color: 'var(--accent-green)',
                  }}
                >
                  Valid JSON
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
                  Invalid JSON
                </span>
              )}
            </div>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Drop <code>.json</code> file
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
              height="440px"
              language="json"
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
                Python Output ({FORMAT_OPTIONS.find((f) => f.value === options.format)?.label})
              </label>
              {result.status === 'valid' && (
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  {result.classCount} {result.classCount === 1 ? 'model' : 'models'} •{' '}
                  {result.lineCount} lines
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleCopy}
                disabled={!result.code}
                className="btn-inline"
              >
                {copied ? 'Copied!' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                disabled={!result.code}
                className="btn-inline"
              >
                Download .py
              </button>
            </div>
          </div>

          <div className="editor-container">
            <LazyJsonEditor
              value={
                result.code ||
                (result.status === 'invalid'
                  ? '# Fix JSON syntax errors on the left to generate Python classes'
                  : '# Paste JSON on the left to generate Python models')
              }
              readOnly
              height="440px"
              language="python"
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
          <strong>JSON Parse Error:</strong> {result.error}
        </div>
      )}
    </div>
  );
}
