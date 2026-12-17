import { useState, useMemo, useCallback } from 'react';
import { LazyJsonEditor } from '@/components/react/LazyJsonEditor';

type GeneratorMode = 'template' | 'schema';
type OutputFormat = 'pretty' | 'minified' | 'jsonl';

interface TokenChip {
  token: string;
  keyHint: string;
  desc: string;
}

const TOKEN_CHIPS: TokenChip[] = [
  { token: '{{uuid}}', keyHint: 'uuid', desc: 'UUID v4' },
  { token: '{{id}}', keyHint: 'id', desc: 'Sequential ID' },
  { token: '{{fullName}}', keyHint: 'fullName', desc: 'Full name' },
  { token: '{{firstName}}', keyHint: 'firstName', desc: 'First name' },
  { token: '{{lastName}}', keyHint: 'lastName', desc: 'Last name' },
  { token: '{{email}}', keyHint: 'email', desc: 'Email address' },
  { token: '{{username}}', keyHint: 'username', desc: 'Username' },
  { token: '{{phone}}', keyHint: 'phone', desc: 'Phone number' },
  { token: '{{company}}', keyHint: 'company', desc: 'Company' },
  { token: '{{jobTitle}}', keyHint: 'jobTitle', desc: 'Job title' },
  { token: '{{city}}', keyHint: 'city', desc: 'City' },
  { token: '{{country}}', keyHint: 'country', desc: 'Country' },
  { token: '{{url}}', keyHint: 'website', desc: 'HTTPS URL' },
  { token: '{{ip}}', keyHint: 'ipAddress', desc: 'IPv4 address' },
  { token: '{{int(18,65)}}', keyHint: 'age', desc: 'Random integer' },
  { token: '{{float(10,999,2)}}', keyHint: 'amount', desc: 'Random float' },
  { token: '{{bool}}', keyHint: 'isActive', desc: 'Boolean' },
  { token: '{{isoDate}}', keyHint: 'createdAt', desc: 'ISO 8601 date' },
  { token: '{{enum(admin,editor,viewer)}}', keyHint: 'role', desc: 'Enum choice' },
  { token: '{{lorem}}', keyHint: 'notes', desc: 'Sentence' },
];

const FIRST_NAMES = [
  'Elena', 'Marcus', 'Priya', 'Liam', 'Sofia', 'Noah', 'Amara', 'Lucas',
  'Maya', 'Daniel', 'Hana', 'Mateo', 'Chloe', 'Owen', 'Zara', 'Ethan',
  'Nadia', 'Caleb', 'Aisha', 'Julian', 'Clara', 'Theo', 'Mei', 'Samuel',
  'Aria', 'Victor', 'Freya', 'Isaac', 'Sienna', 'Devon', 'Tessa', 'Rohan',
];

const LAST_NAMES = [
  'Vance', 'Chen', 'Patel', 'OConnor', 'Morales', 'Kim', 'Brooks', 'Alvarez',
  'Nakamura', 'Lindqvist', 'Hassan', 'Walker', 'Silva', 'Bennett', 'Kowalski', 'Singh',
  'Foster', 'Rivera', 'Novak', 'Reed', 'Ibrahim', 'Park', 'Gallagher', 'Diaz',
  'Turner', 'Sato', 'Mercer', 'Reyes', 'Bauer', 'Cole', 'Nair', 'Sullivan',
];

const COMPANIES = [
  'Northstar Labs', 'CloudForge Inc.', 'Veloce Systems', 'Kestrel Data',
  'Helios Analytics', 'Cinder Works', 'Harborline Tech', 'Aether Robotics',
  'Lattice Cloud', 'Silverpine IO', 'Boreal Software', 'PulseGrid Corp',
  'SignalPath AI', 'Strata Health', 'Driftwood Commerce', 'Vertex Financial',
];

const EMAIL_DOMAINS = [
  'northstar.io', 'cloudforge.dev', 'acme.example', 'kestreldata.com',
  'helios.app', 'latticecloud.io', 'signalpath.ai', 'harborline.co',
];

const JOB_TITLES = [
  'Staff Software Engineer', 'Frontend Architect', 'Site Reliability Engineer',
  'Product Manager', 'Data Platform Lead', 'Security Engineer',
  'Developer Advocate', 'Machine Learning Engineer', 'QA Automation Lead',
  'Solutions Architect', 'Engineering Manager', 'Design Systems Lead',
];

const CITIES = [
  'Austin', 'San Francisco', 'Seattle', 'New York', 'Boston', 'Denver',
  'Chicago', 'Toronto', 'London', 'Berlin', 'Amsterdam', 'Dublin',
  'Singapore', 'Tokyo', 'Sydney', 'Stockholm', 'Lisbon', 'Vancouver',
];

const COUNTRIES = [
  'United States', 'Canada', 'United Kingdom', 'Germany', 'Netherlands',
  'Ireland', 'Singapore', 'Japan', 'Australia', 'Sweden', 'Portugal', 'France',
];

const URL_PATHS = [
  'docs', 'api/v2', 'dashboard', 'projects', 'changelog', 'status',
  'products/pro', 'blog/release-notes', 'team', 'integrations',
];

