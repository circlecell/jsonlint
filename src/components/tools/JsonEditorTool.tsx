import {
  useState,
  useMemo,
  useCallback,
  useRef,
  useEffect,
  type KeyboardEvent as ReactKeyboardEvent,
  type ChangeEvent,
} from 'react';
import { jsonrepair } from 'jsonrepair';
import copy from 'copy-to-clipboard';
import { LazyJsonEditor } from '@/components/react/LazyJsonEditor';
import { lint, type LintDiagnostic } from '@/lib/jsonlint-core-integration';
import { getJSONStats } from '@/lib/json-utils';

type JsonPrimitive = string | number | boolean | null;
type JsonObject = { [key: string]: JsonValue };
type JsonArray = JsonValue[];
type JsonValue = JsonPrimitive | JsonObject | JsonArray;
type PathSegment = string | number;
type ViewMode = 'split' | 'code' | 'tree';
type IndentOption = '2' | '4' | 'tab';
type ValueType = 'string' | 'number' | 'boolean' | 'null' | 'object' | 'array';

const SAMPLE_JSON = `{
  "service": "jsonlint-api",
  "version": "3.0.0",
  "enabled": true,
  "rateLimit": {
    "requestsPerMinute": 120,
    "burst": 25,
    "strategy": "sliding-window"
  },
  "endpoints": [
    {
      "path": "/v1/validate",
      "method": "POST",
      "authRequired": false
    },
    {
      "path": "/v1/schema",
      "method": "POST",
      "authRequired": true
    }
  ],
  "tags": ["json", "validator", "formatter"],
  "deprecatedAt": null
}`;

const JSONC_CODES = new Set(['E008', 'E020', 'E021']);

function getIndentValue(option: IndentOption): number | string {
  return option === 'tab' ? '\t' : parseInt(option, 10);
}

function formatByteCount(bytes: number): string {
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(2)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function getUtf8Bytes(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return text.length;
}

function getValueType(val: JsonValue): ValueType {
  if (val === null) return 'null';
  if (Array.isArray(val)) return 'array';
  const t = typeof val;
  if (t === 'string') return 'string';
  if (t === 'number') return 'number';
  if (t === 'boolean') return 'boolean';
  return 'object';
}

function coerceValue(raw: string, type: ValueType): JsonValue {
  switch (type) {
    case 'string':
      return raw;
    case 'number': {
      const parsed = Number(raw.trim());
      return Number.isFinite(parsed) ? parsed : 0;
    }
    case 'boolean':
      return raw.trim().toLowerCase() === 'true';
    case 'null':
      return null;
    case 'object':
      return {};
    case 'array':
      return [];
  }
}

function serializePath(path: PathSegment[]): string {
  if (path.length === 0) return '$';
  return path
    .map((seg) => (typeof seg === 'number' ? `[${seg}]` : `.${seg}`))
    .join('');
}

function setAtPath(root: JsonValue, path: PathSegment[], nextValue: JsonValue): JsonValue {
  if (path.length === 0) return nextValue;
  const [head, ...rest] = path;
  if (Array.isArray(root) && typeof head === 'number') {
    const copyArr = root.slice();
    copyArr[head] = setAtPath(copyArr[head], rest, nextValue);
    return copyArr;
  }
  if (root !== null && typeof root === 'object' && !Array.isArray(root) && typeof head === 'string') {
    return {
      ...root,
      [head]: setAtPath(root[head], rest, nextValue),
    };
  }
  return root;
}

function deleteAtPath(root: JsonValue, path: PathSegment[]): JsonValue {
  if (path.length === 0) return root;
  const parentPath = path.slice(0, -1);
  const lastKey = path[path.length - 1];

  const update = (node: JsonValue, remaining: PathSegment[]): JsonValue => {
    if (remaining.length === 0) {
      if (Array.isArray(node) && typeof lastKey === 'number') {
        return node.filter((_, idx) => idx !== lastKey);
      }
      if (node !== null && typeof node === 'object' && !Array.isArray(node) && typeof lastKey === 'string') {
        const nextObj: JsonObject = {};
        for (const [k, v] of Object.entries(node)) {
          if (k !== lastKey) nextObj[k] = v;
        }
        return nextObj;
      }
      return node;
    }
    const [head, ...rest] = remaining;
    if (Array.isArray(node) && typeof head === 'number') {
      const nextArr = node.slice();
      nextArr[head] = update(nextArr[head], rest);
      return nextArr;
    }
    if (node !== null && typeof node === 'object' && !Array.isArray(node) && typeof head === 'string') {
      return { ...node, [head]: update(node[head], rest) };
    }
    return node;
  };

  return update(root, parentPath);
}

function renameKeyAtPath(
  root: JsonValue,
  parentPath: PathSegment[],
  oldKey: string,
  newKey: string
): JsonValue {
  if (!newKey || oldKey === newKey) return root;

  const update = (node: JsonValue, remaining: PathSegment[]): JsonValue => {
    if (remaining.length === 0) {
      if (node !== null && typeof node === 'object' && !Array.isArray(node)) {
        const nextObj: JsonObject = {};
        for (const [k, v] of Object.entries(node)) {
          if (k === oldKey) {
            nextObj[newKey] = v;
          } else if (k !== newKey) {
            nextObj[k] = v;
          }
        }
        return nextObj;
      }
      return node;
    }
    const [head, ...rest] = remaining;
    if (Array.isArray(node) && typeof head === 'number') {
      const nextArr = node.slice();
      nextArr[head] = update(nextArr[head], rest);
      return nextArr;
    }
    if (node !== null && typeof node === 'object' && !Array.isArray(node) && typeof head === 'string') {
      return { ...node, [head]: update(node[head], rest) };
    }
    return node;
  };

  return update(root, parentPath);
}

function addChildAtPath(
  root: JsonValue,
  parentPath: PathSegment[],
  key: string | null,
  value: JsonValue
): JsonValue {
  const update = (node: JsonValue, remaining: PathSegment[]): JsonValue => {
    if (remaining.length === 0) {
      if (Array.isArray(node)) {
        return [...node, value];
      }
      if (node !== null && typeof node === 'object' && key !== null) {
        return { ...node, [key]: value };
      }
      return node;
    }
    const [head, ...rest] = remaining;
    if (Array.isArray(node) && typeof head === 'number') {
      const nextArr = node.slice();
      nextArr[head] = update(nextArr[head], rest);
      return nextArr;
    }
    if (node !== null && typeof node === 'object' && !Array.isArray(node) && typeof head === 'string') {
      return { ...node, [head]: update(node[head], rest) };
    }
    return node;
  };

  return update(root, parentPath);
}

function sortKeysRecursive(val: JsonValue): JsonValue {
  if (Array.isArray(val)) {
    return val.map(sortKeysRecursive);
  }
  if (val !== null && typeof val === 'object') {
    const sorted: JsonObject = {};
    for (const key of Object.keys(val).sort((a, b) => a.localeCompare(b))) {
      sorted[key] = sortKeysRecursive(val[key]);
    }
    return sorted;
  }
  return val;
}

interface SearchMatchResult {
  matchingPaths: Set<string>;
  ancestorPaths: Set<string>;
  matchCount: number;
}

function computeSearchMatches(root: JsonValue, query: string): SearchMatchResult {
  const matchingPaths = new Set<string>();
  const ancestorPaths = new Set<string>();
  const q = query.trim().toLowerCase();
  if (!q) return { matchingPaths, ancestorPaths, matchCount: 0 };

  let matchCount = 0;

  const visit = (node: JsonValue, path: PathSegment[]) => {
    const pathKey = serializePath(path);
    const lastSeg = path.length > 0 ? path[path.length - 1] : null;
    const keyMatches = typeof lastSeg === 'string' && lastSeg.toLowerCase().includes(q);
    const isPrimitive = node === null || typeof node !== 'object';
    const valMatches = isPrimitive && String(node).toLowerCase().includes(q);

    if (keyMatches || valMatches) {
      matchingPaths.add(pathKey);
      matchCount++;
      for (let i = 0; i < path.length; i++) {
        ancestorPaths.add(serializePath(path.slice(0, i)));
      }
    }

    if (Array.isArray(node)) {
      node.forEach((item, idx) => visit(item, [...path, idx]));
    } else if (node !== null && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        visit(v, [...path, k]);
      }
    }
  };

  visit(root, []);
  return { matchingPaths, ancestorPaths, matchCount };
}

