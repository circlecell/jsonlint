import {
  useState,
  useMemo,
  useRef,
  useCallback,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { LazyJsonEditor } from '@/components/react/LazyJsonEditor';

type DeclarationStyle = 'interface' | 'type';

interface ConverterOptions {
  rootName: string;
  declarationStyle: DeclarationStyle;
  exportKeyword: boolean;
  includeJsDoc: boolean;
  readonlyProps: boolean;
  includeUnreferencedDefs: boolean;
}

type JsonSchema = boolean | Record<string, unknown>;

interface PresetItem {
  id: string;
  label: string;
  rootName: string;
  schema: Record<string, unknown>;
}

const PRESETS: PresetItem[] = [
  {
    id: 'openai',
    label: 'OpenAI Structured Output',
    rootName: 'SupportTicketAnalysis',
    schema: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'SupportTicketAnalysis',
      description: 'Structured extraction payload for customer support triage using OpenAI strict mode.',
      type: 'object',
      additionalProperties: false,
      required: ['ticketId', 'summary', 'priority', 'sentiment', 'assigneeEmail', 'entities', 'tags'],
      properties: {
        ticketId: {
          type: 'string',
          description: 'Unique support ticket identifier (e.g. TKT-4821).',
        },
        summary: {
          type: 'string',
          description: 'Concise one-sentence summary of the customer issue.',
        },
        priority: {
          type: 'string',
          enum: ['low', 'medium', 'high', 'urgent'],
          description: 'Recommended triage priority level.',
        },
        sentiment: {
          type: 'string',
          enum: ['positive', 'neutral', 'negative'],
          description: 'Detected customer sentiment.',
        },
        assigneeEmail: {
          anyOf: [{ type: 'string', format: 'email' }, { type: 'null' }],
          description: 'Optional escalation owner email, or null when unassigned.',
        },
        entities: {
          type: 'array',
          description: 'Named product features or error codes extracted from the ticket.',
          items: { $ref: '#/$defs/ExtractedEntity' },
        },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Routing taxonomy labels.',
        },
      },
      $defs: {
        ExtractedEntity: {
          type: 'object',
          description: 'A single entity span extracted from the ticket body.',
          additionalProperties: false,
          required: ['label', 'category', 'confidence'],
          properties: {
            label: { type: 'string', description: 'Exact phrase mentioned by the user.' },
            category: {
              type: 'string',
              enum: ['auth', 'billing', 'api', 'sdk', 'other'],
            },
            confidence: {
              type: 'number',
              minimum: 0,
              maximum: 1,
              description: 'Model confidence score between 0 and 1.',
            },
          },
        },
      },
    },
  },
  {
    id: 'openapi',
    label: 'OpenAPI User Schema',
    rootName: 'UserAccount',
    schema: {
      title: 'UserAccount',
      description: 'OpenAPI 3.0 User resource returned by GET /v2/users/{id}.',
      allOf: [
        { $ref: '#/definitions/Timestamps' },
        {
          type: 'object',
          required: ['id', 'email', 'role', 'isActive'],
          properties: {
            id: {
              type: 'string',
              format: 'uuid',
              readOnly: true,
              description: 'Immutable RFC 4122 user identifier.',
            },
            email: {
              type: 'string',
              format: 'email',
              description: 'Primary verified email address.',
            },
            displayName: {
              type: 'string',
              nullable: true,
              description: 'Public display name, or null if unset.',
            },
            role: {
              type: 'string',
              enum: ['owner', 'admin', 'member', 'viewer'],
              default: 'member',
              description: 'Workspace RBAC role.',
            },
            isActive: {
              type: 'boolean',
              description: 'Whether the user can currently authenticate.',
            },
            legacyUsername: {
              type: 'string',
              deprecated: true,
              description: 'Deprecated v1 handle; use email instead.',
            },
            preferences: {
              type: 'object',
              description: 'Arbitrary key-value user UI preferences.',
              additionalProperties: {
                oneOf: [{ type: 'string' }, { type: 'boolean' }, { type: 'number' }],
              },
            },
          },
        },
      ],
      definitions: {
        Timestamps: {
          type: 'object',
          required: ['createdAt', 'updatedAt'],
          properties: {
            createdAt: {
              type: 'string',
              format: 'date-time',
              readOnly: true,
              description: 'ISO 8601 creation timestamp.',
            },
            updatedAt: {
              type: 'string',
              format: 'date-time',
              description: 'ISO 8601 last modification timestamp.',
            },
            deletedAt: {
              type: 'string',
              format: 'date-time',
              nullable: true,
              description: 'Soft-deletion timestamp if archived.',
            },
          },
        },
      },
    },
  },
  {
    id: 'ecommerce',
    label: 'E-Commerce Order Schema',
    rootName: 'OrderPayload',
    schema: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'OrderPayload',
      description: 'Draft 2020-12 order schema with $defs, tuples, discriminated oneOf, and metadata map.',
      type: 'object',
      additionalProperties: false,
      required: ['schemaVersion', 'orderId', 'currency', 'items', 'shippingAddress', 'payment'],
      properties: {
        schemaVersion: {
          const: '2026-01',
          description: 'Fixed schema contract version.',
        },
        orderId: { type: 'string', format: 'uuid' },
        currency: { type: 'string', enum: ['USD', 'EUR', 'GBP', 'CAD'] },
        items: {
          type: 'array',
          minItems: 1,
          items: { $ref: '#/$defs/OrderItem' },
          description: 'Purchased line items.',
        },
        shippingAddress: { $ref: '#/$defs/Address' },
        deliveryCoordinates: {
          type: 'array',
          description: 'Latitude and longitude tuple [lat, lng].',
          prefixItems: [
            { type: 'number', minimum: -90, maximum: 90 },
            { type: 'number', minimum: -180, maximum: 180 },
          ],
          items: false,
        },
        payment: {
          description: 'Payment instrument used at checkout.',
          oneOf: [
            { $ref: '#/$defs/CardPayment' },
            { $ref: '#/$defs/InvoicePayment' },
          ],
        },
        metadata: {
          type: 'object',
          description: 'Custom string tags attached by storefront plugins.',
          additionalProperties: { type: 'string' },
        },
      },
      $defs: {
        OrderItem: {
          type: 'object',
          required: ['sku', 'title', 'quantity', 'unitPrice'],
          additionalProperties: false,
          properties: {
            sku: { type: 'string' },
            title: { type: 'string' },
            quantity: { type: 'integer', minimum: 1 },
            unitPrice: { type: 'number', minimum: 0 },
            giftNote: { type: ['string', 'null'] },
          },
        },
        Address: {
          type: 'object',
          required: ['line1', 'city', 'countryCode'],
          properties: {
            line1: { type: 'string' },
            line2: { type: 'string' },
            city: { type: 'string' },
            postalCode: { type: 'string' },
            countryCode: { type: 'string', minLength: 2, maxLength: 2 },
          },
        },
        CardPayment: {
          type: 'object',
          required: ['method', 'brand', 'last4'],
          additionalProperties: false,
          properties: {
            method: { const: 'card' },
            brand: { type: 'string', enum: ['visa', 'mastercard', 'amex'] },
            last4: { type: 'string', pattern: '^[0-9]{4}$' },
          },
        },
        InvoicePayment: {
          type: 'object',
          required: ['method', 'poNumber', 'netDays'],
          additionalProperties: false,
          properties: {
            method: { const: 'invoice' },
            poNumber: { type: 'string' },
            netDays: { type: 'integer', enum: [15, 30, 60] },
          },
        },
      },
    },
  },
];

