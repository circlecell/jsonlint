import { useState, useMemo, useCallback } from 'react';
import { LazyJsonEditor } from '@/components/react/LazyJsonEditor';

type ToolMode = 'generate' | 'apply';
type PatchOpName = 'add' | 'remove' | 'replace' | 'move' | 'copy' | 'test';

interface JsonPatchOp {
  op: PatchOpName;
  path: string;
  from?: string;
  value?: unknown;
}

interface TraceStep {
  index: number;
  op: string;
  path: string;
  from?: string;
  status: 'pass' | 'fail' | 'skipped';
  detail: string;
}

interface ApplyResult {
  ok: boolean;
  result: unknown;
  steps: TraceStep[];
  error: string | null;
}

const VALID_OPS = new Set<string>(['add', 'remove', 'replace', 'move', 'copy', 'test']);
const ARRAY_INDEX_RE = /^(?:0|[1-9][0-9]*)$/;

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
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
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

function escapePointerToken(token: string): string {
  return token.replace(/~/g, '~0').replace(/\//g, '~1');
}

function joinPointer(base: string, token: string | number): string {
  return `${base}/${escapePointerToken(String(token))}`;
}

function parsePointer(pointer: string): { ok: true; tokens: string[] } | { ok: false; error: string } {
  if (pointer === '') {
    return { ok: true, tokens: [] };
  }
  if (!pointer.startsWith('/')) {
    return {
      ok: false,
      error: `Invalid RFC 6901 JSON Pointer "${pointer}": non-empty pointers must start with "/".`,
    };
  }
  const rawSegments = pointer.slice(1).split('/');
  const tokens: string[] = [];
  for (const seg of rawSegments) {
    if (/~(?![01])/.test(seg)) {
      return {
        ok: false,
        error: `Invalid escape sequence in JSON Pointer "${pointer}": "~" must be escaped as "~0" or "~1".`,
      };
    }
    tokens.push(seg.replace(/~1/g, '/').replace(/~0/g, '~'));
  }
  return { ok: true, tokens };
}

function isProperPrefix(fromTokens: string[], pathTokens: string[]): boolean {
  if (fromTokens.length >= pathTokens.length) return false;
  for (let i = 0; i < fromTokens.length; i += 1) {
    if (fromTokens[i] !== pathTokens[i]) return false;
  }
  return true;
}

function resolveParent(
  doc: unknown,
  tokens: string[],
  fullPointer: string
): { ok: true; parent: Record<string, unknown> | unknown[]; lastToken: string } | { ok: false; error: string } {
  let current: unknown = doc;
  for (let i = 0; i < tokens.length - 1; i += 1) {
    const token = tokens[i];
    if (Array.isArray(current)) {
      if (!ARRAY_INDEX_RE.test(token)) {
        return {
          ok: false,
          error: `Path "${fullPointer}": "${token}" is not a valid array index.`,
        };
      }
      const idx = Number(token);
      if (idx >= current.length) {
        return {
          ok: false,
          error: `Path "${fullPointer}": array index ${idx} is out of bounds (length ${current.length}).`,
        };
      }
      current = current[idx];
    } else if (isPlainObject(current)) {
      if (!Object.prototype.hasOwnProperty.call(current, token)) {
        return {
          ok: false,
          error: `Path "${fullPointer}": parent key "${token}" does not exist.`,
        };
      }
      current = current[token];
    } else {
      return {
        ok: false,
        error: `Path "${fullPointer}": cannot traverse through primitive value before "${token}".`,
      };
    }
  }

  if (!Array.isArray(current) && !isPlainObject(current)) {
    return {
      ok: false,
      error: `Path "${fullPointer}": parent container is not an object or array.`,
    };
  }

  return {
    ok: true,
    parent: current,
    lastToken: tokens[tokens.length - 1],
  };
}

function getValueAtPointer(
  doc: unknown,
  tokens: string[],
  fullPointer: string
): { ok: true; value: unknown } | { ok: false; error: string } {
  if (tokens.length === 0) {
    return { ok: true, value: doc };
  }
  const parentRes = resolveParent(doc, tokens, fullPointer);
  if (!parentRes.ok) return parentRes;
  const { parent, lastToken } = parentRes;
  if (Array.isArray(parent)) {
    if (!ARRAY_INDEX_RE.test(lastToken)) {
      return {
        ok: false,
        error: `Path "${fullPointer}": "${lastToken}" is not a valid array index.`,
      };
    }
    const idx = Number(lastToken);
    if (idx >= parent.length) {
      return {
        ok: false,
        error: `Path "${fullPointer}": array index ${idx} is out of bounds (length ${parent.length}).`,
      };
    }
    return { ok: true, value: parent[idx] };
  }
  if (!Object.prototype.hasOwnProperty.call(parent, lastToken)) {
    return {
      ok: false,
      error: `Path "${fullPointer}": property "${lastToken}" does not exist.`,
    };
  }
  return { ok: true, value: parent[lastToken] };
}

function addAtPointer(
  doc: unknown,
  tokens: string[],
  value: unknown,
  fullPointer: string
): { ok: true; doc: unknown } | { ok: false; error: string } {
  const cloned = cloneJson(value);
  if (tokens.length === 0) {
    return { ok: true, doc: cloned };
  }
  const parentRes = resolveParent(doc, tokens, fullPointer);
  if (!parentRes.ok) return parentRes;
  const { parent, lastToken } = parentRes;
  if (Array.isArray(parent)) {
    if (lastToken === '-') {
      parent.push(cloned);
      return { ok: true, doc };
    }
    if (!ARRAY_INDEX_RE.test(lastToken)) {
      return {
        ok: false,
        error: `Path "${fullPointer}": "${lastToken}" is not a valid array index or "-".`,
      };
    }
    const idx = Number(lastToken);
    if (idx > parent.length) {
      return {
        ok: false,
        error: `Path "${fullPointer}": cannot insert at index ${idx} (array length is ${parent.length}).`,
      };
    }
    parent.splice(idx, 0, cloned);
    return { ok: true, doc };
  }
  parent[lastToken] = cloned;
  return { ok: true, doc };
}

function removeAtPointer(
  doc: unknown,
  tokens: string[],
  fullPointer: string
): { ok: true; doc: unknown; removed: unknown } | { ok: false; error: string } {
  if (tokens.length === 0) {
    return {
      ok: false,
      error: 'Cannot remove the root document (path "").',
    };
  }
  const parentRes = resolveParent(doc, tokens, fullPointer);
  if (!parentRes.ok) return parentRes;
  const { parent, lastToken } = parentRes;
  if (Array.isArray(parent)) {
    if (!ARRAY_INDEX_RE.test(lastToken)) {
      return {
        ok: false,
        error: `Path "${fullPointer}": "${lastToken}" is not a valid array index.`,
      };
    }
    const idx = Number(lastToken);
    if (idx >= parent.length) {
      return {
        ok: false,
        error: `Path "${fullPointer}": array index ${idx} is out of bounds (length ${parent.length}).`,
      };
    }
    const [removed] = parent.splice(idx, 1);
    return { ok: true, doc, removed };
  }
  if (!Object.prototype.hasOwnProperty.call(parent, lastToken)) {
    return {
      ok: false,
      error: `Path "${fullPointer}": property "${lastToken}" does not exist.`,
    };
  }
  const removed = parent[lastToken];
  delete parent[lastToken];
  return { ok: true, doc, removed };
}

function previewValue(val: unknown): string {
  const s = JSON.stringify(val);
  if (s === undefined) return 'undefined';
  return s.length > 64 ? `${s.slice(0, 61)}...` : s;
}

function applyJsonPatch(source: unknown, patchInput: unknown): ApplyResult {
  if (!Array.isArray(patchInput)) {
    return {
      ok: false,
      result: null,
      steps: [],
      error: 'RFC 6902 JSON Patch document must be a JSON array of operation objects.',
    };
  }

  let workingDoc: unknown = cloneJson(source);
  const steps: TraceStep[] = [];

  for (let i = 0; i < patchInput.length; i += 1) {
    const rawOp = patchInput[i];
    const failAtStep = (opLabel: string, pathLabel: string, fromLabel: string | undefined, reason: string): ApplyResult => {
      steps.push({
        index: i,
        op: opLabel,
        path: pathLabel,
        from: fromLabel,
        status: 'fail',
        detail: reason,
      });
      for (let j = i + 1; j < patchInput.length; j += 1) {
        const rest = patchInput[j];
        const restObj = isPlainObject(rest) ? rest : {};
        steps.push({
          index: j,
          op: typeof restObj.op === 'string' ? restObj.op : 'unknown',
          path: typeof restObj.path === 'string' ? restObj.path : '',
          from: typeof restObj.from === 'string' ? restObj.from : undefined,
          status: 'skipped',
          detail: `Skipped after operation #${i + 1} failed (RFC 6902 atomic rollback).`,
        });
      }
      return {
        ok: false,
        result: null,
        steps,
        error: `Operation #${i + 1} (${opLabel}) failed: ${reason}`,
      };
    };

    if (!isPlainObject(rawOp)) {
      return failAtStep('invalid', '', undefined, 'Operation entry must be a JSON object.');
    }

    const op = typeof rawOp.op === 'string' ? rawOp.op : '';
    const path = typeof rawOp.path === 'string' ? rawOp.path : '';
    const from = typeof rawOp.from === 'string' ? rawOp.from : undefined;

    if (!VALID_OPS.has(op)) {
      return failAtStep(
        op || 'missing',
        path,
        from,
        `Unsupported "op": ${JSON.stringify(rawOp.op)}. Expected one of add, remove, replace, move, copy, test.`
      );
    }

    if (typeof rawOp.path !== 'string') {
      return failAtStep(op, '', from, 'Missing required string member "path".');
    }

    const parsedPath = parsePointer(path);
    if (!parsedPath.ok) {
      return failAtStep(op, path, from, parsedPath.error);
    }
    const pathTokens = parsedPath.tokens;

    if (op === 'add') {
      if (!Object.prototype.hasOwnProperty.call(rawOp, 'value')) {
        return failAtStep(op, path, from, 'Operation "add" requires a "value" member.');
      }
      const res = addAtPointer(workingDoc, pathTokens, rawOp.value, path);
      if (!res.ok) return failAtStep(op, path, from, res.error);
      workingDoc = res.doc;
      steps.push({
        index: i,
        op,
        path,
        status: 'pass',
        detail: `Added ${previewValue(rawOp.value)} at "${path || '/'}".`,
      });
    } else if (op === 'remove') {
      const res = removeAtPointer(workingDoc, pathTokens, path);
      if (!res.ok) return failAtStep(op, path, from, res.error);
      workingDoc = res.doc;
      steps.push({
        index: i,
        op,
        path,
        status: 'pass',
        detail: `Removed ${previewValue(res.removed)} from "${path}".`,
      });
    } else if (op === 'replace') {
      if (!Object.prototype.hasOwnProperty.call(rawOp, 'value')) {
        return failAtStep(op, path, from, 'Operation "replace" requires a "value" member.');
      }
      if (pathTokens.length === 0) {
        const prev = workingDoc;
        workingDoc = cloneJson(rawOp.value);
        steps.push({
          index: i,
          op,
          path,
          status: 'pass',
          detail: `Replaced root document (${previewValue(prev)} → ${previewValue(rawOp.value)}).`,
        });
      } else {
        const existing = getValueAtPointer(workingDoc, pathTokens, path);
        if (!existing.ok) return failAtStep(op, path, from, existing.error);
        const parentRes = resolveParent(workingDoc, pathTokens, path);
        if (!parentRes.ok) return failAtStep(op, path, from, parentRes.error);
        const { parent, lastToken } = parentRes;
        if (Array.isArray(parent)) {
          parent[Number(lastToken)] = cloneJson(rawOp.value);
        } else {
          parent[lastToken] = cloneJson(rawOp.value);
        }
        steps.push({
          index: i,
          op,
          path,
          status: 'pass',
          detail: `Replaced "${path}": ${previewValue(existing.value)} → ${previewValue(rawOp.value)}.`,
        });
      }
    } else if (op === 'move') {
      if (typeof rawOp.from !== 'string') {
        return failAtStep(op, path, from, 'Operation "move" requires a string "from" pointer.');
      }
      const parsedFrom = parsePointer(rawOp.from);
      if (!parsedFrom.ok) return failAtStep(op, path, rawOp.from, parsedFrom.error);
      if (isProperPrefix(parsedFrom.tokens, pathTokens)) {
        return failAtStep(
          op,
          path,
          rawOp.from,
          `RFC 6902 §4.4 forbids moving "${rawOp.from}" into its own descendant "${path}".`
        );
      }
      if (rawOp.from === path) {
        const check = getValueAtPointer(workingDoc, parsedFrom.tokens, rawOp.from);
        if (!check.ok) return failAtStep(op, path, rawOp.from, check.error);
        steps.push({
          index: i,
          op,
          path,
          from: rawOp.from,
          status: 'pass',
          detail: `Verified "${rawOp.from}" (no-op self-move).`,
        });
      } else {
        const removed = removeAtPointer(workingDoc, parsedFrom.tokens, rawOp.from);
        if (!removed.ok) return failAtStep(op, path, rawOp.from, removed.error);
        const added = addAtPointer(removed.doc, pathTokens, removed.removed, path);
        if (!added.ok) return failAtStep(op, path, rawOp.from, added.error);
        workingDoc = added.doc;
        steps.push({
          index: i,
          op,
          path,
          from: rawOp.from,
          status: 'pass',
          detail: `Moved ${previewValue(removed.removed)} from "${rawOp.from}" to "${path || '/'}".`,
        });
      }
    } else if (op === 'copy') {
      if (typeof rawOp.from !== 'string') {
        return failAtStep(op, path, from, 'Operation "copy" requires a string "from" pointer.');
      }
      const parsedFrom = parsePointer(rawOp.from);
      if (!parsedFrom.ok) return failAtStep(op, path, rawOp.from, parsedFrom.error);
      const sourceVal = getValueAtPointer(workingDoc, parsedFrom.tokens, rawOp.from);
      if (!sourceVal.ok) return failAtStep(op, path, rawOp.from, sourceVal.error);
      const added = addAtPointer(workingDoc, pathTokens, sourceVal.value, path);
      if (!added.ok) return failAtStep(op, path, rawOp.from, added.error);
      workingDoc = added.doc;
      steps.push({
        index: i,
        op,
        path,
        from: rawOp.from,
        status: 'pass',
        detail: `Copied ${previewValue(sourceVal.value)} from "${rawOp.from}" to "${path || '/'}".`,
      });
    } else if (op === 'test') {
      if (!Object.prototype.hasOwnProperty.call(rawOp, 'value')) {
        return failAtStep(op, path, from, 'Operation "test" requires a "value" member.');
      }
      const actual = getValueAtPointer(workingDoc, pathTokens, path);
      if (!actual.ok) return failAtStep(op, path, from, actual.error);
      if (!deepEqual(actual.value, rawOp.value)) {
        return failAtStep(
          op,
          path,
          from,
          `Test assertion failed at "${path || '/'}": expected ${previewValue(rawOp.value)}, got ${previewValue(actual.value)}.`
        );
      }
      steps.push({
        index: i,
        op,
        path,
        status: 'pass',
        detail: `Assertion passed: "${path || '/'}" equals ${previewValue(rawOp.value)}.`,
      });
    }
  }

  return {
    ok: true,
    result: workingDoc,
    steps,
    error: null,
  };
}

function computeArrayLcs(src: unknown[], tgt: unknown[]): Array<[number, number]> {
  const m = src.length;
  const n = tgt.length;
  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));

  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (deepEqual(src[i], tgt[j])) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const pairs: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (deepEqual(src[i], tgt[j])) {
      pairs.push([i, j]);
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return pairs;
}

