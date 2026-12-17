import {
  useState,
  useMemo,
  useRef,
  useCallback,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { LazyJsonEditor } from '@/components/react/LazyJsonEditor';

type TargetLibrary = 'zod' | 'valibot';
type StringFormat = 'email' | 'url' | 'uuid' | 'datetime' | 'date' | 'ip';

interface GeneratorOptions {
  library: TargetLibrary;
  rootName: string;
  inferType: boolean;
  detectFormats: boolean;
  strictObjects: boolean;
  extractNested: boolean;
  makeOptional: boolean;
}

type SchemaNode =
  | { kind: 'string'; format?: StringFormat; samples: string[] }
  | { kind: 'number'; isInt: boolean }
  | { kind: 'boolean' }
  | { kind: 'null' }
  | { kind: 'unknown' }
  | { kind: 'array'; element: SchemaNode }
  | {
      kind: 'object';
      properties: Map<string, { node: SchemaNode; optional: boolean }>;
    }
  | { kind: 'union'; members: SchemaNode[] };

interface PresetItem {
  label: string;
  rootName: string;
  json: string;
}

const PRESETS: Record<string, PresetItem> = {
  user: {
    label: 'REST API User',
    rootName: 'UserSchema',
    json: JSON.stringify(
      {
        id: '550e8400-e29b-41d4-a716-446655440000',
        name: 'Elena Vance',
        email: 'elena.vance@acme.dev',
        website: 'https://acme.dev/team/elena',
        age: 31,
        trustScore: 98.5,
        isActive: true,
        avatarUrl: null,
        createdAt: '2026-11-18T14:32:00Z',
        roles: ['admin', 'editor'],
        address: {
          street: '742 Evergreen Terrace',
          city: 'Austin',
          country: 'US',
          postalCode: '78701',
        },
        sessions: [
          {
            sessionId: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
            ip: '198.51.100.42',
            lastSeenAt: '2026-12-16T08:15:00Z',
            device: 'macOS Chrome',
            revokedAt: null,
          },
          {
            sessionId: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
            ip: '203.0.113.19',
            lastSeenAt: '2026-12-15T21:40:00Z',
            revokedAt: '2026-12-16T00:00:00Z',
          },
        ],
      },
      null,
      2
    ),
  },
  llm: {
    label: 'LLM Structured Output',
    rootName: 'TicketTriageSchema',
    json: JSON.stringify(
      {
        ticketId: 'TKT-4821',
        summary: 'Customer unable to complete SSO login after rotating SAML certificate.',
        sentiment: 'negative',
        priorityScore: 0.92,
        requiresEscalation: true,
        contactEmail: 'ops@northstar.io',
        entities: [
          {
            text: 'SAML certificate',
            category: 'auth',
            confidence: 0.96,
          },
          {
            text: 'SSO login',
            category: 'auth',
            confidence: 0.94,
            canonicalId: 'feat_sso_v2',
          },
          {
            text: 'Enterprise plan',
            category: 'billing',
            confidence: 0.88,
          },
        ],
        suggestedActions: [
          'Verify uploaded X.509 certificate fingerprint',
          'Check IdP ACS callback URL configuration',
        ],
        metadata: {
          model: 'gpt-4o-2024-08-06',
          latencyMs: 642,
          notes: null,
        },
      },
      null,
      2
    ),
  },
  order: {
    label: 'E-commerce Order',
    rootName: 'OrderSchema',
    json: JSON.stringify(
      {
        orderId: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
        customerEmail: 'maya.lin@example.com',
        placedAt: '2026-12-16T17:45:12Z',
        currency: 'USD',
        subtotal: 249.5,
        tax: 20.58,
        paid: true,
        couponCode: null,
        shippingAddress: {
          recipient: 'Maya Lin',
          line1: '1200 Market St',
          city: 'San Francisco',
          state: 'CA',
          zip: '94102',
        },
        items: [
          {
            sku: 'KB-MECH-75',
            title: 'Tactile Mechanical Keyboard',
            quantity: 1,
            unitPrice: 169.5,
            status: 'shipped',
            giftMessage: 'Happy Birthday!',
          },
          {
            sku: 'USB-C-PRO',
            title: 'Braided USB-C Cable',
            quantity: 2,
            unitPrice: 20,
            status: 'shipped',
          },
          {
            sku: 'DESK-MAT-XL',
            title: 'Wool Felt Desk Mat',
            quantity: 1,
            unitPrice: 40,
            status: 'pending',
          },
        ],
      },
      null,
      2
    ),
  },
};

const EMAIL_RE =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATETIME_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const IPV4_RE =
  /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
const ENUM_TOKEN_RE = /^[a-zA-Z0-9_-]{1,28}$/;

function detectStringFormat(value: string): StringFormat | undefined {
  if (!value || value.length > 320) return undefined;
  if (UUID_RE.test(value)) return 'uuid';
  if (EMAIL_RE.test(value)) return 'email';
  if (DATETIME_RE.test(value)) return 'datetime';
  if (DATE_RE.test(value)) return 'date';
  if (IPV4_RE.test(value)) return 'ip';
  if (/^https?:\/\/\S+$/i.test(value)) {
    try {
      const parsed = new URL(value);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return 'url';
      }
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function inferNode(value: unknown, detectFormats: boolean): SchemaNode {
  if (value === null) return { kind: 'null' };
  if (typeof value === 'string') {
    return {
      kind: 'string',
      format: detectFormats ? detectStringFormat(value) : undefined,
      samples: [value],
    };
  }
  if (typeof value === 'number') {
    return { kind: 'number', isInt: Number.isInteger(value) };
  }
  if (typeof value === 'boolean') {
    return { kind: 'boolean' };
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return { kind: 'array', element: { kind: 'unknown' } };
    }
    let merged = inferNode(value[0], detectFormats);
    for (let i = 1; i < value.length; i += 1) {
      merged = mergeNodes(merged, inferNode(value[i], detectFormats));
    }
    return { kind: 'array', element: merged };
  }
  if (typeof value === 'object') {
    const props = new Map<string, { node: SchemaNode; optional: boolean }>();
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      props.set(key, { node: inferNode(val, detectFormats), optional: false });
    }
    return { kind: 'object', properties: props };
  }
  return { kind: 'unknown' };
}

function mergeTwoDirect(a: SchemaNode, b: SchemaNode): SchemaNode | null {
  if (a.kind === 'unknown') return b;
  if (b.kind === 'unknown') return a;

  if (a.kind === 'string' && b.kind === 'string') {
    return {
      kind: 'string',
      format: a.format && a.format === b.format ? a.format : undefined,
      samples:
        a.samples.length + b.samples.length <= 24
          ? [...a.samples, ...b.samples]
          : a.samples,
    };
  }
  if (a.kind === 'number' && b.kind === 'number') {
    return { kind: 'number', isInt: a.isInt && b.isInt };
  }
  if (a.kind === 'boolean' && b.kind === 'boolean') {
    return { kind: 'boolean' };
  }
  if (a.kind === 'null' && b.kind === 'null') {
    return { kind: 'null' };
  }
  if (a.kind === 'array' && b.kind === 'array') {
    return { kind: 'array', element: mergeNodes(a.element, b.element) };
  }
  if (a.kind === 'object' && b.kind === 'object') {
    const mergedProps = new Map<string, { node: SchemaNode; optional: boolean }>();
    const allKeys = new Set<string>([...a.properties.keys(), ...b.properties.keys()]);
    for (const key of allKeys) {
      const propA = a.properties.get(key);
      const propB = b.properties.get(key);
      if (propA && propB) {
        mergedProps.set(key, {
          node: mergeNodes(propA.node, propB.node),
          optional: propA.optional || propB.optional,
        });
      } else if (propA) {
        mergedProps.set(key, { node: propA.node, optional: true });
      } else if (propB) {
        mergedProps.set(key, { node: propB.node, optional: true });
      }
    }
    return { kind: 'object', properties: mergedProps };
  }
  return null;
}

function mergeNodes(a: SchemaNode, b: SchemaNode): SchemaNode {
  const direct = mergeTwoDirect(a, b);
  if (direct) return direct;

  const rawMembers: SchemaNode[] = [
    ...(a.kind === 'union' ? a.members : [a]),
    ...(b.kind === 'union' ? b.members : [b]),
  ];

  const mergedMembers: SchemaNode[] = [];
  for (const candidate of rawMembers) {
    let absorbed = false;
    for (let i = 0; i < mergedMembers.length; i += 1) {
      const combined = mergeTwoDirect(mergedMembers[i], candidate);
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

  if (mergedMembers.length === 1) {
    return mergedMembers[0];
  }
  return { kind: 'union', members: mergedMembers };
}

function sanitizeIdentifier(raw: string, fallback = 'RootSchema'): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9_$]/g, '')
    .replace(/^[0-9]+/, '');
  return cleaned || fallback;
}