// ---------------------------------------------------------------------------
// JSON Schema -> TypeScript Compiler
// ---------------------------------------------------------------------------

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function toPascalIdentifier(raw: string, fallback = 'Root'): string {
  const words = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[^a-zA-Z0-9_$]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return fallback;
  const joined = words
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join('');
  return /^[0-9]/.test(joined) ? `Type${joined}` : joined;
}

function formatPropertyKey(key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : JSON.stringify(key);
}

function formatLiteralValue(val: unknown): string {
  if (val === null) return 'null';
  if (typeof val === 'string') {
    return `'${val.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r')}'`;
  }
  if (typeof val === 'number' || typeof val === 'boolean') {
    return String(val);
  }
  if (Array.isArray(val)) {
    return `[${val.map(formatLiteralValue).join(', ')}]`;
  }
  if (isRecord(val)) {
    const entries = Object.entries(val).map(
      ([k, v]) => `${formatPropertyKey(k)}: ${formatLiteralValue(v)}`
    );
    return `{ ${entries.join('; ')} }`;
  }
  return 'unknown';
}

function unescapeJsonPointerSegment(seg: string): string {
  return seg.replace(/~1/g, '/').replace(/~0/g, '~');
}

function resolveJsonPointer(root: Record<string, unknown>, pointer: string): JsonSchema | undefined {
  if (pointer === '#' || pointer === '') return root;
  if (!pointer.startsWith('#/')) return undefined;

  const segments = pointer
    .slice(2)
    .split('/')
    .map((seg) => {
      try {
        return unescapeJsonPointerSegment(decodeURIComponent(seg));
      } catch {
        return unescapeJsonPointerSegment(seg);
      }
    });

  let current: unknown = root;
  for (const seg of segments) {
    if (isRecord(current) && Object.prototype.hasOwnProperty.call(current, seg)) {
      current = current[seg];
    } else if (Array.isArray(current)) {
      const idx = Number(seg);
      if (Number.isInteger(idx) && idx >= 0 && idx < current.length) {
        current = current[idx];
      } else {
        return undefined;
      }
    } else {
      return undefined;
    }
  }

  if (typeof current === 'boolean' || isRecord(current)) {
    return current;
  }
  return undefined;
}

