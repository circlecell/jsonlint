import { useState, useMemo, useCallback, useEffect } from 'react';
import { LazyJsonEditor } from '@/components/react/LazyJsonEditor';

// ============================================================================
// Pure-TypeScript jq-compatible Expression Engine
// ============================================================================

type JqVal = null | boolean | number | string | JqVal[] | { [key: string]: JqVal };

class JqError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JqError';
  }
}

type TokenKind =
  | 'DOT'
  | 'DOTDOT'
  | 'PIPE'
  | 'COMMA'
  | 'SEMI'
  | 'COLON'
  | 'QMARK'
  | 'ALT'
  | 'EQ'
  | 'NEQ'
  | 'LT'
  | 'LTE'
  | 'GT'
  | 'GTE'
  | 'PLUS'
  | 'MINUS'
  | 'STAR'
  | 'SLASH'
  | 'PERCENT'
  | 'LPAREN'
  | 'RPAREN'
  | 'LBRACK'
  | 'RBRACK'
  | 'LBRACE'
  | 'RBRACE'
  | 'NUMBER'
  | 'STRING'
  | 'INTERP_STR'
  | 'IDENT'
  | 'EOF';

interface InterpPart {
  kind: 'lit' | 'expr';
  value: string;
}

interface Token {
  kind: TokenKind;
  value: string;
  pos: number;
  end: number;
  adjacent: boolean;
  interpParts?: InterpPart[];
}

const KEYWORD_STOP_AFTER_DOT = new Set([
  'and',
  'or',
  'then',
  'elif',
  'else',
  'end',
  'catch',
]);

function readJsonEscape(src: string, start: number): { ch: string; next: number } {
  if (start >= src.length) {
    throw new JqError(`Syntax error at column ${start + 1}: unterminated escape sequence.`);
  }
  const c = src[start];
  switch (c) {
    case '"':
      return { ch: '"', next: start + 1 };
    case '\\':
      return { ch: '\\', next: start + 1 };
    case '/':
      return { ch: '/', next: start + 1 };
    case 'b':
      return { ch: '\b', next: start + 1 };
    case 'f':
      return { ch: '\f', next: start + 1 };
    case 'n':
      return { ch: '\n', next: start + 1 };
    case 'r':
      return { ch: '\r', next: start + 1 };
    case 't':
      return { ch: '\t', next: start + 1 };
    case 'u': {
      const hex = src.slice(start + 1, start + 5);
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
        throw new JqError(`Syntax error at column ${start + 1}: invalid \\u escape.`);
      }
      return { ch: String.fromCharCode(parseInt(hex, 16)), next: start + 5 };
    }
    default:
      throw new JqError(`Syntax error at column ${start + 1}: invalid escape "\\${c}".`);
  }
}

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let lastEnd = -1;

  while (i < src.length) {
    const ch = src[i];

    // Whitespace
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    // Comment
    if (ch === '#') {
      while (i < src.length && src[i] !== '\n') i += 1;
      continue;
    }

    const pos = i;
    const adjacent = pos === lastEnd;

    // Two-character operators
    const two = src.slice(i, i + 2);
    if (two === '..') {
      tokens.push({ kind: 'DOTDOT', value: '..', pos, end: i + 2, adjacent });
      i += 2;
      lastEnd = i;
      continue;
    }
    if (two === '//') {
      tokens.push({ kind: 'ALT', value: '//', pos, end: i + 2, adjacent });
      i += 2;
      lastEnd = i;
      continue;
    }
    if (two === '==') {
      tokens.push({ kind: 'EQ', value: '==', pos, end: i + 2, adjacent });
      i += 2;
      lastEnd = i;
      continue;
    }
    if (two === '!=') {
      tokens.push({ kind: 'NEQ', value: '!=', pos, end: i + 2, adjacent });
      i += 2;
      lastEnd = i;
      continue;
    }
    if (two === '<=') {
      tokens.push({ kind: 'LTE', value: '<=', pos, end: i + 2, adjacent });
      i += 2;
      lastEnd = i;
      continue;
    }
    if (two === '>=') {
      tokens.push({ kind: 'GTE', value: '>=', pos, end: i + 2, adjacent });
      i += 2;
      lastEnd = i;
      continue;
    }

    // Single-character punctuation/operators
    const singleMap: Record<string, TokenKind> = {
      '.': 'DOT',
      '|': 'PIPE',
      ',': 'COMMA',
      ';': 'SEMI',
      ':': 'COLON',
      '?': 'QMARK',
      '<': 'LT',
      '>': 'GT',
      '+': 'PLUS',
      '-': 'MINUS',
      '*': 'STAR',
      '/': 'SLASH',
      '%': 'PERCENT',
      '(': 'LPAREN',
      ')': 'RPAREN',
      '[': 'LBRACK',
      ']': 'RBRACK',
      '{': 'LBRACE',
      '}': 'RBRACE',
    };
    if (singleMap[ch]) {
      tokens.push({ kind: singleMap[ch], value: ch, pos, end: i + 1, adjacent });
      i += 1;
      lastEnd = i;
      continue;
    }

    // String literal (with optional \(expr) interpolation)
    if (ch === '"') {
      i += 1;
      let buf = '';
      let hasInterp = false;
      const parts: InterpPart[] = [];

      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\') {
          if (src[i + 1] === '(') {
            hasInterp = true;
            if (buf.length > 0) {
              parts.push({ kind: 'lit', value: buf });
              buf = '';
            }
            i += 2; // skip \(
            let depth = 1;
            const exprStart = i;
            let inSubStr = false;
            while (i < src.length && depth > 0) {
              if (inSubStr) {
                if (src[i] === '\\') {
                  i += 2;
                  continue;
                }
                if (src[i] === '"') inSubStr = false;
              } else {
                if (src[i] === '"') inSubStr = true;
                else if (src[i] === '(') depth += 1;
                else if (src[i] === ')') depth -= 1;
              }
              if (depth > 0) i += 1;
            }
            if (depth !== 0) {
              throw new JqError(`Syntax error at column ${exprStart + 1}: unterminated string interpolation "\\(".`);
            }
            parts.push({ kind: 'expr', value: src.slice(exprStart, i) });
            i += 1; // skip closing )
          } else {
            const esc = readJsonEscape(src, i + 1);
            buf += esc.ch;
            i = esc.next;
          }
        } else {
          buf += src[i];
          i += 1;
        }
      }

      if (i >= src.length || src[i] !== '"') {
        throw new JqError(`Syntax error at column ${pos + 1}: unterminated string literal.`);
      }
      i += 1; // consume closing quote
      lastEnd = i;

      if (hasInterp) {
        if (buf.length > 0) parts.push({ kind: 'lit', value: buf });
        tokens.push({
          kind: 'INTERP_STR',
          value: src.slice(pos, i),
          pos,
          end: i,
          adjacent,
          interpParts: parts,
        });
      } else {
        tokens.push({ kind: 'STRING', value: buf, pos, end: i, adjacent });
      }
      continue;
    }

    // Number literal
    if (/[0-9]/.test(ch)) {
      const start = i;
      while (i < src.length && /[0-9]/.test(src[i])) i += 1;
      if (src[i] === '.' && /[0-9]/.test(src[i + 1] ?? '')) {
        i += 1;
        while (i < src.length && /[0-9]/.test(src[i])) i += 1;
      }
      if (src[i] === 'e' || src[i] === 'E') {
        i += 1;
        if (src[i] === '+' || src[i] === '-') i += 1;
        const expStart = i;
        while (i < src.length && /[0-9]/.test(src[i])) i += 1;
        if (i === expStart) {
          throw new JqError(`Syntax error at column ${start + 1}: invalid numeric exponent.`);
        }
      }
      const rawNum = src.slice(start, i);
      tokens.push({ kind: 'NUMBER', value: rawNum, pos: start, end: i, adjacent });
      lastEnd = i;
      continue;
    }

    // Identifier / Keyword
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      while (i < src.length && /[A-Za-z0-9_]/.test(src[i])) i += 1;
      tokens.push({ kind: 'IDENT', value: src.slice(start, i), pos: start, end: i, adjacent });
      lastEnd = i;
      continue;
    }

    throw new JqError(`Syntax error at column ${pos + 1}: unexpected character "${ch}".`);
  }

  tokens.push({ kind: 'EOF', value: '', pos: src.length, end: src.length, adjacent: false });
  return tokens;
}

// ============================================================================
// AST Definitions
// ============================================================================

type AstNode =
  | { type: 'Identity' }
  | { type: 'Recurse' }
  | { type: 'Literal'; value: JqVal }
  | { type: 'InterpString'; parts: Array<{ kind: 'lit'; text: string } | { kind: 'expr'; ast: AstNode }> }
  | { type: 'Pipe'; left: AstNode; right: AstNode }
  | { type: 'Comma'; items: AstNode[] }
  | { type: 'Alt'; left: AstNode; right: AstNode }
  | { type: 'Binary'; op: string; left: AstNode; right: AstNode }
  | { type: 'Unary'; op: '-'; arg: AstNode }
  | { type: 'Field'; base: AstNode; key: string }
  | { type: 'Index'; base: AstNode; index: AstNode }
  | { type: 'Slice'; base: AstNode; start: AstNode | null; end: AstNode | null }
  | { type: 'Iterate'; base: AstNode }
  | { type: 'Try'; expr: AstNode; catchExpr: AstNode | null }
  | { type: 'ArrayCtor'; expr: AstNode | null }
  | { type: 'ObjectCtor'; entries: Array<{ key: AstNode; value: AstNode }> }
  | {
      type: 'If';
      branches: Array<{ cond: AstNode; thenExpr: AstNode }>;
      elseExpr: AstNode;
    }
  | { type: 'Call'; name: string; args: AstNode[] };