const LOREM_SENTENCES = [
  'Automated webhook retries succeeded with exponential backoff across all regions.',
  'Schema validation completed in under two milliseconds with zero dropped fields.',
  'Customer workspace migrated cleanly to the multi-region edge cluster.',
  'Batch export queued for overnight archival in compressed JSONL format.',
  'Rate limit thresholds adjusted automatically based on rolling p95 latency.',
  'Feature flag rollout reached fifty percent of active enterprise accounts.',
  'Incremental cache warm-up reduced cold start overhead across edge nodes.',
  'Audit trail snapshot verified against SHA-256 integrity checksums.',
];

const PRODUCT_ADJECTIVES = [
  'Ergonomic', 'Wireless', 'Carbon', 'Compact', 'Modular', 'Precision',
  'Ultra-Light', 'Studio', 'Tactile', 'Acoustic', 'Magnetic', 'Adaptive',
];

const PRODUCT_NOUNS = [
  'Mechanical Keyboard', 'USB-C Hub', 'Desk Lamp', 'Monitor Arm',
  'Noise-Canceling Headset', 'Webcam 4K', 'SSD Enclosure', 'Standing Mat',
  'Laptop Stand', 'Trackpad', 'Microphone Kit', 'Power Bank',
];

interface PresetDef {
  label: string;
  mode: GeneratorMode;
  count: number;
  content: string;
}

const PRESETS: Record<string, PresetDef> = {
  users: {
    label: 'Users',
    mode: 'template',
    count: 10,
    content: JSON.stringify(
      {
        id: '{{id}}',
        uuid: '{{uuid}}',
        fullName: '{{fullName}}',
        email: '{{email}}',
        username: '{{username}}',
        phone: '{{phone}}',
        company: '{{company}}',
        jobTitle: '{{jobTitle}}',
        role: '{{enum(admin,editor,viewer)}}',
        age: '{{int(21,62)}}',
        isActive: '{{bool}}',
        location: {
          city: '{{city}}',
          country: '{{country}}',
        },
        createdAt: '{{isoDate}}',
      },
      null,
      2
    ),
  },
  products: {
    label: 'E-commerce Products',
    mode: 'template',
    count: 10,
    content: JSON.stringify(
      {
        productId: '{{uuid}}',
        sku: 'SKU-{{int(10000,99999)}}',
        brand: '{{company}}',
        category: '{{enum(electronics,workspace,audio,accessories,networking)}}',
        price: '{{float(14.99,499.99,2)}}',
        rating: '{{float(3.4,5.0,1)}}',
        inStock: '{{bool}}',
        inventoryCount: '{{int(0,320)}}',
        productUrl: '{{url}}',
        summary: '{{lorem}}',
        updatedAt: '{{isoDate}}',
      },
      null,
      2
    ),
  },
  events: {
    label: 'Analytics Events',
    mode: 'template',
    count: 15,
    content: JSON.stringify(
      {
        eventId: '{{uuid}}',
        seq: '{{id}}',
        eventType: '{{enum(page_view,signup_completed,feature_clicked,checkout_started,api_error)}}',
        userEmail: '{{email}}',
        clientIp: '{{ip}}',
        pageUrl: '{{url}}',
        latencyMs: '{{int(15,1450)}}',
        geo: {
          city: '{{city}}',
          country: '{{country}}',
        },
        cached: '{{bool}}',
        timestamp: '{{isoDate}}',
      },
      null,
      2
    ),
  },
  schemaUser: {
    label: 'JSON Schema User',
    mode: 'schema',
    count: 8,
    content: JSON.stringify(
      {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        title: 'UserAccount',
        type: 'object',
        required: ['id', 'fullName', 'email', 'plan', 'score', 'tags', 'address', 'createdAt'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          fullName: { type: 'string', minLength: 4, maxLength: 40 },
          email: { type: 'string', format: 'email' },
          website: { type: 'string', format: 'uri' },
          lastIp: { type: 'string', format: 'ipv4' },
          plan: { type: 'string', enum: ['free', 'pro', 'team', 'enterprise'] },
          seats: { type: 'integer', minimum: 1, maximum: 50 },
          score: { type: 'number', minimum: 0, maximum: 100 },
          verified: { type: 'boolean' },
          apiVersion: { const: '2026-12' },
          tags: {
            type: 'array',
            minItems: 1,
            maxItems: 3,
            items: {
              type: 'string',
              enum: ['beta', 'sso', 'priority', 'webhook', 'self-hosted'],
            },
          },
          address: { $ref: '#/$defs/Address' },
          createdAt: { type: 'string', format: 'date-time' },
        },
        $defs: {
          Address: {
            type: 'object',
            required: ['city', 'country'],
            properties: {
              city: { type: 'string' },
              country: { type: 'string' },
            },
          },
        },
      },
      null,
      2
    ),
  },
};

function hashSeed(seedText: string): number {
  const trimmed = seedText.trim();
  if (/^\d+$/.test(trimmed)) {
    return (Number(trimmed) >>> 0) || 1;
  }
  let h = 2166136261 >>> 0;
  for (let i = 0; i < trimmed.length; i += 1) {
    h ^= trimmed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) || 1;
}

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomInt(rng: () => number, min: number, max: number): number {
  const lo = Math.ceil(Math.min(min, max));
  const hi = Math.floor(Math.max(min, max));
  return Math.floor(rng() * (hi - lo + 1)) + lo;
}