function toPascalCase(raw: string): string {
  const words = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'Item';
  const joined = words
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join('');
  return /^[0-9]/.test(joined) ? `Item${joined}` : joined;
}

function singularize(word: string): string {
  const pascal = toPascalCase(word);
  if (pascal.length <= 3) return pascal;
  if (pascal.endsWith('ies') && pascal.length > 4) {
    return `${pascal.slice(0, -3)}y`;
  }
  if (
    /(ses|xes|zes|ches|shes)$/i.test(pascal) &&
    pascal.length > 4
  ) {
    return pascal.slice(0, -2);
  }
  if (pascal.endsWith('s') && !pascal.endsWith('ss') && !pascal.endsWith('us')) {
    return pascal.slice(0, -1);
  }
  return pascal;
}

function formatObjectKey(key: string): string {
  return /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(key) ? key : JSON.stringify(key);
}

function inferEnumValues(node: Extract<SchemaNode, { kind: 'string' }>): string[] | null {
  if (node.format) return null;
  if (node.samples.length < 3) return null;
  const unique = Array.from(new Set(node.samples));
  if (unique.length < 2 || unique.length >= node.samples.length || unique.length > 8) {
    return null;
  }
  if (!unique.every((v) => ENUM_TOKEN_RE.test(v))) {
    return null;
  }
  return unique;
}

