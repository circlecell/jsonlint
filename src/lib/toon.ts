import type { Tiktoken } from 'js-tiktoken/lite';

export type ToonDelimiter = ',' | '\t' | '|';

export interface ToonEncodeOptions {
  indent?: number;
  delimiter?: ToonDelimiter;
}

export interface ToonDecodeOptions {
  /** Fallback delimiter when an array header omits an explicit delimiter marker. */
  defaultDelimiter?: ToonDelimiter;
  /** Validate declared array lengths and tabular column counts when true (default true). */
  strict?: boolean;
}

export class ToonParseError extends Error {
  readonly line: number;

  constructor(message: string, line: number) {
    super(`Line ${line}: ${message}`);
    this.name = 'ToonParseError';
    this.line = line;
  }
}

interface ParsedLine {
  lineNumber: number;
  indent: number;
  raw: string;
  content: string;
}

interface ArrayHeader {
  key: string | null;
  length: number;
  delimiter: ToonDelimiter;
  fields: string[] | null;
  inlineValue: string;
}

const UNQUOTED_KEY_RE = /^[A-Za-z_][A-Za-z0-9_.]*$/;
const NUMBER_LIKE_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const LEADING_ZERO_NUM_RE = /^-?0\d+(?:\.\d+)?$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPrimitive(value: unknown): value is string | number | boolean | null {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  );
}

function escapeString(value: string): string {
  let out = '"';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    switch (ch) {
      case '\\':
        out += '\\\\';
        break;
      case '"':
        out += '\\"';
        break;
      case '\n':
        out += '\\n';
        break;
      case '\r':
        out += '\\r';
        break;
      case '\t':
        out += '\\t';
        break;
      case '\b':
        out += '\\b';
        break;
      case '\f':
        out += '\\f';
        break;
      default: {
        const code = ch.charCodeAt(0);
        if (code < 0x20) {
          out += `\\u${code.toString(16).padStart(4, '0')}`;
        } else {
          out += ch;
        }
      }
    }
  }
  out += '"';
  return out;
}

function needsStringQuoting(value: string, delimiter: ToonDelimiter): boolean {
  if (value.length === 0) return true;
  if (value.trim() !== value) return true;
  if (value === 'true' || value === 'false' || value === 'null') return true;
  if (value === '-' || value.startsWith('- ')) return true;
  if (NUMBER_LIKE_RE.test(value) || LEADING_ZERO_NUM_RE.test(value)) return true;
  if (value.includes(delimiter)) return true;

  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    const code = ch.charCodeAt(0);
    if (
      code < 0x20 ||
      ch === ':' ||
      ch === '"' ||
      ch === '\\' ||
      ch === '[' ||
      ch === ']' ||
      ch === '{' ||
      ch === '}'
    ) {
      return true;
    }
  }
  return false;
}

function encodeKey(key: string, delimiter: ToonDelimiter): string {
  if (UNQUOTED_KEY_RE.test(key) && !key.includes(delimiter)) {
    return key;
  }
  return escapeString(key);
}

function encodePrimitive(
  value: string | number | boolean | null,
  delimiter: ToonDelimiter
): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 'null';
    if (Object.is(value, -0)) return '0';
    return String(value);
  }
  return needsStringQuoting(value, delimiter) ? escapeString(value) : value;
}

function delimiterMarker(delimiter: ToonDelimiter): string {
  return delimiter === ',' ? '' : delimiter;
}

function getTabularKeys(arr: unknown[]): string[] | null {
  if (arr.length === 0) return null;
  const first = arr[0];
  if (!isPlainObject(first)) return null;
  const keys = Object.keys(first);
  if (keys.length === 0) return null;

  for (const item of arr) {
    if (!isPlainObject(item)) return null;
    const itemKeys = Object.keys(item);
    if (itemKeys.length !== keys.length) return null;
    for (const k of keys) {
      if (!Object.prototype.hasOwnProperty.call(item, k)) return null;
      if (!isPrimitive(item[k])) return null;
    }
  }
  return keys;
}