function pick<T>(rng: () => number, list: readonly T[]): T {
  return list[Math.floor(rng() * list.length)];
}

function generateUuid(rng: () => number): string {
  const hex = '0123456789abcdef';
  let out = '';
  for (let i = 0; i < 36; i += 1) {
    if (i === 8 || i === 13 || i === 18 || i === 23) {
      out += '-';
    } else if (i === 14) {
      out += '4';
    } else if (i === 19) {
      out += hex[(Math.floor(rng() * 16) & 0x3) | 0x8];
    } else {
      out += hex[Math.floor(rng() * 16)];
    }
  }
  return out;
}

function generateIpv4(rng: () => number): string {
  const firstOctets = [18, 34, 44, 52, 64, 72, 98, 104, 142, 172, 198, 203];
  const a = pick(rng, firstOctets);
  const b = randomInt(rng, 1, 254);
  const c = randomInt(rng, 0, 254);
  const d = randomInt(rng, 1, 254);
  return `${a}.${b}.${c}.${d}`;
}

function generateIpv6(rng: () => number): string {
  const groups: string[] = [];
  for (let i = 0; i < 8; i += 1) {
    groups.push(randomInt(rng, 0, 0xffff).toString(16).padStart(4, '0'));
  }
  return groups.join(':');
}

function generateIsoDate(rng: () => number): string {
  // Deterministic anchor window: 2024-06-01 to 2026-12-15 UTC
  const startMs = Date.UTC(2024, 5, 1, 0, 0, 0);
  const endMs = Date.UTC(2026, 11, 15, 23, 59, 59);
  const ts = startMs + Math.floor(rng() * (endMs - startMs));
  return new Date(ts).toISOString();
}

function generatePhone(rng: () => number): string {
  const area = randomInt(rng, 201, 989);
  const line = String(randomInt(rng, 100, 9999)).padStart(4, '0');
  return `+1-${area}-555-${line}`;
}

interface RecordContext {
  index: number;
  firstName: string;
  lastName: string;
  company: string;
  domain: string;
  rng: () => number;
}

function createRecordContext(rng: () => number, index: number): RecordContext {
  const firstName = pick(rng, FIRST_NAMES);
  const lastName = pick(rng, LAST_NAMES);
  const company = pick(rng, COMPANIES);
  const domain = pick(rng, EMAIL_DOMAINS);
  return { index, firstName, lastName, company, domain, rng };
}

function evaluateToken(rawToken: string, ctx: RecordContext): unknown {
  const token = rawToken.trim();
  const { rng } = ctx;

  if (token === 'uuid') return generateUuid(rng);
  if (token === 'id') return ctx.index + 1;
  if (token === 'firstName') return ctx.firstName;
  if (token === 'lastName') return ctx.lastName;
  if (token === 'fullName') return `${ctx.firstName} ${ctx.lastName}`;
  if (token === 'email') {
    const cleanFirst = ctx.firstName.toLowerCase().replace(/[^a-z]/g, '');
    const cleanLast = ctx.lastName.toLowerCase().replace(/[^a-z]/g, '');
    return `${cleanFirst}.${cleanLast}@${ctx.domain}`;
  }
  if (token === 'username') {
    const cleanFirst = ctx.firstName.toLowerCase().replace(/[^a-z]/g, '');
    const cleanLast = ctx.lastName.toLowerCase().replace(/[^a-z]/g, '');
    return `${cleanFirst[0] ?? 'u'}${cleanLast}${randomInt(rng, 10, 99)}`;
  }
  if (token === 'phone') return generatePhone(rng);
  if (token === 'company') return ctx.company;
  if (token === 'jobTitle') return pick(rng, JOB_TITLES);
  if (token === 'city') return pick(rng, CITIES);
  if (token === 'country') return pick(rng, COUNTRIES);
  if (token === 'url') {
    const slug = ctx.company.toLowerCase().replace(/[^a-z0-9]+/g, '');
    return `https://${slug}.dev/${pick(rng, URL_PATHS)}`;
  }
  if (token === 'ip') return generateIpv4(rng);
  if (token === 'bool') return rng() >= 0.5;
  if (token === 'isoDate') return generateIsoDate(rng);
  if (token === 'lorem') return pick(rng, LOREM_SENTENCES);

  // {{int}} or {{int(min,max)}}
  const intMatch = /^int(?:\(\s*(-?\d+)\s*,\s*(-?\d+)\s*\))?$/.exec(token);
  if (intMatch) {
    const min = intMatch[1] !== undefined ? Number(intMatch[1]) : 1;
    const max = intMatch[2] !== undefined ? Number(intMatch[2]) : 1000;
    return randomInt(rng, min, max);
  }

  // {{float}} or {{float(min,max,decimals?)}}
  const floatMatch =
    /^float(?:\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)(?:\s*,\s*(\d+))?\s*\))?$/.exec(
      token
    );
  if (floatMatch) {
    const min = floatMatch[1] !== undefined ? Number(floatMatch[1]) : 0;
    const max = floatMatch[2] !== undefined ? Number(floatMatch[2]) : 100;
    const decimals = floatMatch[3] !== undefined ? Math.min(Number(floatMatch[3]), 8) : 2;
    const lo = Math.min(min, max);
    const hi = Math.max(min, max);
    const val = lo + rng() * (hi - lo);
    return Number(val.toFixed(decimals));
  }

  // {{enum(a,b,c)}}
  const enumMatch = /^enum\(\s*(.+?)\s*\)$/.exec(token);
  if (enumMatch) {
    const items = enumMatch[1]
      .split(',')
      .map((part) => part.trim().replace(/^["']|["']$/g, ''))
      .filter((part) => part.length > 0);
    if (items.length > 0) {
      return pick(rng, items);
    }
  }

  // Unknown token left intact so user sees typo clearly
  return `{{${rawToken}}}`;
}

const SINGLE_TOKEN_RE = /^\{\{\s*([^}]+?)\s*\}\}$/;
const INLINE_TOKEN_RE = /\{\{\s*([^}]+?)\s*\}\}/g;