class Parser {
  private tokens: Token[];
  private idx = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.idx + offset, this.tokens.length - 1)];
  }

  private advance(): Token {
    const tok = this.peek();
    if (this.idx < this.tokens.length - 1) this.idx += 1;
    return tok;
  }

  private expect(kind: TokenKind, label?: string): Token {
    const tok = this.peek();
    if (tok.kind !== kind) {
      throw new JqError(
        `Syntax error at column ${tok.pos + 1}: expected ${label ?? kind}, got ${
          tok.kind === 'EOF' ? 'end of expression' : `"${tok.value}"`
        }.`
      );
    }
    return this.advance();
  }

  private isKeyword(word: string, offset = 0): boolean {
    const tok = this.peek(offset);
    return tok.kind === 'IDENT' && tok.value === word;
  }

  parse(): AstNode {
    const expr = this.parsePipe();
    const tail = this.peek();
    if (tail.kind !== 'EOF') {
      throw new JqError(
        `Syntax error at column ${tail.pos + 1}: unexpected token "${tail.value}".`
      );
    }
    return expr;
  }

  private parsePipe(): AstNode {
    let left = this.parseComma();
    while (this.peek().kind === 'PIPE') {
      this.advance();
      const right = this.parseComma();
      left = { type: 'Pipe', left, right };
    }
    return left;
  }

  private parseComma(): AstNode {
    const first = this.parseAlt();
    if (this.peek().kind !== 'COMMA') return first;
    const items: AstNode[] = [first];
    while (this.peek().kind === 'COMMA') {
      this.advance();
      items.push(this.parseAlt());
    }
    return { type: 'Comma', items };
  }

  // Used for object entry values: allows pipes (|) without swallowing entry-separating commas (,)
  private parseObjectValue(): AstNode {
    let left = this.parseAlt();
    while (this.peek().kind === 'PIPE') {
      this.advance();
      const right = this.parseAlt();
      left = { type: 'Pipe', left, right };
    }
    return left;
  }

  private parseAlt(): AstNode {
    let left = this.parseOr();
    while (this.peek().kind === 'ALT') {
      this.advance();
      const right = this.parseOr();
      left = { type: 'Alt', left, right };
    }
    return left;
  }

  private parseOr(): AstNode {
    let left = this.parseAnd();
    while (this.isKeyword('or')) {
      this.advance();
      const right = this.parseAnd();
      left = { type: 'Binary', op: 'or', left, right };
    }
    return left;
  }

  private parseAnd(): AstNode {
    let left = this.parseCmp();
    while (this.isKeyword('and')) {
      this.advance();
      const right = this.parseCmp();
      left = { type: 'Binary', op: 'and', left, right };
    }
    return left;
  }

  private parseCmp(): AstNode {
    let left = this.parseAdd();
    const tok = this.peek();
    if (
      tok.kind === 'EQ' ||
      tok.kind === 'NEQ' ||
      tok.kind === 'LT' ||
      tok.kind === 'LTE' ||
      tok.kind === 'GT' ||
      tok.kind === 'GTE'
    ) {
      this.advance();
      const right = this.parseAdd();
      left = { type: 'Binary', op: tok.value, left, right };
    }
    return left;
  }

  private parseAdd(): AstNode {
    let left = this.parseMul();
    while (this.peek().kind === 'PLUS' || this.peek().kind === 'MINUS') {
      const op = this.advance().value;
      const right = this.parseMul();
      left = { type: 'Binary', op, left, right };
    }
    return left;
  }

  private parseMul(): AstNode {
    let left = this.parseUnary();
    while (
      this.peek().kind === 'STAR' ||
      this.peek().kind === 'SLASH' ||
      this.peek().kind === 'PERCENT'
    ) {
      const op = this.advance().value;
      const right = this.parseUnary();
      left = { type: 'Binary', op, left, right };
    }
    return left;
  }

  private parseUnary(): AstNode {
    if (this.peek().kind === 'MINUS') {
      this.advance();
      return { type: 'Unary', op: '-', arg: this.parseUnary() };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): AstNode {
    let node = this.parsePrimary();

    while (true) {
      const tok = this.peek();

      if (tok.kind === 'QMARK') {
        this.advance();
        node = { type: 'Try', expr: node, catchExpr: null };
        continue;
      }

      if (tok.kind === 'DOT') {
        const next = this.peek(1);
        if (
          next.kind === 'IDENT' &&
          (next.adjacent || !KEYWORD_STOP_AFTER_DOT.has(next.value))
        ) {
          this.advance(); // .
          const fieldTok = this.advance();
          node = { type: 'Field', base: node, key: fieldTok.value };
          continue;
        }
        if (next.kind === 'STRING') {
          this.advance(); // .
          const strTok = this.advance();
          node = { type: 'Field', base: node, key: strTok.value };
          continue;
        }
        break;
      }

      if (tok.kind === 'LBRACK') {
        this.advance(); // [
        if (this.peek().kind === 'RBRACK') {
          this.advance();
          node = { type: 'Iterate', base: node };
          continue;
        }
        if (this.peek().kind === 'COLON') {
          this.advance(); // :
          const endExpr = this.peek().kind === 'RBRACK' ? null : this.parsePipe();
          this.expect('RBRACK', '"]"');
          node = { type: 'Slice', base: node, start: null, end: endExpr };
          continue;
        }
        const firstExpr = this.parsePipe();
        if (this.peek().kind === 'COLON') {
          this.advance(); // :
          const endExpr = this.peek().kind === 'RBRACK' ? null : this.parsePipe();
          this.expect('RBRACK', '"]"');
          node = { type: 'Slice', base: node, start: firstExpr, end: endExpr };
          continue;
        }
        this.expect('RBRACK', '"]"');
        node = { type: 'Index', base: node, index: firstExpr };
        continue;
      }

      break;
    }

    return node;
  }

  private parsePrimary(): AstNode {
    const tok = this.peek();

    if (tok.kind === 'DOTDOT') {
      this.advance();
      return { type: 'Recurse' };
    }

    if (tok.kind === 'DOT') {
      this.advance();
      const next = this.peek();
      if (
        next.kind === 'IDENT' &&
        (next.adjacent || !KEYWORD_STOP_AFTER_DOT.has(next.value))
      ) {
        const keyTok = this.advance();
        return { type: 'Field', base: { type: 'Identity' }, key: keyTok.value };
      }
      if (next.kind === 'STRING') {
        const keyTok = this.advance();
        return { type: 'Field', base: { type: 'Identity' }, key: keyTok.value };
      }
      return { type: 'Identity' };
    }

    if (tok.kind === 'NUMBER') {
      this.advance();
      return { type: 'Literal', value: Number(tok.value) };
    }

    if (tok.kind === 'STRING') {
      this.advance();
      return { type: 'Literal', value: tok.value };
    }

    if (tok.kind === 'INTERP_STR' && tok.interpParts) {
      this.advance();
      const parts = tok.interpParts.map((part) => {
        if (part.kind === 'lit') {
          return { kind: 'lit' as const, text: part.value };
        }
        const subTokens = tokenize(part.value);
        const subAst = new Parser(subTokens).parse();
        return { kind: 'expr' as const, ast: subAst };
      });
      return { type: 'InterpString', parts };
    }

    if (tok.kind === 'LPAREN') {
      this.advance();
      const inner = this.parsePipe();
      this.expect('RPAREN', '")"');
      return inner;
    }

    if (tok.kind === 'LBRACK') {
      this.advance();
      if (this.peek().kind === 'RBRACK') {
        this.advance();
        return { type: 'ArrayCtor', expr: null };
      }
      const inner = this.parsePipe();
      this.expect('RBRACK', '"]"');
      return { type: 'ArrayCtor', expr: inner };
    }

    if (tok.kind === 'LBRACE') {
      return this.parseObjectCtor();
    }

    if (this.isKeyword('if')) {
      return this.parseIf();
    }

    if (this.isKeyword('try')) {
      this.advance();
      const tryExpr = this.parsePostfix();
      let catchExpr: AstNode | null = null;
      if (this.isKeyword('catch')) {
        this.advance();
        catchExpr = this.parsePostfix();
      }
      return { type: 'Try', expr: tryExpr, catchExpr };
    }

    if (tok.kind === 'IDENT') {
      if (tok.value === 'true') {
        this.advance();
        return { type: 'Literal', value: true };
      }
      if (tok.value === 'false') {
        this.advance();
        return { type: 'Literal', value: false };
      }
      if (tok.value === 'null') {
        this.advance();
        return { type: 'Literal', value: null };
      }

      const name = this.advance().value;
      const args: AstNode[] = [];
      if (this.peek().kind === 'LPAREN') {
        this.advance();
        if (this.peek().kind !== 'RPAREN') {
          args.push(this.parsePipe());
          while (this.peek().kind === 'SEMI') {
            this.advance();
            args.push(this.parsePipe());
          }
        }
        this.expect('RPAREN', '")"');
      }
      return { type: 'Call', name, args };
    }

    throw new JqError(
      `Syntax error at column ${tok.pos + 1}: unexpected ${
        tok.kind === 'EOF' ? 'end of expression' : `token "${tok.value}"`
      }.`
    );
  }

  private parseObjectCtor(): AstNode {
    this.expect('LBRACE', '"{"');
    const entries: Array<{ key: AstNode; value: AstNode }> = [];

    if (this.peek().kind === 'RBRACE') {
      this.advance();
      return { type: 'ObjectCtor', entries };
    }

    while (true) {
      const tok = this.peek();
      let keyNode: AstNode;
      let valNode: AstNode;

      if (tok.kind === 'LPAREN') {
        this.advance();
        keyNode = this.parsePipe();
        this.expect('RPAREN', '")"');
        this.expect('COLON', '":"');
        valNode = this.parseObjectValue();
      } else if (tok.kind === 'STRING') {
        this.advance();
        keyNode = { type: 'Literal', value: tok.value };
        if (this.peek().kind === 'COLON') {
          this.advance();
          valNode = this.parseObjectValue();
        } else {
          valNode = { type: 'Field', base: { type: 'Identity' }, key: tok.value };
        }
      } else if (tok.kind === 'INTERP_STR') {
        keyNode = this.parsePrimary();
        this.expect('COLON', '":"');
        valNode = this.parseObjectValue();
      } else if (tok.kind === 'IDENT') {
        this.advance();
        keyNode = { type: 'Literal', value: tok.value };
        if (this.peek().kind === 'COLON') {
          this.advance();
          valNode = this.parseObjectValue();
        } else {
          // Shorthand {id, name} => {id: .id, name: .name}
          valNode = { type: 'Field', base: { type: 'Identity' }, key: tok.value };
        }
      } else {
        throw new JqError(
          `Syntax error at column ${tok.pos + 1}: expected object key, got "${tok.value || 'EOF'}".`
        );
      }

      entries.push({ key: keyNode, value: valNode });

      if (this.peek().kind === 'COMMA') {
        this.advance();
        if (this.peek().kind === 'RBRACE') break;
      } else {
        break;
      }
    }

    this.expect('RBRACE', '"}"');
    return { type: 'ObjectCtor', entries };
  }

  private parseIf(): AstNode {
    this.advance(); // 'if'
    const branches: Array<{ cond: AstNode; thenExpr: AstNode }> = [];
    const firstCond = this.parsePipe();
    if (!this.isKeyword('then')) {
      const t = this.peek();
      throw new JqError(`Syntax error at column ${t.pos + 1}: expected "then" after "if" condition.`);
    }
    this.advance(); // 'then'
    const firstThen = this.parsePipe();
    branches.push({ cond: firstCond, thenExpr: firstThen });

    while (this.isKeyword('elif')) {
      this.advance();
      const c = this.parsePipe();
      if (!this.isKeyword('then')) {
        const t = this.peek();
        throw new JqError(`Syntax error at column ${t.pos + 1}: expected "then" after "elif" condition.`);
      }
      this.advance();
      const th = this.parsePipe();
      branches.push({ cond: c, thenExpr: th });
    }

    let elseExpr: AstNode = { type: 'Identity' };
    if (this.isKeyword('else')) {
      this.advance();
      elseExpr = this.parsePipe();
    }

    if (!this.isKeyword('end')) {
      const t = this.peek();
      throw new JqError(`Syntax error at column ${t.pos + 1}: expected "end" to close "if" expression.`);
    }
    this.advance();

    return { type: 'If', branches, elseExpr };
  }
}