function normalizeJsonValue(value: unknown): unknown {
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
    return null;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return Object.is(value, -0) ? 0 : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeJsonValue(item));
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
      out[k] = normalizeJsonValue(v);
    }
    return out;
  }
  return value;
}

function encodeArrayLines(
  arr: unknown[],
  keyPrefix: string,
  baseIndent: number,
  indentSize: number,
  delimiter: ToonDelimiter,
  lines: string[],
  firstLinePrefix?: string
): void {
  const pad = firstLinePrefix ?? ' '.repeat(baseIndent);
  const childIndent = baseIndent + indentSize;
  const childPad = ' '.repeat(childIndent);
  const marker = delimiterMarker(delimiter);

  if (arr.length === 0) {
    lines.push(`${pad}${keyPrefix}[0${marker}]:`);
    return;
  }

  // Primitive array -> compact single line
  if (arr.every((el) => isPrimitive(el))) {
    const encoded = (arr as Array<string | number | boolean | null>)
      .map((el) => encodePrimitive(el, delimiter))
      .join(delimiter);
    lines.push(`${pad}${keyPrefix}[${arr.length}${marker}]: ${encoded}`);
    return;
  }

  // Uniform tabular array of primitive-only objects
  const tabularKeys = getTabularKeys(arr);
  if (tabularKeys) {
    const headerFields = tabularKeys.map((k) => encodeKey(k, delimiter)).join(delimiter);
    lines.push(`${pad}${keyPrefix}[${arr.length}${marker}]{${headerFields}}:`);
    for (const item of arr as Array<Record<string, string | number | boolean | null>>) {
      const row = tabularKeys
        .map((k) => encodePrimitive(item[k], delimiter))
        .join(delimiter);
      lines.push(`${childPad}${row}`);
    }
    return;
  }

  // Mixed / nested array -> hyphenated list items
  lines.push(`${pad}${keyPrefix}[${arr.length}${marker}]:`);
  for (const item of arr) {
    if (isPrimitive(item)) {
      lines.push(`${childPad}- ${encodePrimitive(item, delimiter)}`);
    } else if (Array.isArray(item)) {
      encodeArrayLines(
        item,
        '',
        childIndent + 2,
        indentSize,
        delimiter,
        lines,
        `${childPad}- `
      );
    } else if (isPlainObject(item)) {
      const entries = Object.entries(item);
      if (entries.length === 0) {
        lines.push(`${childPad}-`);
      } else {
        const fieldIndent = childIndent + 2;
        const [firstKey, firstVal] = entries[0];
        encodePropertyLines(
          firstKey,
          firstVal,
          fieldIndent,
          indentSize,
          delimiter,
          lines,
          `${childPad}- `
        );
        for (let i = 1; i < entries.length; i += 1) {
          const [k, v] = entries[i];
          encodePropertyLines(k, v, fieldIndent, indentSize, delimiter, lines);
        }
      }
    }
  }
}

function encodePropertyLines(
  key: string,
  value: unknown,
  baseIndent: number,
  indentSize: number,
  delimiter: ToonDelimiter,
  lines: string[],
  firstLinePrefix?: string
): void {
  const pad = firstLinePrefix ?? ' '.repeat(baseIndent);
  const encKey = encodeKey(key, delimiter);

  if (isPrimitive(value)) {
    lines.push(`${pad}${encKey}: ${encodePrimitive(value, delimiter)}`);
    return;
  }

  if (Array.isArray(value)) {
    encodeArrayLines(
      value,
      encKey,
      baseIndent,
      indentSize,
      delimiter,
      lines,
      firstLinePrefix
    );
    return;
  }

  if (isPlainObject(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) {
      lines.push(`${pad}${encKey}:`);
      return;
    }
    lines.push(`${pad}${encKey}:`);
    for (const [childKey, childVal] of entries) {
      encodePropertyLines(
        childKey,
        childVal,
        baseIndent + indentSize,
        indentSize,
        delimiter,
        lines
      );
    }
  }
}