function renderTemplateValue(template: unknown, ctx: RecordContext): unknown {
  if (typeof template === 'string') {
    const single = SINGLE_TOKEN_RE.exec(template);
    if (single) {
      return evaluateToken(single[1], ctx);
    }
    if (template.includes('{{')) {
      return template.replace(INLINE_TOKEN_RE, (_full, inner: string) =>
        String(evaluateToken(inner, ctx))
      );
    }
    return template;
  }
  if (Array.isArray(template)) {
    return template.map((item) => renderTemplateValue(item, ctx));
  }
  if (template !== null && typeof template === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(template as Record<string, unknown>)) {
      out[k] = renderTemplateValue(v, ctx);
    }
    return out;
  }
  return template;
}

type JsonSchemaObj = Record<string, unknown>;

function resolveJsonRef(root: JsonSchemaObj, ref: string): JsonSchemaObj | null {
  if (!ref.startsWith('#/')) return null;
  const segments = ref
    .slice(2)
    .split('/')
    .map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
  let cur: unknown = root;
  for (const seg of segments) {
    if (cur && typeof cur === 'object' && seg in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[seg];
    } else {
      return null;
    }
  }
  return cur && typeof cur === 'object' && !Array.isArray(cur)
    ? (cur as JsonSchemaObj)
    : null;
}

function generateStringForProperty(
  schema: JsonSchemaObj,
  propName: string,
  ctx: RecordContext
): string {
  const { rng } = ctx;
  const format = typeof schema.format === 'string' ? schema.format.toLowerCase() : '';

  if (format === 'uuid') return generateUuid(rng);
  if (format === 'email' || format === 'idn-email') {
    return String(evaluateToken('email', ctx));
  }
  if (format === 'date-time') return generateIsoDate(rng);
  if (format === 'date') return generateIsoDate(rng).slice(0, 10);
  if (format === 'time') return generateIsoDate(rng).slice(11, 19) + 'Z';
  if (format === 'uri' || format === 'url' || format === 'iri') {
    return String(evaluateToken('url', ctx));
  }
  if (format === 'ipv4') return generateIpv4(rng);
  if (format === 'ipv6') return generateIpv6(rng);
  if (format === 'hostname') return ctx.domain;

  const lower = propName.toLowerCase();
  let candidate: string;
  if (lower.includes('email')) {
    candidate = String(evaluateToken('email', ctx));
  } else if (lower.includes('uuid') || lower === 'guid') {
    candidate = generateUuid(rng);
  } else if (lower.includes('firstname') || lower === 'first_name') {
    candidate = ctx.firstName;
  } else if (lower.includes('lastname') || lower === 'last_name') {
    candidate = ctx.lastName;
  } else if (lower.includes('username') || lower === 'handle') {
    candidate = String(evaluateToken('username', ctx));
  } else if (lower.includes('name') || lower === 'author' || lower === 'owner') {
    candidate = `${ctx.firstName} ${ctx.lastName}`;
  } else if (lower.includes('phone') || lower.includes('mobile')) {
    candidate = generatePhone(rng);
  } else if (lower.includes('company') || lower.includes('org') || lower.includes('brand')) {
    candidate = ctx.company;
  } else if (lower.includes('job') || lower.includes('position')) {
    candidate = pick(rng, JOB_TITLES);
  } else if (lower.includes('city')) {
    candidate = pick(rng, CITIES);
  } else if (lower.includes('country')) {
    candidate = pick(rng, COUNTRIES);
  } else if (lower.includes('url') || lower.includes('website') || lower.includes('avatar') || lower.includes('link')) {
    candidate = String(evaluateToken('url', ctx));
  } else if (lower === 'ip' || lower.endsWith('ip') || lower.includes('ipaddress')) {
    candidate = generateIpv4(rng);
  } else if (lower.includes('date') || lower.endsWith('at') || lower.includes('timestamp')) {
    candidate = generateIsoDate(rng);
  } else if (lower.includes('title') || lower.includes('product')) {
    candidate = `${pick(rng, PRODUCT_ADJECTIVES)} ${pick(rng, PRODUCT_NOUNS)}`;
  } else if (lower.includes('desc') || lower.includes('bio') || lower.includes('summary') || lower.includes('note')) {
    candidate = pick(rng, LOREM_SENTENCES);
  } else if (lower === 'id' || lower.endsWith('id')) {
    candidate = `id_${ctx.index + 1}_${randomInt(rng, 100, 999)}`;
  } else {
    candidate = `${pick(rng, PRODUCT_ADJECTIVES).toLowerCase()}-${randomInt(rng, 100, 999)}`;
  }

  const minLength = typeof schema.minLength === 'number' ? Math.max(0, Math.floor(schema.minLength)) : undefined;
  const maxLength = typeof schema.maxLength === 'number' ? Math.max(0, Math.floor(schema.maxLength)) : undefined;

  if (maxLength !== undefined && candidate.length > maxLength) {
    candidate = candidate.slice(0, maxLength);
  }
  if (minLength !== undefined && candidate.length < minLength) {
    const padChars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    while (candidate.length < minLength) {
      candidate += padChars[Math.floor(rng() * padChars.length)];
    }
  }
  return candidate;
}