function diffToJsonPatch(source: unknown, target: unknown, path = '', ops: JsonPatchOp[] = []): JsonPatchOp[] {
  if (deepEqual(source, target)) {
    return ops;
  }

  if (isPlainObject(source) && isPlainObject(target)) {
    const srcKeys = Object.keys(source);
    const tgtKeys = Object.keys(target);

    for (const key of srcKeys) {
      if (!Object.prototype.hasOwnProperty.call(target, key)) {
        ops.push({ op: 'remove', path: joinPointer(path, key) });
      }
    }

    for (const key of srcKeys) {
      if (Object.prototype.hasOwnProperty.call(target, key)) {
        if (!deepEqual(source[key], target[key])) {
          diffToJsonPatch(source[key], target[key], joinPointer(path, key), ops);
        }
      }
    }

    for (const key of tgtKeys) {
      if (!Object.prototype.hasOwnProperty.call(source, key)) {
        ops.push({ op: 'add', path: joinPointer(path, key), value: cloneJson(target[key]) });
      }
    }

    return ops;
  }

  if (Array.isArray(source) && Array.isArray(target)) {
    const srcLen = source.length;
    const tgtLen = target.length;

    if (srcLen * tgtLen <= 2500) {
      const anchors = computeArrayLcs(source, target);
      anchors.push([srcLen, tgtLen]);

      let prevS = 0;
      let prevT = 0;
      let curIdx = 0;
      let curLen = srcLen;

      for (const [ms, mt] of anchors) {
        const m = ms - prevS;
        const n = mt - prevT;
        const common = Math.min(m, n);

        for (let k = 0; k < common; k += 1) {
          diffToJsonPatch(
            source[prevS + k],
            target[prevT + k],
            joinPointer(path, curIdx + k),
            ops
          );
        }

        if (m > n) {
          for (let r = m - 1; r >= n; r -= 1) {
            ops.push({ op: 'remove', path: joinPointer(path, curIdx + r) });
            curLen -= 1;
          }
        } else if (n > m) {
          for (let r = m; r < n; r += 1) {
            const insertIdx = curIdx + r;
            const targetPointer =
              insertIdx === curLen ? `${path}/-` : joinPointer(path, insertIdx);
            ops.push({
              op: 'add',
              path: targetPointer,
              value: cloneJson(target[prevT + r]),
            });
            curLen += 1;
          }
        }

        curIdx += n;
        if (ms < srcLen) {
          curIdx += 1;
          prevS = ms + 1;
          prevT = mt + 1;
        }
      }

      return ops;
    }

    // Fast linear fallback for very large arrays
    const common = Math.min(srcLen, tgtLen);
    for (let i = 0; i < common; i += 1) {
      if (!deepEqual(source[i], target[i])) {
        diffToJsonPatch(source[i], target[i], joinPointer(path, i), ops);
      }
    }
    if (srcLen > tgtLen) {
      for (let i = srcLen - 1; i >= tgtLen; i -= 1) {
        ops.push({ op: 'remove', path: joinPointer(path, i) });
      }
    } else if (tgtLen > srcLen) {
      for (let i = srcLen; i < tgtLen; i += 1) {
        ops.push({ op: 'add', path: `${path}/-`, value: cloneJson(target[i]) });
      }
    }
    return ops;
  }

  ops.push({ op: 'replace', path, value: cloneJson(target) });
  return ops;
}