function deriveTypeName(schemaVarName: string): string {
  if (schemaVarName.endsWith('Schema') && schemaVarName.length > 6) {
    return schemaVarName.slice(0, -6);
  }
  return schemaVarName;
}

interface ExtractedDeclaration {
  name: string;
  code: string;
}

function generateSchemaCode(
  parsed: unknown,
  options: GeneratorOptions
): { code: string; schemaCount: number } {
  const rootVar = sanitizeIdentifier(options.rootName, 'RootSchema');
  const rootNode = inferNode(parsed, options.detectFormats);
  const extracted: ExtractedDeclaration[] = [];
  const usedNames = new Set<string>([rootVar]);
  const bodyToName = new Map<string, string>();
  const isZod = options.library === 'zod';

  function allocateSchemaName(hint: string, parentHint?: string): string {
    const base = `${toPascalCase(hint)}Schema`;
    if (!usedNames.has(base)) {
      usedNames.add(base);
      return base;
    }
    if (parentHint) {
      const scoped = `${toPascalCase(parentHint)}${toPascalCase(hint)}Schema`;
      if (!usedNames.has(scoped)) {
        usedNames.add(scoped);
        return scoped;
      }
    }
    let idx = 2;
    while (usedNames.has(`${toPascalCase(hint)}${idx}Schema`)) {
      idx += 1;
    }
    const candidate = `${toPascalCase(hint)}${idx}Schema`;
    usedNames.add(candidate);
    return candidate;
  }

  function wrapNullable(expr: string): string {
    return isZod ? `${expr}.nullable()` : `v.nullable(${expr})`;
  }

  function wrapOptional(expr: string): string {
    return isZod ? `${expr}.optional()` : `v.optional(${expr})`;
  }

  function emitObjectBody(
    node: Extract<SchemaNode, { kind: 'object' }>,
    indentLevel: number,
    parentHint: string
  ): string {
    const pad = '  '.repeat(indentLevel);
    const childPad = '  '.repeat(indentLevel + 1);
    const entries = Array.from(node.properties.entries());

    if (entries.length === 0) {
      if (isZod) {
        return options.strictObjects ? 'z.object({}).strict()' : 'z.object({})';
      }
      return options.strictObjects ? 'v.strictObject({})' : 'v.object({})';
    }

    const lines = entries.map(([key, prop]) => {
      let expr = emitNode(prop.node, indentLevel + 1, key, parentHint, false);

      if (prop.node.kind === 'null' && options.makeOptional) {
        expr = isZod
          ? 'z.unknown().nullable().optional()'
          : 'v.optional(v.nullable(v.unknown()))';
      } else if (prop.optional || options.makeOptional) {
        expr = wrapOptional(expr);
      }

      return `${childPad}${formatObjectKey(key)}: ${expr},`;
    });

    if (isZod) {
      const suffix = options.strictObjects ? ').strict()' : ')';
      return `z.object({\n${lines.join('\n')}\n${pad}}${suffix}`;
    }
    const fn = options.strictObjects ? 'v.strictObject' : 'v.object';
    return `${fn}({\n${lines.join('\n')}\n${pad}})`;
  }

  function emitNode(
    node: SchemaNode,
    indentLevel: number,
    hint: string,
    parentHint: string,
    isRoot: boolean
  ): string {
    switch (node.kind) {
      case 'string': {
        const enumVals = inferEnumValues(node);
        if (enumVals) {
          const literals = enumVals.map((s) => JSON.stringify(s)).join(', ');
          return isZod ? `z.enum([${literals}])` : `v.picklist([${literals}])`;
        }
        if (!node.format) {
          return isZod ? 'z.string()' : 'v.string()';
        }
        if (isZod) {
          switch (node.format) {
            case 'email':
              return 'z.string().email()';
            case 'url':
              return 'z.string().url()';
            case 'uuid':
              return 'z.string().uuid()';
            case 'datetime':
              return 'z.string().datetime()';
            case 'date':
              return 'z.string().date()';
            case 'ip':
              return 'z.string().ip()';
          }
        } else {
          switch (node.format) {
            case 'email':
              return 'v.pipe(v.string(), v.email())';
            case 'url':
              return 'v.pipe(v.string(), v.url())';
            case 'uuid':
              return 'v.pipe(v.string(), v.uuid())';
            case 'datetime':
              return 'v.pipe(v.string(), v.isoTimestamp())';
            case 'date':
              return 'v.pipe(v.string(), v.isoDate())';
            case 'ip':
              return 'v.pipe(v.string(), v.ip())';
          }
        }
        return isZod ? 'z.string()' : 'v.string()';
      }

      case 'number':
        if (isZod) {
          return node.isInt ? 'z.number().int()' : 'z.number()';
        }
        return node.isInt ? 'v.pipe(v.number(), v.integer())' : 'v.number()';

      case 'boolean':
        return isZod ? 'z.boolean()' : 'v.boolean()';

      case 'null':
        return isZod ? 'z.null()' : 'v.null()';

      case 'unknown':
        return isZod ? 'z.unknown()' : 'v.unknown()';

      case 'array': {
        const itemHint = singularize(hint);
        const elemExpr = emitNode(node.element, indentLevel, itemHint, hint, false);
        return isZod ? `z.array(${elemExpr})` : `v.array(${elemExpr})`;
      }

      case 'object': {
        if (options.extractNested && !isRoot) {
          const hoistedBody = emitObjectBody(node, 0, hint);
          const existing = bodyToName.get(hoistedBody);
          if (existing) return existing;
          const schemaName = allocateSchemaName(hint, parentHint);
          bodyToName.set(hoistedBody, schemaName);
          extracted.push({ name: schemaName, code: hoistedBody });
          return schemaName;
        }
        return emitObjectBody(node, indentLevel, hint);
      }

      case 'union': {
        const hasNull = node.members.some((m) => m.kind === 'null');
        const nonNull = node.members.filter((m) => m.kind !== 'null');
        if (nonNull.length === 0) {
          return isZod ? 'z.null()' : 'v.null()';
        }
        if (nonNull.length === 1) {
          const inner = emitNode(nonNull[0], indentLevel, hint, parentHint, false);
          return hasNull ? wrapNullable(inner) : inner;
        }
        const rendered = nonNull.map((m, idx) =>
          emitNode(m, indentLevel, `${hint}Variant${idx + 1}`, parentHint, false)
        );
        const unionExpr = isZod
          ? `z.union([${rendered.join(', ')}])`
          : `v.union([${rendered.join(', ')}])`;
        return hasNull ? wrapNullable(unionExpr) : unionExpr;
      }
    }
  }

  const rootExpr = emitNode(rootNode, 0, deriveTypeName(rootVar), '', true);
  const blocks: string[] = [
    isZod ? "import { z } from 'zod';" : "import * as v from 'valibot';",
  ];

  for (const decl of extracted) {
    blocks.push(`export const ${decl.name} = ${decl.code};`);
  }

  blocks.push(`export const ${rootVar} = ${rootExpr};`);

  if (options.inferType) {
    const typeName = deriveTypeName(rootVar);
    const inferExpr = isZod
      ? `export type ${typeName} = z.infer<typeof ${rootVar}>;`
      : `export type ${typeName} = v.InferOutput<typeof ${rootVar}>;`;
    blocks.push(inferExpr);
  }

  return {
    code: blocks.join('\n\n') + '\n',
    schemaCount: extracted.length + 1,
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

export function JsonToZodConverter() {
  const [input, setInput] = useState<string>(PRESETS.user.json);
  const [options, setOptions] = useState<GeneratorOptions>({
    library: 'zod',
    rootName: PRESETS.user.rootName,
    inferType: true,
    detectFormats: true,
    strictObjects: false,
    extractNested: true,
    makeOptional: false,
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
        schemaCount: 0,
        lineCount: 0,
        error: null as string | null,
      };
    }
    try {
      const parsed: unknown = JSON.parse(trimmed);
      const { code, schemaCount } = generateSchemaCode(parsed, options);
      return {
        status: 'valid' as const,
        code,
        schemaCount,
        lineCount: code.trimEnd().split('\n').length,
        error: null as string | null,
      };
    } catch (err) {
      return {
        status: 'invalid' as const,
        code: '',
        schemaCount: 0,
        lineCount: 0,
        error: err instanceof Error ? err.message : 'Invalid JSON input',
      };
    }
  }, [input, options]);

  const handleLoadPreset = (presetKey: keyof typeof PRESETS) => {
    const preset = PRESETS[presetKey];
    setInput(preset.json);
    setOptions((prev) => ({ ...prev, rootName: preset.rootName }));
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
    const baseName = deriveTypeName(sanitizeIdentifier(options.rootName, 'RootSchema'))
      .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
      .toLowerCase();
    const filename = `${baseName || 'schema'}.${options.library}.ts`;
    const blob = new Blob([result.code], { type: 'text/typescript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }, [result.code, options.rootName, options.library]);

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
    if (file.name.endsWith('.json') || file.type === 'application/json' || file.type === 'text/plain') {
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

  return (
    <div className="space-y-3">
      {/* Presets & file actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
            Presets:
          </span>
          {Object.entries(PRESETS).map(([key, preset]) => (
            <button
              key={key}
              type="button"
              onClick={() => handleLoadPreset(key)}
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
        {/* Library toggle */}
        <div
          className="inline-flex rounded-md p-0.5 border"
          style={{
            background: 'var(--bg-tertiary)',
            borderColor: 'var(--border-primary)',
          }}
          role="group"
          aria-label="Target validation library"
        >
          {(['zod', 'valibot'] as const).map((lib) => {
            const active = options.library === lib;
            return (
              <button
                key={lib}
                type="button"
                onClick={() => setOptions((prev) => ({ ...prev, library: lib }))}
                className="px-3 py-1 text-xs font-semibold rounded transition-colors cursor-pointer"
                style={{
                  background: active ? 'var(--accent-primary)' : 'transparent',
                  color: active ? '#ffffff' : 'var(--text-secondary)',
                }}
              >
                {lib === 'zod' ? 'Zod' : 'Valibot'}
              </button>
            );
          })}
        </div>

        {/* Root schema name */}
        <label
          className="flex items-center gap-2 text-xs font-medium"
          style={{ color: 'var(--text-secondary)' }}
        >
          <span>Root schema:</span>
          <input
            type="text"
            value={options.rootName}
            onChange={(e) =>
              setOptions((prev) => ({ ...prev, rootName: e.target.value }))
            }
            placeholder="RootSchema"
            className="px-2 py-1 rounded text-xs font-mono w-48 focus:outline-none focus:ring-2 focus:ring-accent-blue/50"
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
            checked={options.inferType}
            onChange={(e) =>
              setOptions((prev) => ({ ...prev, inferType: e.target.checked }))
            }
            className="rounded cursor-pointer"
          />
          <span>Infer TypeScript type</span>
        </label>

        <label
          className="flex items-center gap-1.5 text-xs cursor-pointer select-none"
          style={{ color: 'var(--text-secondary)' }}
        >
          <input
            type="checkbox"
            checked={options.detectFormats}
            onChange={(e) =>
              setOptions((prev) => ({ ...prev, detectFormats: e.target.checked }))
            }
            className="rounded cursor-pointer"
          />
          <span>Detect string formats</span>
        </label>

        <label
          className="flex items-center gap-1.5 text-xs cursor-pointer select-none"
          style={{ color: 'var(--text-secondary)' }}
        >
          <input
            type="checkbox"
            checked={options.strictObjects}
            onChange={(e) =>
              setOptions((prev) => ({ ...prev, strictObjects: e.target.checked }))
            }
            className="rounded cursor-pointer"
          />
          <span>
            Strict objects (<code>.strict()</code>)
          </span>
        </label>

        <label
          className="flex items-center gap-1.5 text-xs cursor-pointer select-none"
          style={{ color: 'var(--text-secondary)' }}
        >
          <input
            type="checkbox"
            checked={options.extractNested}
            onChange={(e) =>
              setOptions((prev) => ({ ...prev, extractNested: e.target.checked }))
            }
            className="rounded cursor-pointer"
          />
          <span>Extract nested named schemas</span>
        </label>

        <label
          className="flex items-center gap-1.5 text-xs cursor-pointer select-none"
          style={{ color: 'var(--text-secondary)' }}
        >
          <input
            type="checkbox"
            checked={options.makeOptional}
            onChange={(e) =>
              setOptions((prev) => ({ ...prev, makeOptional: e.target.checked }))
            }
            className="rounded cursor-pointer"
          />
          <span>Make optional fields</span>
        </label>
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
                {options.library === 'zod' ? 'Zod Schema (TypeScript)' : 'Valibot Schema (TypeScript)'}
              </label>
              {result.status === 'valid' && (
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  {result.schemaCount} {result.schemaCount === 1 ? 'schema' : 'schemas'} •{' '}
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
                Download .ts
              </button>
            </div>
          </div>

          <div className="editor-container">
            <LazyJsonEditor
              value={
                result.code ||
                (result.status === 'invalid'
                  ? '// Fix JSON syntax errors on the left to generate your schema'
                  : '// Paste JSON on the left to generate a Zod or Valibot schema')
              }
              readOnly
              height="440px"
              language="typescript"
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
