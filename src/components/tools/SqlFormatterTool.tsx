import {
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import copy from 'copy-to-clipboard';
import { LazyJsonEditor } from '@/components/react/LazyJsonEditor';

export type SqlDialect =
  | 'standard'
  | 'postgresql'
  | 'mysql'
  | 'sqlite'
  | 'bigquery'
  | 'tsql';

export type IndentOption = '2' | '4' | 'tab';
export type KeywordCase = 'upper' | 'lower' | 'preserve';
export type CommaStyle = 'trailing' | 'leading';

export interface SqlFormatOptions {
  dialect: SqlDialect;
  indent: IndentOption;
  keywordCase: KeywordCase;
  commaStyle: CommaStyle;
}

type SqlTokenType =
  | 'word'
  | 'string'
  | 'quoted_ident'
  | 'number'
  | 'line_comment'
  | 'block_comment'
  | 'operator'
  | 'lparen'
  | 'rparen'
  | 'lbracket'
  | 'rbracket'
  | 'comma'
  | 'semicolon'
  | 'dot'
  | 'placeholder';

interface SqlToken {
  type: SqlTokenType;
  value: string;
  upper: string;
  line: number;
  precededByNewline: boolean;
  precededBySpace: boolean;
}

interface SqlTokenizeResult {
  tokens: SqlToken[];
  warnings: string[];
  statementCount: number;
}

const DIALECT_LABELS: Record<SqlDialect, string> = {
  standard: 'Standard SQL',
  postgresql: 'PostgreSQL',
  mysql: 'MySQL',
  sqlite: 'SQLite',
  bigquery: 'BigQuery',
  tsql: 'T-SQL (SQL Server)',
};

const SAMPLES: Record<
  string,
  { label: string; dialect: SqlDialect; sql: string }
> = {
  analyticsCte: {
    label: 'Analytics CTE + Window',
    dialect: 'postgresql',
    sql: `-- Monthly revenue cohort ranking with CTE and window functions
with monthly_revenue as (select date_trunc('month', o.created_at)::date as revenue_month, o.customer_id, sum(o.total_cents) / 100.0 as net_revenue, count(*) as order_count from orders o inner join customers c on o.customer_id = c.id where o.status in ('paid', 'fulfilled') and o.created_at >= '2026-01-01' and c.deleted_at is null group by date_trunc('month', o.created_at)::date, o.customer_id), ranked_accounts as (select revenue_month, customer_id, net_revenue, order_count, row_number() over (partition by revenue_month order by net_revenue desc) as monthly_rank, case when net_revenue >= 10000 then 'Enterprise' when net_revenue >= 2500 then 'Growth' else 'Starter' end as segment from monthly_revenue) select r.revenue_month, r.monthly_rank, c.company_name, r.segment, r.order_count, r.net_revenue from ranked_accounts r inner join customers c on r.customer_id = c.id where r.monthly_rank <= 25 order by r.revenue_month desc, r.monthly_rank asc limit 100;`,
  },
  ecommerceJoin: {
    label: 'E-Commerce JOIN + GROUP BY',
    dialect: 'mysql',
    sql: `/* Top performing product categories excluding refunded orders */
select c.name as category_name, p.sku, count(distinct o.id) as total_orders, sum(oi.quantity) as units_sold, sum(oi.quantity * oi.unit_price) as gross_revenue, avg(r.rating) as avg_rating from \`orders\` o inner join \`order_items\` oi on oi.order_id = o.id inner join \`products\` p on p.id = oi.product_id left join \`categories\` c on c.id = p.category_id left join \`reviews\` r on r.product_id = p.id and r.verified = true where o.status <> 'refunded' and o.created_at between '2026-01-01' and '2026-12-31' and (p.is_archived = false or p.is_archived is null) group by c.name, p.sku having sum(oi.quantity * oi.unit_price) > 5000 and count(distinct o.id) >= 10 order by gross_revenue desc, units_sold desc limit 50 offset 0;`,
  },
  createTable: {
    label: 'CREATE TABLE DDL',
    dialect: 'postgresql',
    sql: `create table if not exists public.subscription_invoices (id uuid primary key default gen_random_uuid(), organization_id bigint not null references public.organizations (id) on delete cascade, invoice_number varchar(64) not null unique, status varchar(24) not null default 'draft' check (status in ('draft', 'open', 'paid', 'void')), currency char(3) not null default 'USD', subtotal_cents integer not null check (subtotal_cents >= 0), tax_cents integer not null default 0, metadata jsonb not null default '{}'::jsonb, issued_at timestamptz not null default now(), paid_at timestamptz, constraint uq_org_invoice unique (organization_id, invoice_number));`,
  },
  insertUpsert: {
    label: 'INSERT / UPSERT',
    dialect: 'postgresql',
    sql: `insert into feature_flags (flag_key, environment, enabled, rollout_pct, description, updated_at) values ('smart_sql_indent', 'production', true, 100, 'Enable AST-free client-side SQL formatter', now()), ('beta_diff_viewer', 'staging', true, 50, 'Can''t break escaped quotes in SQL strings', now()), ('legacy_export', 'production', false, 0, 'Deprecated CSV export path', now()) on conflict (flag_key, environment) do update set enabled = excluded.enabled, rollout_pct = excluded.rollout_pct, description = excluded.description, updated_at = now() returning flag_key, environment, enabled;`,
  },
};

const MULTI_CHAR_OPERATORS = [
  '->>',
  '#>>',
  '||/',
  '!=',
  '<>',
  '<=',
  '>=',
  '||',
  '::',
  '->',
  '#>',
  '@>',
  '<@',
  '?&',
  '?|',
  ':=',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '&&',
  '<<',
  '>>',
  '|/',
  '=>',
];

const CORE_KEYWORDS = new Set([
  'SELECT',
  'DISTINCT',
  'ALL',
  'FROM',
  'WHERE',
  'AND',
  'OR',
  'NOT',
  'IN',
  'IS',
  'NULL',
  'TRUE',
  'FALSE',
  'AS',
  'ON',
  'USING',
  'JOIN',
  'INNER',
  'LEFT',
  'RIGHT',
  'FULL',
  'OUTER',
  'CROSS',
  'NATURAL',
  'STRAIGHT_JOIN',
  'GROUP',
  'BY',
  'HAVING',
  'ORDER',
  'ASC',
  'DESC',
  'NULLS',
  'FIRST',
  'LAST',
  'LIMIT',
  'OFFSET',
  'FETCH',
  'NEXT',
  'ROWS',
  'ROW',
  'ONLY',
  'UNION',
  'INTERSECT',
  'EXCEPT',
  'WITH',
  'RECURSIVE',
  'CASE',
  'WHEN',
  'THEN',
  'ELSE',
  'END',
  'BETWEEN',
  'LIKE',
  'ILIKE',
  'SIMILAR',
  'TO',
  'ESCAPE',
  'EXISTS',
  'ANY',
  'SOME',
  'OVER',
  'PARTITION',
  'WINDOW',
  'RANGE',
  'UNBOUNDED',
  'PRECEDING',
  'FOLLOWING',
  'CURRENT',
  'FILTER',
  'WITHIN',
  'INSERT',
  'INTO',
  'VALUES',
  'DEFAULT',
  'UPDATE',
  'SET',
  'DELETE',
  'MERGE',
  'MATCHED',
  'CREATE',
  'ALTER',
  'DROP',
  'TRUNCATE',
  'TABLE',
  'VIEW',
  'MATERIALIZED',
  'INDEX',
  'UNIQUE',
  'PRIMARY',
  'KEY',
  'FOREIGN',
  'REFERENCES',
  'CONSTRAINT',
  'CHECK',
  'IF',
  'TEMPORARY',
  'TEMP',
  'REPLACE',
  'CASCADE',
  'RESTRICT',
  'ADD',
  'COLUMN',
  'MODIFY',
  'RENAME',
  'BEGIN',
  'COMMIT',
  'ROLLBACK',
  'TRANSACTION',
  'SAVEPOINT',
  'GRANT',
  'REVOKE',
  'EXPLAIN',
  'ANALYZE',
  'CAST',
  'INTERVAL',
  'COLLATE',
  'LATERAL',
  'ROLLUP',
  'CUBE',
  'GROUPING',
  'SETS',
  'FOR',
  'SHARE',
  'NOWAIT',
  'SKIP',
  'LOCKED',
  'GENERATED',
  'ALWAYS',
  'STORED',
  'VIRTUAL',
  'NO',
  'DO',
  'NOTHING',
  'CONFLICT',
  'RETURNING',
  'IGNORE',
  'DUPLICATE',
  'AUTO_INCREMENT',
  'AUTOINCREMENT',
  'IDENTITY',
  'TOP',
  'PERCENT',
  'TIES',
  'APPLY',
  'QUALIFY',
  'UNNEST',
  'PRAGMA',
  'VACUUM',
  'WITHOUT',
  'ROWID',
  'STRICT',
  'GLOB',
  'REGEXP',
  'RLIKE',
  'ENGINE',
  'CHARSET',
  'UNSIGNED',
  'ZEROFILL',
  'CONCURRENTLY',
  'EXCLUDED',
  'NOLOCK',
  'GO',
  'DECLARE',
  'EXEC',
  'EXECUTE',
  'PROCEDURE',
  'FUNCTION',
  'TRIGGER',
  'SCHEMA',
  'DATABASE',
  'SEQUENCE',
  'CLUSTER',
  'PIVOT',
  'UNPIVOT',
  'STRUCT',
  'ARRAY',
]);

const SAFE_TYPE_KEYWORDS = new Set([
  'INT',
  'INTEGER',
  'BIGINT',
  'SMALLINT',
  'TINYINT',
  'MEDIUMINT',
  'VARCHAR',
  'NVARCHAR',
  'CHAR',
  'NCHAR',
  'CHARACTER',
  'VARYING',
  'CLOB',
  'BOOLEAN',
  'BOOL',
  'DECIMAL',
  'NUMERIC',
  'FLOAT',
  'DOUBLE',
  'PRECISION',
  'REAL',
  'TIMESTAMPTZ',
  'DATETIME',
  'DATETIME2',
  'SMALLDATETIME',
  'UUID',
  'UNIQUEIDENTIFIER',
  'JSON',
  'JSONB',
  'BYTEA',
  'BLOB',
  'BINARY',
  'VARBINARY',
  'SERIAL',
  'BIGSERIAL',
  'SMALLSERIAL',
  'INT64',
  'FLOAT64',
  'BIGNUMERIC',
  'BYTES',
  'BIT',
  'MONEY',
  'SMALLMONEY',
  'INET',
  'CIDR',
  'GEOGRAPHY',
  'GEOMETRY',
  'CITEXT',
]);

const CONTEXTUAL_TYPE_KEYWORDS = new Set([
  'DATE',
  'TIME',
  'TIMESTAMP',
  'TEXT',
  'STRING',
  'XML',
]);

const FUNCTION_KEYWORDS = new Set([
  'COUNT',
  'SUM',
  'AVG',
  'MIN',
  'MAX',
  'COALESCE',
  'NULLIF',
  'IFNULL',
  'ISNULL',
  'NVL',
  'GREATEST',
  'LEAST',
  'CAST',
  'CONVERT',
  'TRY_CAST',
  'TRY_CONVERT',
  'ROW_NUMBER',
  'RANK',
  'DENSE_RANK',
  'NTILE',
  'LAG',
  'LEAD',
  'FIRST_VALUE',
  'LAST_VALUE',
  'NTH_VALUE',
  'PERCENT_RANK',
  'CUME_DIST',
  'DATE_TRUNC',
  'DATE_PART',
  'DATE_ADD',
  'DATE_SUB',
  'DATE_DIFF',
  'DATEDIFF',
  'DATEADD',
  'TIMESTAMP_DIFF',
  'EXTRACT',
  'NOW',
  'CURRENT_TIMESTAMP',
  'CURRENT_DATE',
  'GETDATE',
  'GETUTCDATE',
  'LOWER',
  'UPPER',
  'TRIM',
  'LTRIM',
  'RTRIM',
  'SUBSTRING',
  'SUBSTR',
  'LENGTH',
  'CHAR_LENGTH',
  'LEN',
  'CONCAT',
  'CONCAT_WS',
  'REPLACE',
  'SPLIT_PART',
  'REGEXP_REPLACE',
  'REGEXP_MATCHES',
  'REGEXP_EXTRACT',
  'STRING_AGG',
  'GROUP_CONCAT',
  'ARRAY_AGG',
  'JSON_AGG',
  'JSONB_AGG',
  'JSON_BUILD_OBJECT',
  'JSONB_BUILD_OBJECT',
  'JSON_EXTRACT',
  'JSON_VALUE',
  'ROUND',
  'FLOOR',
  'CEIL',
  'CEILING',
  'ABS',
  'MOD',
  'POWER',
  'SQRT',
  'SAFE_DIVIDE',
  'IIF',
  'DECODE',
  'UNNEST',
  'GENERATE_SERIES',
  'GEN_RANDOM_UUID',
  'TO_CHAR',
  'TO_DATE',
  'TO_TIMESTAMP',
  'STRFTIME',
  'PRINTF',
]);

// Keywords that keep a space before an immediately following '('
const SPACE_BEFORE_PAREN_KEYWORDS = new Set([
  'IN',
  'NOT',
  'EXISTS',
  'AS',
  'OVER',
  'USING',
  'VALUES',
  'ON',
  'CONFLICT',
  'CHECK',
  'REFERENCES',
  'UNIQUE',
  'KEY',
  'AND',
  'OR',
  'WHERE',
  'HAVING',
  'WHEN',
  'THEN',
  'ELSE',
  'CASE',
  'SELECT',
  'FROM',
  'JOIN',
  'SET',
  'RETURN',
  'RETURNING',
  'INTO',
  'FILTER',
  'WITHIN',
  'GROUP',
  'ORDER',
  'BY',
  'TABLE',
  'INDEX',
  'PARTITION',
  'WITH',
  'UNION',
  'INTERSECT',
  'EXCEPT',
  'ALL',
  'DISTINCT',
  'DEFAULT',
  'ANY',
  'SOME',
]);

function isWordStart(ch: string): boolean {
  return /[a-zA-Z_]/.test(ch);
}

function isWordPart(ch: string): boolean {
  return /[a-zA-Z0-9_$]/.test(ch);
}

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

export function tokenizeSql(sql: string, dialect: SqlDialect): SqlTokenizeResult {
  const tokens: SqlToken[] = [];
  const warnings: string[] = [];
  const len = sql.length;
  let i = 0;
  let line = 1;
  let precededByNewline = false;
  let precededBySpace = false;
  let parenBalance = 0;
  let parenWarned = false;

  const allowBackslashStringEscape = dialect === 'mysql' || dialect === 'bigquery';
  const allowHashComment = dialect === 'mysql' || dialect === 'bigquery';

  while (i < len) {
    const ch = sql[i];
    const next = sql[i + 1] ?? '';

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      if (ch === '\n') {
        line++;
        precededByNewline = true;
      } else if (ch === '\r') {
        if (next === '\n') i++;
        line++;
        precededByNewline = true;
      }
      precededBySpace = true;
      i++;
      continue;
    }

    const pushToken = (type: SqlTokenType, value: string, startLine: number) => {
      tokens.push({
        type,
        value,
        upper: type === 'word' ? value.toUpperCase() : value,
        line: startLine,
        precededByNewline,
        precededBySpace,
      });
      precededByNewline = false;
      precededBySpace = false;
    };

    // Line comment: -- ...
    if (ch === '-' && next === '-') {
      const start = i;
      const startLine = line;
      i += 2;
      while (i < len && sql[i] !== '\n' && sql[i] !== '\r') i++;
      pushToken('line_comment', sql.slice(start, i).trimEnd(), startLine);
      continue;
    }

    // MySQL / BigQuery # line comment (avoid PostgreSQL JSON operators #> / #>>)
    if (allowHashComment && ch === '#' && next !== '>') {
      const start = i;
      const startLine = line;
      i++;
      while (i < len && sql[i] !== '\n' && sql[i] !== '\r') i++;
      pushToken('line_comment', sql.slice(start, i).trimEnd(), startLine);
      continue;
    }

    // Block comment: /* ... */
    if (ch === '/' && next === '*') {
      const start = i;
      const startLine = line;
      i += 2;
      let closed = false;
      while (i < len) {
        if (sql[i] === '\n') line++;
        if (sql[i] === '*' && sql[i + 1] === '/') {
          i += 2;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) {
        warnings.push(`Unclosed block comment (/* ... */) starting at line ${startLine}.`);
      }
      pushToken('block_comment', sql.slice(start, i), startLine);
      continue;
    }

    // PostgreSQL dollar-quoted strings: $$...$$ or $tag$...$tag$
    if (dialect === 'postgresql' && ch === '$') {
      const tagMatch = sql.slice(i).match(/^\$([a-zA-Z_][a-zA-Z0-9_]*)?\$/);
      if (tagMatch) {
        const delim = tagMatch[0];
        const start = i;
        const startLine = line;
        i += delim.length;
        const endIdx = sql.indexOf(delim, i);
        if (endIdx === -1) {
          for (let k = i; k < len; k++) {
            if (sql[k] === '\n') line++;
          }
          i = len;
          warnings.push(`Unclosed dollar-quoted string (${delim}) starting at line ${startLine}.`);
        } else {
          for (let k = i; k < endIdx; k++) {
            if (sql[k] === '\n') line++;
          }
          i = endIdx + delim.length;
        }
        pushToken('string', sql.slice(start, i), startLine);
        continue;
      }
    }

    // Prefixed strings: E'...' (PostgreSQL), N'...' (T-SQL), B'...', X'...', R'...' (BigQuery)
    if (
      (ch === 'E' ||
        ch === 'e' ||
        ch === 'N' ||
        ch === 'n' ||
        ch === 'B' ||
        ch === 'b' ||
        ch === 'X' ||
        ch === 'x' ||
        ch === 'R' ||
        ch === 'r') &&
      next === "'"
    ) {
      const start = i;
      const startLine = line;
      const isEscapeString = ch === 'E' || ch === 'e' || allowBackslashStringEscape;
      i += 2;
      let closed = false;
      while (i < len) {
        if (sql[i] === '\n') line++;
        if (isEscapeString && sql[i] === '\\' && i + 1 < len) {
          if (sql[i + 1] === '\n') line++;
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) {
        warnings.push(`Unclosed string literal starting at line ${startLine}.`);
      }
      pushToken('string', sql.slice(start, i), startLine);
      continue;
    }

    // Single-quoted string literal: '...' with '' escape
    if (ch === "'") {
      const start = i;
      const startLine = line;
      i++;
      let closed = false;
      while (i < len) {
        if (sql[i] === '\n') line++;
        if (allowBackslashStringEscape && sql[i] === '\\' && i + 1 < len) {
          if (sql[i + 1] === '\n') line++;
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) {
        warnings.push(`Unclosed single-quoted string starting at line ${startLine}.`);
      }
      pushToken('string', sql.slice(start, i), startLine);
      continue;
    }

    // Double-quoted identifier (or string in MySQL/BigQuery): "..."
    if (ch === '"') {
      const start = i;
      const startLine = line;
      i++;
      let closed = false;
      while (i < len) {
        if (sql[i] === '\n') line++;
        if (allowBackslashStringEscape && sql[i] === '\\' && i + 1 < len) {
          if (sql[i + 1] === '\n') line++;
          i += 2;
          continue;
        }
        if (sql[i] === '"') {
          if (sql[i + 1] === '"') {
            i += 2;
            continue;
          }
          i++;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) {
        warnings.push(`Unclosed double-quoted identifier starting at line ${startLine}.`);
      }
      pushToken('quoted_ident', sql.slice(start, i), startLine);
      continue;
    }

    // Backtick identifier (MySQL / BigQuery / SQLite): `...`
    if (ch === '`') {
      const start = i;
      const startLine = line;
      i++;
      let closed = false;
      while (i < len) {
        if (sql[i] === '\n') line++;
        if (sql[i] === '`') {
          if (sql[i + 1] === '`') {
            i += 2;
            continue;
          }
          i++;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) {
        warnings.push(`Unclosed backtick identifier starting at line ${startLine}.`);
      }
      pushToken('quoted_ident', sql.slice(start, i), startLine);
      continue;
    }

    // Square-bracket identifier (T-SQL / SQLite / Standard SQL) vs array indexing
    if (ch === '[') {
      const prevTok = tokens[tokens.length - 1];
      const looksLikeArrayAccess =
        (dialect === 'postgresql' || dialect === 'bigquery') ||
        (dialect !== 'tsql' &&
          !precededBySpace &&
          prevTok &&
          (prevTok.type === 'word' ||
            prevTok.type === 'quoted_ident' ||
            prevTok.type === 'rparen'));

      if (!looksLikeArrayAccess) {
        // Scan ahead to see if it looks like a T-SQL bracketed identifier [Name]
        const start = i;
        const startLine = line;
        let j = i + 1;
        let closed = false;
        let hasDisallowedInNonTsql = false;
        while (j < len) {
          if (sql[j] === '\n') break;
          if (sql[j] === ']') {
            if (sql[j + 1] === ']') {
              j += 2;
              continue;
            }
            j++;
            closed = true;
            break;
          }
          if (
            dialect !== 'tsql' &&
            (sql[j] === ',' || sql[j] === "'" || sql[j] === '"')
          ) {
            hasDisallowedInNonTsql = true;
          }
          j++;
        }

        if (dialect === 'tsql' || (closed && !hasDisallowedInNonTsql)) {
          if (!closed && dialect === 'tsql') {
            warnings.push(`Unclosed square-bracket identifier starting at line ${startLine}.`);
          }
          i = j;
          pushToken('quoted_ident', sql.slice(start, i), startLine);
          continue;
        }
      }

      pushToken('lbracket', '[', line);
      i++;
      continue;
    }

    if (ch === ']') {
      pushToken('rbracket', ']', line);
      i++;
      continue;
    }

    // Numeric literal: 123, 45.67, .5, 1e-5, 0xFF
    if (isDigit(ch) || (ch === '.' && isDigit(next))) {
      const start = i;
      const startLine = line;
      if (ch === '0' && (next === 'x' || next === 'X')) {
        i += 2;
        while (i < len && /[0-9a-fA-F]/.test(sql[i])) i++;
      } else {
        while (i < len && isDigit(sql[i])) i++;
        if (sql[i] === '.' && isDigit(sql[i + 1] ?? '')) {
          i++;
          while (i < len && isDigit(sql[i])) i++;
        }
        if (sql[i] === 'e' || sql[i] === 'E') {
          const sign = sql[i + 1];
          const expStart = sign === '+' || sign === '-' ? i + 2 : i + 1;
          if (isDigit(sql[expStart] ?? '')) {
            i = expStart;
            while (i < len && isDigit(sql[i])) i++;
          }
        }
      }
      pushToken('number', sql.slice(start, i), startLine);
      continue;
    }

    // Parameter placeholders: $1, :param, @param, ?
    if (ch === '$' && isDigit(next)) {
      const start = i;
      const startLine = line;
      i++;
      while (i < len && isDigit(sql[i])) i++;
      pushToken('placeholder', sql.slice(start, i), startLine);
      continue;
    }
    if (ch === ':' && next !== ':' && next !== '=' && isWordStart(next)) {
      const start = i;
      const startLine = line;
      i++;
      while (i < len && isWordPart(sql[i])) i++;
      pushToken('placeholder', sql.slice(start, i), startLine);
      continue;
    }
    if (ch === '@' && (isWordStart(next) || next === '@')) {
      const start = i;
      const startLine = line;
      i++;
      if (sql[i] === '@') i++;
      while (i < len && isWordPart(sql[i])) i++;
      pushToken('placeholder', sql.slice(start, i), startLine);
      continue;
    }
    if (ch === '?' && next !== '&' && next !== '|') {
      pushToken('placeholder', '?', line);
      i++;
      continue;
    }

    // Punctuation
    if (ch === '(') {
      parenBalance++;
      pushToken('lparen', '(', line);
      i++;
      continue;
    }
    if (ch === ')') {
      parenBalance--;
      if (parenBalance < 0 && !parenWarned) {
        warnings.push(`Unexpected closing parenthesis ")" at line ${line}.`);
        parenWarned = true;
      }
      pushToken('rparen', ')', line);
      i++;
      continue;
    }
    if (ch === ',') {
      pushToken('comma', ',', line);
      i++;
      continue;
    }
    if (ch === ';') {
      pushToken('semicolon', ';', line);
      i++;
      continue;
    }
    if (ch === '.') {
      pushToken('dot', '.', line);
      i++;
      continue;
    }

    // Multi-char operators
    let matchedOp: string | null = null;
    for (const op of MULTI_CHAR_OPERATORS) {
      if (sql.startsWith(op, i)) {
        matchedOp = op;
        break;
      }
    }
    if (matchedOp) {
      pushToken('operator', matchedOp, line);
      i += matchedOp.length;
      continue;
    }

    // Single-char operators
    if ('+-*/%=<>!~&|^'.includes(ch)) {
      pushToken('operator', ch, line);
      i++;
      continue;
    }

    // Unquoted identifier or keyword
    if (isWordStart(ch)) {
      const start = i;
      const startLine = line;
      i++;
      while (i < len && isWordPart(sql[i])) i++;
      pushToken('word', sql.slice(start, i), startLine);
      continue;
    }

    // Fallback: single unknown character preserved verbatim
    pushToken('operator', ch, line);
    i++;
  }

  if (parenBalance > 0) {
    warnings.push(
      `${parenBalance} unclosed opening parenthesis${parenBalance > 1 ? 'es' : ''} "(" detected.`
    );
  }

  // Count non-empty statements
  let statementCount = 0;
  let hasCodeInCurrent = false;
  for (const tok of tokens) {
    if (tok.type === 'line_comment' || tok.type === 'block_comment') continue;
    if (tok.type === 'semicolon') {
      if (hasCodeInCurrent) {
        statementCount++;
        hasCodeInCurrent = false;
      }
    } else {
      hasCodeInCurrent = true;
    }
  }
  if (hasCodeInCurrent) statementCount++;

  return { tokens, warnings, statementCount };
}

function applyKeywordCase(word: string, casing: KeywordCase): string {
  if (casing === 'upper') return word.toUpperCase();
  if (casing === 'lower') return word.toLowerCase();
  return word;
}

function getNextCodeIndex(tokens: SqlToken[], from: number): number {
  let j = from;
  while (
    j < tokens.length &&
    (tokens[j].type === 'line_comment' || tokens[j].type === 'block_comment')
  ) {
    j++;
  }
  return j;
}

function getPrevCodeToken(tokens: SqlToken[], before: number): SqlToken | null {
  let j = before - 1;
  while (
    j >= 0 &&
    (tokens[j].type === 'line_comment' || tokens[j].type === 'block_comment')
  ) {
    j--;
  }
  return j >= 0 ? tokens[j] : null;
}

function matchPhrase(
  tokens: SqlToken[],
  idx: number,
  words: string[]
): number[] | null {
  const indices: number[] = [];
  let cur = idx;
  for (let w = 0; w < words.length; w++) {
    if (w > 0) {
      // Allow only adjacent word tokens (no comments inside a compound keyword)
      if (cur >= tokens.length) return null;
    }
    const tok = tokens[cur];
    if (!tok || tok.type !== 'word' || tok.upper !== words[w]) return null;
    indices.push(cur);
    cur++;
  }
  return indices;
}

type ClauseKind =
  | 'none'
  | 'with'
  | 'select'
  | 'from'
  | 'join'
  | 'on'
  | 'where'
  | 'group_by'
  | 'having'
  | 'order_by'
  | 'limit'
  | 'set'
  | 'values'
  | 'insert'
  | 'update'
  | 'delete'
  | 'ddl'
  | 'returning'
  | 'other';

type ParenKind = 'subquery' | 'ddl' | 'values_tuple' | 'inline';

interface QueryFrame {
  baseIndent: number;
  clause: ClauseKind;
  inBetween: boolean;
  caseIndents: number[];
  ddlTablePending: boolean;
  ctePending: boolean;
}

interface ParenFrame {
  kind: ParenKind;
  outerIndent: number;
  prevQueryFrame?: QueryFrame;
}

interface ClauseSpec {
  words: string[];
  kind: ClauseKind;
  newlineAfter?: boolean;
  blankLineAround?: boolean;
  indentDelta?: number; // relative to baseIndent
  isSetOp?: boolean;
  isJoin?: boolean;
  setsDdlPending?: boolean;
  setsCtePending?: boolean;
}

const CLAUSE_SPECS: ClauseSpec[] = [
  // 4-word clauses
  { words: ['CREATE', 'OR', 'REPLACE', 'TABLE'], kind: 'ddl', setsDdlPending: true },
  { words: ['CREATE', 'OR', 'REPLACE', 'VIEW'], kind: 'other' },
  { words: ['INSERT', 'OR', 'REPLACE', 'INTO'], kind: 'insert' },
  { words: ['INSERT', 'OR', 'IGNORE', 'INTO'], kind: 'insert' },
  { words: ['ON', 'DUPLICATE', 'KEY', 'UPDATE'], kind: 'set', newlineAfter: true },
  { words: ['WHEN', 'NOT', 'MATCHED', 'THEN'], kind: 'other' },

  // 3-word clauses
  { words: ['LEFT', 'OUTER', 'JOIN'], kind: 'join', isJoin: true },
  { words: ['RIGHT', 'OUTER', 'JOIN'], kind: 'join', isJoin: true },
  { words: ['FULL', 'OUTER', 'JOIN'], kind: 'join', isJoin: true },
  { words: ['NATURAL', 'LEFT', 'JOIN'], kind: 'join', isJoin: true },
  { words: ['NATURAL', 'RIGHT', 'JOIN'], kind: 'join', isJoin: true },
  { words: ['DO', 'UPDATE', 'SET'], kind: 'set', newlineAfter: true },
  { words: ['CREATE', 'TEMP', 'TABLE'], kind: 'ddl', setsDdlPending: true },
  { words: ['CREATE', 'TEMPORARY', 'TABLE'], kind: 'ddl', setsDdlPending: true },
  { words: ['CREATE', 'MATERIALIZED', 'VIEW'], kind: 'other' },
  { words: ['CREATE', 'UNIQUE', 'INDEX'], kind: 'other' },
  { words: ['INSERT', 'IGNORE', 'INTO'], kind: 'insert' },
  { words: ['WHEN', 'MATCHED', 'THEN'], kind: 'other' },

  // 2-word clauses
  { words: ['SELECT', 'DISTINCT'], kind: 'select', newlineAfter: true },
  { words: ['SELECT', 'ALL'], kind: 'select', newlineAfter: true },
  { words: ['WITH', 'RECURSIVE'], kind: 'with', setsCtePending: true },
  { words: ['INNER', 'JOIN'], kind: 'join', isJoin: true },
  { words: ['LEFT', 'JOIN'], kind: 'join', isJoin: true },
  { words: ['RIGHT', 'JOIN'], kind: 'join', isJoin: true },
  { words: ['FULL', 'JOIN'], kind: 'join', isJoin: true },
  { words: ['CROSS', 'JOIN'], kind: 'join', isJoin: true },
  { words: ['NATURAL', 'JOIN'], kind: 'join', isJoin: true },
  { words: ['CROSS', 'APPLY'], kind: 'join', isJoin: true },
  { words: ['OUTER', 'APPLY'], kind: 'join', isJoin: true },
  { words: ['GROUP', 'BY'], kind: 'group_by' },
  { words: ['ORDER', 'BY'], kind: 'order_by' },
  { words: ['UNION', 'ALL'], kind: 'none', isSetOp: true },
  { words: ['UNION', 'DISTINCT'], kind: 'none', isSetOp: true },
  { words: ['INTERSECT', 'ALL'], kind: 'none', isSetOp: true },
  { words: ['EXCEPT', 'ALL'], kind: 'none', isSetOp: true },
  { words: ['INSERT', 'INTO'], kind: 'insert' },
  { words: ['REPLACE', 'INTO'], kind: 'insert' },
  { words: ['DELETE', 'FROM'], kind: 'delete' },
  { words: ['MERGE', 'INTO'], kind: 'other' },
  { words: ['CREATE', 'TABLE'], kind: 'ddl', setsDdlPending: true },
  { words: ['CREATE', 'VIEW'], kind: 'other' },
  { words: ['CREATE', 'INDEX'], kind: 'other' },
  { words: ['ALTER', 'TABLE'], kind: 'other' },
  { words: ['DROP', 'TABLE'], kind: 'other' },
  { words: ['DROP', 'VIEW'], kind: 'other' },
  { words: ['TRUNCATE', 'TABLE'], kind: 'other' },
  { words: ['ON', 'CONFLICT'], kind: 'other' },
  { words: ['DO', 'NOTHING'], kind: 'other' },
  { words: ['FETCH', 'FIRST'], kind: 'limit' },
  { words: ['FETCH', 'NEXT'], kind: 'limit' },

  // 1-word clauses
  { words: ['WITH'], kind: 'with', setsCtePending: true },
  { words: ['SELECT'], kind: 'select', newlineAfter: true },
  { words: ['FROM'], kind: 'from' },
  { words: ['JOIN'], kind: 'join', isJoin: true },
  { words: ['STRAIGHT_JOIN'], kind: 'join', isJoin: true },
  { words: ['WHERE'], kind: 'where' },
  { words: ['HAVING'], kind: 'having' },
  { words: ['QUALIFY'], kind: 'where' },
  { words: ['WINDOW'], kind: 'other' },
  { words: ['LIMIT'], kind: 'limit' },
  { words: ['OFFSET'], kind: 'limit' },
  { words: ['UNION'], kind: 'none', isSetOp: true },
  { words: ['INTERSECT'], kind: 'none', isSetOp: true },
  { words: ['EXCEPT'], kind: 'none', isSetOp: true },
  { words: ['UPDATE'], kind: 'update' },
  { words: ['SET'], kind: 'set', newlineAfter: true },
  { words: ['VALUES'], kind: 'values', newlineAfter: true },
  { words: ['RETURNING'], kind: 'returning' },
  { words: ['DELETE'], kind: 'delete' },
];

function clauseHasTopLevelComma(tokens: SqlToken[], startIdx: number): boolean {
  let depth = 0;
  for (let i = startIdx; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'lparen') {
      depth++;
      continue;
    }
    if (t.type === 'rparen') {
      if (depth === 0) return false;
      depth--;
      continue;
    }
    if (depth > 0) continue;
    if (t.type === 'semicolon') return false;
    if (t.type === 'comma') return true;
    if (
      t.type === 'word' &&
      (t.upper === 'FROM' ||
        t.upper === 'WHERE' ||
        t.upper === 'HAVING' ||
        t.upper === 'ORDER' ||
        t.upper === 'LIMIT' ||
        t.upper === 'OFFSET' ||
        t.upper === 'UNION' ||
        t.upper === 'INTERSECT' ||
        t.upper === 'EXCEPT' ||
        t.upper === 'QUALIFY' ||
        t.upper === 'WINDOW' ||
        t.upper === 'FETCH' ||
        t.upper === 'RETURNING' ||
        t.upper === 'FOR')
    ) {
      return false;
    }
  }
  return false;
}

function isUnaryOperatorContext(prev: SqlToken | null): boolean {
  if (!prev) return true;
  if (
    prev.type === 'operator' ||
    prev.type === 'lparen' ||
    prev.type === 'lbracket' ||
    prev.type === 'comma' ||
    prev.type === 'semicolon'
  ) {
    return true;
  }
  if (prev.type === 'word') {
    return (
      CORE_KEYWORDS.has(prev.upper) &&
      prev.upper !== 'NULL' &&
      prev.upper !== 'TRUE' &&
      prev.upper !== 'FALSE'
    );
  }
  return false;
}

export function formatSql(sql: string, options: SqlFormatOptions): string {
  const { tokens } = tokenizeSql(sql, options.dialect);
  if (tokens.length === 0) return '';

  const indentUnit = options.indent === 'tab' ? '\t' : ' '.repeat(Number(options.indent));
  const ind = (level: number) => indentUnit.repeat(Math.max(0, level));

  let out = '';
  let atLineStart = true;

  const appendNewline = (level: number) => {
    out = out.replace(/[ \t]+$/, '');
    if (out.length > 0 && !out.endsWith('\n')) {
      out += '\n';
    }
    if (level > 0) {
      out += ind(level);
    }
    atLineStart = true;
  };

  const appendBlankLine = (level: number) => {
    out = out.replace(/[ \t]+$/, '');
    if (out.length > 0) {
      if (out.endsWith('\n\n')) {
        // already has blank line
      } else if (out.endsWith('\n')) {
        out += '\n';
      } else {
        out += '\n\n';
      }
    }
    if (level > 0) {
      out += ind(level);
    }
    atLineStart = true;
  };

  const appendText = (text: string, needSpaceBefore: boolean) => {
    if (needSpaceBefore && !atLineStart && out.length > 0 && !/[\s(.\[]$/.test(out)) {
      out += ' ';
    }
    out += text;
    atLineStart = false;
  };

  let query: QueryFrame = {
    baseIndent: 0,
    clause: 'none',
    inBetween: false,
    caseIndents: [],
    ddlTablePending: false,
    ctePending: false,
  };

  const parenStack: ParenFrame[] = [];

  const isInsideInlineParen = () =>
    parenStack.some((p) => p.kind === 'inline' || p.kind === 'values_tuple');
  const currentTopParen = () =>
    parenStack.length > 0 ? parenStack[parenStack.length - 1] : null;

  const getBodyIndent = () => {
    const top = currentTopParen();
    if (top?.kind === 'ddl') return top.outerIndent + 1;
    if (query.clause === 'on') return query.baseIndent + 2;
    return query.baseIndent + 1;
  };

  const formatWord = (tok: SqlToken, idx: number): string => {
    const prev = getPrevCodeToken(tokens, idx);
    const nextIdx = getNextCodeIndex(tokens, idx + 1);
    const next = nextIdx < tokens.length ? tokens[nextIdx] : null;

    // Never change casing of qualified column/table identifiers right after '.'
    if (prev && prev.type === 'dot') {
      return tok.value;
    }

    // Function keyword when followed by '('
    if (next && next.type === 'lparen' && FUNCTION_KEYWORDS.has(tok.upper)) {
      return applyKeywordCase(tok.value, options.keywordCase);
    }

    // Contextual data types after :: or AS or inside DDL column definition
    if (
      CONTEXTUAL_TYPE_KEYWORDS.has(tok.upper) &&
      ((prev && prev.type === 'operator' && prev.value === '::') ||
        (prev && prev.type === 'word' && prev.upper === 'AS') ||
        currentTopParen()?.kind === 'ddl')
    ) {
      return applyKeywordCase(tok.value, options.keywordCase);
    }

    // Core SQL keywords and unambiguous data types
    if (CORE_KEYWORDS.has(tok.upper) || SAFE_TYPE_KEYWORDS.has(tok.upper)) {
      // Avoid uppercasing column names right before AS when they're ambiguous?
      // Wait: CORE_KEYWORDS only has true SQL keywords (none like name/status/value/date)
      return applyKeywordCase(tok.value, options.keywordCase);
    }

    return tok.value;
  };

  let i = 0;
  let lastEmittedToken: SqlToken | null = null;

  while (i < tokens.length) {
    const tok = tokens[i];

    // Comments
    if (tok.type === 'line_comment') {
      if (tok.precededByNewline || atLineStart || out.length === 0) {
        if (out.length > 0 && !atLineStart) {
          appendNewline(query.clause === 'none' ? query.baseIndent : getBodyIndent());
        } else if (out.length === 0) {
          // top of file
        } else {
          // already at line start
        }
        appendText(tok.value, false);
        appendNewline(query.clause === 'none' ? query.baseIndent : getBodyIndent());
      } else {
        appendText(tok.value, true);
        appendNewline(query.clause === 'none' ? query.baseIndent : getBodyIndent());
      }
      i++;
      continue;
    }

    if (tok.type === 'block_comment') {
      if (tok.precededByNewline || out.length === 0) {
        if (out.length > 0 && !atLineStart) {
          appendNewline(query.clause === 'none' ? query.baseIndent : getBodyIndent());
        }
        appendText(tok.value, false);
        appendNewline(query.clause === 'none' ? query.baseIndent : getBodyIndent());
      } else {
        appendText(tok.value, true);
      }
      i++;
      continue;
    }

    // Semicolon ends statement
    if (tok.type === 'semicolon') {
      out = out.replace(/[ \t]+$/, '');
      out += ';';
      atLineStart = false;
      lastEmittedToken = tok;

      // Reset statement state
      query = {
        baseIndent: 0,
        clause: 'none',
        inBetween: false,
        caseIndents: [],
        ddlTablePending: false,
        ctePending: false,
      };
      parenStack.length = 0;

      // Add blank line if more tokens follow
      if (i + 1 < tokens.length) {
        appendBlankLine(0);
      }
      i++;
      continue;
    }

    // Opening parenthesis
    if (tok.type === 'lparen') {
      const nextCodeIdx = getNextCodeIndex(tokens, i + 1);
      const nextCode = nextCodeIdx < tokens.length ? tokens[nextCodeIdx] : null;
      const isSubquery =
        nextCode !== null &&
        nextCode.type === 'word' &&
        (nextCode.upper === 'SELECT' || nextCode.upper === 'WITH');

      const isDdlBody = query.ddlTablePending && parenStack.length === 0;
      const isValuesTuple =
        query.clause === 'values' && !isInsideInlineParen() && !isSubquery;

      // Determine spacing before '('
      let spaceBefore = true;
      if (lastEmittedToken) {
        if (
          lastEmittedToken.type === 'lparen' ||
          lastEmittedToken.type === 'lbracket' ||
          lastEmittedToken.type === 'dot'
        ) {
          spaceBefore = false;
        } else if (lastEmittedToken.type === 'word') {
          const prevPrev = getPrevCodeToken(tokens, i - 1);
          const isTableColumnList =
            (query.clause === 'insert' && parenStack.length === 0) ||
            prevPrev?.upper === 'REFERENCES' ||
            (prevPrev?.type === 'dot' &&
              getPrevCodeToken(tokens, i - 3)?.upper === 'REFERENCES');
          if (
            !SPACE_BEFORE_PAREN_KEYWORDS.has(lastEmittedToken.upper) &&
            !isDdlBody &&
            !isSubquery &&
            !isTableColumnList
          ) {
            spaceBefore = false;
          }
        } else if (
          lastEmittedToken.type === 'quoted_ident' &&
          !isDdlBody &&
          !(query.clause === 'insert' && parenStack.length === 0)
        ) {
          spaceBefore = false;
        }
      }

      if (isSubquery) {
        appendText('(', spaceBefore);
        const outerIndent =
          query.clause === 'with'
            ? query.baseIndent
            : query.clause === 'none'
              ? query.baseIndent
              : query.baseIndent + 1;
        parenStack.push({
          kind: 'subquery',
          outerIndent,
          prevQueryFrame: { ...query, caseIndents: [...query.caseIndents] },
        });
        query = {
          baseIndent: outerIndent + 1,
          clause: 'none',
          inBetween: false,
          caseIndents: [],
          ddlTablePending: false,
          ctePending: false,
        };
        appendNewline(query.baseIndent);
      } else if (isDdlBody) {
        appendText('(', true);
        query.ddlTablePending = false;
        parenStack.push({
          kind: 'ddl',
          outerIndent: query.baseIndent,
        });
        appendNewline(query.baseIndent + 1);
      } else if (isValuesTuple) {
        appendText('(', !atLineStart);
        parenStack.push({
          kind: 'values_tuple',
          outerIndent: query.baseIndent + 1,
        });
      } else {
        appendText('(', spaceBefore);
        parenStack.push({
          kind: 'inline',
          outerIndent: query.baseIndent,
        });
      }

      lastEmittedToken = tok;
      i++;
      continue;
    }

    // Closing parenthesis
    if (tok.type === 'rparen') {
      const frame = parenStack.pop();
      if (frame?.kind === 'subquery') {
        appendNewline(frame.outerIndent);
        appendText(')', false);
        if (frame.prevQueryFrame) {
          query = frame.prevQueryFrame;
        }
      } else if (frame?.kind === 'ddl') {
        appendNewline(frame.outerIndent);
        appendText(')', false);
      } else {
        out = out.replace(/[ \t]+$/, '');
        appendText(')', false);
      }
      lastEmittedToken = tok;
      i++;
      continue;
    }

    // Brackets [ ]
    if (tok.type === 'lbracket') {
      const needSpace =
        lastEmittedToken !== null &&
        lastEmittedToken.type === 'word' &&
        lastEmittedToken.upper !== 'ARRAY' &&
        SPACE_BEFORE_PAREN_KEYWORDS.has(lastEmittedToken.upper);
      appendText('[', needSpace);
      lastEmittedToken = tok;
      i++;
      continue;
    }

    if (tok.type === 'rbracket') {
      out = out.replace(/[ \t]+$/, '');
      appendText(']', false);
      lastEmittedToken = tok;
      i++;
      continue;
    }

    // Dot (no spaces around '.')
    if (tok.type === 'dot') {
      out = out.replace(/[ \t]+$/, '');
      appendText('.', false);
      lastEmittedToken = tok;
      i++;
      continue;
    }

    // Comma
    if (tok.type === 'comma') {
      const topParen = currentTopParen();
      const inInline = isInsideInlineParen();
      const inCase = query.caseIndents.length > 0;

      const isMultilineList =
        !inInline &&
        !inCase &&
        (topParen?.kind === 'ddl' ||
          query.clause === 'select' ||
          query.clause === 'group_by' ||
          query.clause === 'order_by' ||
          query.clause === 'set' ||
          query.clause === 'values' ||
          query.clause === 'returning' ||
          query.clause === 'with' ||
          query.clause === 'from');

      if (isMultilineList) {
        const nextIndent =
          query.clause === 'with' && topParen?.kind !== 'ddl'
            ? query.baseIndent
            : topParen?.kind === 'ddl'
              ? topParen.outerIndent + 1
              : query.baseIndent + 1;

        if (options.commaStyle === 'leading') {
          appendNewline(nextIndent);
          appendText(', ', false);
        } else {
          out = out.replace(/[ \t]+$/, '');
          appendText(',', false);
          appendNewline(nextIndent);
        }
      } else {
        out = out.replace(/[ \t]+$/, '');
        appendText(',', false);
      }

      lastEmittedToken = tok;
      i++;
      continue;
    }

    // Operators
    if (tok.type === 'operator') {
      if (tok.value === '::') {
        out = out.replace(/[ \t]+$/, '');
        appendText('::', false);
      } else if (
        (tok.value === '-' || tok.value === '+') &&
        isUnaryOperatorContext(lastEmittedToken)
      ) {
        const spaceBefore =
          lastEmittedToken !== null &&
          lastEmittedToken.type !== 'lparen' &&
          lastEmittedToken.type !== 'lbracket';
        appendText(tok.value, spaceBefore);
      } else if (
        tok.value === '*' &&
        lastEmittedToken &&
        (lastEmittedToken.type === 'lparen' || lastEmittedToken.type === 'dot')
      ) {
        appendText('*', false);
      } else {
        appendText(tok.value, true);
      }
      lastEmittedToken = tok;
      i++;
      continue;
    }

    // Check clause keywords when NOT inside inline parens or DDL body
    const topParen = currentTopParen();
    const allowClauseBreak = !isInsideInlineParen() && topParen?.kind !== 'ddl';

    if (tok.type === 'word') {
      // CASE / WHEN / THEN / ELSE / END
      if (tok.upper === 'CASE' && topParen?.kind !== 'ddl') {
        const caseBase = query.clause === 'select' ? query.baseIndent + 1 : getBodyIndent();
        query.caseIndents.push(caseBase);
        appendText(applyKeywordCase(tok.value, options.keywordCase), true);
        lastEmittedToken = tok;
        i++;
        continue;
      }

      if (query.caseIndents.length > 0) {
        const caseBase = query.caseIndents[query.caseIndents.length - 1];
        if (tok.upper === 'WHEN' || tok.upper === 'ELSE') {
          appendNewline(caseBase + 1);
          appendText(applyKeywordCase(tok.value, options.keywordCase), false);
          lastEmittedToken = tok;
          i++;
          continue;
        }
        if (tok.upper === 'END') {
          query.caseIndents.pop();
          appendNewline(caseBase);
          appendText(applyKeywordCase(tok.value, options.keywordCase), false);
          lastEmittedToken = tok;
          i++;
          continue;
        }
      }

      // BETWEEN ... AND ... tracking
      if (tok.upper === 'BETWEEN') {
        query.inBetween = true;
        appendText(applyKeywordCase(tok.value, options.keywordCase), true);
        lastEmittedToken = tok;
        i++;
        continue;
      }

      // ON inside JOIN (not ON CONFLICT / ON DELETE / ON UPDATE / ON DUPLICATE)
      if (
        allowClauseBreak &&
        tok.upper === 'ON' &&
        query.clause === 'join' &&
        query.caseIndents.length === 0
      ) {
        const nextTok = tokens[i + 1];
        if (
          !nextTok ||
          nextTok.type !== 'word' ||
          (nextTok.upper !== 'CONFLICT' &&
            nextTok.upper !== 'DELETE' &&
            nextTok.upper !== 'UPDATE' &&
            nextTok.upper !== 'DUPLICATE')
        ) {
          query.clause = 'on';
          appendNewline(query.baseIndent + 1);
          appendText(applyKeywordCase(tok.value, options.keywordCase), false);
          lastEmittedToken = tok;
          i++;
          continue;
        }
      }

      // AND / OR in WHERE, HAVING, ON
      if (
        allowClauseBreak &&
        (tok.upper === 'AND' || tok.upper === 'OR') &&
        query.caseIndents.length === 0 &&
        (query.clause === 'where' ||
          query.clause === 'having' ||
          query.clause === 'on')
      ) {
        if (tok.upper === 'AND' && query.inBetween) {
          query.inBetween = false;
          appendText(applyKeywordCase(tok.value, options.keywordCase), true);
          lastEmittedToken = tok;
          i++;
          continue;
        }
        const condIndent =
          query.clause === 'on' ? query.baseIndent + 2 : query.baseIndent + 1;
        appendNewline(condIndent);
        appendText(applyKeywordCase(tok.value, options.keywordCase), false);
        lastEmittedToken = tok;
        i++;
        continue;
      }

      // Match compound or single-word major SQL clauses
      if (allowClauseBreak && query.caseIndents.length === 0) {
        let matchedSpec: ClauseSpec | null = null;
        let matchedIndices: number[] | null = null;

        for (const spec of CLAUSE_SPECS) {
          // Guard: SET after ON DELETE / ON UPDATE stays inline
          if (
            spec.words.length === 1 &&
            spec.words[0] === 'SET' &&
            lastEmittedToken?.type === 'word' &&
            (lastEmittedToken.upper === 'DELETE' || lastEmittedToken.upper === 'UPDATE')
          ) {
            continue;
          }
          // Guard: DELETE after ON stays inline
          if (
            spec.words.length === 1 &&
            spec.words[0] === 'DELETE' &&
            lastEmittedToken?.type === 'word' &&
            lastEmittedToken.upper === 'ON'
          ) {
            continue;
          }
          // Guard: UPDATE after ON stays inline
          if (
            spec.words.length === 1 &&
            spec.words[0] === 'UPDATE' &&
            lastEmittedToken?.type === 'word' &&
            lastEmittedToken.upper === 'ON'
          ) {
            continue;
          }

          const indices = matchPhrase(tokens, i, spec.words);
          if (indices) {
            matchedSpec = spec;
            matchedIndices = indices;
            break;
          }
        }

        if (matchedSpec && matchedIndices) {
          const phraseText = matchedIndices
            .map((idx) => applyKeywordCase(tokens[idx].value, options.keywordCase))
            .join(' ');
          const afterIdx = matchedIndices[matchedIndices.length - 1] + 1;

          if (matchedSpec.isSetOp) {
            appendNewline(query.baseIndent);
            appendText(phraseText, false);
            appendNewline(query.baseIndent);
            query.clause = 'none';
            query.inBetween = false;
          } else {
            if (out.length > 0 && !atLineStart) {
              appendNewline(query.baseIndent);
            } else if (out.length > 0 && atLineStart) {
              // Ensure exact baseIndent at start of line
              const lastNl = out.lastIndexOf('\n');
              out = out.slice(0, lastNl + 1) + ind(query.baseIndent);
            }

            appendText(phraseText, false);
            query.clause = matchedSpec.kind;
            query.inBetween = false;
            if (matchedSpec.setsDdlPending) query.ddlTablePending = true;
            if (matchedSpec.setsCtePending) query.ctePending = true;

            const shouldBreakAfter =
              matchedSpec.newlineAfter ||
              ((matchedSpec.kind === 'group_by' ||
                matchedSpec.kind === 'order_by' ||
                matchedSpec.kind === 'returning') &&
                clauseHasTopLevelComma(tokens, afterIdx));

            if (shouldBreakAfter) {
              appendNewline(query.baseIndent + 1);
            }
          }

          lastEmittedToken = tokens[matchedIndices[matchedIndices.length - 1]];
          i = afterIdx;
          continue;
        }
      }

      // Regular word / keyword / identifier
      const formattedWord = formatWord(tok, i);
      let spaceBefore = true;
      if (
        lastEmittedToken &&
        (lastEmittedToken.type === 'dot' ||
          lastEmittedToken.type === 'lparen' ||
          lastEmittedToken.type === 'lbracket' ||
          (lastEmittedToken.type === 'operator' && lastEmittedToken.value === '::'))
      ) {
        spaceBefore = false;
      }
      // Keep comma-space clean in leading comma mode
      if (out.endsWith(', ')) {
        spaceBefore = false;
      }
      appendText(formattedWord, spaceBefore);
      lastEmittedToken = tok;
      i++;
      continue;
    }

    // Strings, quoted identifiers, numbers, placeholders
    let spaceBefore = true;
    if (lastEmittedToken) {
      if (
        lastEmittedToken.type === 'dot' ||
        lastEmittedToken.type === 'lparen' ||
        lastEmittedToken.type === 'lbracket' ||
        (lastEmittedToken.type === 'operator' && lastEmittedToken.value === '::')
      ) {
        spaceBefore = false;
      } else if (
        (lastEmittedToken.value === '-' || lastEmittedToken.value === '+') &&
        lastEmittedToken.type === 'operator' &&
        out.endsWith(lastEmittedToken.value)
      ) {
        // Check if previous operator was unary (preceded by space/(/,/op/keyword)
        const prevBeforeOp = getPrevCodeToken(tokens, i - 1);
        if (isUnaryOperatorContext(prevBeforeOp)) {
          spaceBefore = false;
        }
      }
    }
    if (out.endsWith(', ')) {
      spaceBefore = false;
    }

    appendText(tok.value, spaceBefore);
    lastEmittedToken = tok;
    i++;
  }

  return (
    out
      .split('\n')
      .map((line) => line.replace(/[ \t]+$/, ''))
      .join('\n')
      .trim() + '\n'
  );
}

export function minifySql(sql: string, dialect: SqlDialect): string {
  const { tokens } = tokenizeSql(sql, dialect);
  const codeTokens = tokens.filter(
    (t) => t.type !== 'line_comment' && t.type !== 'block_comment'
  );
  if (codeTokens.length === 0) return '';

  const isAlphaNumLike = (t: SqlToken) =>
    t.type === 'word' ||
    t.type === 'number' ||
    t.type === 'placeholder' ||
    t.type === 'quoted_ident';

  let out = '';
  for (let i = 0; i < codeTokens.length; i++) {
    const prev = i > 0 ? codeTokens[i - 1] : null;
    const cur = codeTokens[i];

    let needSpace = false;
    if (prev) {
      if (
        cur.type === 'comma' ||
        cur.type === 'semicolon' ||
        cur.type === 'rparen' ||
        cur.type === 'rbracket' ||
        cur.type === 'dot' ||
        prev.type === 'lparen' ||
        prev.type === 'lbracket' ||
        prev.type === 'dot' ||
        (cur.type === 'operator' && cur.value === '::') ||
        (prev.type === 'operator' && prev.value === '::')
      ) {
        needSpace = false;
      } else if (cur.type === 'lparen') {
        needSpace =
          prev.type === 'word' && SPACE_BEFORE_PAREN_KEYWORDS.has(prev.upper);
      } else if (prev.type === 'semicolon') {
        needSpace = true;
      } else if (prev.type === 'comma') {
        needSpace = false;
      } else if (
        (isAlphaNumLike(prev) && isAlphaNumLike(cur)) ||
        (prev.type === 'word' && cur.type === 'string') ||
        (prev.type === 'string' && cur.type === 'word') ||
        (prev.type === 'rparen' && isAlphaNumLike(cur)) ||
        (prev.type === 'rbracket' && isAlphaNumLike(cur))
      ) {
        needSpace = true;
      } else if (prev.type === 'operator' && cur.type === 'operator') {
        // Prevent '--' turning into comment or operators merging into different multi-char ops
        needSpace = true;
      } else if (
        prev.type === 'operator' &&
        cur.type === 'word' &&
        prev.value === '-'
      ) {
        needSpace = true;
      }
    }

    if (needSpace) out += ' ';
    out += cur.value;
  }

  return out;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(2)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

export function SqlFormatterTool() {
  const [input, setInput] = useState<string>(SAMPLES.analyticsCte.sql);
  const [dialect, setDialect] = useState<SqlDialect>('postgresql');
  const [indent, setIndent] = useState<IndentOption>('2');
  const [keywordCase, setKeywordCase] = useState<KeywordCase>('upper');
  const [commaStyle, setCommaStyle] = useState<CommaStyle>('trailing');
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const analysis = useMemo(() => {
    if (!input.trim()) {
      return {
        empty: true,
        statements: 0,
        lines: 0,
        bytesFormatted: '0 B',
        warnings: [] as string[],
      };
    }
    const tokenized = tokenizeSql(input, dialect);
    const bytes =
      typeof TextEncoder !== 'undefined'
        ? new TextEncoder().encode(input).length
        : input.length;
    return {
      empty: false,
      statements: tokenized.statementCount,
      lines: input.split(/\r\n|\r|\n/).length,
      bytesFormatted: formatBytes(bytes),
      warnings: tokenized.warnings,
    };
  }, [input, dialect]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  const applyFormat = useCallback(
    (overrides?: Partial<SqlFormatOptions>, actionPrefix = 'Formatted') => {
      if (!input.trim()) {
        setNotice('Paste or upload a SQL query to format.');
        return;
      }
      const opts: SqlFormatOptions = {
        dialect: overrides?.dialect ?? dialect,
        indent: overrides?.indent ?? indent,
        keywordCase: overrides?.keywordCase ?? keywordCase,
        commaStyle: overrides?.commaStyle ?? commaStyle,
      };
      const formatted = formatSql(input, opts);
      setInput(formatted);
      const indentLabel =
        opts.indent === 'tab' ? 'tab' : `${opts.indent}-space`;
      setNotice(
        `${actionPrefix} ${DIALECT_LABELS[opts.dialect]} (${indentLabel} indent, ${opts.keywordCase === 'upper' ? 'UPPERCASE' : opts.keywordCase === 'lower' ? 'lowercase' : 'preserved'} keywords, ${opts.commaStyle} commas).`
      );
    },
    [input, dialect, indent, keywordCase, commaStyle]
  );

  const handleMinify = useCallback(() => {
    if (!input.trim()) {
      setNotice('Paste or upload a SQL query to minify.');
      return;
    }
    const minified = minifySql(input, dialect);
    const saved = Math.max(0, input.length - minified.length);
    setInput(minified);
    setNotice(
      saved > 0
        ? `Minified SQL (${saved.toLocaleString()} characters removed; strings & identifiers preserved).`
        : 'Minified SQL query.'
    );
  }, [input, dialect]);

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
    const blob = new Blob([input], { type: 'application/sql;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'formatted.sql';
    a.click();
    URL.revokeObjectURL(url);
  }, [input]);

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const content = ev.target?.result;
      if (typeof content === 'string') {
        setInput(content);
        setNotice(`Loaded ${file.name} (${formatBytes(file.size)})`);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleContainerDrop = (e: DragEvent<HTMLDivElement>) => {
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    if (/\.(sql|ddl|dml|pgsql|mysql|txt)$/i.test(file.name) || file.type === 'text/plain') {
      e.preventDefault();
      e.stopPropagation();
      const reader = new FileReader();
      reader.onload = (ev) => {
        const content = ev.target?.result;
        if (typeof content === 'string') {
          setInput(content);
          setNotice(`Loaded ${file.name}`);
        }
      };
      reader.readAsText(file);
    }
  };

  const handleLoadSample = (key: keyof typeof SAMPLES) => {
    const sample = SAMPLES[key];
    setDialect(sample.dialect);
    setInput(sample.sql);
    setNotice(
      `Loaded ${sample.label} (${DIALECT_LABELS[sample.dialect]}) — click Format / Beautify SQL.`
    );
  };

  const handleClear = () => {
    setInput('');
    setNotice(null);
  };

  return (
    <div className="space-y-3">
      {/* Sample presets & quick file actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
            Presets:
          </span>
          {Object.entries(SAMPLES).map(([key, sample]) => (
            <button
              key={key}
              type="button"
              onClick={() => handleLoadSample(key)}
              className="px-2.5 py-1 text-xs rounded-full transition-colors cursor-pointer hover:bg-[var(--bg-tertiary)]"
              style={{
                background: 'var(--bg-secondary)',
                color: 'var(--text-secondary)',
                border: '1px solid var(--border-primary)',
              }}
            >
              {sample.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".sql,.ddl,.dml,.pgsql,.txt,application/sql,text/plain"
            onChange={handleFileUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="btn-inline"
          >
            Upload .sql
          </button>
          <button
            type="button"
            onClick={handleDownload}
            disabled={!input.trim()}
            className="btn-inline"
          >
            Download
          </button>
          <button
            type="button"
            onClick={handleCopy}
            disabled={!input.trim()}
            className="btn-inline"
          >
            {copied ? 'Copied!' : 'Copy'}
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

      {/* SQL Editor */}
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
              SQL Editor
            </label>
            <span
              className="text-[11px] font-medium px-2 py-0.5 rounded-full"
              style={{
                background: 'var(--bg-tertiary)',
                color: 'var(--text-secondary)',
              }}
            >
              {DIALECT_LABELS[dialect]}
            </span>
          </div>
          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Drop <code>.sql</code> file
          </span>
        </div>

        <div
          className={`editor-container ${
            analysis.warnings.length > 0 ? 'invalid' : ''
          }`}
        >
          <LazyJsonEditor
            value={input}
            onChange={setInput}
            height="420px"
            language="sql"
            onDrop={setInput}
          />
        </div>
      </div>

      {/* Primary Action & Formatting Options Toolbar */}
      <div
        className="flex flex-wrap items-center gap-2.5 p-3 rounded-lg border"
        style={{
          background: 'var(--bg-secondary)',
          borderColor: 'var(--border-primary)',
        }}
      >
        <button
          type="button"
          onClick={() => applyFormat()}
          className="btn btn-primary"
        >
          <FormatIcon className="w-4 h-4" />
          Format / Beautify
        </button>

        <button
          type="button"
          onClick={handleMinify}
          disabled={!input.trim()}
          className="btn btn-secondary disabled:opacity-50"
        >
          Minify SQL
        </button>

        <select
          value={dialect}
          onChange={(e) => {
            const next = e.target.value as SqlDialect;
            setDialect(next);
          }}
          className="px-2.5 py-2 text-sm rounded-lg border cursor-pointer"
          style={{
            background: 'var(--bg-tertiary)',
            borderColor: 'var(--border-primary)',
            color: 'var(--text-primary)',
          }}
          aria-label="SQL dialect"
        >
          <option value="standard">Standard SQL</option>
          <option value="postgresql">PostgreSQL</option>
          <option value="mysql">MySQL</option>
          <option value="sqlite">SQLite</option>
          <option value="bigquery">BigQuery</option>
          <option value="tsql">T-SQL</option>
        </select>

        <select
          value={indent}
          onChange={(e) => {
            const next = e.target.value as IndentOption;
            setIndent(next);
            if (input.trim()) {
              applyFormat({ indent: next }, 'Re-formatted');
            }
          }}
          className="px-2.5 py-2 text-sm rounded-lg border cursor-pointer"
          style={{
            background: 'var(--bg-tertiary)',
            borderColor: 'var(--border-primary)',
            color: 'var(--text-primary)',
          }}
          aria-label="SQL indentation"
        >
          <option value="2">2 spaces</option>
          <option value="4">4 spaces</option>
          <option value="tab">Tab</option>
        </select>

        <select
          value={keywordCase}
          onChange={(e) => {
            const next = e.target.value as KeywordCase;
            setKeywordCase(next);
            if (input.trim()) {
              applyFormat({ keywordCase: next }, 'Re-formatted');
            }
          }}
          className="px-2.5 py-2 text-sm rounded-lg border cursor-pointer"
          style={{
            background: 'var(--bg-tertiary)',
            borderColor: 'var(--border-primary)',
            color: 'var(--text-primary)',
          }}
          aria-label="SQL keyword casing"
        >
          <option value="upper">UPPERCASE keywords</option>
          <option value="lower">lowercase keywords</option>
          <option value="preserve">Preserve casing</option>
        </select>

        <select
          value={commaStyle}
          onChange={(e) => {
            const next = e.target.value as CommaStyle;
            setCommaStyle(next);
            if (input.trim()) {
              applyFormat({ commaStyle: next }, 'Re-formatted');
            }
          }}
          className="px-2.5 py-2 text-sm rounded-lg border cursor-pointer"
          style={{
            background: 'var(--bg-tertiary)',
            borderColor: 'var(--border-primary)',
            color: 'var(--text-primary)',
          }}
          aria-label="SQL comma placement"
        >
          <option value="trailing">Trailing commas</option>
          <option value="leading">Leading commas</option>
        </select>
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

      {/* Live SQL stats bar */}
      {!analysis.empty && analysis.warnings.length === 0 && (
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5 rounded-lg text-sm animate-fade-in"
          style={{
            background: 'rgba(16, 185, 129, 0.1)',
            border: '1px solid rgba(16, 185, 129, 0.25)',
          }}
        >
          <CheckCircleIcon className="w-4 h-4 text-accent-green shrink-0" />
          <span className="font-medium text-accent-green">Ready to Format</span>
          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {analysis.statements} statement{analysis.statements === 1 ? '' : 's'} •{' '}
            {analysis.lines.toLocaleString()} line{analysis.lines === 1 ? '' : 's'} •{' '}
            {analysis.bytesFormatted}
          </span>
        </div>
      )}

      {/* Tokenizer syntax warnings (unclosed quotes/comments/parens) */}
      {analysis.warnings.length > 0 && (
        <div
          className="space-y-1.5 px-3.5 py-3 rounded-lg animate-fade-in"
          style={{
            background: 'rgba(245, 158, 11, 0.1)',
            border: '1px solid rgba(245, 158, 11, 0.25)',
          }}
        >
          <div className="flex items-center gap-2 text-sm">
            <WarningIcon className="w-4 h-4 text-accent-amber shrink-0" />
            <span className="font-medium text-accent-amber">
              SQL Syntax Notice ({analysis.warnings.length})
            </span>
          </div>
          {analysis.warnings.map((w, idx) => (
            <p key={idx} className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              {w}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

function FormatIcon({ className }: { className?: string }) {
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
      <line x1="21" y1="6" x2="3" y2="6" />
      <line x1="21" y1="12" x2="9" y2="12" />
      <line x1="21" y1="18" x2="7" y2="18" />
    </svg>
  );
}

function CheckCircleIcon({ className }: { className?: string }) {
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
      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
      <polyline points="22 4 12 14.01 9 11.01" />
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