interface PatchPreset {
  label: string;
  preferredMode: ToolMode;
  source: string;
  target: string;
  patch: string;
}

const PRESETS: Record<string, PatchPreset> = {
  profile: {
    label: 'Profile Update',
    preferredMode: 'generate',
    source: JSON.stringify(
      {
        id: 1042,
        name: 'Elena Vance',
        role: 'editor',
        version: 2,
        preferences: {
          'theme/mode': 'light',
          'tilde~key': false,
          notifications: true,
        },
        tags: ['typescript', 'json'],
        legacyFlag: true,
      },
      null,
      2
    ),
    target: JSON.stringify(
      {
        id: 1042,
        name: 'Elena Vance',
        role: 'admin',
        version: 3,
        preferences: {
          'theme/mode': 'dark',
          'tilde~key': true,
          notifications: true,
          locale: 'en-US',
        },
        tags: ['typescript', 'json', 'zod'],
      },
      null,
      2
    ),
    patch: JSON.stringify(
      [
        { op: 'test', path: '/version', value: 2 },
        { op: 'replace', path: '/role', value: 'admin' },
        { op: 'replace', path: '/version', value: 3 },
        { op: 'replace', path: '/preferences/theme~1mode', value: 'dark' },
        { op: 'replace', path: '/preferences/tilde~0key', value: true },
        { op: 'add', path: '/preferences/locale', value: 'en-US' },
        { op: 'add', path: '/tags/-', value: 'zod' },
        { op: 'remove', path: '/legacyFlag' },
      ],
      null,
      2
    ),
  },
  arrayOps: {
    label: 'Array Operations',
    preferredMode: 'apply',
    source: JSON.stringify(
      {
        sprint: 'Q4-W12',
        backlog: [
          { id: 'T-1', title: 'Audit OpenAPI schemas', priority: 'high' },
          { id: 'T-2', title: 'Add dark mode tokens', priority: 'low' },
          { id: 'T-3', title: 'Ship RFC 6902 tester', priority: 'medium' },
        ],
        featured: null,
      },
      null,
      2
    ),
    target: JSON.stringify(
      {
        sprint: 'Q4-W12',
        backlog: [
          { id: 'T-3', title: 'Ship RFC 6902 tester', priority: 'high' },
          { id: 'T-1', title: 'Audit OpenAPI schemas', priority: 'high' },
          { id: 'T-4', title: 'Write CI contract tests', priority: 'medium' },
        ],
        featured: { id: 'T-3', title: 'Ship RFC 6902 tester', priority: 'high' },
      },
      null,
      2
    ),
    patch: JSON.stringify(
      [
        { op: 'remove', path: '/backlog/1' },
        { op: 'move', from: '/backlog/1', path: '/backlog/0' },
        { op: 'replace', path: '/backlog/0/priority', value: 'high' },
        { op: 'copy', from: '/backlog/0', path: '/featured' },
        {
          op: 'add',
          path: '/backlog/-',
          value: { id: 'T-4', title: 'Write CI contract tests', priority: 'medium' },
        },
      ],
      null,
      2
    ),
  },
  failedTest: {
    label: 'Failed Test Op',
    preferredMode: 'apply',
    source: JSON.stringify(
      {
        accountId: 'acct_9012',
        plan: 'pro',
        version: 5,
        seats: 10,
      },
      null,
      2
    ),
    target: JSON.stringify(
      {
        accountId: 'acct_9012',
        plan: 'enterprise',
        version: 6,
        seats: 25,
      },
      null,
      2
    ),
    patch: JSON.stringify(
      [
        { op: 'test', path: '/plan', value: 'pro' },
        { op: 'test', path: '/version', value: 4 },
        { op: 'replace', path: '/plan', value: 'enterprise' },
        { op: 'replace', path: '/seats', value: 25 },
      ],
      null,
      2
    ),
  },
};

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