// ============================================================================
// jq Semantics & Runtime Helpers
// ============================================================================

function isObj(v: JqVal): v is { [key: string]: JqVal } {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isTruthy(v: JqVal): boolean {
  return v !== false && v !== null;
}

function jqType(v: JqVal): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}

function jqClone<T extends JqVal>(v: T): T {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((item) => jqClone(item)) as T;
  const out: { [key: string]: JqVal } = {};
  for (const [k, val] of Object.entries(v)) {
    out[k] = jqClone(val);
  }
  return out as T;
}

function jqEqual(a: JqVal, b: JqVal): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== typeof b) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!jqEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (const k of ka) {
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
      if (!jqEqual(a[k], b[k])) return false;
    }
    return true;
  }
  return false;
}

function jqTypeRank(v: JqVal): number {
  if (v === null) return 0;
  if (typeof v === 'boolean') return 1;
  if (typeof v === 'number') return 2;
  if (typeof v === 'string') return 3;
  if (Array.isArray(v)) return 4;
  return 5;
}

function jqCompare(a: JqVal, b: JqVal): number {
  const ra = jqTypeRank(a);
  const rb = jqTypeRank(b);
  if (ra !== rb) return ra - rb;
  if (a === null) return 0;
  if (typeof a === 'boolean' && typeof b === 'boolean') {
    return a === b ? 0 : a ? 1 : -1;
  }
  if (typeof a === 'number' && typeof b === 'number') {
    return a < b ? -1 : a > b ? 1 : 0;
  }
  if (typeof a === 'string' && typeof b === 'string') {
    return a < b ? -1 : a > b ? 1 : 0;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const len = Math.min(a.length, b.length);
    for (let i = 0; i < len; i += 1) {
      const c = jqCompare(a[i], b[i]);
      if (c !== 0) return c;
    }
    return a.length - b.length;
  }
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a).sort();
    const kb = Object.keys(b).sort();
    const keyCmp = jqCompare(ka, kb);
    if (keyCmp !== 0) return keyCmp;
    for (const k of ka) {
      const vc = jqCompare(a[k], b[k]);
      if (vc !== 0) return vc;
    }
    return 0;
  }
  return 0;
}

function jqContains(a: JqVal, b: JqVal): boolean {
  if (jqType(a) !== jqType(b)) {
    throw new JqError(`${jqType(a)} and ${jqType(b)} cannot have their containment checked.`);
  }
  if (typeof a === 'string' && typeof b === 'string') {
    return a.includes(b);
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return b.every((bItem) => a.some((aItem) => {
      if (jqType(aItem) !== jqType(bItem)) return false;
      return jqContains(aItem, bItem);
    }));
  }
  if (isObj(a) && isObj(b)) {
    return Object.entries(b).every(([k, bv]) => {
      if (!Object.prototype.hasOwnProperty.call(a, k)) return false;
      if (jqType(a[k]) !== jqType(bv)) return false;
      return jqContains(a[k], bv);
    });
  }
  return jqEqual(a, b);
}

function jqDeepMergeObjects(
  a: { [k: string]: JqVal },
  b: { [k: string]: JqVal }
): { [k: string]: JqVal } {
  const out = jqClone(a);
  for (const [k, bv] of Object.entries(b)) {
    if (Object.prototype.hasOwnProperty.call(out, k) && isObj(out[k]) && isObj(bv)) {
      out[k] = jqDeepMergeObjects(out[k] as { [key: string]: JqVal }, bv);
    } else {
      out[k] = jqClone(bv);
    }
  }
  return out;
}

function jqAdd(a: JqVal, b: JqVal): JqVal {
  if (a === null) return jqClone(b);
  if (b === null) return jqClone(a);
  if (typeof a === 'number' && typeof b === 'number') return a + b;
  if (typeof a === 'string' && typeof b === 'string') return a + b;
  if (Array.isArray(a) && Array.isArray(b)) return [...jqClone(a), ...jqClone(b)];
  if (isObj(a) && isObj(b)) return { ...jqClone(a), ...jqClone(b) };
  throw new JqError(`${jqType(a)} and ${jqType(b)} cannot be added.`);
}

function jqSub(a: JqVal, b: JqVal): JqVal {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.filter((item) => !b.some((rem) => jqEqual(item, rem))).map((item) => jqClone(item));
  }
  throw new JqError(`${jqType(a)} and ${jqType(b)} cannot be subtracted.`);
}

function jqMul(a: JqVal, b: JqVal): JqVal {
  if (typeof a === 'number' && typeof b === 'number') return a * b;
  if (typeof a === 'string' && typeof b === 'number') {
    const n = Math.floor(b);
    return n <= 0 ? null : a.repeat(n);
  }
  if (typeof a === 'number' && typeof b === 'string') {
    const n = Math.floor(a);
    return n <= 0 ? null : b.repeat(n);
  }
  if (isObj(a) && isObj(b)) return jqDeepMergeObjects(a, b);
  throw new JqError(`${jqType(a)} and ${jqType(b)} cannot be multiplied.`);
}

function jqDiv(a: JqVal, b: JqVal): JqVal {
  if (typeof a === 'number' && typeof b === 'number') {
    if (b === 0) throw new JqError('Division by zero.');
    return a / b;
  }
  if (typeof a === 'string' && typeof b === 'string') {
    return a.split(b);
  }
  throw new JqError(`${jqType(a)} and ${jqType(b)} cannot be divided.`);
}

function jqMod(a: JqVal, b: JqVal): JqVal {
  if (typeof a === 'number' && typeof b === 'number') {
    if (b === 0) throw new JqError('Modulo by zero.');
    return Math.trunc(a) % Math.trunc(b);
  }
  throw new JqError(`${jqType(a)} and ${jqType(b)} cannot be divided (remainder).`);
}

function jqToString(v: JqVal): string {
  return typeof v === 'string' ? v : JSON.stringify(v);
}

function resolveSliceBounds(
  len: number,
  startVal: JqVal | null,
  endVal: JqVal | null
): [number, number] {
  let s = 0;
  let e = len;
  if (startVal !== null) {
    if (typeof startVal !== 'number') {
      throw new JqError(`Slice start index must be a number, got ${jqType(startVal)}.`);
    }
    s = Math.trunc(startVal);
    if (s < 0) s = Math.max(0, len + s);
  }
  if (endVal !== null) {
    if (typeof endVal !== 'number') {
      throw new JqError(`Slice end index must be a number, got ${jqType(endVal)}.`);
    }
    e = Math.trunc(endVal);
    if (e < 0) e = Math.max(0, len + e);
  }
  s = Math.max(0, Math.min(len, s));
  e = Math.max(s, Math.min(len, e));
  return [s, e];
}

function jqRecurse(v: JqVal, out: JqVal[], budget: { ops: number }): void {
  if (++budget.ops > 50000) {
    throw new JqError('Evaluation limit exceeded (expression produced too many values).');
  }
  out.push(v);
  if (Array.isArray(v)) {
    for (const item of v) jqRecurse(item, out, budget);
  } else if (isObj(v)) {
    for (const val of Object.values(v)) jqRecurse(val, out, budget);
  }
}

function jqCollectPaths(
  v: JqVal,
  prefix: Array<string | number>,
  out: Array<{ path: Array<string | number>; value: JqVal }>,
  budget: { ops: number }
): void {
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i += 1) {
      if (++budget.ops > 50000) throw new JqError('Path enumeration limit exceeded.');
      const next = [...prefix, i];
      out.push({ path: next, value: v[i] });
      jqCollectPaths(v[i], next, out, budget);
    }
  } else if (isObj(v)) {
    for (const [k, val] of Object.entries(v)) {
      if (++budget.ops > 50000) throw new JqError('Path enumeration limit exceeded.');
      const next = [...prefix, k];
      out.push({ path: next, value: val });
      jqCollectPaths(val, next, out, budget);
    }
  }
}

function jqFlatten(arr: JqVal[], depth: number): JqVal[] {
  const out: JqVal[] = [];
  for (const item of arr) {
    if (Array.isArray(item) && depth > 0) {
      out.push(...jqFlatten(item, depth - 1));
    } else {
      out.push(item);
    }
  }
  return out;
}

type PathSegment = string | number | { slice: [number, number] };

function getAtPath(root: JqVal, path: Array<string | number>): JqVal {
  let cur: JqVal = root;
  for (const seg of path) {
    if (typeof seg === 'string') {
      if (isObj(cur) && Object.prototype.hasOwnProperty.call(cur, seg)) {
        cur = cur[seg];
      } else {
        return null;
      }
    } else {
      if (Array.isArray(cur)) {
        const idx = seg < 0 ? cur.length + seg : seg;
        cur = idx >= 0 && idx < cur.length ? cur[idx] : null;
      } else {
        return null;
      }
    }
  }
  return cur;
}