/**
 * Encode any JSON-compatible JavaScript value into TOON (Token-Oriented Object Notation).
 */
export function encodeToon(value: unknown, options: ToonEncodeOptions = {}): string {
  const indentSize = options.indent && options.indent > 0 ? options.indent : 2;
  const delimiter: ToonDelimiter = options.delimiter ?? ',';
  const normalized = normalizeJsonValue(value);

  if (isPrimitive(normalized)) {
    return encodePrimitive(normalized, delimiter);
  }

  const lines: string[] = [];

  if (Array.isArray(normalized)) {
    encodeArrayLines(normalized, '', 0, indentSize, delimiter, lines);
    return lines.join('\n');
  }

  if (isPlainObject(normalized)) {
    const entries = Object.entries(normalized);
    if (entries.length === 0) {
      return '';
    }
    for (const [k, v] of entries) {
      encodePropertyLines(k, v, 0, indentSize, delimiter, lines);
    }
    return lines.join('\n');
  }

  return '';
}

// ---------------------------------------------------------------------------
// TOON Decoder
// ---------------------------------------------------------------------------

function readQuotedString(
  text: string,
  startIndex: number,
  lineNumber: number
): { value: string; nextIndex: number } {
  if (text[startIndex] !== '"') {
    throw new ToonParseError('Expected opening double quote', lineNumber);
  }
  let out = '';
  let i = startIndex + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') {
      return { value: out, nextIndex: i + 1 };
    }
    if (ch === '\\') {
      i += 1;
      if (i >= text.length) {
        throw new ToonParseError('Unterminated escape sequence in quoted string', lineNumber);
      }
      const esc = text[i];
      switch (esc) {
        case '"':
          out += '"';
          break;
        case '\\':
          out += '\\';
          break;
        case '/':
          out += '/';
          break;
        case 'n':
          out += '\n';
          break;
        case 'r':
          out += '\r';
          break;
        case 't':
          out += '\t';
          break;
        case 'b':
          out += '\b';
          break;
        case 'f':
          out += '\f';
          break;
        case 'u': {
          const hex = text.slice(i + 1, i + 5);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
            throw new ToonParseError(`Invalid unicode escape \\u${hex}`, lineNumber);
          }
          out += String.fromCharCode(parseInt(hex, 16));
          i += 4;
          break;
        }
        default:
          throw new ToonParseError(`Invalid escape sequence "\\${esc}"`, lineNumber);
      }
      i += 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  throw new ToonParseError('Unterminated quoted string', lineNumber);
}

function parsePrimitiveToken(rawToken: string, lineNumber: number): string | number | boolean | null {
  const trimmed = rawToken.trim();
  if (trimmed.length === 0) {
    return '';
  }
  if (trimmed.startsWith('"')) {
    const { value, nextIndex } = readQuotedString(trimmed, 0, lineNumber);
    if (trimmed.slice(nextIndex).trim().length > 0) {
      throw new ToonParseError(`Unexpected characters after quoted string: "${trimmed.slice(nextIndex).trim()}"`, lineNumber);
    }
    return value;
  }
  if (trimmed === 'null') return null;
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (NUMBER_LIKE_RE.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num)) {
      return Object.is(num, -0) ? 0 : num;
    }
  }
  return trimmed;
}

function splitDelimitedCells(
  text: string,
  delimiter: ToonDelimiter,
  lineNumber: number
): string[] {
  const cells: string[] = [];
  let i = 0;
  let cellStart = 0;
  let inQuotes = false;

  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '"') {
        inQuotes = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }

    if (ch === delimiter) {
      cells.push(text.slice(cellStart, i));
      i += 1;
      cellStart = i;
      continue;
    }

    i += 1;
  }

  if (inQuotes) {
    throw new ToonParseError('Unterminated quoted string in delimited row', lineNumber);
  }

  cells.push(text.slice(cellStart));
  return cells;
}