function getOpBadgeStyle(op: string): { background: string; color: string } {
  switch (op) {
    case 'add':
      return { background: 'rgba(16, 185, 129, 0.14)', color: 'var(--accent-green)' };
    case 'remove':
      return { background: 'rgba(239, 68, 68, 0.14)', color: 'var(--accent-red)' };
    case 'replace':
      return { background: 'rgba(10, 132, 255, 0.14)', color: 'var(--accent-blue)' };
    case 'move':
    case 'copy':
      return { background: 'rgba(139, 92, 246, 0.16)', color: '#a78bfa' };
    case 'test':
      return { background: 'rgba(255, 159, 10, 0.16)', color: 'var(--accent-amber)' };
    default:
      return { background: 'var(--bg-tertiary)', color: 'var(--text-secondary)' };
  }
}

export function JsonPatchBuilder() {
  const [mode, setMode] = useState<ToolMode>('generate');
  const [sourceInput, setSourceInput] = useState<string>(PRESETS.profile.source);
  const [targetInput, setTargetInput] = useState<string>(PRESETS.profile.target);
  const [patchInput, setPatchInput] = useState<string>(PRESETS.profile.patch);
  const [showRoundTripTrace, setShowRoundTripTrace] = useState<boolean>(false);
  const [copiedOutput, setCopiedOutput] = useState<boolean>(false);
  const [notice, setNotice] = useState<string | null>(null);

  const generated = useMemo(() => {
    if (mode !== 'generate') return null;
    const srcTrim = sourceInput.trim();
    const tgtTrim = targetInput.trim();
    if (!srcTrim || !tgtTrim) {
      return {
        status: 'empty' as const,
        ops: [] as JsonPatchOp[],
        patchText: '',
        roundTrip: null as { matched: boolean; trace: ApplyResult } | null,
        error: null as string | null,
      };
    }

    let parsedSource: unknown;
    try {
      parsedSource = JSON.parse(srcTrim);
    } catch (err) {
      return {
        status: 'invalid' as const,
        ops: [] as JsonPatchOp[],
        patchText: '',
        roundTrip: null,
        error: `Source JSON error: ${err instanceof Error ? err.message : 'Invalid JSON'}`,
      };
    }

    let parsedTarget: unknown;
    try {
      parsedTarget = JSON.parse(tgtTrim);
    } catch (err) {
      return {
        status: 'invalid' as const,
        ops: [] as JsonPatchOp[],
        patchText: '',
        roundTrip: null,
        error: `Target JSON error: ${err instanceof Error ? err.message : 'Invalid JSON'}`,
      };
    }

    const ops = diffToJsonPatch(parsedSource, parsedTarget);
    const patchText = JSON.stringify(ops, null, 2);
    const trace = applyJsonPatch(parsedSource, ops);
    const matched = trace.ok && deepEqual(trace.result, parsedTarget);

    return {
      status: 'valid' as const,
      ops,
      patchText,
      roundTrip: { matched, trace },
      error: null as string | null,
    };
  }, [mode, sourceInput, targetInput]);

  const applied = useMemo(() => {
    if (mode !== 'apply') return null;
    const srcTrim = sourceInput.trim();
    const patTrim = patchInput.trim();
    if (!srcTrim || !patTrim) {
      return {
        status: 'empty' as const,
        applyResult: null as ApplyResult | null,
        resultText: '',
        error: null as string | null,
      };
    }

    let parsedSource: unknown;
    try {
      parsedSource = JSON.parse(srcTrim);
    } catch (err) {
      return {
        status: 'invalid' as const,
        applyResult: null,
        resultText: '',
        error: `Source JSON error: ${err instanceof Error ? err.message : 'Invalid JSON'}`,
      };
    }

    let parsedPatch: unknown;
    try {
      parsedPatch = JSON.parse(patTrim);
    } catch (err) {
      return {
        status: 'invalid' as const,
        applyResult: null,
        resultText: '',
        error: `JSON Patch error: ${err instanceof Error ? err.message : 'Invalid JSON'}`,
      };
    }

    const applyResult = applyJsonPatch(parsedSource, parsedPatch);
    return {
      status: applyResult.ok ? ('valid' as const) : ('failed' as const),
      applyResult,
      resultText: applyResult.ok ? JSON.stringify(applyResult.result, null, 2) : '',
      error: applyResult.error,
    };
  }, [mode, sourceInput, patchInput]);

  const activeOutputText =
    mode === 'generate' ? generated?.patchText ?? '' : applied?.resultText ?? '';

  const handleLoadPreset = (key: keyof typeof PRESETS) => {
    const preset = PRESETS[key];
    setMode(preset.preferredMode);
    setSourceInput(preset.source);
    setTargetInput(preset.target);
    setPatchInput(preset.patch);
    setShowRoundTripTrace(false);
    setNotice(`Loaded "${preset.label}" preset.`);
  };

  const handleSwap = () => {
    if (mode === 'generate') {
      const prevSource = sourceInput;
      setSourceInput(targetInput);
      setTargetInput(prevSource);
      setShowRoundTripTrace(false);
      setNotice('Swapped Source and Target JSON.');
    } else if (applied?.resultText) {
      setSourceInput(applied.resultText);
      setNotice('Promoted patched Result JSON into Source JSON.');
    }
  };

  const handleOpenInApply = () => {
    if (!generated || generated.status !== 'valid') return;
    setPatchInput(generated.patchText);
    setMode('apply');
    setNotice('Loaded generated RFC 6902 patch into Apply Mode.');
  };

  const handleCopyOutput = useCallback(async () => {
    if (!activeOutputText) return;
    const ok = await copyTextFallback(activeOutputText);
    if (ok) {
      setCopiedOutput(true);
      window.setTimeout(() => setCopiedOutput(false), 2000);
    }
  }, [activeOutputText]);

  const handleDownloadOutput = useCallback(() => {
    if (!activeOutputText) return;
    const filename = mode === 'generate' ? 'rfc6902.patch.json' : 'patched-result.json';
    const blob = new Blob([activeOutputText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }, [activeOutputText, mode]);

  const handleClear = () => {
    setSourceInput('');
    if (mode === 'generate') {
      setTargetInput('');
      setShowRoundTripTrace(false);
    } else {
      setPatchInput('');
    }
    setNotice(null);
  };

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
          aria-label="JSON Patch Builder mode"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'generate'}
            onClick={() => {
              setMode('generate');
              setNotice(null);
            }}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer"
            style={{
              background: mode === 'generate' ? 'var(--accent-primary)' : 'transparent',
              color: mode === 'generate' ? '#ffffff' : 'var(--text-secondary)',
            }}
          >
            Generate Patch (Diff → RFC 6902)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'apply'}
            onClick={() => {
              setMode('apply');
              setNotice(null);
            }}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer"
            style={{
              background: mode === 'apply' ? 'var(--accent-primary)' : 'transparent',
              color: mode === 'apply' ? '#ffffff' : 'var(--text-secondary)',
            }}
          >
            Apply Patch (Source + Patch → Result)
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

      {/* Input Editors */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="min-w-0">
          <div className="editor-panel-header">
            <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
              Source JSON
            </label>
          </div>
          <div className="editor-container">
            <LazyJsonEditor
              value={sourceInput}
              onChange={(val) => {
                setSourceInput(val);
                setNotice(null);
              }}
              height="320px"
              language="json"
              onDrop={setSourceInput}
            />
          </div>
        </div>

        <div className="min-w-0">
          <div className="editor-panel-header">
            <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
              {mode === 'generate' ? 'Target JSON' : 'RFC 6902 JSON Patch Array'}
            </label>
          </div>
          <div className="editor-container">
            <LazyJsonEditor
              value={mode === 'generate' ? targetInput : patchInput}
              onChange={(val) => {
                if (mode === 'generate') {
                  setTargetInput(val);
                } else {
                  setPatchInput(val);
                }
                setNotice(null);
              }}
              height="320px"
              language="json"
              onDrop={mode === 'generate' ? setTargetInput : setPatchInput}
            />
          </div>
        </div>
      </div>

      {/* Action toolbar */}
      <div
        className="flex flex-wrap items-center gap-2 p-3 rounded-lg border"
        style={{
          background: 'var(--bg-secondary)',
          borderColor: 'var(--border-primary)',
        }}
      >
        {mode === 'generate' && (
          <>
            <button
              type="button"
              onClick={() => setShowRoundTripTrace((prev) => !prev)}
              disabled={!generated || generated.status !== 'valid'}
              className="btn btn-primary !py-1.5 !px-3.5 !text-xs disabled:opacity-50"
            >
              {showRoundTripTrace ? 'Hide Test-Apply Trace' : 'Test-Apply Patch'}
            </button>
            <button
              type="button"
              onClick={handleOpenInApply}
              disabled={!generated || generated.status !== 'valid'}
              className="btn btn-secondary !py-1.5 !px-3 !text-xs disabled:opacity-50"
            >
              Open in Apply Mode →
            </button>
          </>
        )}

        <button
          type="button"
          onClick={handleSwap}
          disabled={mode === 'apply' && !applied?.resultText}
          className="btn btn-secondary !py-1.5 !px-3 !text-xs disabled:opacity-50"
        >
          {mode === 'generate' ? 'Swap Source ↔ Target' : 'Use Result as Source'}
        </button>

        <button
          type="button"
          onClick={handleCopyOutput}
          disabled={!activeOutputText}
          className="btn btn-secondary !py-1.5 !px-3 !text-xs disabled:opacity-50"
        >
          {copiedOutput ? 'Copied!' : mode === 'generate' ? 'Copy Patch' : 'Copy Result'}
        </button>

        <button
          type="button"
          onClick={handleDownloadOutput}
          disabled={!activeOutputText}
          className="btn btn-secondary !py-1.5 !px-3 !text-xs disabled:opacity-50"
        >
          Download {mode === 'generate' ? '.patch.json' : '.json'}
        </button>

        <button
          type="button"
          onClick={handleClear}
          className="btn btn-secondary !py-1.5 !px-3 !text-xs ml-auto"
        >
          Clear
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

      {/* GENERATE MODE OUTPUT */}
      {mode === 'generate' && generated && (
        <div className="space-y-3">
          {generated.error && (
            <div
              className="px-3.5 py-2.5 rounded-lg text-sm animate-fade-in"
              style={{
                background: 'rgba(239, 68, 68, 0.1)',
                color: 'var(--accent-red)',
                border: '1px solid rgba(239, 68, 68, 0.25)',
              }}
            >
              {generated.error}
            </div>
          )}

          {generated.status === 'valid' && (
            <>
              <div
                className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg text-sm animate-fade-in"
                style={{
                  background: generated.roundTrip?.matched
                    ? 'rgba(16, 185, 129, 0.1)'
                    : 'rgba(239, 68, 68, 0.1)',
                  border: generated.roundTrip?.matched
                    ? '1px solid rgba(16, 185, 129, 0.25)'
                    : '1px solid rgba(239, 68, 68, 0.25)',
                }}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="font-semibold"
                    style={{
                      color: generated.roundTrip?.matched
                        ? 'var(--accent-green)'
                        : 'var(--accent-red)',
                    }}
                  >
                    {generated.ops.length === 0
                      ? 'Documents are identical (0 operations)'
                      : `Generated ${generated.ops.length} RFC 6902 ${
                          generated.ops.length === 1 ? 'operation' : 'operations'
                        }`}
                  </span>
                  {generated.roundTrip?.matched && (
                    <span
                      className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                      style={{
                        background: 'var(--status-valid-bg)',
                        color: 'var(--accent-green)',
                      }}
                    >
                      Round-trip verified ✓
                    </span>
                  )}
                </div>
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  RFC 6901 pointer escaping active (<code>~0</code> / <code>~1</code>)
                </span>
              </div>

              <div>
                <div className="editor-panel-header">
                  <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Generated RFC 6902 JSON Patch
                  </label>
                </div>
                <div className="editor-container valid">
                  <LazyJsonEditor
                    value={generated.patchText}
                    readOnly
                    height="260px"
                    language="json"
                  />
                </div>
              </div>

              {showRoundTripTrace && generated.roundTrip && (
                <ExecutionTracePanel
                  title="Round-Trip Verification Trace (Applying Generated Patch to Source)"
                  steps={generated.roundTrip.trace.steps}
                />
              )}
            </>
          )}
        </div>
      )}

      {/* APPLY MODE OUTPUT */}
      {mode === 'apply' && applied && (
        <div className="space-y-3">
          {applied.error && (
            <div
              className="px-3.5 py-2.5 rounded-lg text-sm animate-fade-in"
              style={{
                background: 'rgba(239, 68, 68, 0.1)',
                color: 'var(--accent-red)',
                border: '1px solid rgba(239, 68, 68, 0.25)',
              }}
            >
              <strong>Patch Execution Failed:</strong> {applied.error}
            </div>
          )}

          {applied.status === 'valid' && applied.applyResult && (
            <div
              className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg text-sm animate-fade-in"
              style={{
                background: 'rgba(16, 185, 129, 0.1)',
                border: '1px solid rgba(16, 185, 129, 0.25)',
              }}
            >
              <span className="font-semibold text-accent-green">
                Patch Applied Successfully — {applied.applyResult.steps.length}/
                {applied.applyResult.steps.length} operations passed
              </span>
              <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Source cloned immutably
              </span>
            </div>
          )}

          {applied.applyResult && applied.applyResult.steps.length > 0 && (
            <ExecutionTracePanel
              title="Step-by-Step RFC 6902 Execution Trace"
              steps={applied.applyResult.steps}
            />
          )}

          {applied.status === 'valid' && (
            <div>
              <div className="editor-panel-header">
                <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Patched Result JSON
                </label>
              </div>
              <div className="editor-container valid">
                <LazyJsonEditor
                  value={applied.resultText}
                  readOnly
                  height="300px"
                  language="json"
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ExecutionTracePanel({
  title,
  steps,
}: {
  title: string;
  steps: TraceStep[];
}) {
  return (
    <div className="card overflow-hidden">
      <div
        className="px-3.5 py-2 border-b text-xs font-semibold flex items-center justify-between"
        style={{
          background: 'var(--bg-tertiary)',
          borderColor: 'var(--border-primary)',
          color: 'var(--text-primary)',
        }}
      >
        <span>{title}</span>
        <span style={{ color: 'var(--text-muted)' }}>
          {steps.filter((s) => s.status === 'pass').length} pass •{' '}
          {steps.filter((s) => s.status === 'fail').length} fail •{' '}
          {steps.filter((s) => s.status === 'skipped').length} skipped
        </span>
      </div>
      <div className="divide-y" style={{ borderColor: 'var(--border-primary)' }}>
        {steps.map((step) => {
          const opStyle = getOpBadgeStyle(step.op);
          const statusStyle =
            step.status === 'pass'
              ? { background: 'var(--status-valid-bg)', color: 'var(--accent-green)' }
              : step.status === 'fail'
                ? { background: 'var(--status-error-bg)', color: 'var(--accent-red)' }
                : { background: 'var(--bg-tertiary)', color: 'var(--text-muted)' };
          return (
            <div
              key={step.index}
              className="px-3.5 py-2 text-xs flex flex-wrap items-start gap-2.5"
              style={{
                background:
                  step.status === 'fail' ? 'rgba(239, 68, 68, 0.06)' : 'transparent',
              }}
            >
              <span
                className="font-mono font-semibold w-6 shrink-0"
                style={{ color: 'var(--text-muted)' }}
              >
                #{step.index + 1}
              </span>
              <span
                className="px-1.5 py-0.5 rounded font-mono font-semibold uppercase text-[10px] shrink-0"
                style={statusStyle}
              >
                {step.status}
              </span>
              <span
                className="px-1.5 py-0.5 rounded font-mono font-semibold text-[11px] shrink-0"
                style={opStyle}
              >
                {step.op}
              </span>
              <span
                className="font-mono break-all"
                style={{ color: 'var(--text-primary)' }}
              >
                {step.from ? `${step.from} → ` : ''}
                {step.path || '""'}
              </span>
              <span
                className="ml-auto text-right sm:text-left"
                style={{
                  color:
                    step.status === 'fail' ? 'var(--accent-red)' : 'var(--text-secondary)',
                }}
              >
                {step.detail}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