function evalPaths(node: AstNode, input: JqVal, budget: { ops: number }): PathSegment[][] {
  switch (node.type) {
    case 'Identity':
      return [[]];
    case 'Field': {
      const basePaths = evalPaths(node.base, input, budget);
      return basePaths.map((p) => [...p, node.key]);
    }
    case 'Index': {
      const basePaths = evalPaths(node.base, input, budget);
      const idxVals = evalAst(node.index, input, budget);
      const out: PathSegment[][] = [];
      for (const p of basePaths) {
        const target = p.every((s): s is string | number => typeof s !== 'object')
          ? getAtPath(input, p)
          : null;
        for (const iv of idxVals) {
          if (typeof iv === 'string') {
            out.push([...p, iv]);
          } else if (typeof iv === 'number') {
            const idx =
              Array.isArray(target) && iv < 0 ? target.length + Math.trunc(iv) : Math.trunc(iv);
            out.push([...p, idx]);
          } else {
            throw new JqError(`Invalid path index type: ${jqType(iv)}.`);
          }
        }
      }
      return out;
    }
    case 'Slice': {
      const basePaths = evalPaths(node.base, input, budget);
      const starts = node.start ? evalAst(node.start, input, budget) : [null];
      const ends = node.end ? evalAst(node.end, input, budget) : [null];
      const out: PathSegment[][] = [];
      for (const p of basePaths) {
        const target = p.every((s): s is string | number => typeof s !== 'object')
          ? getAtPath(input, p)
          : null;
        const len = Array.isArray(target) ? target.length : 0;
        for (const s of starts) {
          for (const e of ends) {
            const [lo, hi] = resolveSliceBounds(len, s, e);
            out.push([...p, { slice: [lo, hi] }]);
          }
        }
      }
      return out;
    }
    case 'Iterate': {
      const basePaths = evalPaths(node.base, input, budget);
      const out: PathSegment[][] = [];
      for (const p of basePaths) {
        if (!p.every((s): s is string | number => typeof s !== 'object')) continue;
        const target = getAtPath(input, p);
        if (Array.isArray(target)) {
          for (let i = 0; i < target.length; i += 1) {
            out.push([...p, i]);
          }
        } else if (isObj(target)) {
          for (const k of Object.keys(target)) {
            out.push([...p, k]);
          }
        } else {
          throw new JqError(`Cannot iterate over ${jqType(target)}.`);
        }
      }
      return out;
    }
    case 'Comma': {
      const out: PathSegment[][] = [];
      for (const item of node.items) {
        out.push(...evalPaths(item, input, budget));
      }
      return out;
    }
    case 'Pipe': {
      const leftPaths = evalPaths(node.left, input, budget);
      const out: PathSegment[][] = [];
      for (const lp of leftPaths) {
        if (!lp.every((s): s is string | number => typeof s !== 'object')) continue;
        const subVal = getAtPath(input, lp);
        const rightPaths = evalPaths(node.right, subVal, budget);
        for (const rp of rightPaths) {
          out.push([...lp, ...rp]);
        }
      }
      return out;
    }
    case 'Call': {
      if (node.name === 'select' && node.args.length === 1) {
        const conds = evalAst(node.args[0], input, budget);
        return conds.some(isTruthy) ? [[]] : [];
      }
      throw new JqError(`Invalid path expression in del/path: ${node.name}.`);
    }
    case 'Try': {
      try {
        return evalPaths(node.expr, input, budget);
      } catch {
        return [];
      }
    }
    default:
      throw new JqError('Invalid path expression for del() or path().');
  }
}

function deletePaths(root: JqVal, paths: PathSegment[][]): JqVal {
  if (paths.some((p) => p.length === 0)) {
    return null;
  }

  const cloned = jqClone(root);

  // Group deletions by parent path so array removals happen from highest index down
  const byParent = new Map<string, { parentPath: Array<string | number>; leaves: PathSegment[] }>();
  for (const p of paths) {
    const parentRaw = p.slice(0, -1);
    if (!parentRaw.every((s): s is string | number => typeof s !== 'object')) continue;
    const key = JSON.stringify(parentRaw);
    const leaf = p[p.length - 1];
    const bucket = byParent.get(key) ?? { parentPath: parentRaw, leaves: [] };
    bucket.leaves.push(leaf);
    byParent.set(key, bucket);
  }

  // Process deeper paths first
  const entries = Array.from(byParent.values()).sort(
    (a, b) => b.parentPath.length - a.parentPath.length
  );

  for (const { parentPath, leaves } of entries) {
    const parent = getAtPath(cloned, parentPath);
    if (isObj(parent)) {
      for (const leaf of leaves) {
        if (typeof leaf === 'string') {
          delete parent[leaf];
        }
      }
    } else if (Array.isArray(parent)) {
      const indicesToRemove = new Set<number>();
      for (const leaf of leaves) {
        if (typeof leaf === 'number' && leaf >= 0 && leaf < parent.length) {
          indicesToRemove.add(leaf);
        } else if (typeof leaf === 'object' && leaf.slice) {
          const [lo, hi] = leaf.slice;
          for (let i = lo; i < hi && i < parent.length; i += 1) {
            indicesToRemove.add(i);
          }
        }
      }
      const sortedDesc = Array.from(indicesToRemove).sort((a, b) => b - a);
      for (const idx of sortedDesc) {
        parent.splice(idx, 1);
      }
    }
  }

  return cloned;
}

function evalAst(node: AstNode, input: JqVal, budget: { ops: number }): JqVal[] {
  if (++budget.ops > 50000) {
    throw new JqError('Evaluation limit exceeded (too many operations).');
  }

  switch (node.type) {
    case 'Identity':
      return [input];

    case 'Recurse': {
      const out: JqVal[] = [];
      jqRecurse(input, out, budget);
      return out;
    }

    case 'Literal':
      return [node.value];

    case 'InterpString': {
      let partials: string[] = [''];
      for (const part of node.parts) {
        if (part.kind === 'lit') {
          partials = partials.map((s) => s + part.text);
        } else {
          const vals = evalAst(part.ast, input, budget);
          const next: string[] = [];
          for (const s of partials) {
            for (const v of vals) {
              next.push(s + jqToString(v));
            }
          }
          partials = next;
        }
      }
      return partials;
    }

    case 'Pipe': {
      const leftVals = evalAst(node.left, input, budget);
      const out: JqVal[] = [];
      for (const lv of leftVals) {
        out.push(...evalAst(node.right, lv, budget));
      }
      return out;
    }

    case 'Comma': {
      const out: JqVal[] = [];
      for (const item of node.items) {
        out.push(...evalAst(item, input, budget));
      }
      return out;
    }

    case 'Alt': {
      const leftVals = evalAst(node.left, input, budget).filter(isTruthy);
      if (leftVals.length > 0) return leftVals;
      return evalAst(node.right, input, budget);
    }

    case 'Unary': {
      const vals = evalAst(node.arg, input, budget);
      return vals.map((v) => {
        if (typeof v !== 'number') {
          throw new JqError(`Cannot negate ${jqType(v)}.`);
        }
        return -v;
      });
    }

    case 'Binary': {
      const leftVals = evalAst(node.left, input, budget);
      if (node.op === 'and') {
        const out: JqVal[] = [];
        for (const lv of leftVals) {
          if (!isTruthy(lv)) {
            out.push(false);
          } else {
            const rightVals = evalAst(node.right, input, budget);
            for (const rv of rightVals) out.push(isTruthy(rv));
          }
        }
        return out;
      }
      if (node.op === 'or') {
        const out: JqVal[] = [];
        for (const lv of leftVals) {
          if (isTruthy(lv)) {
            out.push(true);
          } else {
            const rightVals = evalAst(node.right, input, budget);
            for (const rv of rightVals) out.push(isTruthy(rv));
          }
        }
        return out;
      }

      const rightVals = evalAst(node.right, input, budget);
      const out: JqVal[] = [];
      for (const lv of leftVals) {
        for (const rv of rightVals) {
          switch (node.op) {
            case '==':
              out.push(jqEqual(lv, rv));
              break;
            case '!=':
              out.push(!jqEqual(lv, rv));
              break;
            case '<':
              out.push(jqCompare(lv, rv) < 0);
              break;
            case '<=':
              out.push(jqCompare(lv, rv) <= 0);
              break;
            case '>':
              out.push(jqCompare(lv, rv) > 0);
              break;
            case '>=':
              out.push(jqCompare(lv, rv) >= 0);
              break;
            case '+':
              out.push(jqAdd(lv, rv));
              break;
            case '-':
              out.push(jqSub(lv, rv));
              break;
            case '*':
              out.push(jqMul(lv, rv));
              break;
            case '/':
              out.push(jqDiv(lv, rv));
              break;
            case '%':
              out.push(jqMod(lv, rv));
              break;
            default:
              throw new JqError(`Unsupported operator "${node.op}".`);
          }
        }
      }
      return out;
    }

    case 'Field': {
      const bases = evalAst(node.base, input, budget);
      const out: JqVal[] = [];
      for (const b of bases) {
        if (b === null) {
          out.push(null);
        } else if (isObj(b)) {
          out.push(Object.prototype.hasOwnProperty.call(b, node.key) ? b[node.key] : null);
        } else {
          throw new JqError(`Cannot index ${jqType(b)} with string "${node.key}".`);
        }
      }
      return out;
    }

    case 'Index': {
      const bases = evalAst(node.base, input, budget);
      const indices = evalAst(node.index, input, budget);
      const out: JqVal[] = [];
      for (const b of bases) {
        for (const idx of indices) {
          if (b === null) {
            out.push(null);
          } else if (Array.isArray(b)) {
            if (typeof idx !== 'number') {
              throw new JqError(`Cannot index array with ${jqType(idx)}.`);
            }
            const i = Math.trunc(idx);
            const norm = i < 0 ? b.length + i : i;
            out.push(norm >= 0 && norm < b.length ? b[norm] : null);
          } else if (isObj(b)) {
            if (typeof idx !== 'string') {
              throw new JqError(`Cannot index object with ${jqType(idx)}.`);
            }
            out.push(Object.prototype.hasOwnProperty.call(b, idx) ? b[idx] : null);
          } else {
            throw new JqError(`Cannot index ${jqType(b)} with ${jqType(idx)}.`);
          }
        }
      }
      return out;
    }

    case 'Slice': {
      const bases = evalAst(node.base, input, budget);
      const starts = node.start ? evalAst(node.start, input, budget) : [null];
      const ends = node.end ? evalAst(node.end, input, budget) : [null];
      const out: JqVal[] = [];
      for (const b of bases) {
        for (const s of starts) {
          for (const e of ends) {
            if (b === null) {
              out.push(null);
            } else if (Array.isArray(b)) {
              const [lo, hi] = resolveSliceBounds(b.length, s, e);
              out.push(b.slice(lo, hi));
            } else if (typeof b === 'string') {
              const chars = Array.from(b);
              const [lo, hi] = resolveSliceBounds(chars.length, s, e);
              out.push(chars.slice(lo, hi).join(''));
            } else {
              throw new JqError(`Cannot slice ${jqType(b)}.`);
            }
          }
        }
      }
      return out;
    }

    case 'Iterate': {
      const bases = evalAst(node.base, input, budget);
      const out: JqVal[] = [];
      for (const b of bases) {
        if (Array.isArray(b)) {
          out.push(...b);
        } else if (isObj(b)) {
          out.push(...Object.values(b));
        } else {
          throw new JqError(`Cannot iterate over ${jqType(b)} (${JSON.stringify(b)}).`);
        }
      }
      return out;
    }

    case 'Try': {
      try {
        return evalAst(node.expr, input, budget);
      } catch (err) {
        if (node.catchExpr) {
          const msg = err instanceof Error ? err.message : String(err);
          return evalAst(node.catchExpr, msg, budget);
        }
        return [];
      }
    }

    case 'ArrayCtor': {
      if (!node.expr) return [[]];
      return [evalAst(node.expr, input, budget)];
    }

    case 'ObjectCtor': {
      let results: Array<{ [key: string]: JqVal }> = [{}];
      for (const entry of node.entries) {
        const keys = evalAst(entry.key, input, budget);
        const vals = evalAst(entry.value, input, budget);
        const next: Array<{ [key: string]: JqVal }> = [];
        for (const obj of results) {
          for (const k of keys) {
            if (typeof k !== 'string') {
              throw new JqError(`Cannot use ${jqType(k)} as object key.`);
            }
            for (const v of vals) {
              next.push({ ...obj, [k]: v });
            }
          }
        }
        results = next;
      }
      return results;
    }

    case 'If': {
      const runBranches = (
        branchIdx: number,
        val: JqVal
      ): JqVal[] => {
        if (branchIdx >= node.branches.length) {
          return evalAst(node.elseExpr, val, budget);
        }
        const { cond, thenExpr } = node.branches[branchIdx];
        const condVals = evalAst(cond, val, budget);
        const out: JqVal[] = [];
        for (const cv of condVals) {
          if (isTruthy(cv)) {
            out.push(...evalAst(thenExpr, val, budget));
          } else {
            out.push(...runBranches(branchIdx + 1, val));
          }
        }
        return out;
      };
      return runBranches(0, input);
    }

    case 'Call':
      return evalCall(node.name, node.args, input, budget);
  }
}