function buildJsDoc(schema: Record<string, unknown>, indent: string): string {
  const lines: string[] = [];

  if (typeof schema.description === 'string' && schema.description.trim()) {
    const cleaned = schema.description.trim().replace(/\*\//g, '*\\/');
    for (const rawLine of cleaned.split('\n')) {
      lines.push(rawLine.trim());
    }
  }

  const tags: string[] = [];
  if (schema.deprecated === true) {
    tags.push('@deprecated');
  }
  if (typeof schema.format === 'string' && schema.format.trim()) {
    tags.push(`@format ${schema.format.trim()}`);
  }
  if (schema.default !== undefined) {
    tags.push(`@default ${JSON.stringify(schema.default)}`);
  }
  if (typeof schema.pattern === 'string') {
    tags.push(`@pattern ${schema.pattern.replace(/\*\//g, '*\\/')}`);
  }

  if (lines.length === 0 && tags.length === 0) return '';

  const allLines = [...lines, ...tags];
  if (allLines.length === 1 && allLines[0].length <= 88) {
    return `${indent}/** ${allLines[0]} */\n`;
  }
  const body = allLines.map((line) => `${indent} * ${line}`).join('\n');
  return `${indent}/**\n${body}\n${indent} */\n`;
}

function needsUnionParensForArray(tsType: string): boolean {
  const trimmed = tsType.trim();
  if (trimmed.startsWith('(') && trimmed.endsWith(')')) return false;
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) return false;
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) return false;
  return trimmed.includes(' | ') || trimmed.includes(' & ');
}

function dedupeUnion(members: string[]): string {
  const flat: string[] = [];
  const seen = new Set<string>();
  for (const m of members) {
    const trimmed = m.trim();
    if (!trimmed) continue;
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      flat.push(trimmed);
    }
  }
  return flat.length > 0 ? flat.join(' | ') : 'unknown';
}

function appendNullable(tsType: string): string {
  const trimmed = tsType.trim();
  if (
    trimmed === 'null' ||
    trimmed === 'unknown' ||
    trimmed === 'any' ||
    /(?:^|\|\s*)null(?:\s*\||$)/.test(trimmed)
  ) {
    return trimmed;
  }
  return `${trimmed} | null`;
}

interface CompiledDeclaration {
  name: string;
  code: string;
  isObjectLike: boolean;
}

