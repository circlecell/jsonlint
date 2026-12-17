import {
  useState,
  useMemo,
  useRef,
  useCallback,
  type ChangeEvent,
} from 'react';
import { LazyJsonEditor } from '@/components/react/LazyJsonEditor';

type DiffSeverity = 'breaking' | 'non-breaking' | 'metadata';
type FilterTab = 'all' | 'breaking' | 'non-breaking' | 'metadata';

interface SchemaDiffItem {
  id: string;
  severity: DiffSeverity;
  path: string;
  category: string;
  title: string;
  detail: string;
  oldValue?: string;
  newValue?: string;
}

interface DiffPreset {
  id: string;
  label: string;
  oldSchema: Record<string, unknown>;
  newSchema: Record<string, unknown>;
}

const DIFF_PRESETS: DiffPreset[] = [
  {
    id: 'user-api-breaking',
    label: 'REST User API (v1 → v2 Breaking)',
    oldSchema: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'User',
      description: 'Public user profile contract (v1).',
      type: 'object',
      required: ['id', 'username', 'email', 'role'],
      properties: {
        id: { type: 'string', format: 'uuid' },
        username: { type: 'string', minLength: 3, maxLength: 32 },
        email: { type: 'string', format: 'email' },
        age: { type: 'integer', minimum: 0, maximum: 130 },
        role: { type: 'string', enum: ['admin', 'editor', 'member', 'guest'] },
        bio: { type: ['string', 'null'], maxLength: 280 },
      },
    },
    newSchema: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'User',
      description: 'Public user profile contract (v2 — multi-tenant).',
      type: 'object',
      additionalProperties: false,
      required: ['id', 'tenantId', 'email', 'role'],
      properties: {
        id: { type: 'string', format: 'uuid' },
        tenantId: {
          type: 'string',
          format: 'uuid',
          description: 'Owning workspace tenant identifier.',
        },
        email: { type: 'string', format: 'email' },
        age: { type: 'integer', minimum: 18, maximum: 130 },
        role: { type: 'string', enum: ['admin', 'editor', 'member', 'owner'] },
        bio: { type: 'string', maxLength: 500 },
        avatarUrl: {
          type: 'string',
          format: 'uri',
          description: 'Optional CDN avatar URL.',
        },
      },
    },
  },
  {
    id: 'webhook-compatible',
    label: 'Webhook Event (v1 → v2 Compatible)',
    oldSchema: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'BillingWebhookEvent',
      description: 'Stripe-style billing webhook envelope.',
      type: 'object',
      additionalProperties: false,
      required: ['eventId', 'eventType', 'amount', 'currency'],
      properties: {
        eventId: { type: 'string', maxLength: 64 },
        eventType: {
          type: 'string',
          enum: ['invoice.created', 'invoice.paid', 'invoice.failed'],
        },
        amount: { type: 'integer', minimum: 1 },
        currency: { type: 'string', minLength: 3, maxLength: 3 },
        memo: { type: 'string', maxLength: 120 },
      },
    },
    newSchema: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'BillingWebhookEvent',
      description: 'Billing webhook envelope with trace telemetry and fractional amounts.',
      type: 'object',
      additionalProperties: true,
      required: ['eventId', 'eventType', 'amount'],
      properties: {
        eventId: { type: 'string', maxLength: 128 },
        eventType: {
          type: 'string',
          enum: ['invoice.created', 'invoice.paid', 'invoice.failed', 'invoice.voided'],
        },
        amount: { type: 'number', minimum: 0 },
        currency: { type: 'string', minLength: 3, maxLength: 3, default: 'USD' },
        memo: { type: ['string', 'null'], maxLength: 500 },
        traceId: {
          type: 'string',
          description: 'Optional distributed tracing ID for debugging webhook delivery.',
        },
        retryCount: {
          type: 'integer',
          minimum: 0,
          default: 0,
        },
      },
    },
  },
  {
    id: 'llm-tool-schema',
    label: 'OpenAI Tool Schema (v1 → v2)',
    oldSchema: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'SearchDocsTool',
      description: 'Search product documentation.',
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string', minLength: 1 },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 },
        category: { type: 'string', enum: ['api', 'guides', 'sdk'] },
        filters: {
          type: 'object',
          properties: {
            version: { type: 'string' },
            includeDeprecated: { type: 'boolean', default: false },
          },
        },
      },
    },
    newSchema: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'SearchDocsTool',
      description: 'Search product documentation with OpenAI strict structured outputs.',
      type: 'object',
      additionalProperties: false,
      required: ['query', 'limit'],
      properties: {
        query: {
          type: 'string',
          minLength: 3,
          description: 'Natural-language search query (min 3 characters).',
        },
        limit: { type: 'integer', minimum: 1, maximum: 20, default: 5 },
        category: { type: 'string', enum: ['api', 'guides', 'cli'] },
        filters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            version: { type: 'string', pattern: '^v\\d+$' },
            includeDeprecated: { type: 'boolean', default: false },
            locale: { type: 'string', default: 'en-US' },
          },
        },
      },
    },
  },
];

// ---------------------------------------------------------------------------
// Semantic JSON Schema Diff Engine
// ---------------------------------------------------------------------------

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  const entries = Object.entries(v as Record<string, unknown>)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, val]) => `${JSON.stringify(k)}:${stableStringify(val)}`);
  return `{${entries.join(',')}}`;
}

function deepEqual(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b);
}

function formatVal(v: unknown): string {
  if (v === undefined) return 'unset';
  const raw = JSON.stringify(v);
  return raw.length > 90 ? `${raw.slice(0, 87)}...` : raw;
}

function formatJsonPathSegment(base: string, prop: string): string {
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(prop)) {
    return `${base}.${prop}`;
  }
  return `${base}[${JSON.stringify(prop)}]`;
}