function generateFromSchema(
  rawSchema: JsonSchemaObj,
  rootSchema: JsonSchemaObj,
  ctx: RecordContext,
  propName = '',
  depth = 0
): unknown {
  if (depth > 8) return null;

  let schema = rawSchema;
  if (typeof schema.$ref === 'string') {
    const resolved = resolveJsonRef(rootSchema, schema.$ref);
    if (resolved) {
      schema = { ...resolved, ...schema, $ref: undefined };
    }
  }

  if (Object.prototype.hasOwnProperty.call(schema, 'const')) {
    return schema.const;
  }

  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return pick(ctx.rng, schema.enum);
  }

  if (Array.isArray(schema.allOf) && schema.allOf.length > 0) {
    const merged: JsonSchemaObj = {};
    const mergedProps: Record<string, unknown> = {};
    const mergedReq = new Set<string>();
    for (const part of schema.allOf) {
      if (part && typeof part === 'object' && !Array.isArray(part)) {
        const partObj =
          typeof (part as JsonSchemaObj).$ref === 'string'
            ? resolveJsonRef(rootSchema, (part as JsonSchemaObj).$ref as string) ?? (part as JsonSchemaObj)
            : (part as JsonSchemaObj);
        Object.assign(merged, partObj);
        if (partObj.properties && typeof partObj.properties === 'object') {
          Object.assign(mergedProps, partObj.properties);
        }
        if (Array.isArray(partObj.required)) {
          for (const reqKey of partObj.required) {
            if (typeof reqKey === 'string') mergedReq.add(reqKey);
          }
        }
      }
    }
    if (Object.keys(mergedProps).length > 0) {
      merged.type = 'object';
      merged.properties = mergedProps;
      merged.required = Array.from(mergedReq);
    }
    return generateFromSchema(merged, rootSchema, ctx, propName, depth + 1);
  }

  const branchList = Array.isArray(schema.oneOf)
    ? schema.oneOf
    : Array.isArray(schema.anyOf)
      ? schema.anyOf
      : null;
  if (branchList && branchList.length > 0) {
    const validBranches = branchList.filter(
      (b): b is JsonSchemaObj => Boolean(b) && typeof b === 'object' && !Array.isArray(b)
    );
    if (validBranches.length > 0) {
      const chosen = pick(ctx.rng, validBranches);
      return generateFromSchema(chosen, rootSchema, ctx, propName, depth + 1);
    }
  }

  let resolvedType: string | undefined;
  if (typeof schema.type === 'string') {
    resolvedType = schema.type;
  } else if (Array.isArray(schema.type) && schema.type.length > 0) {
    const types = schema.type.filter((t): t is string => typeof t === 'string');
    const nonNull = types.filter((t) => t !== 'null');
    if (nonNull.length > 0 && types.includes('null')) {
      resolvedType = ctx.rng() < 0.2 ? 'null' : pick(ctx.rng, nonNull);
    } else if (types.length > 0) {
      resolvedType = pick(ctx.rng, types);
    }
  } else if (schema.properties && typeof schema.properties === 'object') {
    resolvedType = 'object';
  } else if (schema.items || schema.prefixItems) {
    resolvedType = 'array';
  } else {
    resolvedType = 'string';
  }

  switch (resolvedType) {
    case 'null':
      return null;

    case 'boolean':
      return ctx.rng() >= 0.5;

    case 'integer': {
      let min = typeof schema.minimum === 'number' ? Math.ceil(schema.minimum) : 1;
      let max = typeof schema.maximum === 'number' ? Math.floor(schema.maximum) : 1000;
      if (typeof schema.exclusiveMinimum === 'number') {
        min = Math.floor(schema.exclusiveMinimum) + 1;
      }
      if (typeof schema.exclusiveMaximum === 'number') {
        max = Math.ceil(schema.exclusiveMaximum) - 1;
      }
      if (max < min) max = min;
      let val = randomInt(ctx.rng, min, max);
      if (typeof schema.multipleOf === 'number' && schema.multipleOf > 0) {
        const step = Math.max(1, Math.round(schema.multipleOf));
        const snapped = Math.round(val / step) * step;
        val = Math.min(max, Math.max(min, snapped));
      }
      return val;
    }

    case 'number': {
      let min = typeof schema.minimum === 'number' ? schema.minimum : 0;
      let max = typeof schema.maximum === 'number' ? schema.maximum : 1000;
      if (typeof schema.exclusiveMinimum === 'number') {
        min = schema.exclusiveMinimum + 0.01;
      }
      if (typeof schema.exclusiveMaximum === 'number') {
        max = schema.exclusiveMaximum - 0.01;
      }
      if (max < min) max = min;
      let val = min + ctx.rng() * (max - min);
      if (typeof schema.multipleOf === 'number' && schema.multipleOf > 0) {
        val = Math.round(val / schema.multipleOf) * schema.multipleOf;
        val = Math.min(max, Math.max(min, val));
      }
      return Number(val.toFixed(2));
    }

    case 'string':
      return generateStringForProperty(schema, propName, ctx);

    case 'array': {
      if (Array.isArray(schema.prefixItems) && schema.prefixItems.length > 0) {
        return schema.prefixItems.map((itemSchema, idx) =>
          itemSchema && typeof itemSchema === 'object' && !Array.isArray(itemSchema)
            ? generateFromSchema(itemSchema as JsonSchemaObj, rootSchema, ctx, `${propName}_${idx}`, depth + 1)
            : null
        );
      }
      const minItems = typeof schema.minItems === 'number' ? Math.max(0, Math.floor(schema.minItems)) : 1;
      const maxItems =
        typeof schema.maxItems === 'number'
          ? Math.max(minItems, Math.min(20, Math.floor(schema.maxItems)))
          : Math.max(minItems, 3);
      const targetLen = randomInt(ctx.rng, minItems, maxItems);
      const itemSchema =
        schema.items && typeof schema.items === 'object' && !Array.isArray(schema.items)
          ? (schema.items as JsonSchemaObj)
          : ({ type: 'string' } as JsonSchemaObj);
      const unique = schema.uniqueItems === true;
      const items: unknown[] = [];
      const seen = new Set<string>();
      const maxAttempts = targetLen * 6 + 4;
      for (let attempt = 0; attempt < maxAttempts && items.length < targetLen; attempt += 1) {
        const value = generateFromSchema(itemSchema, rootSchema, ctx, propName, depth + 1);
        if (unique) {
          const sig = JSON.stringify(value);
          if (seen.has(sig)) continue;
          seen.add(sig);
        }
        items.push(value);
      }
      return items;
    }

    case 'object': {
      const result: Record<string, unknown> = {};
      const props =
        schema.properties && typeof schema.properties === 'object' && !Array.isArray(schema.properties)
          ? (schema.properties as Record<string, unknown>)
          : {};
      const requiredSet = new Set<string>(
        Array.isArray(schema.required)
          ? schema.required.filter((k): k is string => typeof k === 'string')
          : []
      );
      for (const [key, propSchema] of Object.entries(props)) {
        const isReq = requiredSet.has(key);
        if (!isReq && ctx.rng() > 0.8) {
          continue;
        }
        if (propSchema && typeof propSchema === 'object' && !Array.isArray(propSchema)) {
          result[key] = generateFromSchema(
            propSchema as JsonSchemaObj,
            rootSchema,
            ctx,
            key,
            depth + 1
          );
        }
      }
      return result;
    }

    default:
      return null;
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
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

export function JsonMockGenerator() {
  const [mode, setMode] = useState<GeneratorMode>('template');
  const [templateInput, setTemplateInput] = useState<string>(PRESETS.users.content);
  const [schemaInput, setSchemaInput] = useState<string>(PRESETS.schemaUser.content);
  const [count, setCount] = useState<number>(10);
  const [outputFormat, setOutputFormat] = useState<OutputFormat>('pretty');
  const [seed, setSeed] = useState<string>('42');
  const [useDeterministicSeed, setUseDeterministicSeed] = useState<boolean>(true);
  const [regenNonce, setRegenNonce] = useState<number>(0);
  const [copied, setCopied] = useState<boolean>(false);
  const [notice, setNotice] = useState<string | null>(null);

  const activeInput = mode === 'template' ? templateInput : schemaInput;
  const setActiveInput = mode === 'template' ? setTemplateInput : setSchemaInput;

  const generation = useMemo(() => {
    const trimmed = activeInput.trim();
    if (!trimmed) {
      return {
        status: 'empty' as const,
        output: '',
        recordCount: 0,
        bytes: 0,
        error: null as string | null,
      };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      return {
        status: 'invalid' as const,
        output: '',
        recordCount: 0,
        bytes: 0,
        error: err instanceof Error ? err.message : 'Invalid JSON syntax',
      };
    }

    if (mode === 'schema' && (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))) {
      return {
        status: 'invalid' as const,
        output: '',
        recordCount: 0,
        bytes: 0,
        error: 'JSON Schema root must be a JSON object (e.g. { "type": "object", "properties": { ... } }).',
      };
    }

    const safeCount = Math.min(500, Math.max(1, Math.floor(count || 1)));
    const effectiveSeedNumber = useDeterministicSeed
      ? hashSeed(seed || '42')
      : hashSeed(`${seed || 'random'}-${regenNonce}-${safeCount}`);
    const rng = createMulberry32(effectiveSeedNumber);

    const records: unknown[] = [];
    if (mode === 'template') {
      for (let i = 0; i < safeCount; i += 1) {
        const ctx = createRecordContext(rng, i);
        records.push(renderTemplateValue(parsed, ctx));
      }
    } else {
      const rootSchema = parsed as JsonSchemaObj;
      const itemTarget =
        rootSchema.type === 'array' &&
        rootSchema.items &&
        typeof rootSchema.items === 'object' &&
        !Array.isArray(rootSchema.items)
          ? (rootSchema.items as JsonSchemaObj)
          : rootSchema;

      for (let i = 0; i < safeCount; i += 1) {
        const ctx = createRecordContext(rng, i);
        records.push(generateFromSchema(itemTarget, rootSchema, ctx, '', 0));
      }
    }

    let output = '';
    if (outputFormat === 'pretty') {
      output = JSON.stringify(records, null, 2);
    } else if (outputFormat === 'minified') {
      output = JSON.stringify(records);
    } else {
      output = records.map((rec) => JSON.stringify(rec)).join('\n');
    }

    return {
      status: 'valid' as const,
      output,
      recordCount: records.length,
      bytes: new TextEncoder().encode(output).length,
      error: null as string | null,
    };
  }, [activeInput, mode, count, outputFormat, seed, useDeterministicSeed, regenNonce]);

  const handleLoadPreset = (key: keyof typeof PRESETS) => {
    const preset = PRESETS[key];
    setMode(preset.mode);
    setCount(preset.count);
    if (preset.mode === 'template') {
      setTemplateInput(preset.content);
    } else {
      setSchemaInput(preset.content);
    }
    setNotice(`Loaded "${preset.label}" preset.`);
  };

  const handleRegenerate = () => {
    if (useDeterministicSeed) {
      const nextSeed = String(Math.floor(Math.random() * 999999) + 1);
      setSeed(nextSeed);
      setNotice(`Generated new deterministic seed: ${nextSeed}`);
    } else {
      setRegenNonce((n) => n + 1);
      setNotice('Regenerated fresh random mock dataset.');
    }
  };

  const handleInsertToken = (chip: TokenChip) => {
    try {
      const parsed: unknown = JSON.parse(templateInput);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const obj = { ...(parsed as Record<string, unknown>) };
        let keyName = chip.keyHint;
        let suffix = 2;
        while (Object.prototype.hasOwnProperty.call(obj, keyName)) {
          keyName = `${chip.keyHint}${suffix}`;
          suffix += 1;
        }
        obj[keyName] = chip.token;
        setTemplateInput(JSON.stringify(obj, null, 2));
        setNotice(`Inserted "${keyName}": "${chip.token}" into template.`);
        return;
      }
    } catch {
      // Fallback to clipboard copy if template is currently being edited and invalid JSON
    }
    copyTextFallback(chip.token).then((ok) => {
      if (ok) setNotice(`Copied ${chip.token} to clipboard.`);
    });
  };

  const handleCopy = useCallback(async () => {
    if (!generation.output) return;
    const ok = await copyTextFallback(generation.output);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  }, [generation.output]);

  const handleDownload = useCallback(() => {
    if (!generation.output) return;
    const isJsonl = outputFormat === 'jsonl';
    const ext = isJsonl ? 'jsonl' : 'json';
    const mime = isJsonl ? 'application/x-ndjson;charset=utf-8' : 'application/json;charset=utf-8';
    const blob = new Blob([generation.output], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mock-data-${generation.recordCount}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  }, [generation.output, generation.recordCount, outputFormat]);

  return (
    <div className="space-y-3">
      {/* Mode switcher & Presets */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex rounded-lg p-0.5 border"
          style={{
            background: 'var(--bg-tertiary)',
            borderColor: 'var(--border-primary)',
          }}
          role="tablist"
          aria-label="Mock generation mode"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'template'}
            onClick={() => {
              setMode('template');
              setNotice(null);
            }}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer"
            style={{
              background: mode === 'template' ? 'var(--accent-primary)' : 'transparent',
              color: mode === 'template' ? '#ffffff' : 'var(--text-secondary)',
            }}
          >
            Template Mode
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'schema'}
            onClick={() => {
              setMode('schema');
              setNotice(null);
            }}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer"
            style={{
              background: mode === 'schema' ? 'var(--accent-primary)' : 'transparent',
              color: mode === 'schema' ? '#ffffff' : 'var(--text-secondary)',
            }}
          >
            From JSON Schema
          </button>
        </div>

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
      </div>

      {/* Controls bar */}
      <div
        className="flex flex-wrap items-center gap-3 p-3 rounded-lg border"
        style={{
          background: 'var(--bg-secondary)',
          borderColor: 'var(--border-primary)',
        }}
      >
        <label
          className="flex items-center gap-2 text-xs font-medium"
          style={{ color: 'var(--text-secondary)' }}
        >
          <span>Records (1–500):</span>
          <input
            type="number"
            min={1}
            max={500}
            value={count}
            onChange={(e) => {
              const parsed = Number(e.target.value);
              if (Number.isFinite(parsed)) {
                setCount(Math.min(500, Math.max(1, Math.floor(parsed))));
              }
            }}
            className="px-2 py-1 rounded text-xs font-mono w-20 focus:outline-none focus:ring-2 focus:ring-accent-blue/50"
            style={{
              background: 'var(--bg-tertiary)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border-primary)',
            }}
          />
        </label>

        <label
          className="flex items-center gap-2 text-xs font-medium"
          style={{ color: 'var(--text-secondary)' }}
        >
          <span>Format:</span>
          <select
            value={outputFormat}
            onChange={(e) => setOutputFormat(e.target.value as OutputFormat)}
            className="px-2.5 py-1 rounded text-xs cursor-pointer focus:outline-none"
            style={{
              background: 'var(--bg-tertiary)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border-primary)',
            }}
          >
            <option value="pretty">JSON Array (Pretty)</option>
            <option value="minified">JSON Array (Minified)</option>
            <option value="jsonl">JSONL (NDJSON)</option>
          </select>
        </label>

        <label
          className="flex items-center gap-1.5 text-xs cursor-pointer select-none"
          style={{ color: 'var(--text-secondary)' }}
        >
          <input
            type="checkbox"
            checked={useDeterministicSeed}
            onChange={(e) => setUseDeterministicSeed(e.target.checked)}
            className="rounded cursor-pointer"
          />
          <span>Seeded PRNG</span>
        </label>

        {useDeterministicSeed && (
          <label
            className="flex items-center gap-1.5 text-xs font-medium"
            style={{ color: 'var(--text-secondary)' }}
          >
            <span>Seed:</span>
            <input
              type="text"
              value={seed}
              onChange={(e) => setSeed(e.target.value)}
              placeholder="42"
              className="px-2 py-1 rounded text-xs font-mono w-28 focus:outline-none focus:ring-2 focus:ring-accent-blue/50"
              style={{
                background: 'var(--bg-tertiary)',
                color: 'var(--text-primary)',
                border: '1px solid var(--border-primary)',
              }}
            />
          </label>
        )}

        <div className="flex items-center gap-2 ml-auto">
          <button
            type="button"
            onClick={handleRegenerate}
            className="btn btn-primary !py-1.5 !px-3 !text-xs"
          >
            Regenerate
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveInput('');
              setNotice(null);
            }}
            className="btn btn-secondary !py-1.5 !px-3 !text-xs"
          >
            Clear
          </button>
        </div>
      </div>

      {/* Clickable token chips in Template Mode */}
      {mode === 'template' && (
        <div
          className="p-2.5 rounded-lg border space-y-1.5"
          style={{
            background: 'var(--bg-secondary)',
            borderColor: 'var(--border-primary)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
              Click a token to insert a field into your JSON template:
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {TOKEN_CHIPS.map((chip) => (
              <button
                key={chip.token}
                type="button"
                onClick={() => handleInsertToken(chip)}
                title={`Insert ${chip.desc}: ${chip.token}`}
                className="px-2 py-0.5 text-[11px] font-mono rounded border transition-colors cursor-pointer hover:bg-[var(--bg-tertiary)]"
                style={{
                  background: 'var(--bg-primary)',
                  color: 'var(--accent-blue)',
                  borderColor: 'var(--border-primary)',
                }}
              >
                {chip.token}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Dual Editors */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="min-w-0">
          <div className="editor-panel-header">
            <div className="flex items-center gap-2">
              <label
                className="text-sm font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                {mode === 'template' ? 'JSON Template' : 'JSON Schema (Draft 7 / 2020-12)'}
              </label>
              {generation.status === 'valid' && (
                <span
                  className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                  style={{
                    background: 'var(--status-valid-bg)',
                    color: 'var(--accent-green)',
                  }}
                >
                  Valid
                </span>
              )}
              {generation.status === 'invalid' && (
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
          </div>

          <div
            className={`editor-container ${
              generation.status === 'valid' ? 'valid' : ''
            } ${generation.status === 'invalid' ? 'invalid' : ''}`}
          >
            <LazyJsonEditor
              value={activeInput}
              onChange={(val) => {
                setActiveInput(val);
                setNotice(null);
              }}
              height="440px"
              language="json"
              onDrop={setActiveInput}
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
                Generated Mock Data
              </label>
              {generation.status === 'valid' && (
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  {generation.recordCount.toLocaleString()}{' '}
                  {generation.recordCount === 1 ? 'record' : 'records'} •{' '}
                  {formatBytes(generation.bytes)}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleCopy}
                disabled={!generation.output}
                className="btn-inline"
              >
                {copied ? 'Copied!' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                disabled={!generation.output}
                className="btn-inline"
              >
                Download {outputFormat === 'jsonl' ? '.jsonl' : '.json'}
              </button>
            </div>
          </div>

          <div className="editor-container">
            <LazyJsonEditor
              value={
                generation.output ||
                (generation.status === 'invalid'
                  ? '// Fix JSON syntax errors on the left to generate mock data'
                  : '// Paste a JSON template or JSON Schema to generate mock records')
              }
              readOnly
              height="440px"
              language={outputFormat === 'jsonl' ? 'plaintext' : 'json'}
            />
          </div>
        </div>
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

      {/* Error banner */}
      {generation.error && (
        <div
          className="px-3.5 py-2.5 rounded-lg text-sm animate-fade-in"
          style={{
            background: 'rgba(239, 68, 68, 0.1)',
            color: 'var(--accent-red)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
          }}
        >
          <strong>Parse Error:</strong> {generation.error}
        </div>
      )}
    </div>
  );
}