function compileJsonSchemaToTypeScript(
  rootSchema: Record<string, unknown>,
  options: ConverterOptions
): { code: string; typeCount: number } {
  const exportPrefix = options.exportKeyword ? 'export ' : '';
  const declarations: CompiledDeclaration[] = [];
  const refToName = new Map<string, string>();
  const refToObjectLike = new Map<string, boolean>();
  const emittedRefs = new Set<string>();
  const usedNames = new Set<string>();

  const derivedTitle =
    typeof rootSchema.title === 'string' && rootSchema.title.trim()
      ? rootSchema.title.trim()
      : 'Root';
  const rootName = toPascalIdentifier(options.rootName.trim() || derivedTitle, 'Root');

  function allocateName(hint: string, isRoot = false): string {
    const base = toPascalIdentifier(hint, 'GeneratedType');
    if (isRoot) {
      usedNames.add(base);
      return base;
    }
    if (!usedNames.has(base)) {
      usedNames.add(base);
      return base;
    }
    let counter = 2;
    while (usedNames.has(`${base}${counter}`)) {
      counter += 1;
    }
    const candidate = `${base}${counter}`;
    usedNames.add(candidate);
    return candidate;
  }

  function isPlainObjectSchema(schema: JsonSchema): schema is Record<string, unknown> {
    if (!isRecord(schema)) return false;
    if (schema.nullable === true) return false;
    if (schema.oneOf || schema.anyOf || schema.enum || schema.const !== undefined) return false;
    if (typeof schema.$ref === 'string') return false;
    if (Array.isArray(schema.type)) return false;
    if (schema.type === 'object') {
      const hasProps = isRecord(schema.properties) && Object.keys(schema.properties).length > 0;
      const hasPatternProps =
        isRecord(schema.patternProperties) && Object.keys(schema.patternProperties).length > 0;
      // Record<string, T> for pure dictionary objects without explicit properties
      if (!hasProps && !hasPatternProps && schema.additionalProperties !== undefined && schema.additionalProperties !== false) {
        return false;
      }
      return true;
    }
    if (schema.type === undefined && (isRecord(schema.properties) || isRecord(schema.patternProperties))) {
      return true;
    }
    return false;
  }

  function emitObjectBody(schema: Record<string, unknown>, indentLevel: number): string {
    const pad = '  '.repeat(indentLevel);
    const propPad = '  '.repeat(indentLevel + 1);
    const props = isRecord(schema.properties) ? schema.properties : {};
    const requiredSet = new Set<string>(
      Array.isArray(schema.required)
        ? schema.required.filter((r): r is string => typeof r === 'string')
        : []
    );

    const lines: string[] = [];

    for (const [propKey, rawPropSchema] of Object.entries(props)) {
      const propSchema: JsonSchema =
        typeof rawPropSchema === 'boolean' || isRecord(rawPropSchema) ? rawPropSchema : {};
      const jsDoc =
        options.includeJsDoc && isRecord(propSchema)
          ? buildJsDoc(propSchema, propPad)
          : '';
      const isReadonly =
        options.readonlyProps || (isRecord(propSchema) && propSchema.readOnly === true);
      const readonlyPrefix = isReadonly ? 'readonly ' : '';
      const optionalMark = requiredSet.has(propKey) ? '' : '?';
      const propType = resolveType(propSchema, indentLevel + 1);
      lines.push(
        `${jsDoc}${propPad}${readonlyPrefix}${formatPropertyKey(propKey)}${optionalMark}: ${propType};`
      );
    }

    // Handle patternProperties & additionalProperties
    const indexValueTypes: string[] = [];
    if (isRecord(schema.patternProperties)) {
      for (const patternSchema of Object.values(schema.patternProperties)) {
        if (typeof patternSchema === 'boolean' || isRecord(patternSchema)) {
          indexValueTypes.push(resolveType(patternSchema, indentLevel + 1));
        }
      }
    }

    if (schema.additionalProperties === true) {
      indexValueTypes.push('unknown');
    } else if (isRecord(schema.additionalProperties)) {
      indexValueTypes.push(resolveType(schema.additionalProperties, indentLevel + 1));
    }

    if (indexValueTypes.length > 0) {
      const readonlyPrefix = options.readonlyProps ? 'readonly ' : '';
      // If explicit properties exist alongside a narrower index signature, widen with unknown to keep TS sound
      const hasExplicitProps = Object.keys(props).length > 0;
      const idxType =
        hasExplicitProps && !indexValueTypes.includes('unknown')
          ? dedupeUnion([...indexValueTypes, 'unknown'])
          : dedupeUnion(indexValueTypes);
      lines.push(`${propPad}${readonlyPrefix}[key: string]: ${idxType};`);
    }

    if (lines.length === 0) {
      return schema.additionalProperties === false
        ? 'Record<string, never>'
        : 'Record<string, unknown>';
    }

    return `{\n${lines.join('\n')}\n${pad}}`;
  }

  function ensureRefCompiled(ref: string): string {
    if (ref === '#') {
      return rootName;
    }

    const existing = refToName.get(ref);
    if (existing) return existing;

    const target = resolveJsonPointer(rootSchema, ref);
    if (target === undefined) {
      return `unknown /* Unresolved $ref: ${ref} */`;
    }

    const segments = ref.split('/');
    const lastSeg = unescapeJsonPointerSegment(segments[segments.length - 1] || 'Ref');
    const titleHint =
      isRecord(target) && typeof target.title === 'string' && target.title.trim()
        ? target.title.trim()
        : lastSeg;
    const typeName = allocateName(titleHint, false);

    // Register BEFORE compiling to break cyclic / recursive $refs safely
    refToName.set(ref, typeName);
    refToObjectLike.set(ref, isPlainObjectSchema(target));

    if (!emittedRefs.has(ref)) {
      emittedRefs.add(ref);
      const decl = emitNamedDeclaration(typeName, target);
      declarations.push(decl);
    }

    return typeName;
  }

  function resolveSingleTypeKeyword(
    keyword: string,
    schema: Record<string, unknown>,
    indentLevel: number
  ): string {
    switch (keyword) {
      case 'string':
        return 'string';
      case 'number':
      case 'integer':
        return 'number';
      case 'boolean':
        return 'boolean';
      case 'null':
        return 'null';
      case 'array':
        return resolveArrayType(schema, indentLevel);
      case 'object':
        return resolveObjectType(schema, indentLevel);
      default:
        return 'unknown';
    }
  }

  function resolveArrayType(schema: Record<string, unknown>, indentLevel: number): string {
    const roPrefix = options.readonlyProps ? 'readonly ' : '';

    // Draft 2020-12 prefixItems tuple
    if (Array.isArray(schema.prefixItems)) {
      const tupleParts = schema.prefixItems.map((el) =>
        typeof el === 'boolean' || isRecord(el) ? resolveType(el, indentLevel) : 'unknown'
      );
      if (isRecord(schema.items)) {
        const restType = resolveType(schema.items, indentLevel);
        const wrapped = needsUnionParensForArray(restType) ? `(${restType})` : restType;
        tupleParts.push(`...${wrapped}[]`);
      } else if (schema.items === true) {
        tupleParts.push('...unknown[]');
      }
      return `${roPrefix}[${tupleParts.join(', ')}]`;
    }

    // Draft-07 tuple items: Schema[]
    if (Array.isArray(schema.items)) {
      const tupleParts = schema.items.map((el) =>
        typeof el === 'boolean' || isRecord(el) ? resolveType(el, indentLevel) : 'unknown'
      );
      if (isRecord(schema.additionalItems)) {
        const restType = resolveType(schema.additionalItems, indentLevel);
        const wrapped = needsUnionParensForArray(restType) ? `(${restType})` : restType;
        tupleParts.push(`...${wrapped}[]`);
      } else if (schema.additionalItems === true) {
        tupleParts.push('...unknown[]');
      }
      return `${roPrefix}[${tupleParts.join(', ')}]`;
    }

    // Standard homogeneous array
    if (schema.items === false) {
      return `${roPrefix}[]`;
    }
    const itemType =
      isRecord(schema.items) || typeof schema.items === 'boolean'
        ? resolveType(schema.items, indentLevel)
        : 'unknown';
    const wrapped = needsUnionParensForArray(itemType) ? `(${itemType})` : itemType;
    return `${roPrefix}${wrapped}[]`;
  }

  function resolveObjectType(schema: Record<string, unknown>, indentLevel: number): string {
    const hasProps = isRecord(schema.properties) && Object.keys(schema.properties).length > 0;
    const hasPatternProps =
      isRecord(schema.patternProperties) && Object.keys(schema.patternProperties).length > 0;

    if (!hasProps && !hasPatternProps) {
      if (schema.additionalProperties === false) {
        return 'Record<string, never>';
      }
      if (isRecord(schema.additionalProperties)) {
        const valType = resolveType(schema.additionalProperties, indentLevel);
        const rec = `Record<string, ${valType}>`;
        return options.readonlyProps ? `Readonly<${rec}>` : rec;
      }
      const rec = 'Record<string, unknown>';
      return options.readonlyProps ? `Readonly<${rec}>` : rec;
    }

    return emitObjectBody(schema, indentLevel);
  }

  function resolveType(schema: JsonSchema, indentLevel: number): string {
    if (schema === true) return 'unknown';
    if (schema === false) return 'never';

    // $ref resolution
    if (typeof schema.$ref === 'string') {
      const refType = ensureRefCompiled(schema.$ref);
      const base = schema.nullable === true ? appendNullable(refType) : refType;

      // Support sibling keywords alongside $ref (Draft 2020-12)
      const hasSiblingProps = isRecord(schema.properties) && Object.keys(schema.properties).length > 0;
      if (hasSiblingProps) {
        const siblingBody = emitObjectBody(schema, indentLevel);
        return `${base} & ${siblingBody}`;
      }
      return base;
    }

    let resolved: string | null = null;

    // const
    if (Object.prototype.hasOwnProperty.call(schema, 'const')) {
      resolved = formatLiteralValue(schema.const);
    }
    // enum
    else if (Array.isArray(schema.enum)) {
      resolved = dedupeUnion(schema.enum.map(formatLiteralValue));
    }
    // allOf
    else if (Array.isArray(schema.allOf) && schema.allOf.length > 0) {
      const parts = schema.allOf
        .map((sub) => (typeof sub === 'boolean' || isRecord(sub) ? resolveType(sub, indentLevel) : 'unknown'))
        .map((t) => (t.includes(' | ') && !t.startsWith('(') ? `(${t})` : t));
      resolved = parts.join(' & ');
    }
    // oneOf / anyOf
    else if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) {
      const parts = schema.oneOf.map((sub) =>
        typeof sub === 'boolean' || isRecord(sub) ? resolveType(sub, indentLevel) : 'unknown'
      );
      resolved = dedupeUnion(parts);
    } else if (Array.isArray(schema.anyOf) && schema.anyOf.length > 0) {
      const parts = schema.anyOf.map((sub) =>
        typeof sub === 'boolean' || isRecord(sub) ? resolveType(sub, indentLevel) : 'unknown'
      );
      resolved = dedupeUnion(parts);
    }
    // Multi-type array: type: ["string", "null"]
    else if (Array.isArray(schema.type)) {
      const parts = schema.type
        .filter((t): t is string => typeof t === 'string')
        .map((t) => resolveSingleTypeKeyword(t, schema, indentLevel));
      resolved = dedupeUnion(parts);
    }
    // Single type string
    else if (typeof schema.type === 'string') {
      resolved = resolveSingleTypeKeyword(schema.type, schema, indentLevel);
    }
    // Implicit object / array without explicit "type"
    else if (
      isRecord(schema.properties) ||
      isRecord(schema.patternProperties) ||
      schema.additionalProperties !== undefined
    ) {
      resolved = resolveObjectType(schema, indentLevel);
    } else if (schema.items !== undefined || schema.prefixItems !== undefined) {
      resolved = resolveArrayType(schema, indentLevel);
    } else {
      resolved = 'unknown';
    }

    if (schema.nullable === true) {
      resolved = appendNullable(resolved);
    }

    return resolved;
  }

  function emitNamedDeclaration(name: string, schema: JsonSchema): CompiledDeclaration {
    const jsDoc =
      options.includeJsDoc && isRecord(schema) ? buildJsDoc(schema, '') : '';

    // Special case: `interface Foo extends Base { ... }` for clean `allOf` in interface mode
    if (
      options.declarationStyle === 'interface' &&
      isRecord(schema) &&
      schema.nullable !== true &&
      Array.isArray(schema.allOf) &&
      schema.allOf.length > 0
    ) {
      const refBases: string[] = [];
      const inlineObjects: Record<string, unknown>[] = [];
      let canUseExtends = true;

      for (const branch of schema.allOf) {
        if (isRecord(branch) && typeof branch.$ref === 'string') {
          const baseName = ensureRefCompiled(branch.$ref);
          const isObj = refToObjectLike.get(branch.$ref) === true;
          if (!isObj || baseName.includes('/*')) {
            canUseExtends = false;
            break;
          }
          refBases.push(baseName);
        } else if (isPlainObjectSchema(branch)) {
          inlineObjects.push(branch);
        } else {
          canUseExtends = false;
          break;
        }
      }

      if (canUseExtends && (refBases.length > 0 || inlineObjects.length > 0)) {
        const mergedProps: Record<string, unknown> = {};
        const mergedRequired: string[] = [];
        let additionalProps: unknown = undefined;

        for (const obj of inlineObjects) {
          if (isRecord(obj.properties)) {
            Object.assign(mergedProps, obj.properties);
          }
          if (Array.isArray(obj.required)) {
            for (const r of obj.required) {
              if (typeof r === 'string' && !mergedRequired.includes(r)) {
                mergedRequired.push(r);
              }
            }
          }
          if (obj.additionalProperties !== undefined) {
            additionalProps = obj.additionalProperties;
          }
        }

        const synthetic: Record<string, unknown> = {
          type: 'object',
          properties: mergedProps,
          required: mergedRequired,
          ...(additionalProps !== undefined ? { additionalProperties: additionalProps } : {}),
        };
        const body =
          Object.keys(mergedProps).length === 0 && additionalProps === undefined
            ? '{}'
            : emitObjectBody(synthetic, 0);
        if (body.startsWith('{')) {
          const extendsClause = refBases.length > 0 ? ` extends ${refBases.join(', ')}` : '';
          return {
            name,
            code: `${jsDoc}${exportPrefix}interface ${name}${extendsClause} ${body}`,
            isObjectLike: true,
          };
        }
      }
    }

    // Plain object -> interface (when interface style selected)
    if (options.declarationStyle === 'interface' && isPlainObjectSchema(schema)) {
      const body = emitObjectBody(schema, 0);
      if (body.startsWith('{')) {
        return {
          name,
          code: `${jsDoc}${exportPrefix}interface ${name} ${body}`,
          isObjectLike: true,
        };
      }
    }

    const typeExpr = resolveType(schema, 0);
    return {
      name,
      code: `${jsDoc}${exportPrefix}type ${name} = ${typeExpr};`,
      isObjectLike: isPlainObjectSchema(schema),
    };
  }

  // Handle OpenAPI component-only documents ({ components: { schemas: { ... } } })
  const isOpenApiBundleOnly =
    !rootSchema.type &&
    !rootSchema.properties &&
    !rootSchema.oneOf &&
    !rootSchema.anyOf &&
    !rootSchema.allOf &&
    !rootSchema.enum &&
    !rootSchema.$ref &&
    isRecord(rootSchema.components) &&
    isRecord(rootSchema.components.schemas);

  if (isOpenApiBundleOnly) {
    const schemas = (rootSchema.components as Record<string, unknown>).schemas as Record<
      string,
      unknown
    >;
    for (const schemaKey of Object.keys(schemas)) {
      ensureRefCompiled(`#/components/schemas/${schemaKey}`);
    }
    return {
      code: declarations.map((d) => d.code).join('\n\n') + '\n',
      typeCount: declarations.length,
    };
  }

  // Reserve root name first so $defs never collide with root
  usedNames.add(rootName);

  // Compile root declaration (this transitively compiles all referenced $defs / definitions)
  const rootDecl = emitNamedDeclaration(rootName, rootSchema);

  // Optionally emit any unreferenced $defs / definitions
  if (options.includeUnreferencedDefs) {
    const defContainers: Array<{ base: string; map: unknown }> = [
      { base: '#/$defs', map: rootSchema.$defs },
      { base: '#/definitions', map: rootSchema.definitions },
      {
        base: '#/components/schemas',
        map: isRecord(rootSchema.components) ? rootSchema.components.schemas : undefined,
      },
    ];
    for (const container of defContainers) {
      if (isRecord(container.map)) {
        for (const defKey of Object.keys(container.map)) {
          ensureRefCompiled(`${container.base}/${defKey}`);
        }
      }
    }
  }

  // Put dependencies first, root type last (or root first? Dependencies first or root first — in TS both work, root first is super readable for developers pasting a schema!)
  const ordered = [rootDecl, ...declarations];
  return {
    code: ordered.map((d) => d.code).join('\n\n') + '\n',
    typeCount: ordered.length,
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

export function JsonSchemaToTsConverter() {
  const [input, setInput] = useState<string>(() =>
    JSON.stringify(PRESETS[0].schema, null, 2)
  );
  const [options, setOptions] = useState<ConverterOptions>({
    rootName: PRESETS[0].rootName,
    declarationStyle: 'interface',
    exportKeyword: true,
    includeJsDoc: true,
    readonlyProps: false,
    includeUnreferencedDefs: true,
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
        typeCount: 0,
        lineCount: 0,
        error: null as string | null,
      };
    }
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (!isRecord(parsed)) {
        return {
          status: 'invalid' as const,
          code: '',
          typeCount: 0,
          lineCount: 0,
          error: 'Root JSON Schema must be a JSON object.',
        };
      }
      const { code, typeCount } = compileJsonSchemaToTypeScript(parsed, options);
      return {
        status: 'valid' as const,
        code,
        typeCount,
        lineCount: code.trimEnd().split('\n').length,
        error: null as string | null,
      };
    } catch (err) {
      return {
        status: 'invalid' as const,
        code: '',
        typeCount: 0,
        lineCount: 0,
        error: err instanceof Error ? err.message : 'Invalid JSON Schema input',
      };
    }
  }, [input, options]);

  const handleLoadPreset = (presetId: string) => {
    const preset = PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setInput(JSON.stringify(preset.schema, null, 2));
    setOptions((prev) => ({ ...prev, rootName: preset.rootName }));
    setNotice(`Loaded "${preset.label}" preset.`);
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
    const baseName = toPascalIdentifier(options.rootName, 'schema')
      .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
      .toLowerCase();
    const blob = new Blob([result.code], { type: 'text/typescript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${baseName || 'schema'}.types.ts`;
    a.click();
    URL.revokeObjectURL(url);
  }, [result.code, options.rootName]);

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
      setNotice('Formatted JSON Schema input.');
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
            Upload Schema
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
        {/* Interface vs Type toggle */}
        <div
          className="inline-flex rounded-md p-0.5 border"
          style={{
            background: 'var(--bg-tertiary)',
            borderColor: 'var(--border-primary)',
          }}
          role="group"
          aria-label="TypeScript declaration style"
        >
          {(
            [
              { value: 'interface' as const, label: 'interface' },
              { value: 'type' as const, label: 'type' },
            ] as const
          ).map((style) => {
            const active = options.declarationStyle === style.value;
            return (
              <button
                key={style.value}
                type="button"
                onClick={() =>
                  setOptions((prev) => ({ ...prev, declarationStyle: style.value }))
                }
                className="px-3 py-1 text-xs font-semibold font-mono rounded transition-colors cursor-pointer"
                style={{
                  background: active ? 'var(--accent-blue)' : 'transparent',
                  color: active ? '#ffffff' : 'var(--text-secondary)',
                }}
              >
                {style.label}
              </button>
            );
          })}
        </div>

        {/* Root type name */}
        <label
          className="flex items-center gap-2 text-xs font-medium"
          style={{ color: 'var(--text-secondary)' }}
        >
          <span>Root name:</span>
          <input
            type="text"
            value={options.rootName}
            onChange={(e) =>
              setOptions((prev) => ({ ...prev, rootName: e.target.value }))
            }
            placeholder="Auto from title"
            className="px-2 py-1 rounded text-xs font-mono w-44 focus:outline-none focus:ring-2 focus:ring-accent-blue/50"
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
            checked={options.exportKeyword}
            onChange={(e) =>
              setOptions((prev) => ({ ...prev, exportKeyword: e.target.checked }))
            }
            className="rounded cursor-pointer"
          />
          <span>
            <code>export</code> keyword
          </span>
        </label>

        <label
          className="flex items-center gap-1.5 text-xs cursor-pointer select-none"
          style={{ color: 'var(--text-secondary)' }}
        >
          <input
            type="checkbox"
            checked={options.includeJsDoc}
            onChange={(e) =>
              setOptions((prev) => ({ ...prev, includeJsDoc: e.target.checked }))
            }
            className="rounded cursor-pointer"
          />
          <span>JSDoc comments</span>
        </label>

        <label
          className="flex items-center gap-1.5 text-xs cursor-pointer select-none"
          style={{ color: 'var(--text-secondary)' }}
        >
          <input
            type="checkbox"
            checked={options.readonlyProps}
            onChange={(e) =>
              setOptions((prev) => ({ ...prev, readonlyProps: e.target.checked }))
            }
            className="rounded cursor-pointer"
          />
          <span>
            <code>readonly</code> properties
          </span>
        </label>

        <label
          className="flex items-center gap-1.5 text-xs cursor-pointer select-none"
          style={{ color: 'var(--text-secondary)' }}
        >
          <input
            type="checkbox"
            checked={options.includeUnreferencedDefs}
            onChange={(e) =>
              setOptions((prev) => ({
                ...prev,
                includeUnreferencedDefs: e.target.checked,
              }))
            }
            className="rounded cursor-pointer"
          />
          <span>Include all $defs</span>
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
                JSON Schema Input
              </label>
              {result.status === 'valid' && (
                <span
                  className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                  style={{
                    background: 'var(--status-valid-bg)',
                    color: 'var(--accent-green)',
                  }}
                >
                  Valid Schema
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
              Draft-07 / 2020-12 / OpenAPI 3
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
              height="450px"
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
                TypeScript Output
              </label>
              {result.status === 'valid' && (
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  {result.typeCount} {result.typeCount === 1 ? 'type' : 'types'} •{' '}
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
                  ? '// Fix JSON syntax errors on the left to compile TypeScript definitions'
                  : '// Paste a JSON Schema on the left to generate TypeScript types')
              }
              readOnly
              height="450px"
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
          <strong>Schema Parse Error:</strong> {result.error}
        </div>
      )}
    </div>
  );
}