function evalCall(
  name: string,
  args: AstNode[],
  input: JqVal,
  budget: { ops: number }
): JqVal[] {
  const expectArgs = (min: number, max = min) => {
    if (args.length < min || args.length > max) {
      throw new JqError(
        min === max
          ? `${name}() expects ${min} argument${min === 1 ? '' : 's'}, got ${args.length}.`
          : `${name}() expects ${min} to ${max} arguments, got ${args.length}.`
      );
    }
  };

  switch (name) {
    case 'empty':
      expectArgs(0);
      return [];

    case 'not':
      expectArgs(0);
      return [!isTruthy(input)];

    case 'values':
      expectArgs(0);
      return input !== null ? [input] : [];

    case 'scalars':
      expectArgs(0);
      return !Array.isArray(input) && !isObj(input) ? [input] : [];

    case 'arrays':
      expectArgs(0);
      return Array.isArray(input) ? [input] : [];

    case 'objects':
      expectArgs(0);
      return isObj(input) ? [input] : [];

    case 'strings':
      expectArgs(0);
      return typeof input === 'string' ? [input] : [];

    case 'numbers':
      expectArgs(0);
      return typeof input === 'number' ? [input] : [];

    case 'booleans':
      expectArgs(0);
      return typeof input === 'boolean' ? [input] : [];

    case 'nulls':
      expectArgs(0);
      return input === null ? [input] : [];

    case 'select': {
      expectArgs(1);
      const conds = evalAst(args[0], input, budget);
      const out: JqVal[] = [];
      for (const c of conds) {
        if (isTruthy(c)) out.push(input);
      }
      return out;
    }

    case 'map': {
      expectArgs(1);
      if (Array.isArray(input)) {
        const out: JqVal[] = [];
        for (const item of input) {
          out.push(...evalAst(args[0], item, budget));
        }
        return [out];
      }
      if (isObj(input)) {
        const out: JqVal[] = [];
        for (const val of Object.values(input)) {
          out.push(...evalAst(args[0], val, budget));
        }
        return [out];
      }
      throw new JqError(`Cannot iterate over ${jqType(input)} in map().`);
    }

    case 'map_values': {
      expectArgs(1);
      if (Array.isArray(input)) {
        const out: JqVal[] = [];
        for (const item of input) {
          const res = evalAst(args[0], item, budget);
          if (res.length > 0) out.push(res[0]);
        }
        return [out];
      }
      if (isObj(input)) {
        const out: { [k: string]: JqVal } = {};
        for (const [k, val] of Object.entries(input)) {
          const res = evalAst(args[0], val, budget);
          if (res.length > 0) out[k] = res[0];
        }
        return [out];
      }
      throw new JqError(`Cannot iterate over ${jqType(input)} in map_values().`);
    }

    case 'keys':
    case 'keys_unsorted': {
      expectArgs(0);
      if (Array.isArray(input)) {
        return [input.map((_, idx) => idx)];
      }
      if (isObj(input)) {
        const ks = Object.keys(input);
        return [name === 'keys' ? ks.sort() : ks];
      }
      throw new JqError(`${jqType(input)} has no keys.`);
    }

    case 'length': {
      expectArgs(0);
      if (input === null) return [0];
      if (typeof input === 'string') return [Array.from(input).length];
      if (Array.isArray(input)) return [input.length];
      if (isObj(input)) return [Object.keys(input).length];
      if (typeof input === 'number') return [Math.abs(input)];
      throw new JqError(`${jqType(input)} has no length.`);
    }

    case 'type':
      expectArgs(0);
      return [jqType(input)];

    case 'has': {
      expectArgs(1);
      const keys = evalAst(args[0], input, budget);
      return keys.map((k) => {
        if (isObj(input)) {
          if (typeof k !== 'string') {
            throw new JqError(`Cannot check whether object has a ${jqType(k)} key.`);
          }
          return Object.prototype.hasOwnProperty.call(input, k);
        }
        if (Array.isArray(input)) {
          if (typeof k !== 'number') {
            throw new JqError(`Cannot check whether array has a ${jqType(k)} key.`);
          }
          const idx = Math.trunc(k);
          return idx >= 0 && idx < input.length;
        }
        throw new JqError(`Cannot check whether ${jqType(input)} has a key.`);
      });
    }

    case 'in': {
      expectArgs(1);
      const targets = evalAst(args[0], input, budget);
      return targets.map((target) => {
        if (isObj(target) && typeof input === 'string') {
          return Object.prototype.hasOwnProperty.call(target, input);
        }
        if (Array.isArray(target) && typeof input === 'number') {
          const idx = Math.trunc(input);
          return idx >= 0 && idx < target.length;
        }
        throw new JqError(`Cannot check if ${jqType(input)} is in ${jqType(target)}.`);
      });
    }

    case 'del': {
      expectArgs(1);
      const paths = evalPaths(args[0], input, budget);
      return [deletePaths(input, paths)];
    }

    case 'path': {
      expectArgs(1);
      const paths = evalPaths(args[0], input, budget);
      return paths.map((p) =>
        p.map((seg) => (typeof seg === 'object' ? { start: seg.slice[0], end: seg.slice[1] } : seg))
      );
    }

    case 'sort': {
      expectArgs(0);
      if (!Array.isArray(input)) throw new JqError(`Cannot sort ${jqType(input)}.`);
      return [[...input].sort(jqCompare)];
    }

    case 'sort_by': {
      expectArgs(1);
      if (!Array.isArray(input)) throw new JqError(`Cannot sort ${jqType(input)}.`);
      const decorated = input.map((item, idx) => ({
        item,
        idx,
        key: evalAst(args[0], item, budget),
      }));
      decorated.sort((a, b) => {
        const cmp = jqCompare(a.key, b.key);
        return cmp !== 0 ? cmp : a.idx - b.idx;
      });
      return [decorated.map((d) => d.item)];
    }

    case 'reverse': {
      expectArgs(0);
      if (!Array.isArray(input)) throw new JqError(`Cannot reverse ${jqType(input)}.`);
      return [[...input].reverse()];
    }

    case 'unique': {
      expectArgs(0);
      if (!Array.isArray(input)) throw new JqError(`Cannot unique ${jqType(input)}.`);
      const sorted = [...input].sort(jqCompare);
      const out: JqVal[] = [];
      for (const item of sorted) {
        if (out.length === 0 || !jqEqual(out[out.length - 1], item)) {
          out.push(item);
        }
      }
      return [out];
    }

    case 'unique_by': {
      expectArgs(1);
      if (!Array.isArray(input)) throw new JqError(`Cannot unique_by ${jqType(input)}.`);
      const decorated = input.map((item, idx) => ({
        item,
        idx,
        key: evalAst(args[0], item, budget),
      }));
      decorated.sort((a, b) => {
        const cmp = jqCompare(a.key, b.key);
        return cmp !== 0 ? cmp : a.idx - b.idx;
      });
      const out: JqVal[] = [];
      let prevKey: JqVal[] | null = null;
      for (const d of decorated) {
        if (prevKey === null || jqCompare(prevKey, d.key) !== 0) {
          out.push(d.item);
          prevKey = d.key;
        }
      }
      return [out];
    }

    case 'group_by': {
      expectArgs(1);
      if (!Array.isArray(input)) throw new JqError(`Cannot group_by ${jqType(input)}.`);
      const decorated = input.map((item, idx) => ({
        item,
        idx,
        key: evalAst(args[0], item, budget),
      }));
      decorated.sort((a, b) => {
        const cmp = jqCompare(a.key, b.key);
        return cmp !== 0 ? cmp : a.idx - b.idx;
      });
      const groups: JqVal[][] = [];
      let prevKey: JqVal[] | null = null;
      for (const d of decorated) {
        if (prevKey === null || jqCompare(prevKey, d.key) !== 0) {
          groups.push([d.item]);
          prevKey = d.key;
        } else {
          groups[groups.length - 1].push(d.item);
        }
      }
      return [groups];
    }

    case 'flatten': {
      expectArgs(0, 1);
      if (!Array.isArray(input)) throw new JqError(`Cannot flatten ${jqType(input)}.`);
      if (args.length === 0) {
        return [jqFlatten(input, Number.POSITIVE_INFINITY)];
      }
      const depths = evalAst(args[0], input, budget);
      return depths.map((d) => {
        if (typeof d !== 'number' || d < 0) {
          throw new JqError('flatten(depth) requires a non-negative number.');
        }
        return jqFlatten(input, Math.trunc(d));
      });
    }

    case 'add': {
      expectArgs(0);
      if (!Array.isArray(input)) throw new JqError(`Cannot iterate over ${jqType(input)} in add.`);
      if (input.length === 0) return [null];
      let acc: JqVal = input[0];
      for (let i = 1; i < input.length; i += 1) {
        acc = jqAdd(acc, input[i]);
      }
      return [acc];
    }

    case 'min':
    case 'max': {
      expectArgs(0);
      if (!Array.isArray(input)) throw new JqError(`Cannot compute ${name} of ${jqType(input)}.`);
      if (input.length === 0) return [null];
      let best = input[0];
      for (let i = 1; i < input.length; i += 1) {
        const cmp = jqCompare(input[i], best);
        if ((name === 'min' && cmp < 0) || (name === 'max' && cmp > 0)) {
          best = input[i];
        }
      }
      return [best];
    }

    case 'min_by':
    case 'max_by': {
      expectArgs(1);
      if (!Array.isArray(input)) throw new JqError(`Cannot compute ${name} of ${jqType(input)}.`);
      if (input.length === 0) return [null];
      let bestItem = input[0];
      let bestKey = evalAst(args[0], bestItem, budget);
      for (let i = 1; i < input.length; i += 1) {
        const k = evalAst(args[0], input[i], budget);
        const cmp = jqCompare(k, bestKey);
        if ((name === 'min_by' && cmp < 0) || (name === 'max_by' && cmp > 0)) {
          bestItem = input[i];
          bestKey = k;
        }
      }
      return [bestItem];
    }

    case 'first': {
      expectArgs(0, 1);
      if (args.length === 0) {
        if (Array.isArray(input)) return [input.length > 0 ? input[0] : null];
        throw new JqError(`Cannot index ${jqType(input)} in first.`);
      }
      const res = evalAst(args[0], input, budget);
      return res.length > 0 ? [res[0]] : [];
    }

    case 'last': {
      expectArgs(0, 1);
      if (args.length === 0) {
        if (Array.isArray(input)) return [input.length > 0 ? input[input.length - 1] : null];
        throw new JqError(`Cannot index ${jqType(input)} in last.`);
      }
      const res = evalAst(args[0], input, budget);
      return res.length > 0 ? [res[res.length - 1]] : [];
    }

    case 'to_entries': {
      expectArgs(0);
      if (isObj(input)) {
        return [Object.entries(input).map(([key, value]) => ({ key, value }))];
      }
      if (Array.isArray(input)) {
        return [input.map((value, key) => ({ key, value }))];
      }
      throw new JqError(`${jqType(input)} has no entries (to_entries expects object or array).`);
    }

    case 'from_entries': {
      expectArgs(0);
      if (!Array.isArray(input)) {
        throw new JqError(`from_entries expects an array of {key, value} objects, got ${jqType(input)}.`);
      }
      const out: { [k: string]: JqVal } = {};
      for (const item of input) {
        if (!isObj(item)) {
          throw new JqError(`from_entries element must be an object, got ${jqType(item)}.`);
        }
        const keyVal =
          item.key ?? item.Key ?? item.name ?? item.Name ?? item.k;
        if (typeof keyVal !== 'string') {
          throw new JqError('from_entries object must have a string "key" (or "name") field.');
        }
        const val =
          Object.prototype.hasOwnProperty.call(item, 'value')
            ? item.value
            : Object.prototype.hasOwnProperty.call(item, 'Value')
              ? item.Value
              : Object.prototype.hasOwnProperty.call(item, 'v')
                ? item.v
                : null;
        out[keyVal] = val;
      }
      return [out];
    }

    case 'with_entries': {
      expectArgs(1);
      if (!isObj(input)) {
        throw new JqError(`with_entries expects an object, got ${jqType(input)}.`);
      }
      const entries = Object.entries(input).map(([key, value]) => ({ key, value }));
      const mapped: JqVal[] = [];
      for (const entry of entries) {
        mapped.push(...evalAst(args[0], entry, budget));
      }
      return evalCall('from_entries', [], mapped, budget);
    }

    case 'contains': {
      expectArgs(1);
      const targets = evalAst(args[0], input, budget);
      return targets.map((t) => jqContains(input, t));
    }

    case 'inside': {
      expectArgs(1);
      const targets = evalAst(args[0], input, budget);
      return targets.map((t) => jqContains(t, input));
    }

    case 'startswith':
    case 'endswith': {
      expectArgs(1);
      if (typeof input !== 'string') {
        throw new JqError(`${name}() requires string input, got ${jqType(input)}.`);
      }
      const targets = evalAst(args[0], input, budget);
      return targets.map((t) => {
        if (typeof t !== 'string') {
          throw new JqError(`${name}() argument must be a string, got ${jqType(t)}.`);
        }
        return name === 'startswith' ? input.startsWith(t) : input.endsWith(t);
      });
    }

    case 'ltrimstr':
    case 'rtrimstr': {
      expectArgs(1);
      if (typeof input !== 'string') return [input];
      const targets = evalAst(args[0], input, budget);
      return targets.map((t) => {
        if (typeof t !== 'string') return input;
        if (name === 'ltrimstr') {
          return input.startsWith(t) ? input.slice(t.length) : input;
        }
        return input.endsWith(t) && t.length > 0 ? input.slice(0, -t.length) : input;
      });
    }

    case 'split': {
      expectArgs(1);
      if (typeof input !== 'string') {
        throw new JqError(`split() requires string input, got ${jqType(input)}.`);
      }
      const seps = evalAst(args[0], input, budget);
      return seps.map((sep) => {
        if (typeof sep !== 'string') {
          throw new JqError(`split() separator must be a string, got ${jqType(sep)}.`);
        }
        return sep === '' ? Array.from(input) : input.split(sep);
      });
    }

    case 'join': {
      expectArgs(1);
      if (!Array.isArray(input)) {
        throw new JqError(`join() requires array input, got ${jqType(input)}.`);
      }
      const seps = evalAst(args[0], input, budget);
      return seps.map((sep) => {
        if (typeof sep !== 'string') {
          throw new JqError(`join() separator must be a string, got ${jqType(sep)}.`);
        }
        return input
          .map((el) => {
            if (el === null) return '';
            if (typeof el === 'string' || typeof el === 'number' || typeof el === 'boolean') {
              return String(el);
            }
            throw new JqError(`Cannot join array containing ${jqType(el)}.`);
          })
          .join(sep);
      });
    }

    case 'ascii_downcase': {
      expectArgs(0);
      if (typeof input !== 'string') {
        throw new JqError(`ascii_downcase requires string input, got ${jqType(input)}.`);
      }
      return [input.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32))];
    }

    case 'ascii_upcase': {
      expectArgs(0);
      if (typeof input !== 'string') {
        throw new JqError(`ascii_upcase requires string input, got ${jqType(input)}.`);
      }
      return [input.replace(/[a-z]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 32))];
    }

    case 'tostring':
      expectArgs(0);
      return [jqToString(input)];

    case 'tonumber': {
      expectArgs(0);
      if (typeof input === 'number') return [input];
      if (typeof input === 'string') {
        const trimmed = input.trim();
        if (trimmed === '') throw new JqError('Cannot parse empty string as number.');
        const num = Number(trimmed);
        if (!Number.isFinite(num)) {
          throw new JqError(`Cannot parse "${input}" as number.`);
        }
        return [num];
      }
      throw new JqError(`${jqType(input)} cannot be parsed as a number.`);
    }

    case 'paths': {
      expectArgs(0, 1);
      const collected: Array<{ path: Array<string | number>; value: JqVal }> = [];
      jqCollectPaths(input, [], collected, budget);
      if (args.length === 0) {
        return collected.map((c) => c.path);
      }
      const out: JqVal[] = [];
      for (const c of collected) {
        const res = evalAst(args[0], c.value, budget);
        if (res.some(isTruthy)) out.push(c.path);
      }
      return out;
    }

    case 'leaf_paths': {
      expectArgs(0);
      const collected: Array<{ path: Array<string | number>; value: JqVal }> = [];
      jqCollectPaths(input, [], collected, budget);
      return collected
        .filter((c) => !Array.isArray(c.value) && !isObj(c.value))
        .map((c) => c.path);
    }

    case 'any':
    case 'all': {
      expectArgs(0, 1);
      if (!Array.isArray(input)) {
        throw new JqError(`${name}() requires array input, got ${jqType(input)}.`);
      }
      const checkItem = (item: JqVal) =>
        args.length === 0
          ? isTruthy(item)
          : evalAst(args[0], item, budget).some(isTruthy);
      return [name === 'any' ? input.some(checkItem) : input.every(checkItem)];
    }

    case 'range': {
      expectArgs(1, 2);
      if (args.length === 1) {
        const ends = evalAst(args[0], input, budget);
        const out: JqVal[] = [];
        for (const e of ends) {
          if (typeof e !== 'number') throw new JqError('range() requires number arguments.');
          for (let i = 0; i < e; i += 1) {
            if (++budget.ops > 50000) throw new JqError('range() exceeded limit.');
            out.push(i);
          }
        }
        return out;
      }
      const starts = evalAst(args[0], input, budget);
      const ends = evalAst(args[1], input, budget);
      const out: JqVal[] = [];
      for (const s of starts) {
        for (const e of ends) {
          if (typeof s !== 'number' || typeof e !== 'number') {
            throw new JqError('range() requires number arguments.');
          }
          for (let i = s; i < e; i += 1) {
            if (++budget.ops > 50000) throw new JqError('range() exceeded limit.');
            out.push(i);
          }
        }
      }
      return out;
    }

    case 'limit': {
      expectArgs(2);
      const ns = evalAst(args[0], input, budget);
      const out: JqVal[] = [];
      for (const n of ns) {
        if (typeof n !== 'number' || n < 0) {
          throw new JqError('limit(n; expr) requires a non-negative number.');
        }
        const vals = evalAst(args[1], input, budget);
        out.push(...vals.slice(0, Math.trunc(n)));
      }
      return out;
    }

    case 'floor':
    case 'ceil':
    case 'round':
    case 'abs': {
      expectArgs(0);
      if (typeof input !== 'number') {
        throw new JqError(`${name} requires number input, got ${jqType(input)}.`);
      }
      if (name === 'floor') return [Math.floor(input)];
      if (name === 'ceil') return [Math.ceil(input)];
      if (name === 'round') return [Math.round(input)];
      return [Math.abs(input)];
    }

    case 'test': {
      expectArgs(1, 2);
      if (typeof input !== 'string') {
        throw new JqError(`test() requires string input, got ${jqType(input)}.`);
      }
      const patterns = evalAst(args[0], input, budget);
      const flagsList = args[1] ? evalAst(args[1], input, budget) : [''];
      const out: JqVal[] = [];
      for (const p of patterns) {
        if (typeof p !== 'string') throw new JqError('test() pattern must be a string.');
        for (const f of flagsList) {
          if (typeof f !== 'string') throw new JqError('test() flags must be a string.');
          try {
            out.push(new RegExp(p, f).test(input));
          } catch (err) {
            throw new JqError(
              `Invalid regex in test(): ${err instanceof Error ? err.message : String(err)}`
            );
          }
        }
      }
      return out;
    }

    default:
      throw new JqError(`Unknown jq filter or function "${name}/${args.length}".`);
  }
}