function parseKeyName(rawKey: string, lineNumber: number): string {
  const trimmed = rawKey.trim();
  if (trimmed.startsWith('"')) {
    const { value, nextIndex } = readQuotedString(trimmed, 0, lineNumber);
    if (trimmed.slice(nextIndex).trim().length > 0) {
      throw new ToonParseError(`Unexpected characters after quoted key`, lineNumber);
    }
    return value;
  }
  return trimmed;
}

function tryParseArrayHeader(
  content: string,
  lineNumber: number,
  defaultDelimiter: ToonDelimiter
): ArrayHeader | null {
  let i = 0;
  let key: string | null = null;

  if (content[i] === '"') {
    const parsed = readQuotedString(content, i, lineNumber);
    key = parsed.value;
    i = parsed.nextIndex;
    if (content[i] !== '[') {
      return null;
    }
  } else if (content[i] !== '[') {
    // Scan unquoted key up to '[' or ':'
    let start = i;
    while (i < content.length && content[i] !== '[' && content[i] !== ':') {
      if (content[i] === '"') return null;
      i += 1;
    }
    if (i >= content.length || content[i] !== '[') {
      return null;
    }
    const rawKey = content.slice(start, i).trim();
    if (!rawKey) return null;
    key = rawKey;
  }

  // Must now be at '['
  if (content[i] !== '[') return null;
  const closeBracket = content.indexOf(']', i + 1);
  if (closeBracket === -1) return null;

  const bracketInner = content.slice(i + 1, closeBracket);
  let delimiter: ToonDelimiter = defaultDelimiter;
  let lenStr = bracketInner;

  if (bracketInner.endsWith('\t')) {
    delimiter = '\t';
    lenStr = bracketInner.slice(0, -1);
  } else if (bracketInner.endsWith('|')) {
    delimiter = '|';
    lenStr = bracketInner.slice(0, -1);
  } else if (bracketInner.endsWith(',')) {
    delimiter = ',';
    lenStr = bracketInner.slice(0, -1);
  }

  // Support optional '#' prefix used in some TOON drafts (e.g. [#3])
  if (lenStr.startsWith('#')) {
    lenStr = lenStr.slice(1);
  }

  if (!/^\d+$/.test(lenStr)) {
    return null;
  }
  const length = Number(lenStr);
  i = closeBracket + 1;

  // Optional tabular field list {f1,f2,...}
  let fields: string[] | null = null;
  if (content[i] === '{') {
    let j = i + 1;
    let inQuotes = false;
    let foundClose = -1;
    while (j < content.length) {
      const ch = content[j];
      if (inQuotes) {
        if (ch === '\\') {
          j += 2;
          continue;
        }
        if (ch === '"') inQuotes = false;
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === '}') {
        foundClose = j;
        break;
      }
      j += 1;
    }
    if (foundClose === -1) {
      throw new ToonParseError('Unclosed field list "{" in array header', lineNumber);
    }
    const fieldsInner = content.slice(i + 1, foundClose);
    if (fieldsInner.trim().length === 0) {
      throw new ToonParseError('Empty field list "{}" in tabular array header', lineNumber);
    }
    const rawFields = splitDelimitedCells(fieldsInner, delimiter, lineNumber);
    fields = rawFields.map((cell) => parseKeyName(cell, lineNumber));
    i = foundClose + 1;
  }

  if (content[i] !== ':') {
    return null;
  }

  const afterColon = content.slice(i + 1);
  // Strip single separator space after ':' if present (preserves leading tab if tab-delimited)
  const inlineValue = afterColon.startsWith(' ') ? afterColon.slice(1) : afterColon;

  return {
    key,
    length,
    delimiter,
    fields,
    inlineValue,
  };
}