function resolvePointer(root: Record<string, unknown>, ref: string): Record<string, unknown> | null {
  if (ref === '#') return root;
  if (!ref.startsWith('#/')) return null;
  const parts = ref
    .slice(2)
    .split('/')
    .map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));

  let cur: unknown = root;
  for (const seg of parts) {
    if (isRecord(cur) && Object.prototype.hasOwnProperty.call(cur, seg)) {
      cur = cur[seg];
    } else {
      return null;
    }
  }
  return isRecord(cur) ? cur : null;
}

function derefSchema(
  schema: Record<string, unknown>,
  root: Record<string, unknown>,
  depth = 0
): Record<string, unknown> {
  if (depth > 10 || typeof schema.$ref !== 'string') return schema;
  const target = resolvePointer(root, schema.$ref);
  if (!target) return schema;
  const resolved = derefSchema(target, root, depth + 1);
  // Merge sibling overrides (e.g. description, nullable) onto target
  const { $ref: _ignored, ...siblings } = schema;
  return Object.keys(siblings).length > 0 ? { ...resolved, ...siblings } : resolved;
}

function extractTypeSet(schema: Record<string, unknown>): Set<string> | null {
  const types = new Set<string>();
  if (typeof schema.type === 'string') {
    types.add(schema.type);
  } else if (Array.isArray(schema.type)) {
    for (const t of schema.type) {
      if (typeof t === 'string') types.add(t);
    }
  } else if (isRecord(schema.properties) || schema.additionalProperties !== undefined) {
    types.add('object');
  } else if (schema.items !== undefined || schema.prefixItems !== undefined) {
    types.add('array');
  } else {
    return null;
  }

  if (schema.nullable === true) {
    types.add('null');
  }
  return types;
}

function isTypeCoveredBy(sourceType: string, targetTypes: Set<string>): boolean {
  if (targetTypes.has(sourceType)) return true;
  // Every integer is also a valid number
  if (sourceType === 'integer' && targetTypes.has('number')) return true;
  return false;
}