function sortKeysDeep(val: JqVal): JqVal {
  if (Array.isArray(val)) return val.map(sortKeysDeep);
  if (isObj(val)) {
    const out: { [k: string]: JqVal } = {};
    for (const k of Object.keys(val).sort()) {
      out[k] = sortKeysDeep(val[k]);
    }
    return out;
  }
  return val;
}

export function runJqExpression(expression: string, input: JqVal): JqVal[] {
  const trimmed = expression.trim();
  if (!trimmed) {
    throw new JqError('Enter a jq expression (for example "." or ".users[] | select(.active)").');
  }
  const tokens = tokenize(trimmed);
  const ast = new Parser(tokens).parse();
  return evalAst(ast, input, { ops: 0 });
}

// ============================================================================
// Sample Data & Interactive Recipes
// ============================================================================

const DEFAULT_SAMPLE_JSON = JSON.stringify(
  {
    company: 'Acme Cloud',
    users: [
      { id: 1, name: 'Ada Lovelace', email: 'ada@acme.dev', role: 'admin', active: true, logins: 48 },
      { id: 2, name: 'Grace Hopper', email: 'grace@acme.dev', role: 'engineer', active: true, logins: 92 },
      { id: 3, name: 'Alan Turing', email: 'alan@research.org', role: 'engineer', active: false, logins: 14 },
      { id: 4, name: 'Margaret Hamilton', email: 'margaret@acme.dev', role: 'admin', active: true, logins: 67 },
      { id: 5, name: 'Ken Thompson', email: 'ken@systems.io', role: 'analyst', active: true, logins: 31 },
    ],
    products: [
      { sku: 'PRO-01', name: 'API Gateway Pro', price: 79, inStock: true, tags: ['cloud', 'api', 'networking'] },
      { sku: 'OBS-02', name: 'Log Streamer', price: 29, inStock: true, tags: ['logs', 'observability', 'cloud'] },
      { sku: 'SEC-03', name: 'WAF Shield', price: 149, inStock: false, tags: ['security', 'networking'] },
      { sku: 'DB-04', name: 'Edge KV Store', price: 49, inStock: true, tags: ['storage', 'edge', 'cloud'] },
    ],
  },
  null,
  2
);