function tryParsePropertyLine(
  content: string,
  lineNumber: number
): { key: string; rawValue: string } | null {
  if (content.startsWith('"')) {
    const parsed = readQuotedString(content, 0, lineNumber);
    let idx = parsed.nextIndex;
    while (idx < content.length && content[idx] === ' ') idx += 1;
    if (content[idx] !== ':') return null;
    const rest = content.slice(idx + 1);
    return {
      key: parsed.value,
      rawValue: rest.startsWith(' ') ? rest.slice(1) : rest,
    };
  }

  // Unquoted key: scan to first unquoted ':'
  let i = 0;
  while (i < content.length) {
    const ch = content[i];
    if (ch === ':') {
      const key = content.slice(0, i).trim();
      if (!key) return null;
      const rest = content.slice(i + 1);
      return {
        key,
        rawValue: rest.startsWith(' ') ? rest.slice(1) : rest,
      };
    }
    if (ch === '"') return null;
    i += 1;
  }
  return null;
}

function preprocessLines(input: string): ParsedLine[] {
  const normalized = input.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawLines = normalized.split('\n');
  const parsed: ParsedLine[] = [];

  for (let idx = 0; idx < rawLines.length; idx += 1) {
    const raw = rawLines[idx];
    if (raw.trim().length === 0) continue;

    let indent = 0;
    while (indent < raw.length && raw[indent] === ' ') {
      indent += 1;
    }
    parsed.push({
      lineNumber: idx + 1,
      indent,
      raw,
      content: raw.slice(indent),
    });
  }

  return parsed;
}

class ToonParser {
  private readonly lines: ParsedLine[];
  private pos = 0;
  private readonly defaultDelimiter: ToonDelimiter;
  private readonly strict: boolean;

  constructor(lines: ParsedLine[], options: ToonDecodeOptions) {
    this.lines = lines;
    this.defaultDelimiter = options.defaultDelimiter ?? ',';
    this.strict = options.strict ?? true;
  }

  parseRoot(): unknown {
    if (this.lines.length === 0) {
      return {};
    }

    const first = this.lines[0];

    // Check root array header (e.g. [3]: a,b,c or [2]{id,name}:)
    const rootHeader = tryParseArrayHeader(
      first.content,
      first.lineNumber,
      this.defaultDelimiter
    );
    if (rootHeader && rootHeader.key === null) {
      this.pos = 1;
      const arr = this.parseArrayBody(rootHeader, first.indent, first.lineNumber);
      if (this.pos < this.lines.length) {
        throw new ToonParseError(
          'Unexpected trailing content after root array',
          this.lines[this.pos].lineNumber
        );
      }
      return arr;
    }

    // Check single-line root primitive (not an array header and not a key:value property)
    if (
      this.lines.length === 1 &&
      !rootHeader &&
      !tryParsePropertyLine(first.content, first.lineNumber)
    ) {
      this.pos = 1;
      return parsePrimitiveToken(first.content, first.lineNumber);
    }

    const obj = this.parseObject(first.indent);
    if (this.pos < this.lines.length) {
      throw new ToonParseError(
        `Unexpected indentation or content: "${this.lines[this.pos].content}"`,
        this.lines[this.pos].lineNumber
      );
    }
    return obj;
  }

  private parseObject(expectedIndent: number): Record<string, unknown> {
    const obj: Record<string, unknown> = {};

    while (this.pos < this.lines.length) {
      const line = this.lines[this.pos];
      if (line.indent < expectedIndent) {
        break;
      }
      if (line.indent > expectedIndent) {
        throw new ToonParseError(
          `Unexpected indentation (expected ${expectedIndent} spaces, found ${line.indent})`,
          line.lineNumber
        );
      }

      this.pos += 1;
      this.parsePropertyIntoObject(line.content, line.indent, line.lineNumber, obj);
    }

    return obj;
  }