interface ExpandSignal {
  mode: 'default' | 'all' | 'none';
  version: number;
}

interface TreeNodeProps {
  keyName: string | number | null;
  value: JsonValue;
  path: PathSegment[];
  depth: number;
  parentIsArray: boolean;
  expandSignal: ExpandSignal;
  searchQuery: string;
  searchMatches: SearchMatchResult;
  onUpdateValue: (path: PathSegment[], nextValue: JsonValue) => void;
  onRenameKey: (parentPath: PathSegment[], oldKey: string, newKey: string) => void;
  onAddChild: (parentPath: PathSegment[], key: string | null, value: JsonValue) => void;
  onDelete: (path: PathSegment[]) => void;
}

function EditableTreeNode({
  keyName,
  value,
  path,
  depth,
  parentIsArray,
  expandSignal,
  searchQuery,
  searchMatches,
  onUpdateValue,
  onRenameKey,
  onAddChild,
  onDelete,
}: TreeNodeProps) {
  const pathKey = serializePath(path);
  const isContainer = value !== null && typeof value === 'object';
  const isArray = Array.isArray(value);
  const entries = isContainer ? Object.entries(value) : [];
  const isEmpty = isContainer && entries.length === 0;
  const isRoot = path.length === 0;

  const [expanded, setExpanded] = useState(depth < 2);
  const [editingValue, setEditingValue] = useState(false);
  const [draftVal, setDraftVal] = useState('');
  const [draftType, setDraftType] = useState<ValueType>('string');

  const [editingKey, setEditingKey] = useState(false);
  const [draftKey, setDraftKey] = useState('');

  const [addingChild, setAddingChild] = useState(false);
  const [newChildKey, setNewChildKey] = useState('');
  const [newChildType, setNewChildType] = useState<ValueType>('string');
  const [newChildVal, setNewChildVal] = useState('');

  useEffect(() => {
    if (expandSignal.mode === 'all') {
      setExpanded(true);
    } else if (expandSignal.mode === 'none') {
      setExpanded(depth === 0);
    }
  }, [expandSignal, depth]);

  useEffect(() => {
    if (searchQuery.trim() && searchMatches.ancestorPaths.has(pathKey)) {
      setExpanded(true);
    }
  }, [searchQuery, searchMatches, pathKey]);

  const isMatch = searchQuery.trim().length > 0 && searchMatches.matchingPaths.has(pathKey);

  const startEditingValue = () => {
    const t = getValueType(value);
    setDraftType(t);
    setDraftVal(value === null ? 'null' : String(value));
    setEditingValue(true);
  };

  const commitValueEdit = () => {
    const next = coerceValue(draftVal, draftType);
    onUpdateValue(path, next);
    setEditingValue(false);
  };

  const handleValueKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitValueEdit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setEditingValue(false);
    }
  };

  const startEditingKey = () => {
    if (typeof keyName !== 'string') return;
    setDraftKey(keyName);
    setEditingKey(true);
  };

  const commitKeyEdit = () => {
    if (typeof keyName === 'string' && draftKey.trim() && draftKey.trim() !== keyName) {
      onRenameKey(path.slice(0, -1), keyName, draftKey.trim());
    }
    setEditingKey(false);
  };

  const handleKeyRenameKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitKeyEdit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setEditingKey(false);
    }
  };

  const startAddingChild = () => {
    setExpanded(true);
    setAddingChild(true);
    setNewChildKey('');
    setNewChildType('string');
    setNewChildVal('');
  };

  const commitAddChild = () => {
    if (!isArray) {
      const trimmedKey = newChildKey.trim();
      if (!trimmedKey) return;
      onAddChild(path, trimmedKey, coerceValue(newChildVal, newChildType));
    } else {
      onAddChild(path, null, coerceValue(newChildVal, newChildType));
    }
    setAddingChild(false);
    setNewChildKey('');
    setNewChildVal('');
  };

  const handleAddKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitAddChild();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setAddingChild(false);
    }
  };

  const renderPrimitiveDisplay = () => {
    if (value === null) {
      return (
        <span className="italic" style={{ color: 'var(--syntax-null)' }}>
          null
        </span>
      );
    }
    if (typeof value === 'boolean') {
      return (
        <span className="font-medium" style={{ color: 'var(--syntax-boolean)' }}>
          {value ? 'true' : 'false'}
        </span>
      );
    }
    if (typeof value === 'number') {
      return <span style={{ color: 'var(--syntax-number)' }}>{value}</span>;
    }
    if (typeof value === 'string') {
      return (
        <span className="break-all" style={{ color: 'var(--syntax-string)' }}>
          "{value}"
        </span>
      );
    }
    return null;
  };

  const containerSummary = isArray
    ? `Array[${entries.length}]`
    : `Object{${entries.length}}`;

  return (
    <div style={{ marginLeft: depth > 0 ? '16px' : '0' }}>
      <div
        className={`group flex flex-wrap items-center gap-1 py-0.5 px-1.5 rounded text-[13px] leading-relaxed ${
          isMatch ? 'ring-1 ring-amber-400/70' : 'hover:bg-[var(--bg-tertiary)]'
        }`}
        style={{
          background: isMatch ? 'rgba(245, 158, 11, 0.16)' : undefined,
        }}
      >
        {/* Expand/Collapse chevron */}
        {isContainer && !isEmpty ? (
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="w-4 h-4 flex items-center justify-center text-[10px] rounded hover:bg-[var(--bg-tertiary)] shrink-0 cursor-pointer"
            style={{ color: 'var(--text-muted)' }}
            aria-label={expanded ? 'Collapse node' : 'Expand node'}
          >
            {expanded ? '▼' : '▶'}
          </button>
        ) : (
          <span className="w-4 shrink-0" />
        )}

        {/* Key or array index */}
        {!isRoot && keyName !== null && (
          <>
            {editingKey ? (
              <input
                type="text"
                value={draftKey}
                onChange={(e) => setDraftKey(e.target.value)}
                onBlur={commitKeyEdit}
                onKeyDown={handleKeyRenameKeyDown}
                autoFocus
                className="px-1.5 py-0.5 text-xs font-mono rounded border focus:outline-none focus:ring-1 focus:ring-accent-blue"
                style={{
                  background: 'var(--bg-primary)',
                  borderColor: 'var(--accent-blue)',
                  color: 'var(--text-primary)',
                  width: `${Math.max(draftKey.length + 2, 8)}ch`,
                }}
                aria-label="Edit property key"
              />
            ) : parentIsArray ? (
              <span
                className="text-xs px-1 rounded select-none"
                style={{
                  color: 'var(--text-muted)',
                  background: 'var(--bg-tertiary)',
                }}
              >
                {keyName}
              </span>
            ) : (
              <button
                type="button"
                onClick={startEditingKey}
                title="Click to rename key"
                className="font-medium hover:underline cursor-pointer text-left"
                style={{ color: 'var(--syntax-key)' }}
              >
                "{keyName}"
              </button>
            )}
            <span style={{ color: 'var(--text-muted)' }}>:</span>
          </>
        )}

        {isRoot && isContainer && (
          <span
            className="text-xs font-medium px-1.5 py-0.5 rounded select-none"
            style={{
              background: 'var(--bg-tertiary)',
              color: 'var(--text-secondary)',
            }}
          >
            root
          </span>
        )}

        {/* Container header OR Primitive value / inline editor */}
        {isContainer ? (
          <button
            type="button"
            onClick={() => !isEmpty && setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1 cursor-pointer"
            style={{ color: 'var(--text-muted)' }}
          >
            <span>{isArray ? '[' : '{'}</span>
            {(!expanded || isEmpty) && (
              <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {isEmpty ? '' : containerSummary}
              </span>
            )}
            {(!expanded || isEmpty) && <span>{isArray ? ']' : '}'}</span>}
            {expanded && !isEmpty && (
              <span className="text-[11px] opacity-70">{containerSummary}</span>
            )}
          </button>
        ) : editingValue ? (
          <div className="inline-flex flex-wrap items-center gap-1">
            <select
              value={draftType}
              onChange={(e) => {
                const nextType = e.target.value as ValueType;
                setDraftType(nextType);
                if (nextType === 'boolean') {
                  setDraftVal(draftVal === 'true' ? 'true' : 'false');
                } else if (nextType === 'null') {
                  setDraftVal('null');
                }
              }}
              className="px-1.5 py-0.5 text-xs rounded border"
              style={{
                background: 'var(--bg-primary)',
                borderColor: 'var(--border-primary)',
                color: 'var(--text-primary)',
              }}
              aria-label="Value type"
            >
              <option value="string">string</option>
              <option value="number">number</option>
              <option value="boolean">boolean</option>
              <option value="null">null</option>
            </select>

            {draftType === 'boolean' ? (
              <select
                value={draftVal}
                onChange={(e) => setDraftVal(e.target.value)}
                onKeyDown={handleValueKeyDown}
                autoFocus
                className="px-1.5 py-0.5 text-xs font-mono rounded border"
                style={{
                  background: 'var(--bg-primary)',
                  borderColor: 'var(--accent-blue)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="true">true</option>
                <option value="false">false</option>
              </select>
            ) : draftType === 'null' ? (
              <span className="text-xs italic px-1" style={{ color: 'var(--syntax-null)' }}>
                null
              </span>
            ) : (
              <input
                type={draftType === 'number' ? 'number' : 'text'}
                step="any"
                value={draftVal}
                onChange={(e) => setDraftVal(e.target.value)}
                onKeyDown={handleValueKeyDown}
                autoFocus
                className="px-1.5 py-0.5 text-xs font-mono rounded border focus:outline-none focus:ring-1 focus:ring-accent-blue min-w-[120px]"
                style={{
                  background: 'var(--bg-primary)',
                  borderColor: 'var(--accent-blue)',
                  color: 'var(--text-primary)',
                }}
                aria-label="Edit value"
              />
            )}

            <button
              type="button"
              onClick={commitValueEdit}
              className="px-1.5 py-0.5 text-xs rounded font-medium cursor-pointer"
              style={{ background: 'var(--accent-primary)', color: 'white' }}
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => setEditingValue(false)}
              className="px-1.5 py-0.5 text-xs rounded cursor-pointer"
              style={{
                background: 'var(--bg-tertiary)',
                color: 'var(--text-secondary)',
              }}
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={startEditingValue}
            title="Click to edit value"
            className="text-left hover:underline cursor-pointer rounded px-0.5"
          >
            {renderPrimitiveDisplay()}
          </button>
        )}

        {/* Quick node actions (hover/focus visible) */}
        {!editingValue && !editingKey && (
          <div className="ml-auto inline-flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
            {isContainer ? (
              <button
                type="button"
                onClick={startAddingChild}
                title={isArray ? 'Add item to array' : 'Add property to object'}
                className="px-1.5 py-0.5 text-[11px] rounded cursor-pointer hover:opacity-90"
                style={{
                  background: 'var(--bg-tertiary)',
                  color: 'var(--accent-green)',
                  border: '1px solid var(--border-primary)',
                }}
              >
                + {isArray ? 'Item' : 'Key'}
              </button>
            ) : (
              <button
                type="button"
                onClick={startEditingValue}
                title="Edit value"
                className="px-1.5 py-0.5 text-[11px] rounded cursor-pointer hover:opacity-90"
                style={{
                  background: 'var(--bg-tertiary)',
                  color: 'var(--text-secondary)',
                  border: '1px solid var(--border-primary)',
                }}
              >
                Edit
              </button>
            )}
            {!isRoot && (
              <button
                type="button"
                onClick={() => onDelete(path)}
                title="Delete node"
                aria-label="Delete node"
                className="px-1.5 py-0.5 text-[11px] rounded cursor-pointer hover:opacity-90"
                style={{
                  background: 'var(--bg-tertiary)',
                  color: 'var(--accent-red)',
                  border: '1px solid var(--border-primary)',
                }}
              >
                ×
              </button>
            )}
          </div>
        )}
      </div>

      {/* Inline Add Child form */}
      {isContainer && addingChild && (
        <div
          className="flex flex-wrap items-center gap-1.5 my-1 p-2 rounded border text-xs"
          style={{
            marginLeft: '20px',
            background: 'var(--bg-primary)',
            borderColor: 'var(--border-primary)',
          }}
        >
          {!isArray && (
            <input
              type="text"
              placeholder="key"
              value={newChildKey}
              onChange={(e) => setNewChildKey(e.target.value)}
              onKeyDown={handleAddKeyDown}
              autoFocus
              className="px-2 py-1 text-xs font-mono rounded border w-28"
              style={{
                background: 'var(--bg-secondary)',
                borderColor: 'var(--border-primary)',
                color: 'var(--text-primary)',
              }}
              aria-label="New property key"
            />
          )}
          <select
            value={newChildType}
            onChange={(e) => {
              const t = e.target.value as ValueType;
              setNewChildType(t);
              if (t === 'boolean') setNewChildVal('true');
              else if (t === 'number') setNewChildVal('0');
              else setNewChildVal('');
            }}
            className="px-1.5 py-1 text-xs rounded border"
            style={{
              background: 'var(--bg-secondary)',
              borderColor: 'var(--border-primary)',
              color: 'var(--text-primary)',
            }}
            aria-label="New value type"
          >
            <option value="string">string</option>
            <option value="number">number</option>
            <option value="boolean">boolean</option>
            <option value="null">null</option>
            <option value="object">object {'{}'}</option>
            <option value="array">array []</option>
          </select>

          {newChildType === 'boolean' ? (
            <select
              value={newChildVal || 'true'}
              onChange={(e) => setNewChildVal(e.target.value)}
              onKeyDown={handleAddKeyDown}
              className="px-1.5 py-1 text-xs font-mono rounded border"
              style={{
                background: 'var(--bg-secondary)',
                borderColor: 'var(--border-primary)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="true">true</option>
              <option value="false">false</option>
            </select>
          ) : newChildType === 'string' || newChildType === 'number' ? (
            <input
              type={newChildType === 'number' ? 'number' : 'text'}
              step="any"
              placeholder={newChildType === 'number' ? '0' : 'value'}
              value={newChildVal}
              onChange={(e) => setNewChildVal(e.target.value)}
              onKeyDown={handleAddKeyDown}
              autoFocus={isArray}
              className="px-2 py-1 text-xs font-mono rounded border w-32"
              style={{
                background: 'var(--bg-secondary)',
                borderColor: 'var(--border-primary)',
                color: 'var(--text-primary)',
              }}
              aria-label="New value"
            />
          ) : null}

          <button
            type="button"
            onClick={commitAddChild}
            disabled={!isArray && !newChildKey.trim()}
            className="px-2 py-1 text-xs rounded font-medium cursor-pointer disabled:opacity-50"
            style={{ background: 'var(--accent-primary)', color: 'white' }}
          >
            Add
          </button>
          <button
            type="button"
            onClick={() => setAddingChild(false)}
            className="px-2 py-1 text-xs rounded cursor-pointer"
            style={{
              background: 'var(--bg-tertiary)',
              color: 'var(--text-secondary)',
            }}
          >
            Cancel
          </button>
        </div>
      )}

      {/* Children */}
      {isContainer && expanded && !isEmpty && (
        <div
          className="border-l pl-1"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          {entries.map(([k, v], idx) => {
            const seg: PathSegment = isArray ? idx : k;
            return (
              <EditableTreeNode
                key={isArray ? `${pathKey}[${idx}]` : `${pathKey}.${k}`}
                keyName={seg}
                value={v}
                path={[...path, seg]}
                depth={depth + 1}
                parentIsArray={isArray}
                expandSignal={expandSignal}
                searchQuery={searchQuery}
                searchMatches={searchMatches}
                onUpdateValue={onUpdateValue}
                onRenameKey={onRenameKey}
                onAddChild={onAddChild}
                onDelete={onDelete}
              />
            );
          })}
          <div
            className="text-[13px] pl-5 select-none"
            style={{ color: 'var(--text-muted)' }}
          >
            {isArray ? ']' : '}'}
          </div>
        </div>
      )}
    </div>
  );
}

export function JsonEditorTool() {
  const [input, setInput] = useState<string>(SAMPLE_JSON);
  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [indentOption, setIndentOption] = useState<IndentOption>('2');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandSignal, setExpandSignal] = useState<ExpandSignal>({
    mode: 'default',
    version: 0,
  });
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastSnapshotTimeRef = useRef<number>(0);

  const pushUndo = useCallback((snapshot: string) => {
    setUndoStack((prev) => {
      if (prev.length > 0 && prev[prev.length - 1] === snapshot) return prev;
      const next = [...prev, snapshot];
      return next.length > 50 ? next.slice(next.length - 50) : next;
    });
  }, []);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  // Real-time @jsonlint/core lint diagnostics
  const lintResult = useMemo(() => {
    if (!input.trim()) return null;
    return lint(input);
  }, [input]);

  const errors = useMemo(
    () => (lintResult ? lintResult.diagnostics.filter((d) => d.severity === 'error') : []),
    [lintResult]
  );

  const warnings = useMemo(
    () => (lintResult ? lintResult.diagnostics.filter((d) => d.severity === 'warning') : []),
    [lintResult]
  );

  const firstErrorLine = errors.length > 0 ? errors[0].line : null;

  const parsedResult = useMemo<{ ok: true; data: JsonValue } | { ok: false }>(() => {
    if (!input.trim() || !lintResult?.ok) return { ok: false };
    try {
      return { ok: true, data: JSON.parse(input) as JsonValue };
    } catch {
      return { ok: false };
    }
  }, [input, lintResult]);

  const stats = useMemo(() => {
    if (!input.trim()) return null;
    const base = getJSONStats(input);
    const bytes = getUtf8Bytes(input);
    const lines = input.split(/\r\n|\r|\n/).length;
    return {
      ...base,
      bytes,
      bytesFormatted: formatByteCount(bytes),
      lines,
    };
  }, [input]);

  const searchMatches = useMemo<SearchMatchResult>(() => {
    if (!parsedResult.ok || !searchQuery.trim()) {
      return { matchingPaths: new Set(), ancestorPaths: new Set(), matchCount: 0 };
    }
    return computeSearchMatches(parsedResult.data, searchQuery);
  }, [parsedResult, searchQuery]);

  const handleCodeChange = useCallback(
    (nextValue: string) => {
      const now = Date.now();
      if (now - lastSnapshotTimeRef.current > 1200 || Math.abs(nextValue.length - input.length) > 20) {
        pushUndo(input);
        lastSnapshotTimeRef.current = now;
      }
      setInput(nextValue);
    },
    [input, pushUndo]
  );

  const applyTreeMutation = useCallback(
    (nextRoot: JsonValue) => {
      pushUndo(input);
      const formatted = JSON.stringify(nextRoot, null, getIndentValue(indentOption));
      setInput(formatted);
    },
    [input, indentOption, pushUndo]
  );

  const handleUpdateValue = useCallback(
    (path: PathSegment[], nextValue: JsonValue) => {
      if (!parsedResult.ok) return;
      applyTreeMutation(setAtPath(parsedResult.data, path, nextValue));
    },
    [parsedResult, applyTreeMutation]
  );

  const handleRenameKey = useCallback(
    (parentPath: PathSegment[], oldKey: string, newKey: string) => {
      if (!parsedResult.ok) return;
      applyTreeMutation(renameKeyAtPath(parsedResult.data, parentPath, oldKey, newKey));
    },
    [parsedResult, applyTreeMutation]
  );

  const handleAddChild = useCallback(
    (parentPath: PathSegment[], key: string | null, value: JsonValue) => {
      if (!parsedResult.ok) return;
      applyTreeMutation(addChildAtPath(parsedResult.data, parentPath, key, value));
    },
    [parsedResult, applyTreeMutation]
  );

  const handleDeleteNode = useCallback(
    (path: PathSegment[]) => {
      if (!parsedResult.ok) return;
      applyTreeMutation(deleteAtPath(parsedResult.data, path));
    },
    [parsedResult, applyTreeMutation]
  );

  const handleFormat = useCallback(
    (overrideIndent?: IndentOption) => {
      if (!parsedResult.ok) return;
      const opt = overrideIndent ?? indentOption;
      const formatted = JSON.stringify(parsedResult.data, null, getIndentValue(opt));
      if (formatted !== input) {
        pushUndo(input);
        setInput(formatted);
      }
    },
    [parsedResult, indentOption, input, pushUndo]
  );

  const handleIndentChange = (nextIndent: IndentOption) => {
    setIndentOption(nextIndent);
    if (parsedResult.ok) {
      const formatted = JSON.stringify(parsedResult.data, null, getIndentValue(nextIndent));
      if (formatted !== input) {
        pushUndo(input);
        setInput(formatted);
      }
    }
  };

  const handleMinify = useCallback(() => {
    if (!parsedResult.ok) return;
    const minified = JSON.stringify(parsedResult.data);
    if (minified !== input) {
      pushUndo(input);
      setInput(minified);
    }
  }, [parsedResult, input, pushUndo]);

  const handleSortKeys = useCallback(() => {
    if (!parsedResult.ok) return;
    const sorted = sortKeysRecursive(parsedResult.data);
    const formatted = JSON.stringify(sorted, null, getIndentValue(indentOption));
    if (formatted !== input) {
      pushUndo(input);
      setInput(formatted);
      showNotice('Sorted all object keys alphabetically.');
    }
  }, [parsedResult, indentOption, input, pushUndo, showNotice]);

  const handleAutoRepair = useCallback(() => {
    const trimmed = input.trim();
    if (!trimmed) return;
    try {
      let toRepair = trimmed;
      const fenceMatch = toRepair.match(/^```(?:json|jsonc)?\s*\n?([\s\S]*?)\n?```$/i);
      if (fenceMatch) {
        toRepair = fenceMatch[1];
      }
      const repaired = jsonrepair(toRepair);
      const parsed = JSON.parse(repaired);
      const formatted = JSON.stringify(parsed, null, getIndentValue(indentOption));
      pushUndo(input);
      setInput(formatted);
      showNotice('Auto-repaired JSON syntax errors and formatted output.');
    } catch (e) {
      showNotice(
        `Auto-repair could not fix this input: ${e instanceof Error ? e.message : 'Unparseable structure'}`
      );
    }
  }, [input, indentOption, pushUndo, showNotice]);

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const previous = prev[prev.length - 1];
      setInput(previous);
      return prev.slice(0, -1);
    });
  }, []);

  const handleClear = useCallback(() => {
    if (input) pushUndo(input);
    setInput('');
    setSearchQuery('');
  }, [input, pushUndo]);

  const handleLoadSample = useCallback(() => {
    if (input) pushUndo(input);
    setInput(SAMPLE_JSON);
    setSearchQuery('');
    setExpandSignal((prev) => ({ mode: 'default', version: prev.version + 1 }));
  }, [input, pushUndo]);

  const handleCopy = useCallback(async () => {
    if (!input) return;
    try {
      await navigator.clipboard.writeText(input);
    } catch {
      copy(input);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [input]);

  const handleDownload = useCallback(() => {
    if (!input.trim()) return;
    const blob = new Blob([input], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'edited.json';
    a.click();
    URL.revokeObjectURL(url);
  }, [input]);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const content = ev.target?.result;
      if (typeof content === 'string') {
        if (input) pushUndo(input);
        setInput(content);
        showNotice(`Loaded ${file.name} (${formatByteCount(file.size)})`);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleDropContent = useCallback(
    (content: string) => {
      if (input) pushUndo(input);
      setInput(content);
      showNotice('Loaded dropped JSON file.');
    },
    [input, pushUndo, showNotice]
  );

  // Keyboard shortcut: Ctrl/Cmd + Shift + F to Format
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        handleFormat();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleFormat]);

  const status: 'idle' | 'valid' | 'invalid' = !input.trim()
    ? 'idle'
    : lintResult?.ok
      ? 'valid'
      : 'invalid';

  return (
    <div className="space-y-3">
      {/* Primary Toolbar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border"
        style={{
          background: 'var(--bg-secondary)',
          borderColor: 'var(--border-primary)',
        }}
      >
        {/* View mode segmented control */}
        <div
          className="inline-flex rounded-lg p-0.5 border"
          style={{
            background: 'var(--bg-primary)',
            borderColor: 'var(--border-primary)',
          }}
          role="tablist"
          aria-label="Editor view mode"
        >
          {(
            [
              { id: 'split', label: 'Split' },
              { id: 'code', label: 'Code' },
              { id: 'tree', label: 'Tree' },
            ] as const
          ).map((tab) => {
            const active = viewMode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setViewMode(tab.id)}
                className="px-3 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer"
                style={{
                  background: active ? 'var(--accent-primary)' : 'transparent',
                  color: active ? 'white' : 'var(--text-secondary)',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Formatting & structural controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleFormat()}
            disabled={status !== 'valid'}
            className="btn btn-primary !px-3 !py-1.5 !text-xs disabled:opacity-50"
            title="Format JSON (Ctrl/Cmd + Shift + F)"
          >
            Format
          </button>

          <select
            value={indentOption}
            onChange={(e) => handleIndentChange(e.target.value as IndentOption)}
            className="px-2 py-1.5 text-xs rounded-lg border cursor-pointer"
            style={{
              background: 'var(--bg-tertiary)',
              borderColor: 'var(--border-primary)',
              color: 'var(--text-primary)',
            }}
            aria-label="Indentation style"
          >
            <option value="2">2 spaces</option>
            <option value="4">4 spaces</option>
            <option value="tab">Tab</option>
          </select>

          <button
            type="button"
            onClick={handleMinify}
            disabled={status !== 'valid'}
            className="btn btn-secondary !px-2.5 !py-1.5 !text-xs disabled:opacity-50"
          >
            Minify
          </button>

          <button
            type="button"
            onClick={handleSortKeys}
            disabled={status !== 'valid'}
            className="btn btn-secondary !px-2.5 !py-1.5 !text-xs disabled:opacity-50"
          >
            Sort Keys
          </button>

          <button
            type="button"
            onClick={handleAutoRepair}
            disabled={!input.trim()}
            className="btn btn-secondary !px-2.5 !py-1.5 !text-xs disabled:opacity-50"
            style={
              status === 'invalid'
                ? {
                    borderColor: 'var(--accent-amber)',
                    color: 'var(--accent-amber)',
                  }
                : undefined
            }
            title="Fix trailing commas, single quotes, comments, and unquoted keys"
          >
            Auto-Repair
          </button>
        </div>

        {/* File & clipboard controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json,.txt"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="btn btn-secondary !px-2.5 !py-1.5 !text-xs"
          >
            Upload
          </button>
          <button
            type="button"
            onClick={handleDownload}
            disabled={!input.trim()}
            className="btn btn-secondary !px-2.5 !py-1.5 !text-xs disabled:opacity-50"
          >
            Download
          </button>
          <button
            type="button"
            onClick={handleCopy}
            disabled={!input.trim()}
            className="btn btn-secondary !px-2.5 !py-1.5 !text-xs disabled:opacity-50"
          >
            {copied ? 'Copied!' : 'Copy'}
          </button>
          <button
            type="button"
            onClick={handleUndo}
            disabled={undoStack.length === 0}
            className="btn btn-secondary !px-2.5 !py-1.5 !text-xs disabled:opacity-40"
            title="Undo last change"
          >
            Undo
          </button>
          <button
            type="button"
            onClick={handleClear}
            disabled={!input}
            className="btn btn-secondary !px-2.5 !py-1.5 !text-xs disabled:opacity-40"
          >
            Clear
          </button>
          <button
            type="button"
            onClick={handleLoadSample}
            className="btn btn-ghost !px-2.5 !py-1.5 !text-xs"
            style={{ color: 'var(--accent-blue)' }}
          >
            Sample
          </button>
        </div>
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

      {/* Main Editor Panes */}
      <div
        className={`grid grid-cols-1 gap-4 ${
          viewMode === 'split' ? 'lg:grid-cols-2' : ''
        }`}
      >
        {/* Left / Code Editor Pane */}
        {(viewMode === 'split' || viewMode === 'code') && (
          <div className="min-w-0">
            <div className="editor-panel-header">
              <div className="flex items-center gap-2">
                <span
                  className="text-sm font-medium"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Code Editor
                </span>
                {status === 'valid' && (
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
                {status === 'invalid' && (
                  <span
                    className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                    style={{
                      background: 'var(--status-error-bg)',
                      color: 'var(--accent-red)',
                    }}
                  >
                    {errors.length} error{errors.length === 1 ? '' : 's'}
                  </span>
                )}
                {warnings.length > 0 && (
                  <span
                    className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                    style={{
                      background: 'var(--status-warning-bg)',
                      color: 'var(--accent-amber)',
                    }}
                  >
                    {warnings.length} warning{warnings.length === 1 ? '' : 's'}
                  </span>
                )}
              </div>
              <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Drag &amp; drop <code>.json</code>
              </span>
            </div>

            <div
              className={`editor-container ${status === 'valid' ? 'valid' : ''} ${
                status === 'invalid' ? 'invalid' : ''
              }`}
            >
              <LazyJsonEditor
                value={input}
                onChange={handleCodeChange}
                height="480px"
                language="json"
                errorLine={firstErrorLine}
                onDrop={handleDropContent}
              />
            </div>
          </div>
        )}

        {/* Right / Interactive Tree Editor Pane */}
        {(viewMode === 'split' || viewMode === 'tree') && (
          <div className="min-w-0">
            <div className="editor-panel-header flex-wrap gap-2">
              <span
                className="text-sm font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                Interactive Tree Editor
              </span>
              <div className="flex items-center gap-1.5">
                <div className="relative">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search keys or values..."
                    className="px-2.5 py-1 text-xs rounded-md border focus:outline-none focus:ring-1 focus:ring-accent-blue w-40 sm:w-48"
                    style={{
                      background: 'var(--bg-secondary)',
                      borderColor: 'var(--border-primary)',
                      color: 'var(--text-primary)',
                    }}
                    aria-label="Search JSON keys and values"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 text-xs cursor-pointer px-1"
                      style={{ color: 'var(--text-muted)' }}
                      aria-label="Clear search"
                    >
                      ×
                    </button>
                  )}
                </div>
                {searchQuery.trim() && (
                  <span
                    className="text-[11px] font-mono whitespace-nowrap"
                    style={{ color: 'var(--accent-amber)' }}
                  >
                    {searchMatches.matchCount} match
                    {searchMatches.matchCount === 1 ? '' : 'es'}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setExpandSignal((prev) => ({ mode: 'all', version: prev.version + 1 }))
                  }
                  disabled={!parsedResult.ok}
                  className="btn-inline"
                >
                  Expand
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setExpandSignal((prev) => ({ mode: 'none', version: prev.version + 1 }))
                  }
                  disabled={!parsedResult.ok}
                  className="btn-inline"
                >
                  Collapse
                </button>
              </div>
            </div>

            <div
              className="h-[480px] overflow-auto rounded-lg border p-3 font-mono text-sm"
              style={{
                background: 'var(--bg-secondary)',
                borderColor: 'var(--border-primary)',
              }}
            >
              {!input.trim() ? (
                <div
                  className="h-full flex flex-col items-center justify-center text-center gap-2 p-6"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <p className="text-sm font-sans">
                    Paste JSON in Code mode or click <strong>Sample</strong> to start editing in Tree view.
                  </p>
                </div>
              ) : parsedResult.ok ? (
                <div>
                  <p
                    className="text-[11px] font-sans mb-2 pb-2 border-b"
                    style={{
                      color: 'var(--text-muted)',
                      borderColor: 'var(--border-hairline)',
                    }}
                  >
                    Click any key or primitive value to edit inline. Hover a row to add keys/items or delete nodes.
                  </p>
                  <EditableTreeNode
                    keyName={null}
                    value={parsedResult.data}
                    path={[]}
                    depth={0}
                    parentIsArray={false}
                    expandSignal={expandSignal}
                    searchQuery={searchQuery}
                    searchMatches={searchMatches}
                    onUpdateValue={handleUpdateValue}
                    onRenameKey={handleRenameKey}
                    onAddChild={handleAddChild}
                    onDelete={handleDeleteNode}
                  />
                </div>
              ) : (
                <div className="h-full flex flex-col items-center justify-center text-center gap-3 p-6 font-sans">
                  <p className="text-sm font-medium" style={{ color: 'var(--accent-red)' }}>
                    Tree view paused while JSON has syntax errors
                  </p>
                  {errors[0] && (
                    <p className="text-xs max-w-md" style={{ color: 'var(--text-muted)' }}>
                      Line {errors[0].line}, Col {errors[0].column}: {errors[0].message}
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={handleAutoRepair}
                    className="btn btn-primary !text-xs !px-3 !py-1.5"
                  >
                    Auto-Repair JSON
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Live Stats Bar */}
      <div
        className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-3 py-2 rounded-lg border text-xs"
        style={{
          background: 'var(--bg-secondary)',
          borderColor: 'var(--border-primary)',
          color: 'var(--text-muted)',
        }}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {status === 'valid' && (
            <span className="font-semibold text-accent-green">● Valid JSON</span>
          )}
          {status === 'invalid' && (
            <span className="font-semibold text-accent-red">
              ● Invalid JSON ({errors.length} error{errors.length === 1 ? '' : 's'})
            </span>
          )}
          {status === 'idle' && <span>Ready — paste or upload JSON</span>}
          {stats && (
            <>
              <span>{stats.bytesFormatted} ({stats.bytes.toLocaleString()} bytes)</span>
              <span>•</span>
              <span>{stats.lines.toLocaleString()} lines</span>
              {status === 'valid' && (
                <>
                  <span>•</span>
                  <span>{stats.keys.toLocaleString()} keys</span>
                  <span>•</span>
                  <span>depth {stats.depth}</span>
                  <span>•</span>
                  <span>{stats.objects.toLocaleString()} objects</span>
                  <span>•</span>
                  <span>{stats.arrays.toLocaleString()} arrays</span>
                </>
              )}
            </>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span>
            Engine:{' '}
            <a
              href="/errors"
              className="hover:underline"
              style={{ color: 'var(--text-secondary)' }}
            >
              @jsonlint/core
            </a>
          </span>
          <span>·</span>
          <span>100% client-side</span>
        </div>
      </div>

      {/* Real-time Diagnostics (Errors & Warnings) */}
      {errors.length > 0 && (
        <div
          className="space-y-3 px-3.5 py-3 rounded-lg animate-fade-in"
          style={{
            background: 'rgba(239, 68, 68, 0.1)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <XCircleIcon className="w-4 h-4 text-accent-red shrink-0" />
              <span className="font-medium text-accent-red text-sm">
                {errors.length} Syntax Error{errors.length === 1 ? '' : 's'} Detected
              </span>
            </div>
            <button
              type="button"
              onClick={handleAutoRepair}
              className="btn-inline"
              style={{ borderColor: 'var(--accent-amber)', color: 'var(--accent-amber)' }}
            >
              Try Auto-Repair
            </button>
          </div>
          <div className="space-y-2.5">
            {errors.map((d, i) => (
              <EditorDiagnosticCard key={`e-${i}`} d={d} sourceText={input} />
            ))}
          </div>
        </div>
      )}

      {warnings.length > 0 && (
        <div
          className="space-y-2.5 px-3.5 py-3 rounded-lg animate-fade-in"
          style={{
            background: 'rgba(245, 158, 11, 0.1)',
            border: '1px solid rgba(245, 158, 11, 0.25)',
          }}
        >
          <div className="flex items-center gap-2">
            <WarningIcon className="w-4 h-4 text-accent-amber shrink-0" />
            <span className="font-medium text-accent-amber text-sm">
              {warnings.length} Warning{warnings.length === 1 ? '' : 's'}
            </span>
          </div>
          {warnings.map((d, i) => (
            <EditorDiagnosticCard key={`w-${i}`} d={d} sourceText={input} />
          ))}
        </div>
      )}
    </div>
  );
}

function EditorDiagnosticCard({
  d,
  sourceText,
}: {
  d: LintDiagnostic;
  sourceText: string;
}) {
  const isError = d.severity === 'error';
  const color = isError ? 'text-accent-red' : 'text-accent-amber';
  const srcLine = sourceText.split(/\r\n|\r|\n/)[d.line - 1] ?? '';
  const caret = ' '.repeat(Math.min(Math.max(d.column - 1, 0), 200)) + '^';

  return (
    <div className="flex items-start gap-2">
      {isError ? (
        <XCircleIcon className={`w-4 h-4 ${color} shrink-0 mt-0.5`} />
      ) : (
        <WarningIcon className={`w-4 h-4 ${color} shrink-0 mt-0.5`} />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
          <a
            href={`/errors/${d.code}`}
            className={`font-mono text-xs px-1.5 py-0.5 rounded hover:underline ${color}`}
            style={{ background: 'var(--bg-tertiary)' }}
            title={`Learn about ${d.code}`}
          >
            {d.code}
          </a>
          <span style={{ color: 'var(--text-secondary)' }}>{d.message}</span>
          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
            line {d.line}, col {d.column}
          </span>
        </div>
        {srcLine && (
          <pre
            className="mt-1 text-xs font-mono overflow-x-auto"
            style={{ color: 'var(--text-muted)' }}
          >
            {srcLine.slice(0, 200)}
            {'\n'}
            {caret}
          </pre>
        )}
        {d.related && (
          <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
            first occurrence at line {d.related.line}, col {d.related.column}
          </p>
        )}
        {d.hint && (
          <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
            Hint: {d.hint}
          </p>
        )}
        {JSONC_CODES.has(d.code) && (
          <p className="mt-1 text-xs">
            <a href="/jsonc-to-json" className="text-accent-blue hover:underline">
              Strip comments &amp; trailing commas with JSONC to JSON →
            </a>
          </p>
        )}
      </div>
    </div>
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