const EVENTS_SAMPLE_JSON = JSON.stringify(
  {
    service: 'checkout-api',
    events: [
      { id: 'ev_1', status: 200, latencyMs: 42, path: '/cart', user: { id: 'u1', tier: 'pro' } },
      { id: 'ev_2', status: 502, latencyMs: 1840, path: '/pay', user: { id: 'u2', tier: 'enterprise' } },
      { id: 'ev_3', status: 201, latencyMs: 88, path: '/pay', user: { id: 'u3', tier: 'free' } },
      { id: 'ev_4', status: 500, latencyMs: 920, path: '/refund', user: { id: 'u2', tier: 'enterprise' } },
    ],
  },
  null,
  2
);

interface JqRecipe {
  label: string;
  expr: string;
  raw?: boolean;
  compact?: boolean;
  description: string;
}

const RECIPES: JqRecipe[] = [
  {
    label: 'Filter active users',
    expr: '.users[] | select(.active)',
    description: 'Stream only users where active == true',
  },
  {
    label: 'Extract emails',
    expr: '.users[] | .email',
    raw: true,
    description: 'Extract email addresses (great with -r raw output)',
  },
  {
    label: 'Group by role',
    expr: '.users | group_by(.role) | map({role: .[0].role, count: length, members: map(.name)})',
    description: 'Group users by role and summarize each group',
  },
  {
    label: 'Sort by price',
    expr: '.products | sort_by(.price) | reverse | map({sku, name, price})',
    description: 'Sort products descending by price using shorthand object syntax',
  },
  {
    label: 'Reshape objects',
    expr: '.users | map({id, name, domain: (.email | split("@")[1])})',
    description: 'Build new objects with shorthand keys and computed fields',
  },
  {
    label: 'Flatten nested tags',
    expr: '[.products[].tags] | flatten | unique',
    description: 'Collect, flatten, and deduplicate all product tags',
  },
  {
    label: 'Sum prices',
    expr: '[.products[] | select(.inStock) | .price] | add',
    description: 'Sum the prices of all in-stock products',
  },
  {
    label: 'Delete field',
    expr: '.users | map(del(.logins, .active))',
    description: 'Remove fields cleanly with del()',
  },
];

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