  private parsePropertyIntoObject(
    content: string,
    keyIndent: number,
    lineNumber: number,
    target: Record<string, unknown>
  ): void {
    const arrayHeader = tryParseArrayHeader(content, lineNumber, this.defaultDelimiter);
    if (arrayHeader) {
      if (arrayHeader.key === null) {
        throw new ToonParseError('Expected property key before array header', lineNumber);
      }
      target[arrayHeader.key] = this.parseArrayBody(arrayHeader, keyIndent, lineNumber);
      return;
    }

    const prop = tryParsePropertyLine(content, lineNumber);
    if (!prop) {
      throw new ToonParseError(`Invalid property syntax: "${content}"`, lineNumber);
    }

    if (prop.rawValue.trim().length === 0) {
      // Nested object block (or empty object if no deeper indented lines follow)
      if (this.pos < this.lines.length && this.lines[this.pos].indent > keyIndent) {
        const childIndent = this.lines[this.pos].indent;
        target[prop.key] = this.parseObject(childIndent);
      } else {
        target[prop.key] = {};
      }
      return;
    }

    target[prop.key] = parsePrimitiveToken(prop.rawValue, lineNumber);
  }

  private parseArrayBody(
    header: ArrayHeader,
    parentIndent: number,
    headerLineNumber: number
  ): unknown[] {
    // 1. Inline primitive array: key[3]: a,b,c
    if (header.fields === null && header.inlineValue.trim().length > 0) {
      const cells = splitDelimitedCells(
        header.inlineValue,
        header.delimiter,
        headerLineNumber
      );
      if (this.strict && cells.length !== header.length) {
        throw new ToonParseError(
          `Array length mismatch: header declares ${header.length} item(s) but found ${cells.length}`,
          headerLineNumber
        );
      }
      return cells.map((cell) => parsePrimitiveToken(cell, headerLineNumber));
    }

    // 2. Empty array: key[0]:
    if (header.length === 0) {
      return [];
    }

    // 3. Tabular array: key[N]{f1,f2}:
    if (header.fields !== null) {
      const rows: Array<Record<string, unknown>> = [];
      let rowIndent: number | null = null;

      while (this.pos < this.lines.length) {
        const line = this.lines[this.pos];
        if (line.indent <= parentIndent) break;
        if (rowIndent === null) {
          rowIndent = line.indent;
        } else if (line.indent !== rowIndent) {
          break;
        }

        // Stop if we already collected expected rows and this line looks like a sibling key
        if (rows.length === header.length) {
          break;
        }

        this.pos += 1;
        const cells = splitDelimitedCells(line.content, header.delimiter, line.lineNumber);
        if (this.strict && cells.length !== header.fields.length) {
          throw new ToonParseError(
            `Tabular row has ${cells.length} column(s), expected ${header.fields.length} (${header.fields.join(', ')})`,
            line.lineNumber
          );
        }

        const record: Record<string, unknown> = {};
        for (let c = 0; c < header.fields.length; c += 1) {
          record[header.fields[c]] =
            c < cells.length ? parsePrimitiveToken(cells[c], line.lineNumber) : null;
        }
        rows.push(record);
      }

      if (this.strict && rows.length !== header.length) {
        throw new ToonParseError(
          `Tabular array length mismatch: header declares ${header.length} row(s) but found ${rows.length}`,
          headerLineNumber
        );
      }
      return rows;
    }

    // 4. Hyphenated list array:
    //    items[2]:
    //      - ...
    const items: unknown[] = [];
    let itemIndent: number | null = null;

    while (this.pos < this.lines.length) {
      const line = this.lines[this.pos];
      if (line.indent <= parentIndent) break;

      if (itemIndent === null) {
        itemIndent = line.indent;
      } else if (line.indent < itemIndent) {
        break;
      } else if (line.indent > itemIndent) {
        throw new ToonParseError(
          `Unexpected indentation inside array (expected ${itemIndent} spaces, found ${line.indent})`,
          line.lineNumber
        );
      }

      if (line.content !== '-' && !line.content.startsWith('- ')) {
        throw new ToonParseError(
          `Expected list item starting with "- " inside array`,
          line.lineNumber
        );
      }

      this.pos += 1;
      items.push(this.parseListItem(line));
    }

    if (this.strict && items.length !== header.length) {
      throw new ToonParseError(
        `Array length mismatch: header declares ${header.length} item(s) but found ${items.length}`,
        headerLineNumber
      );
    }

    return items;
  }