function diffSchemas(
  oldRoot: Record<string, unknown>,
  newRoot: Record<string, unknown>
): SchemaDiffItem[] {
  const items: SchemaDiffItem[] = [];
  const visitedRefs = new Set<string>();
  let seq = 0;

  function push(entry: Omit<SchemaDiffItem, 'id'>) {
    seq += 1;
    items.push({ id: `diff-${seq}`, ...entry });
  }

  function compareNode(
    rawOld: Record<string, unknown>,
    rawNew: Record<string, unknown>,
    path: string
  ): void {
    const oldRef = typeof rawOld.$ref === 'string' ? rawOld.$ref : '';
    const newRef = typeof rawNew.$ref === 'string' ? rawNew.$ref : '';
    if (oldRef || newRef) {
      const pairKey = `${oldRef}::${newRef}`;
      if (visitedRefs.has(pairKey)) return;
      visitedRefs.add(pairKey);
    }

    const oldNode = derefSchema(rawOld, oldRoot);
    const newNode = derefSchema(rawNew, newRoot);

    // 1. Types & Nullability
    const oldTypes = extractTypeSet(oldNode);
    const newTypes = extractTypeSet(newNode);
    if (oldTypes && newTypes) {
      const removedTypes = Array.from(oldTypes).filter((t) => !isTypeCoveredBy(t, newTypes));
      const addedTypes = Array.from(newTypes).filter((t) => !isTypeCoveredBy(t, oldTypes));
      // Special check: number -> integer is narrowing (removed non-integer numbers)
      const narrowedNumberToInt =
        oldTypes.has('number') && !newTypes.has('number') && newTypes.has('integer');
      const widenedIntToNumber =
        oldTypes.has('integer') && !oldTypes.has('number') && newTypes.has('number');

      if (removedTypes.length > 0 || narrowedNumberToInt) {
        push({
          severity: 'breaking',
          path,
          category: 'Type',
          title: narrowedNumberToInt
            ? 'Narrowed type from number to integer'
            : `Narrowed or changed type (removed ${removedTypes.join(', ')})`,
          detail:
            'Previously accepted data types are no longer allowed by the updated schema.',
          oldValue: Array.from(oldTypes).join(' | '),
          newValue: Array.from(newTypes).join(' | '),
        });
      } else if (addedTypes.length > 0 || widenedIntToNumber) {
        push({
          severity: 'non-breaking',
          path,
          category: 'Type',
          title: widenedIntToNumber
            ? 'Widened type from integer to number'
            : `Widened type (added ${addedTypes.join(', ')})`,
          detail:
            'All values valid under v1 remain valid while additional types are now accepted.',
          oldValue: Array.from(oldTypes).join(' | '),
          newValue: Array.from(newTypes).join(' | '),
        });
      }
    } else if (!oldTypes && newTypes) {
      push({
        severity: 'breaking',
        path,
        category: 'Type',
        title: `Restricted previously untyped schema to ${Array.from(newTypes).join(' | ')}`,
        detail: 'Adding a type constraint where any JSON value was allowed can reject existing payloads.',
        oldValue: 'any',
        newValue: Array.from(newTypes).join(' | '),
      });
    } else if (oldTypes && !newTypes) {
      push({
        severity: 'non-breaking',
        path,
        category: 'Type',
        title: 'Removed type restriction',
        detail: 'Schema now accepts any JSON type at this path.',
        oldValue: Array.from(oldTypes).join(' | '),
        newValue: 'any',
      });
    }

    // 2. Const
    const oldHasConst = Object.prototype.hasOwnProperty.call(oldNode, 'const');
    const newHasConst = Object.prototype.hasOwnProperty.call(newNode, 'const');
    if (oldHasConst && newHasConst && !deepEqual(oldNode.const, newNode.const)) {
      push({
        severity: 'breaking',
        path: `${path}.const`,
        category: 'Const',
        title: 'Changed constant value',
        detail: 'Payloads using the previous constant value will fail validation.',
        oldValue: formatVal(oldNode.const),
        newValue: formatVal(newNode.const),
      });
    } else if (!oldHasConst && newHasConst) {
      push({
        severity: 'breaking',
        path: `${path}.const`,
        category: 'Const',
        title: `Added const restriction (${formatVal(newNode.const)})`,
        detail: 'Only a single exact literal value is now accepted.',
        oldValue: 'unrestricted',
        newValue: formatVal(newNode.const),
      });
    } else if (oldHasConst && !newHasConst) {
      push({
        severity: 'non-breaking',
        path: `${path}.const`,
        category: 'Const',
        title: 'Removed const restriction',
        detail: 'Previously pinned constant constraint was lifted.',
        oldValue: formatVal(oldNode.const),
        newValue: 'unrestricted',
      });
    }

    // 3. Enum
    const oldEnum = Array.isArray(oldNode.enum) ? oldNode.enum : null;
    const newEnum = Array.isArray(newNode.enum) ? newNode.enum : null;
    if (oldEnum && newEnum) {
      const removed = oldEnum.filter((v) => !newEnum.some((nv) => deepEqual(v, nv)));
      const added = newEnum.filter((v) => !oldEnum.some((ov) => deepEqual(v, ov)));
      if (removed.length > 0) {
        push({
          severity: 'breaking',
          path: `${path}.enum`,
          category: 'Enum',
          title: `Removed ${removed.length} enum value${removed.length === 1 ? '' : 's'}`,
          detail: `Existing payloads sending ${removed.map(formatVal).join(', ')} will now be rejected.`,
          oldValue: removed.map(formatVal).join(', '),
          newValue: newEnum.map(formatVal).join(', '),
        });
      }
      if (added.length > 0) {
        push({
          severity: 'non-breaking',
          path: `${path}.enum`,
          category: 'Enum',
          title: `Added ${added.length} enum value${added.length === 1 ? '' : 's'}`,
          detail: `New allowed value(s): ${added.map(formatVal).join(', ')}.`,
          oldValue: oldEnum.map(formatVal).join(', '),
          newValue: added.map(formatVal).join(', '),
        });
      }
    } else if (!oldEnum && newEnum) {
      push({
        severity: 'breaking',
        path: `${path}.enum`,
        category: 'Enum',
        title: 'Added enum restriction',
        detail: `Field is now restricted to ${newEnum.length} enumerated values.`,
        oldValue: 'unrestricted',
        newValue: newEnum.map(formatVal).join(', '),
      });
    } else if (oldEnum && !newEnum) {
      push({
        severity: 'non-breaking',
        path: `${path}.enum`,
        category: 'Enum',
        title: 'Removed enum restriction',
        detail: 'Field is no longer limited to a fixed list of enum literals.',
        oldValue: oldEnum.map(formatVal).join(', '),
        newValue: 'unrestricted',
      });
    }

    // 4. Lower-bound constraints (higher / added = breaking; lower / removed = non-breaking)
    const lowerBounds: Array<{ key: string; label: string }> = [
      { key: 'minimum', label: 'minimum' },
      { key: 'exclusiveMinimum', label: 'exclusiveMinimum' },
      { key: 'minLength', label: 'minLength' },
      { key: 'minItems', label: 'minItems' },
      { key: 'minProperties', label: 'minProperties' },
    ];
    for (const { key, label } of lowerBounds) {
      const ov = typeof oldNode[key] === 'number' ? (oldNode[key] as number) : undefined;
      const nv = typeof newNode[key] === 'number' ? (newNode[key] as number) : undefined;
      if (ov === nv) continue;
      if (nv !== undefined && (ov === undefined || nv > ov)) {
        push({
          severity: 'breaking',
          path: `${path}.${key}`,
          category: 'Constraint',
          title: ov === undefined ? `Added ${label} constraint (${nv})` : `Tightened ${label} (${ov} → ${nv})`,
          detail: 'Stricter lower bound can reject previously valid payloads.',
          oldValue: formatVal(ov),
          newValue: formatVal(nv),
        });
      } else {
        push({
          severity: 'non-breaking',
          path: `${path}.${key}`,
          category: 'Constraint',
          title: nv === undefined ? `Removed ${label} constraint` : `Relaxed ${label} (${ov} → ${nv})`,
          detail: 'Lower bound was relaxed so all previously valid values remain valid.',
          oldValue: formatVal(ov),
          newValue: formatVal(nv),
        });
      }
    }

    // 5. Upper-bound constraints (lower / added = breaking; higher / removed = non-breaking)
    const upperBounds: Array<{ key: string; label: string }> = [
      { key: 'maximum', label: 'maximum' },
      { key: 'exclusiveMaximum', label: 'exclusiveMaximum' },
      { key: 'maxLength', label: 'maxLength' },
      { key: 'maxItems', label: 'maxItems' },
      { key: 'maxProperties', label: 'maxProperties' },
    ];
    for (const { key, label } of upperBounds) {
      const ov = typeof oldNode[key] === 'number' ? (oldNode[key] as number) : undefined;
      const nv = typeof newNode[key] === 'number' ? (newNode[key] as number) : undefined;
      if (ov === nv) continue;
      if (nv !== undefined && (ov === undefined || nv < ov)) {
        push({
          severity: 'breaking',
          path: `${path}.${key}`,
          category: 'Constraint',
          title: ov === undefined ? `Added ${label} constraint (${nv})` : `Tightened ${label} (${ov} → ${nv})`,
          detail: 'Stricter upper bound can reject previously valid payloads.',
          oldValue: formatVal(ov),
          newValue: formatVal(nv),
        });
      } else {
        push({
          severity: 'non-breaking',
          path: `${path}.${key}`,
          category: 'Constraint',
          title: nv === undefined ? `Removed ${label} constraint` : `Relaxed ${label} (${ov} → ${nv})`,
          detail: 'Upper bound was relaxed so all previously valid values remain valid.',
          oldValue: formatVal(ov),
          newValue: formatVal(nv),
        });
      }
    }

    // 6. pattern, format, multipleOf, uniqueItems
    for (const strKey of ['pattern', 'format'] as const) {
      const ov = typeof oldNode[strKey] === 'string' ? (oldNode[strKey] as string) : undefined;
      const nv = typeof newNode[strKey] === 'string' ? (newNode[strKey] as string) : undefined;
      if (ov === nv) continue;
      if (nv !== undefined) {
        push({
          severity: 'breaking',
          path: `${path}.${strKey}`,
          category: 'Constraint',
          title: ov === undefined ? `Added ${strKey} constraint` : `Changed ${strKey} constraint`,
          detail: `Tighter or altered ${strKey} validation can reject existing values.`,
          oldValue: formatVal(ov),
          newValue: formatVal(nv),
        });
      } else {
        push({
          severity: 'non-breaking',
          path: `${path}.${strKey}`,
          category: 'Constraint',
          title: `Removed ${strKey} constraint`,
          detail: `Removing ${strKey} widens accepted values.`,
          oldValue: formatVal(ov),
          newValue: 'unset',
        });
      }
    }

    if (oldNode.multipleOf !== newNode.multipleOf) {
      const ov = typeof oldNode.multipleOf === 'number' ? oldNode.multipleOf : undefined;
      const nv = typeof newNode.multipleOf === 'number' ? newNode.multipleOf : undefined;
      if (nv === undefined) {
        push({
          severity: 'non-breaking',
          path: `${path}.multipleOf`,
          category: 'Constraint',
          title: 'Removed multipleOf constraint',
          detail: 'Numbers no longer need to be multiples of the previous step.',
          oldValue: formatVal(ov),
          newValue: 'unset',
        });
      } else {
        const isRelaxed = ov !== undefined && ov % nv === 0;
        push({
          severity: isRelaxed ? 'non-breaking' : 'breaking',
          path: `${path}.multipleOf`,
          category: 'Constraint',
          title: ov === undefined ? `Added multipleOf (${nv})` : `Changed multipleOf (${ov} → ${nv})`,
          detail: isRelaxed
            ? 'Every multiple of the previous divisor remains a valid multiple.'
            : 'Numeric step requirement tightened or changed incompatibly.',
          oldValue: formatVal(ov),
          newValue: formatVal(nv),
        });
      }
    }

    const oldUnique = oldNode.uniqueItems === true;
    const newUnique = newNode.uniqueItems === true;
    if (oldUnique !== newUnique) {
      push({
        severity: newUnique ? 'breaking' : 'non-breaking',
        path: `${path}.uniqueItems`,
        category: 'Constraint',
        title: newUnique ? 'Enabled uniqueItems requirement' : 'Disabled uniqueItems requirement',
        detail: newUnique
          ? 'Arrays containing duplicate elements will now fail validation.'
          : 'Duplicate array items are now permitted.',
        oldValue: String(oldUnique),
        newValue: String(newUnique),
      });
    }

    // 7. additionalProperties
    const oldAP = oldNode.additionalProperties === undefined ? true : oldNode.additionalProperties;
    const newAP = newNode.additionalProperties === undefined ? true : newNode.additionalProperties;
    if (!deepEqual(oldAP, newAP)) {
      if (isRecord(oldAP) && isRecord(newAP)) {
        compareNode(oldAP, newAP, `${path}.additionalProperties`);
      } else if (newAP === false && oldAP !== false) {
        push({
          severity: 'breaking',
          path: `${path}.additionalProperties`,
          category: 'Object Policy',
          title: 'Tightened additionalProperties to false',
          detail: 'Unknown extra keys that were previously accepted are now rejected.',
          oldValue: formatVal(oldNode.additionalProperties ?? true),
          newValue: 'false',
        });
      } else if (oldAP === true && isRecord(newAP)) {
        push({
          severity: 'breaking',
          path: `${path}.additionalProperties`,
          category: 'Object Policy',
          title: 'Restricted additionalProperties to typed schema',
          detail: 'Extra properties must now conform to a specific schema instead of any value.',
          oldValue: 'true (any)',
          newValue: formatVal(newAP),
        });
      } else if (oldAP === false && newAP !== false) {
        push({
          severity: 'non-breaking',
          path: `${path}.additionalProperties`,
          category: 'Object Policy',
          title: 'Relaxed additionalProperties policy',
          detail: 'Additional unknown properties are now permitted on this object.',
          oldValue: 'false',
          newValue: formatVal(newAP),
        });
      } else if (isRecord(oldAP) && newAP === true) {
        push({
          severity: 'non-breaking',
          path: `${path}.additionalProperties`,
          category: 'Object Policy',
          title: 'Widened additionalProperties to allow any value',
          detail: 'Typed schema restriction on extra properties was removed.',
          oldValue: formatVal(oldAP),
          newValue: 'true (any)',
        });
      }
    }

    // 8. Properties & Required
    const oldProps = isRecord(oldNode.properties) ? oldNode.properties : {};
    const newProps = isRecord(newNode.properties) ? newNode.properties : {};
    const oldReq = new Set<string>(
      Array.isArray(oldNode.required)
        ? oldNode.required.filter((r): r is string => typeof r === 'string')
        : []
    );
    const newReq = new Set<string>(
      Array.isArray(newNode.required)
        ? newNode.required.filter((r): r is string => typeof r === 'string')
        : []
    );

    const allPropKeys = Array.from(
      new Set([...Object.keys(oldProps), ...Object.keys(newProps)])
    );

    for (const propKey of allPropKeys) {
      const inOld = Object.prototype.hasOwnProperty.call(oldProps, propKey);
      const inNew = Object.prototype.hasOwnProperty.call(newProps, propKey);
      const propPath = formatJsonPathSegment(`${path}.properties`, propKey);
      const wasReq = oldReq.has(propKey);
      const isReq = newReq.has(propKey);

      if (inOld && !inNew) {
        push({
          severity: 'breaking',
          path: propPath,
          category: 'Property',
          title: wasReq
            ? `Removed required property "${propKey}"`
            : `Removed optional property "${propKey}"`,
          detail: wasReq
            ? 'Consumers or validators expecting this required field will break.'
            : newAP === false
              ? 'Removed property combined with additionalProperties: false will reject payloads sending this key.'
              : 'Removing a documented property can break downstream clients relying on it.',
          oldValue: wasReq ? 'required' : 'optional',
          newValue: 'removed',
        });
        continue;
      }

      if (!inOld && inNew) {
        if (isReq) {
          push({
            severity: 'breaking',
            path: propPath,
            category: 'Property',
            title: `Added new required property "${propKey}"`,
            detail: 'Existing v1 producers that omit this newly required property will fail validation.',
            oldValue: 'absent',
            newValue: 'required',
          });
        } else {
          push({
            severity: 'non-breaking',
            path: propPath,
            category: 'Property',
            title: `Added optional property "${propKey}"`,
            detail: 'Additive optional field maintains full backward compatibility.',
            oldValue: 'absent',
            newValue: 'optional',
          });
        }
        continue;
      }

      // Present in both — check required status flip
      if (!wasReq && isReq) {
        push({
          severity: 'breaking',
          path: propPath,
          category: 'Required',
          title: `Property "${propKey}" became required`,
          detail: 'Previously optional field is now mandatory in v2.',
          oldValue: 'optional',
          newValue: 'required',
        });
      } else if (wasReq && !isReq) {
        push({
          severity: 'non-breaking',
          path: propPath,
          category: 'Required',
          title: `Property "${propKey}" became optional`,
          detail: 'Relaxing a required property to optional is backward-compatible for senders.',
          oldValue: 'required',
          newValue: 'optional',
        });
      }

      // Recursively compare nested property schemas
      const oldSub = oldProps[propKey];
      const newSub = newProps[propKey];
      if (isRecord(oldSub) && isRecord(newSub)) {
        compareNode(oldSub, newSub, propPath);
      }
    }

    // Check required entries not declared under properties
    for (const reqKey of newReq) {
      if (!oldReq.has(reqKey) && !Object.prototype.hasOwnProperty.call(newProps, reqKey)) {
        push({
          severity: 'breaking',
          path: `${path}.required`,
          category: 'Required',
          title: `Added required key "${reqKey}"`,
          detail: 'Key was added to the required array.',
          oldValue: 'optional / absent',
          newValue: 'required',
        });
      }
    }
    for (const reqKey of oldReq) {
      if (!newReq.has(reqKey) && !Object.prototype.hasOwnProperty.call(oldProps, reqKey)) {
        push({
          severity: 'non-breaking',
          path: `${path}.required`,
          category: 'Required',
          title: `Removed required key "${reqKey}"`,
          detail: 'Key is no longer mandatory in the required array.',
          oldValue: 'required',
          newValue: 'optional',
        });
      }
    }

    // 9. Array items & prefixItems
    if (isRecord(oldNode.items) && isRecord(newNode.items)) {
      compareNode(oldNode.items, newNode.items, `${path}.items`);
    } else if (oldNode.items !== newNode.items && (oldNode.items !== undefined || newNode.items !== undefined)) {
      const tightened = newNode.items === false || (!oldNode.items && isRecord(newNode.items));
      push({
        severity: tightened ? 'breaking' : 'non-breaking',
        path: `${path}.items`,
        category: 'Array Items',
        title: tightened ? 'Restricted array items schema' : 'Relaxed array items schema',
        detail: 'Array element validation rule changed between versions.',
        oldValue: formatVal(oldNode.items),
        newValue: formatVal(newNode.items),
      });
    }

    if (Array.isArray(oldNode.prefixItems) || Array.isArray(newNode.prefixItems)) {
      const oldTuple = Array.isArray(oldNode.prefixItems) ? oldNode.prefixItems : [];
      const newTuple = Array.isArray(newNode.prefixItems) ? newNode.prefixItems : [];
      const minLen = Math.min(oldTuple.length, newTuple.length);
      for (let i = 0; i < minLen; i += 1) {
        if (isRecord(oldTuple[i]) && isRecord(newTuple[i])) {
          compareNode(
            oldTuple[i] as Record<string, unknown>,
            newTuple[i] as Record<string, unknown>,
            `${path}.prefixItems[${i}]`
          );
        }
      }
      if (newTuple.length !== oldTuple.length) {
        push({
          severity: newTuple.length < oldTuple.length ? 'breaking' : 'non-breaking',
          path: `${path}.prefixItems`,
          category: 'Tuple',
          title: `Tuple prefixItems length changed (${oldTuple.length} → ${newTuple.length})`,
          detail:
            newTuple.length < oldTuple.length
              ? 'Fewer tuple positions declared in v2.'
              : 'Additional tuple positions declared in v2.',
          oldValue: `${oldTuple.length} items`,
          newValue: `${newTuple.length} items`,
        });
      }
    }

    // 10. Combinators (oneOf / anyOf / allOf)
    for (const comb of ['oneOf', 'anyOf', 'allOf'] as const) {
      const oldList = Array.isArray(oldNode[comb]) ? oldNode[comb] : null;
      const newList = Array.isArray(newNode[comb]) ? newNode[comb] : null;
      if (!oldList && !newList) continue;
      if (oldList && newList && !deepEqual(oldList, newList)) {
        const removedBranches = oldList.filter(
          (b) => !newList.some((nb) => deepEqual(b, nb))
        );
        const addedBranches = newList.filter(
          (b) => !oldList.some((ob) => deepEqual(b, ob))
        );
        if (comb === 'allOf') {
          if (addedBranches.length > 0) {
            push({
              severity: 'breaking',
              path: `${path}.${comb}`,
              category: 'Combinator',
              title: `Added ${addedBranches.length} allOf constraint branch(es)`,
              detail: 'Additional allOf subschemas must now be satisfied simultaneously.',
              oldValue: `${oldList.length} branches`,
              newValue: `${newList.length} branches`,
            });
          }
          if (removedBranches.length > 0) {
            push({
              severity: 'non-breaking',
              path: `${path}.${comb}`,
              category: 'Combinator',
              title: `Removed ${removedBranches.length} allOf constraint branch(es)`,
              detail: 'Fewer allOf subschemas are required in v2.',
              oldValue: `${oldList.length} branches`,
              newValue: `${newList.length} branches`,
            });
          }
        } else {
          if (removedBranches.length > 0) {
            push({
              severity: 'breaking',
              path: `${path}.${comb}`,
              category: 'Combinator',
              title: `Removed or altered ${removedBranches.length} ${comb} variant(s)`,
              detail: 'Payloads matching removed union variants may fail validation.',
              oldValue: `${oldList.length} variants`,
              newValue: `${newList.length} variants`,
            });
          }
          if (addedBranches.length > 0) {
            push({
              severity: 'non-breaking',
              path: `${path}.${comb}`,
              category: 'Combinator',
              title: `Added ${addedBranches.length} ${comb} variant(s)`,
              detail: 'New union variants widen the accepted payloads.',
              oldValue: `${oldList.length} variants`,
              newValue: `${newList.length} variants`,
            });
          }
        }
      } else if (!oldList && newList) {
        push({
          severity: 'breaking',
          path: `${path}.${comb}`,
          category: 'Combinator',
          title: `Added ${comb} composition rule`,
          detail: `Introduced ${newList.length} ${comb} subschema(s).`,
          oldValue: 'unset',
          newValue: `${newList.length} branches`,
        });
      } else if (oldList && !newList) {
        push({
          severity: 'non-breaking',
          path: `${path}.${comb}`,
          category: 'Combinator',
          title: `Removed ${comb} composition rule`,
          detail: `Removed ${oldList.length} ${comb} subschema(s).`,
          oldValue: `${oldList.length} branches`,
          newValue: 'unset',
        });
      }
    }

    // 11. Metadata / Docs changes
    const metaKeys = [
      'title',
      'description',
      'default',
      'examples',
      '$comment',
      'deprecated',
      'readOnly',
      'writeOnly',
      '$schema',
      '$id',
    ] as const;

    for (const metaKey of metaKeys) {
      const hasOld = Object.prototype.hasOwnProperty.call(oldNode, metaKey);
      const hasNew = Object.prototype.hasOwnProperty.call(newNode, metaKey);
      if (!hasOld && !hasNew) continue;
      if (!deepEqual(oldNode[metaKey], newNode[metaKey])) {
        push({
          severity: 'metadata',
          path: `${path}.${metaKey}`,
          category: 'Metadata',
          title: !hasOld
            ? `Added ${metaKey} metadata`
            : !hasNew
              ? `Removed ${metaKey} metadata`
              : `Updated ${metaKey} metadata`,
          detail: 'Documentation or annotation change with no direct validation break.',
          oldValue: formatVal(oldNode[metaKey]),
          newValue: formatVal(newNode[metaKey]),
        });
      }
    }
  }

  compareNode(oldRoot, newRoot, '$');

  // Sort: breaking first, then non-breaking, then metadata
  const rank: Record<DiffSeverity, number> = {
    breaking: 0,
    'non-breaking': 1,
    metadata: 2,
  };
  return items.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

function buildMarkdownChangelog(items: SchemaDiffItem[]): string {
  const breaking = items.filter((i) => i.severity === 'breaking');
  const nonBreaking = items.filter((i) => i.severity === 'non-breaking');
  const metadata = items.filter((i) => i.severity === 'metadata');

  const lines: string[] = [
    '## JSON Schema Diff Changelog',
    '',
    breaking.length > 0
      ? `**Status:** Breaking Changes Detected (${breaking.length} breaking, ${nonBreaking.length} non-breaking, ${metadata.length} metadata)`
      : `**Status:** Backward-Compatible (${nonBreaking.length} additive/relaxed, ${metadata.length} metadata)`,
    '',
  ];

  const appendSection = (heading: string, sectionItems: SchemaDiffItem[]) => {
    if (sectionItems.length === 0) return;
    lines.push(`### ${heading}`, '');
    lines.push('| JSONPath | Change | v1 | v2 |');
    lines.push('| --- | --- | --- | --- |');
    for (const item of sectionItems) {
      const esc = (s?: string) => (s ?? '—').replace(/\|/g, '\\|');
      lines.push(
        `| \`${item.path}\` | ${esc(item.title)} | \`${esc(item.oldValue)}\` | \`${esc(item.newValue)}\` |`
      );
    }
    lines.push('');
  };

  appendSection('Breaking Changes', breaking);
  appendSection('Non-Breaking / Additive Changes', nonBreaking);
  appendSection('Metadata & Documentation Changes', metadata);

  return lines.join('\n').trim() + '\n';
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

export function JsonSchemaDiff() {
  const [oldInput, setOldInput] = useState<string>(() =>
    JSON.stringify(DIFF_PRESETS[0].oldSchema, null, 2)
  );
  const [newInput, setNewInput] = useState<string>(() =>
    JSON.stringify(DIFF_PRESETS[0].newSchema, null, 2)
  );
  const [activeFilter, setActiveFilter] = useState<FilterTab>('all');
  const [copiedMd, setCopiedMd] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const oldFileRef = useRef<HTMLInputElement | null>(null);
  const newFileRef = useRef<HTMLInputElement | null>(null);

  const analysis = useMemo(() => {
    if (!oldInput.trim() || !newInput.trim()) {
      return {
        status: 'empty' as const,
        items: [] as SchemaDiffItem[],
        oldError: null as string | null,
        newError: null as string | null,
      };
    }

    let parsedOld: unknown;
    let parsedNew: unknown;
    let oldError: string | null = null;
    let newError: string | null = null;

    try {
      parsedOld = JSON.parse(oldInput);
      if (!isRecord(parsedOld)) oldError = 'Old schema (v1) must be a JSON object.';
    } catch (err) {
      oldError = err instanceof Error ? err.message : 'Invalid JSON in Old Schema (v1)';
    }

    try {
      parsedNew = JSON.parse(newInput);
      if (!isRecord(parsedNew)) newError = 'New schema (v2) must be a JSON object.';
    } catch (err) {
      newError = err instanceof Error ? err.message : 'Invalid JSON in New Schema (v2)';
    }

    if (oldError || newError) {
      return {
        status: 'invalid' as const,
        items: [] as SchemaDiffItem[],
        oldError,
        newError,
      };
    }

    const items = diffSchemas(
      parsedOld as Record<string, unknown>,
      parsedNew as Record<string, unknown>
    );
    return {
      status: 'valid' as const,
      items,
      oldError: null,
      newError: null,
    };
  }, [oldInput, newInput]);

  const counts = useMemo(() => {
    let breaking = 0;
    let nonBreaking = 0;
    let metadata = 0;
    for (const item of analysis.items) {
      if (item.severity === 'breaking') breaking += 1;
      else if (item.severity === 'non-breaking') nonBreaking += 1;
      else metadata += 1;
    }
    return {
      all: analysis.items.length,
      breaking,
      'non-breaking': nonBreaking,
      metadata,
    };
  }, [analysis.items]);

  const filteredItems = useMemo(() => {
    if (activeFilter === 'all') return analysis.items;
    return analysis.items.filter((item) => item.severity === activeFilter);
  }, [analysis.items, activeFilter]);

  const handleLoadPreset = (presetId: string) => {
    const preset = DIFF_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setOldInput(JSON.stringify(preset.oldSchema, null, 2));
    setNewInput(JSON.stringify(preset.newSchema, null, 2));
    setActiveFilter('all');
    setNotice(`Loaded "${preset.label}" comparison.`);
  };

  const handleSwap = () => {
    setOldInput(newInput);
    setNewInput(oldInput);
    setNotice('Swapped Old (v1) and New (v2) schemas.');
  };

  const handleFormatBoth = () => {
    try {
      const a = JSON.parse(oldInput);
      const b = JSON.parse(newInput);
      setOldInput(JSON.stringify(a, null, 2));
      setNewInput(JSON.stringify(b, null, 2));
      setNotice('Formatted both JSON Schemas.');
    } catch {
      setNotice('Cannot format while one of the schemas has invalid JSON.');
    }
  };

  const handleClear = () => {
    setOldInput('');
    setNewInput('');
    setNotice(null);
  };

  const handleCopyMarkdown = useCallback(async () => {
    if (analysis.status !== 'valid') return;
    const md = buildMarkdownChangelog(analysis.items);
    const ok = await copyTextFallback(md);
    if (ok) {
      setCopiedMd(true);
      window.setTimeout(() => setCopiedMd(false), 2000);
    }
  }, [analysis]);

  const handleUpload =
    (target: 'old' | 'new') => (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        const text = ev.target?.result;
        if (typeof text === 'string') {
          if (target === 'old') setOldInput(text);
          else setNewInput(text);
          setNotice(`Loaded ${file.name} into ${target === 'old' ? 'v1 (Old)' : 'v2 (New)'}.`);
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    };

  return (
    <div className="space-y-4">
      {/* Presets & actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
            Presets:
          </span>
          {DIFF_PRESETS.map((preset) => (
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
          <button type="button" onClick={handleSwap} className="btn-inline">
            Swap v1 ↔ v2
          </button>
          <button
            type="button"
            onClick={handleFormatBoth}
            disabled={!oldInput.trim() || !newInput.trim()}
            className="btn-inline"
          >
            Format Both
          </button>
          <button
            type="button"
            onClick={handleClear}
            disabled={!oldInput && !newInput}
            className="btn-inline"
          >
            Clear
          </button>
        </div>
      </div>

      {/* Dual Schema Editors */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="min-w-0">
          <div className="editor-panel-header">
            <div className="flex items-center gap-2">
              <label
                className="text-sm font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                Old Schema (v1)
              </label>
              {analysis.oldError && (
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
            <div>
              <input
                ref={oldFileRef}
                type="file"
                accept=".json,application/json,.txt"
                onChange={handleUpload('old')}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => oldFileRef.current?.click()}
                className="btn-inline"
              >
                Upload v1
              </button>
            </div>
          </div>

          <div
            className={`editor-container ${analysis.oldError ? 'invalid' : ''}`}
          >
            <LazyJsonEditor
              value={oldInput}
              onChange={(val) => {
                setOldInput(val);
                setNotice(null);
              }}
              height="360px"
              language="json"
              onDrop={setOldInput}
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
                New Schema (v2)
              </label>
              {analysis.newError && (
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
            <div>
              <input
                ref={newFileRef}
                type="file"
                accept=".json,application/json,.txt"
                onChange={handleUpload('new')}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => newFileRef.current?.click()}
                className="btn-inline"
              >
                Upload v2
              </button>
            </div>
          </div>

          <div
            className={`editor-container ${analysis.newError ? 'invalid' : ''}`}
          >
            <LazyJsonEditor
              value={newInput}
              onChange={(val) => {
                setNewInput(val);
                setNotice(null);
              }}
              height="360px"
              language="json"
              onDrop={setNewInput}
            />
          </div>
        </div>
      </div>

      {/* Notices & Errors */}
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

      {(analysis.oldError || analysis.newError) && (
        <div
          className="px-3.5 py-2.5 rounded-lg text-sm space-y-1 animate-fade-in"
          style={{
            background: 'rgba(239, 68, 68, 0.1)',
            color: 'var(--accent-red)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
          }}
        >
          {analysis.oldError && (
            <div>
              <strong>Old Schema (v1) Error:</strong> {analysis.oldError}
            </div>
          )}
          {analysis.newError && (
            <div>
              <strong>New Schema (v2) Error:</strong> {analysis.newError}
            </div>
          )}
        </div>
      )}

      {/* Compatibility Summary Banner & Diff Results */}
      {analysis.status === 'valid' && (
        <div className="space-y-3">
          {/* Summary Banner */}
          <div
            className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-lg border"
            style={{
              background:
                counts.breaking > 0
                  ? 'var(--status-error-bg)'
                  : 'var(--status-valid-bg)',
              borderColor:
                counts.breaking > 0
                  ? 'rgba(255, 69, 58, 0.35)'
                  : 'rgba(50, 215, 75, 0.35)',
            }}
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span
                  className="inline-block w-2.5 h-2.5 rounded-full"
                  style={{
                    background:
                      counts.breaking > 0 ? 'var(--accent-red)' : 'var(--accent-green)',
                  }}
                />
                <span
                  className="text-sm font-bold"
                  style={{
                    color:
                      counts.breaking > 0 ? 'var(--accent-red)' : 'var(--accent-green)',
                  }}
                >
                  {counts.breaking > 0
                    ? 'Breaking Changes Detected'
                    : counts.all === 0
                      ? 'Backward-Compatible (Schemas Are Semantically Identical)'
                      : 'Backward-Compatible'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs" style={{ color: 'var(--text-secondary)' }}>
                <span>
                  <strong style={{ color: 'var(--accent-red)' }}>{counts.breaking}</strong> breaking
                </span>
                <span>•</span>
                <span>
                  <strong style={{ color: 'var(--accent-green)' }}>{counts['non-breaking']}</strong> non-breaking
                </span>
                <span>•</span>
                <span>
                  <strong style={{ color: 'var(--accent-blue)' }}>{counts.metadata}</strong> metadata / docs
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={handleCopyMarkdown}
              className="btn-inline font-semibold"
              style={{
                background: 'var(--bg-secondary)',
                borderColor: 'var(--border-primary)',
                color: 'var(--text-primary)',
              }}
            >
              {copiedMd ? 'Copied Markdown!' : 'Copy Markdown Changelog'}
            </button>
          </div>

          {/* Filter Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              className="inline-flex flex-wrap rounded-lg p-1 border gap-1"
              style={{
                background: 'var(--bg-secondary)',
                borderColor: 'var(--border-primary)',
              }}
              role="tablist"
              aria-label="Filter schema changes"
            >
              {(
                [
                  { id: 'all' as const, label: 'All', count: counts.all },
                  { id: 'breaking' as const, label: 'Breaking', count: counts.breaking },
                  {
                    id: 'non-breaking' as const,
                    label: 'Non-Breaking',
                    count: counts['non-breaking'],
                  },
                  { id: 'metadata' as const, label: 'Metadata', count: counts.metadata },
                ] as const
              ).map((tab) => {
                const active = activeFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveFilter(tab.id)}
                    className="px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer flex items-center gap-1.5"
                    style={{
                      background: active ? 'var(--accent-blue)' : 'transparent',
                      color: active ? '#ffffff' : 'var(--text-secondary)',
                    }}
                  >
                    <span>{tab.label}</span>
                    <span
                      className="px-1.5 py-0.2 rounded-full text-[11px] font-mono"
                      style={{
                        background: active
                          ? 'rgba(255, 255, 255, 0.22)'
                          : 'var(--bg-tertiary)',
                        color: active ? '#ffffff' : 'var(--text-muted)',
                      }}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Diff Items List */}
          {filteredItems.length === 0 ? (
            <div
              className="p-6 rounded-lg border text-center text-sm"
              style={{
                background: 'var(--bg-secondary)',
                borderColor: 'var(--border-primary)',
                color: 'var(--text-muted)',
              }}
            >
              {counts.all === 0
                ? 'No semantic differences found between Old Schema (v1) and New Schema (v2).'
                : `No ${activeFilter} changes found in this comparison.`}
            </div>
          ) : (
            <div className="space-y-2">
              {filteredItems.map((item) => {
                const badgeStyle =
                  item.severity === 'breaking'
                    ? {
                        bg: 'var(--status-error-bg)',
                        color: 'var(--accent-red)',
                        label: 'Breaking',
                      }
                    : item.severity === 'non-breaking'
                      ? {
                          bg: 'var(--status-valid-bg)',
                          color: 'var(--accent-green)',
                          label: 'Non-Breaking',
                        }
                      : {
                          bg: 'rgba(10, 132, 255, 0.12)',
                          color: 'var(--accent-blue)',
                          label: 'Metadata',
                        };

                return (
                  <div
                    key={item.id}
                    className="p-3.5 rounded-lg border space-y-2"
                    style={{
                      background: 'var(--bg-secondary)',
                      borderColor: 'var(--border-primary)',
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="text-[11px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full"
                          style={{
                            background: badgeStyle.bg,
                            color: badgeStyle.color,
                          }}
                        >
                          {badgeStyle.label}
                        </span>
                        <span
                          className="text-[11px] font-medium px-2 py-0.5 rounded"
                          style={{
                            background: 'var(--bg-tertiary)',
                            color: 'var(--text-muted)',
                          }}
                        >
                          {item.category}
                        </span>
                        <span
                          className="text-sm font-semibold"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {item.title}
                        </span>
                      </div>

                      <code
                        className="text-xs font-mono px-2 py-0.5 rounded"
                        style={{
                          background: 'var(--bg-tertiary)',
                          color: 'var(--accent-amber)',
                        }}
                      >
                        {item.path}
                      </code>
                    </div>

                    <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                      {item.detail}
                    </p>

                    {(item.oldValue !== undefined || item.newValue !== undefined) && (
                      <div className="flex flex-wrap items-center gap-2 text-xs font-mono pt-0.5">
                        <span
                          className="px-2 py-0.5 rounded"
                          style={{
                            background: 'var(--bg-primary)',
                            color: 'var(--text-muted)',
                            border: '1px solid var(--border-primary)',
                          }}
                        >
                          v1: {item.oldValue ?? '—'}
                        </span>
                        <span style={{ color: 'var(--text-muted)' }}>→</span>
                        <span
                          className="px-2 py-0.5 rounded"
                          style={{
                            background: 'var(--bg-primary)',
                            color: 'var(--text-primary)',
                            border: '1px solid var(--border-primary)',
                          }}
                        >
                          v2: {item.newValue ?? '—'}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