export function JqPlaygroundTool() {
  const [jsonInput, setJsonInput] = useState<string>(DEFAULT_SAMPLE_JSON);
  const [expression, setExpression] = useState<string>('.users[] | select(.active)');
  const [rawOutput, setRawOutput] = useState<boolean>(false);
  const [compactOutput, setCompactOutput] = useState<boolean>(false);
  const [sortKeys, setSortKeys] = useState<boolean>(false);
  const [showCheatsheet, setShowCheatsheet] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  const [hydrated, setHydrated] = useState<boolean>(false);

  useEffect(() => {
    setHydrated(true);
  }, []);

  const evaluation = useMemo(() => {
    const trimmedJson = jsonInput.trim();
    if (!trimmedJson) {
      return {
        status: 'empty' as const,
        outputText: '',
        count: 0,
        durationMs: 0,
        error: null as string | null,
      };
    }

    let parsed: JqVal;
    try {
      parsed = JSON.parse(trimmedJson) as JqVal;
    } catch (err) {
      return {
        status: 'invalid-json' as const,
        outputText: '',
        count: 0,
        durationMs: 0,
        error: `Input JSON error: ${err instanceof Error ? err.message : 'Invalid JSON'}`,
      };
    }

    const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
    try {
      const results = runJqExpression(expression, parsed);
      const formattedItems = results.map((item) => {
        const prepared = sortKeys ? sortKeysDeep(item) : item;
        if (rawOutput && typeof prepared === 'string') {
          return prepared;
        }
        return compactOutput ? JSON.stringify(prepared) : JSON.stringify(prepared, null, 2);
      });
      const end = typeof performance !== 'undefined' ? performance.now() : Date.now();
      return {
        status: 'ok' as const,
        outputText: formattedItems.join('\n'),
        count: results.length,
        durationMs: Math.max(0.1, end - start),
        error: null as string | null,
      };
    } catch (err) {
      return {
        status: 'jq-error' as const,
        outputText: '',
        count: 0,
        durationMs: 0,
        error: err instanceof Error ? err.message : 'Invalid jq expression',
      };
    }
  }, [jsonInput, expression, rawOutput, compactOutput, sortKeys]);

  const handleApplyRecipe = (recipe: JqRecipe) => {
    setExpression(recipe.expr);
    if (recipe.raw !== undefined) setRawOutput(recipe.raw);
    else setRawOutput(false);
    if (recipe.compact !== undefined) setCompactOutput(recipe.compact);
  };

  const handleCopy = useCallback(async () => {
    if (!evaluation.outputText) return;
    const ok = await copyTextFallback(evaluation.outputText);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  }, [evaluation.outputText]);

  const handleDownload = useCallback(() => {
    if (!evaluation.outputText) return;
    const ext = rawOutput ? 'txt' : compactOutput && evaluation.count > 1 ? 'jsonl' : 'json';
    const mime = rawOutput ? 'text/plain;charset=utf-8' : 'application/json;charset=utf-8';
    const blob = new Blob([evaluation.outputText], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `jq-output.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  }, [evaluation.outputText, evaluation.count, rawOutput, compactOutput]);

  return (
    <div className="space-y-3">
      {/* jq Expression Input Bar */}
      <div
        className="p-3 rounded-lg border space-y-2.5"
        style={{
          background: 'var(--bg-secondary)',
          borderColor: 'var(--border-primary)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="jq-filter-input"
            className="text-xs font-semibold uppercase tracking-wider"
            style={{ color: 'var(--text-muted)' }}
          >
            jq Filter Expression
          </label>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label
              className="inline-flex items-center gap-1.5 cursor-pointer select-none"
              style={{ color: 'var(--text-secondary)' }}
              title="Output raw strings without JSON quotes (-r / --raw-output)"
            >
              <input
                type="checkbox"
                checked={rawOutput}
                onChange={(e) => setRawOutput(e.target.checked)}
                className="rounded cursor-pointer"
              />
              <code className="font-mono font-semibold">-r</code>
              <span>Raw output</span>
            </label>
            <label
              className="inline-flex items-center gap-1.5 cursor-pointer select-none"
              style={{ color: 'var(--text-secondary)' }}
              title="Compact single-line JSON output (-c / --compact-output)"
            >
              <input
                type="checkbox"
                checked={compactOutput}
                onChange={(e) => setCompactOutput(e.target.checked)}
                className="rounded cursor-pointer"
              />
              <code className="font-mono font-semibold">-c</code>
              <span>Compact</span>
            </label>
            <label
              className="inline-flex items-center gap-1.5 cursor-pointer select-none"
              style={{ color: 'var(--text-secondary)' }}
              title="Sort object keys alphabetically (-S / --sort-keys)"
            >
              <input
                type="checkbox"
                checked={sortKeys}
                onChange={(e) => setSortKeys(e.target.checked)}
                className="rounded cursor-pointer"
              />
              <code className="font-mono font-semibold">-S</code>
              <span>Sort keys</span>
            </label>
          </div>
        </div>

        <div
          className="flex items-center rounded-lg border overflow-hidden focus-within:ring-2 focus-within:ring-accent-blue/50"
          style={{
            background: 'var(--bg-tertiary)',
            borderColor:
              evaluation.status === 'jq-error' ? 'var(--accent-red)' : 'var(--border-primary)',
          }}
        >
          <span
            className="px-3 py-2.5 text-xs font-mono font-semibold select-none shrink-0 border-r"
            style={{
              color: 'var(--accent-blue)',
              borderColor: 'var(--border-primary)',
              background: 'var(--bg-secondary)',
            }}
          >
            jq {rawOutput ? '-r ' : ''}
            {compactOutput ? '-c ' : ''}
            {sortKeys ? '-S ' : ''}
          </span>
          <input
            id="jq-filter-input"
            type="text"
            value={expression}
            onChange={(e) => setExpression(e.target.value)}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            placeholder=".users[] | select(.active) | {id, name}"
            className="flex-1 px-3 py-2.5 font-mono text-sm bg-transparent focus:outline-none min-w-0"
            style={{ color: 'var(--text-primary)' }}
          />
          {expression && (
            <button
              type="button"
              onClick={() => setExpression('.')}
              className="px-2.5 py-1.5 text-xs mr-1 rounded hover:bg-[var(--bg-secondary)] cursor-pointer"
              style={{ color: 'var(--text-muted)' }}
              title="Reset to identity filter (.)"
            >
              Reset
            </button>
          )}
        </div>

        {/* Clickable jq Recipe Pills */}
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="text-xs font-medium mr-0.5" style={{ color: 'var(--text-muted)' }}>
            Recipes:
          </span>
          {RECIPES.map((recipe) => {
            const active = expression.trim() === recipe.expr;
            return (
              <button
                key={recipe.label}
                type="button"
                onClick={() => handleApplyRecipe(recipe)}
                title={`${recipe.description}\n${recipe.expr}`}
                className="px-2.5 py-1 text-xs rounded-full transition-colors cursor-pointer"
                style={{
                  background: active ? 'var(--accent-primary)' : 'var(--bg-tertiary)',
                  color: active ? '#ffffff' : 'var(--text-secondary)',
                  border: active
                    ? '1px solid var(--accent-primary)'
                    : '1px solid var(--border-primary)',
                }}
              >
                {recipe.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Status / Error Banner */}
      {evaluation.error && (
        <div
          className="px-3.5 py-2.5 rounded-lg text-sm font-mono animate-fade-in"
          style={{
            background: 'rgba(239, 68, 68, 0.1)',
            color: 'var(--accent-red)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
          }}
        >
          {evaluation.error}
        </div>
      )}

      {/* Dual Editors: Input JSON & Live Output */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="min-w-0">
          <div className="editor-panel-header">
            <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
              Input JSON
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setJsonInput(DEFAULT_SAMPLE_JSON);
                  setExpression('.users[] | select(.active)');
                }}
                className="btn-inline"
              >
                Users &amp; Products
              </button>
              <button
                type="button"
                onClick={() => {
                  setJsonInput(EVENTS_SAMPLE_JSON);
                  setExpression('.events[] | select(.status >= 500) | {id, path, latencyMs}');
                }}
                className="btn-inline"
              >
                API Events
              </button>
            </div>
          </div>
          <div
            className={`editor-container ${
              evaluation.status === 'invalid-json' ? 'invalid' : ''
            }`}
          >
            <LazyJsonEditor
              value={jsonInput}
              onChange={setJsonInput}
              height="400px"
              language="json"
              onDrop={setJsonInput}
            />
          </div>
        </div>

        <div className="min-w-0">
          <div className="editor-panel-header">
            <div className="flex items-center gap-2">
              <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
                jq Output
              </label>
              {evaluation.status === 'ok' && (
                <span
                  className="text-[11px] font-mono px-2 py-0.5 rounded-full"
                  style={{
                    background: 'var(--status-valid-bg)',
                    color: 'var(--accent-green)',
                  }}
                >
                  {evaluation.count} {evaluation.count === 1 ? 'result' : 'results'}
                  {hydrated ? ` • ${evaluation.durationMs.toFixed(1)} ms` : ''}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleCopy}
                disabled={!evaluation.outputText}
                className="btn-inline"
              >
                {copied ? 'Copied!' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                disabled={!evaluation.outputText}
                className="btn-inline"
              >
                Download
              </button>
            </div>
          </div>
          <div
            className={`editor-container ${
              evaluation.status === 'ok'
                ? 'valid'
                : evaluation.status === 'jq-error'
                  ? 'invalid'
                  : ''
            }`}
          >
            <LazyJsonEditor
              value={evaluation.outputText}
              readOnly
              height="400px"
              language={rawOutput ? 'plaintext' : 'json'}
            />
          </div>
        </div>
      </div>

      {/* Bottom Action Bar */}
      <div
        className="flex flex-wrap items-center gap-2 p-3 rounded-lg border"
        style={{
          background: 'var(--bg-secondary)',
          borderColor: 'var(--border-primary)',
        }}
      >
        <button
          type="button"
          onClick={() => setShowCheatsheet((prev) => !prev)}
          className="btn btn-secondary !py-1.5 !px-3 !text-xs"
        >
          {showCheatsheet ? 'Hide jq Cheat Sheet' : 'Show jq Cheat Sheet'}
        </button>

        <button
          type="button"
          onClick={handleCopy}
          disabled={!evaluation.outputText}
          className="btn btn-primary !py-1.5 !px-3.5 !text-xs disabled:opacity-50"
        >
          {copied ? 'Copied!' : 'Copy Output'}
        </button>

        <button
          type="button"
          onClick={() => {
            setJsonInput('');
            setExpression('.');
          }}
          className="btn btn-secondary !py-1.5 !px-3 !text-xs ml-auto"
        >
          Clear
        </button>
      </div>

      {/* Collapsible Built-in Cheat Sheet */}
      {showCheatsheet && (
        <div className="card p-4 text-xs space-y-3 animate-fade-in">
          <div className="font-semibold text-sm" style={{ color: 'var(--text-primary)' }}>
            Supported jq Syntax &amp; Built-in Functions
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <div className="font-semibold mb-1.5" style={{ color: 'var(--accent-blue)' }}>
                Selectors &amp; Pipes
              </div>
              <ul className="space-y-1 font-mono" style={{ color: 'var(--text-secondary)' }}>
                <li><code>.</code> — identity</li>
                <li><code>.foo.bar</code>, <code>.foo?</code> — field / optional</li>
                <li><code>.[0]</code>, <code>.[-1]</code>, <code>.[1:3]</code> — index / slice</li>
                <li><code>.[]</code>, <code>..</code> — iterate / recursive descent</li>
                <li><code>a | b</code>, <code>a, b</code> — pipe / stream comma</li>
                <li><code>[expr]</code>, <code>{'{id, name, k: .v}'}</code> — constructors</li>
              </ul>
            </div>
            <div>
              <div className="font-semibold mb-1.5" style={{ color: 'var(--accent-green)' }}>
                Array &amp; Object Builtins
              </div>
              <ul className="space-y-1 font-mono" style={{ color: 'var(--text-secondary)' }}>
                <li><code>select(cond)</code>, <code>map(expr)</code></li>
                <li><code>keys</code>, <code>keys_unsorted</code>, <code>values</code>, <code>has("k")</code></li>
                <li><code>del(.k)</code>, <code>length</code>, <code>type</code>, <code>empty</code></li>
                <li><code>sort</code>, <code>sort_by(e)</code>, <code>reverse</code></li>
                <li><code>unique</code>, <code>unique_by(e)</code>, <code>group_by(e)</code></li>
                <li><code>flatten</code>, <code>add</code>, <code>min</code>/<code>max</code>, <code>first</code>/<code>last</code></li>
              </ul>
            </div>
            <div>
              <div className="font-semibold mb-1.5" style={{ color: 'var(--accent-amber)' }}>
                Strings, Logic &amp; Paths
              </div>
              <ul className="space-y-1 font-mono" style={{ color: 'var(--text-secondary)' }}>
                <li><code>to_entries</code>, <code>from_entries</code>, <code>with_entries(e)</code></li>
                <li><code>contains(x)</code>, <code>startswith(s)</code>, <code>endswith(s)</code></li>
                <li><code>split(s)</code>, <code>join(s)</code>, <code>ascii_downcase</code>/<code>upcase</code></li>
                <li><code>tostring</code>, <code>tonumber</code>, <code>paths</code>, <code>leaf_paths</code></li>
                <li><code>== != &lt; &lt;= &gt; &gt;=</code>, <code>and</code>, <code>or</code>, <code>not</code>, <code>//</code></li>
                <li><code>if c then a else b end</code>, <code>+ - * / %</code></li>
              </ul>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