  private parseListItem(line: ParsedLine): unknown {
    // Bare "-" -> empty object {}
    if (line.content === '-') {
      return {};
    }

    const rest = line.content.slice(2);
    const fieldIndent = line.indent + 2;

    // 1. Nested unnamed array: "- [2]: a,b" or "- [2]{x,y}:"
    const nestedArrayHeader = tryParseArrayHeader(
      rest,
      line.lineNumber,
      this.defaultDelimiter
    );
    if (nestedArrayHeader && nestedArrayHeader.key === null) {
      return this.parseArrayBody(nestedArrayHeader, line.indent, line.lineNumber);
    }

    // 2. Object list item: first property is on the "- " line (either keyed array or key: value)
    const isObjectProp =
      (nestedArrayHeader !== null && nestedArrayHeader.key !== null) ||
      tryParsePropertyLine(rest, line.lineNumber) !== null;

    if (isObjectProp) {
      const obj: Record<string, unknown> = {};
      this.parsePropertyIntoObject(rest, fieldIndent, line.lineNumber, obj);

      // Parse remaining sibling properties of this list item object
      while (this.pos < this.lines.length) {
        const next = this.lines[this.pos];
        if (next.indent <= line.indent) break;
        if (next.indent < fieldIndent) {
          throw new ToonParseError(
            `Unexpected indentation in list item object (expected ${fieldIndent} spaces, found ${next.indent})`,
            next.lineNumber
          );
        }
        if (next.indent > fieldIndent) {
          throw new ToonParseError(
            `Unexpected extra indentation in list item object`,
            next.lineNumber
          );
        }
        this.pos += 1;
        this.parsePropertyIntoObject(next.content, next.indent, next.lineNumber, obj);
      }
      return obj;
    }

    // 3. Primitive list item
    return parsePrimitiveToken(rest, line.lineNumber);
  }
}

/**
 * Decode a TOON (Token-Oriented Object Notation) document back into JavaScript / JSON data.
 */
export function decodeToon(input: string, options: ToonDecodeOptions = {}): unknown {
  const lines = preprocessLines(input);
  const parser = new ToonParser(lines, options);
  return parser.parseRoot();
}

// ---------------------------------------------------------------------------
// Lazy Tiktoken Token Counter (with fast char/4 fallback)
// ---------------------------------------------------------------------------

export type TokenizerEncoding = 'o200k_base' | 'cl100k_base';

const encoderCache = new Map<TokenizerEncoding, Tiktoken>();
const encoderPromises = new Map<TokenizerEncoding, Promise<Tiktoken | null>>();

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

export async function loadTiktokenEncoder(
  encoding: TokenizerEncoding
): Promise<Tiktoken | null> {
  const cached = encoderCache.get(encoding);
  if (cached) return cached;

  const inflight = encoderPromises.get(encoding);
  if (inflight) return inflight;

  const promise = (async (): Promise<Tiktoken | null> => {
    try {
      const [{ Tiktoken: TiktokenCtor }, ranksMod] = await Promise.all([
        import('js-tiktoken/lite'),
        encoding === 'o200k_base'
          ? import('js-tiktoken/ranks/o200k_base')
          : import('js-tiktoken/ranks/cl100k_base'),
      ]);
      const instance = new TiktokenCtor(ranksMod.default);
      encoderCache.set(encoding, instance);
      return instance;
    } catch {
      return null;
    } finally {
      encoderPromises.delete(encoding);
    }
  })();

  encoderPromises.set(encoding, promise);
  return promise;
}

export function countTokens(
  text: string,
  encoding: TokenizerEncoding = 'o200k_base'
): { tokens: number; exact: boolean } {
  if (!text) return { tokens: 0, exact: encoderCache.has(encoding) };
  const enc = encoderCache.get(encoding);
  if (enc) {
    try {
      return { tokens: enc.encode(text, 'all').length, exact: true };
    } catch {
      return { tokens: estimateTokens(text), exact: false };
    }
  }
  return { tokens: estimateTokens(text), exact: false };
}

// ---------------------------------------------------------------------------
// Shared Sample Presets for JSON <-> TOON Converters
// ---------------------------------------------------------------------------

export interface ToonPreset {
  id: 'users' | 'catalog' | 'toolCall' | 'config';
  label: string;
  data: Record<string, unknown>;
}

export const TOON_PRESETS: ToonPreset[] = [
  {
    id: 'users',
    label: 'API Users',
    data: {
      page: 1,
      perPage: 5,
      total: 42,
      users: [
        { id: 101, name: 'Ada Lovelace', email: 'ada@acme.dev', role: 'admin', active: true, plan: 'enterprise' },
        { id: 102, name: 'Grace Hopper', email: 'grace@acme.dev', role: 'engineer', active: true, plan: 'enterprise' },
        { id: 103, name: 'Alan Turing', email: 'alan@acme.dev', role: 'researcher', active: true, plan: 'pro' },
        { id: 104, name: 'Margaret Hamilton', email: 'margaret@acme.dev', role: 'architect', active: true, plan: 'enterprise' },
        { id: 105, name: 'Linus Torvalds', email: 'linus@acme.dev', role: 'maintainer', active: false, plan: 'team' },
      ],
    },
  },
  {
    id: 'catalog',
    label: 'E-Commerce Catalog',
    data: {
      store: 'Northstar Gear',
      currency: 'USD',
      updatedAt: '2026-12-16',
      categories: ['keyboards', 'audio', 'accessories'],
      products: [
        { sku: 'KB-75-PRO', name: 'Tactile 75% Keyboard', price: 169.5, stock: 34, rating: 4.9, featured: true },
        { sku: 'MIC-USB-X', name: 'Studio USB-C Mic', price: 129.0, stock: 18, rating: 4.7, featured: true },
        { sku: 'MAT-WOOL-L', name: 'Merino Desk Mat', price: 42.0, stock: 112, rating: 4.8, featured: false },
        { sku: 'HUB-TB4-8', name: 'Thunderbolt 4 Dock', price: 219.99, stock: 9, rating: 4.6, featured: true },
        { sku: 'CBL-USBC-2M', name: 'Braided 240W Cable', price: 24.0, stock: 260, rating: 4.9, featured: false },
      ],
    },
  },
  {
    id: 'toolCall',
    label: 'LLM Tool Call',
    data: {
      tool: 'search_knowledge_base',
      query: 'rate limits and webhook retries',
      model: 'gpt-4o-2024-08-06',
      latencyMs: 148,
      results: [
        { docId: 'doc_881', title: 'API Rate Limits', score: 0.96, section: 'quotas', tokens: 420 },
        { docId: 'doc_412', title: 'Webhook Exponential Backoff', score: 0.93, section: 'webhooks', tokens: 385 },
        { docId: 'doc_109', title: 'Idempotency Keys', score: 0.87, section: 'reliability', tokens: 290 },
        { docId: 'doc_550', title: 'HTTP 429 Retry-After Headers', score: 0.84, section: 'errors', tokens: 310 },
      ],
    },
  },
  {
    id: 'config',
    label: 'Nested Config',
    data: {
      service: 'billing-api',
      environment: 'production',
      region: 'us-east-1',
      server: {
        host: '0.0.0.0',
        port: 8443,
        tls: true,
        corsOrigins: ['https://app.example.com', 'https://admin.example.com'],
      },
      database: {
        poolMin: 4,
        poolMax: 32,
        statementTimeoutMs: 5000,
        readReplicas: [
          { id: 'rep-1', zone: 'us-east-1a', weight: 50, healthy: true },
          { id: 'rep-2', zone: 'us-east-1b', weight: 50, healthy: true },
        ],
      },
      featureFlags: {
        toonResponses: true,
        strictValidation: true,
        deprecationNote: 'Legacy v1 endpoint: sunsets 2027-01-01, migrate soon',
        betaTiers: ['pro', 'enterprise'],
      },
    },
  },
];
