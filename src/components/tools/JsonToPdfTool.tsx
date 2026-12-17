import { useState, useMemo, useCallback, useRef, useEffect, type ChangeEvent } from 'react';
import { LazyJsonEditor } from '@/components/react/LazyJsonEditor';

type PdfLayout = 'table' | 'report' | 'code';
type PdfOrientation = 'portrait' | 'landscape';
type PdfPageSize = 'letter' | 'a4';
type PdfFontPreset = 'small' | 'medium' | 'large';

export interface PdfOptions {
  layout: PdfLayout;
  title: string;
  orientation: PdfOrientation;
  pageSize: PdfPageSize;
  fontPreset: PdfFontPreset;
  includeMetadata: boolean;
}

interface ExtractedTable {
  columns: string[];
  rows: string[][];
  summaryPairs: Array<[string, string]>;
  sourceNote: string;
}

// ============================================================================
// Data Extraction Helpers
// ============================================================================

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function formatCellValue(v: unknown): string {
  if (v === null) return 'null';
  if (v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) {
    if (v.every((item) => item === null || typeof item !== 'object')) {
      return v.map((item) => (item === null ? 'null' : String(item))).join(', ');
    }
    return JSON.stringify(v);
  }
  return JSON.stringify(v);
}

function flattenObjectEntries(
  obj: Record<string, unknown>,
  prefix = ''
): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (isPlainObject(v)) {
      const nested = flattenObjectEntries(v, key);
      if (nested.length === 0) out.push([key, '{}']);
      else out.push(...nested);
    } else {
      out.push([key, formatCellValue(v)]);
    }
  }
  return out;
}

function extractTableData(data: unknown): ExtractedTable {
  if (Array.isArray(data)) {
    if (data.length === 0) {
      return {
        columns: ['Status'],
        rows: [['Empty JSON array ([])']],
        summaryPairs: [],
        sourceNote: '0 records',
      };
    }
    if (data.every((item) => isPlainObject(item))) {
      const colSet: string[] = [];
      const seen = new Set<string>();
      for (const row of data as Record<string, unknown>[]) {
        for (const k of Object.keys(row)) {
          if (!seen.has(k)) {
            seen.add(k);
            colSet.push(k);
          }
        }
      }
      const rows = (data as Record<string, unknown>[]).map((row) =>
        colSet.map((c) => formatCellValue(row[c]))
      );
      return {
        columns: colSet.length > 0 ? colSet : ['(empty object)'],
        rows,
        summaryPairs: [],
        sourceNote: `${rows.length} rows × ${colSet.length} columns`,
      };
    }
    return {
      columns: ['#', 'Value'],
      rows: data.map((item, idx) => [String(idx + 1), formatCellValue(item)]),
      summaryPairs: [],
      sourceNote: `${data.length} array items`,
    };
  }

  if (isPlainObject(data)) {
    // Check if there is a primary array of objects inside the root object
    const entries = Object.entries(data);
    let primaryArrayKey: string | null = null;
    let primaryArrayLen = 0;

    for (const [k, v] of entries) {
      if (
        Array.isArray(v) &&
        v.length > primaryArrayLen &&
        v.every((item) => isPlainObject(item))
      ) {
        primaryArrayKey = k;
        primaryArrayLen = v.length;
      }
    }

    if (primaryArrayKey) {
      const arr = data[primaryArrayKey] as Record<string, unknown>[];
      const summaryPairs: Array<[string, string]> = [];
      for (const [k, v] of entries) {
        if (k === primaryArrayKey) continue;
        if (isPlainObject(v)) {
          summaryPairs.push(...flattenObjectEntries(v, k));
        } else {
          summaryPairs.push([k, formatCellValue(v)]);
        }
      }
      const sub = extractTableData(arr);
      return {
        columns: sub.columns,
        rows: sub.rows,
        summaryPairs,
        sourceNote: `Table from "${primaryArrayKey}" (${sub.sourceNote})`,
      };
    }

    const flat = flattenObjectEntries(data);
    return {
      columns: ['Property', 'Value'],
      rows: flat.length > 0 ? flat : [['(empty)', '{}']],
      summaryPairs: [],
      sourceNote: `${flat.length} key-value properties`,
    };
  }

  return {
    columns: ['Value'],
    rows: [[formatCellValue(data)]],
    summaryPairs: [],
    sourceNote: 'Primitive JSON value',
  };
}

function summarizeJsonStats(data: unknown, rawText: string): {
  rootType: string;
  itemCount: number;
  bytes: number;
} {
  const bytes = new TextEncoder().encode(rawText).length;
  if (Array.isArray(data)) {
    return { rootType: 'Array', itemCount: data.length, bytes };
  }
  if (isPlainObject(data)) {
    return { rootType: 'Object', itemCount: Object.keys(data).length, bytes };
  }
  return { rootType: data === null ? 'Null' : typeof data, itemCount: 1, bytes };
}

// ============================================================================
// Pure-TypeScript Spec-Compliant PDF 1.4 Binary Writer (Zero External Deps)
// ============================================================================

const WINANSI_MAP: Record<string, string> = {
  '\u2014': '--',
  '\u2013': '-',
  '\u2026': '...',
  '\u2018': "'",
  '\u2019': "'",
  '\u201C': '"',
  '\u201D': '"',
  '\u2022': '\x95',
  '\u2192': '->',
  '\u2190': '<-',
  '\u2194': '<->',
  '\u00D7': 'x',
  '\u2264': '<=',
  '\u2265': '>=',
  '\u2260': '!=',
  '\u20AC': 'EUR',
  '\u00A0': ' ',
  '\t': '  ',
};

function sanitizeWinAnsi(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (WINANSI_MAP[ch] !== undefined) {
      out += WINANSI_MAP[ch];
      continue;
    }
    const code = ch.charCodeAt(0);
    if (code >= 32 && code <= 126) {
      out += ch;
    } else if (code >= 160 && code <= 255) {
      out += ch;
    } else if (code === 10 || code === 13) {
      out += ' ';
    } else {
      out += '?';
    }
  }
  return out;
}

function pdfEscapeString(input: string): string {
  const clean = sanitizeWinAnsi(input);
  let out = '';
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (ch === '\\') out += '\\\\';
    else if (ch === '(') out += '\\(';
    else if (ch === ')') out += '\\)';
    else out += ch;
  }
  return `(${out})`;
}

function stringToLatin1Bytes(str: string): Uint8Array {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i += 1) {
    bytes[i] = str.charCodeAt(i) & 0xff;
  }
  return bytes;
}

function estimateTextWidth(text: string, fontSize: number, font: 'F1' | 'F2' | 'F3' | 'F4'): number {
  if (font === 'F3' || font === 'F4') {
    return text.length * fontSize * 0.6;
  }
  let width = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if ('ilI1.,:;\'|!tfjr '.includes(c)) width += 0.29;
    else if ('mwMW@%'.includes(c)) width += 0.84;
    else if (c >= 'A' && c <= 'Z') width += 0.67;
    else width += 0.54;
  }
  return width * fontSize * (font === 'F2' ? 1.06 : 1);
}

function wrapTextToWidth(
  rawText: string,
  maxWidth: number,
  fontSize: number,
  font: 'F1' | 'F2' | 'F3' | 'F4',
  maxLines = 50
): string[] {
  const clean = sanitizeWinAnsi(rawText);
  if (!clean) return [''];
  if (estimateTextWidth(clean, fontSize, font) <= maxWidth) return [clean];

  const lines: string[] = [];
  const words = clean.split(' ');
  let current = '';

  const pushWrappedWord = (word: string) => {
    let chunk = '';
    for (let i = 0; i < word.length; i += 1) {
      const candidate = chunk + word[i];
      if (chunk && estimateTextWidth(candidate, fontSize, font) > maxWidth) {
        lines.push(chunk);
        chunk = word[i];
        if (lines.length >= maxLines) return;
      } else {
        chunk = candidate;
      }
    }
    current = chunk;
  };

  for (const word of words) {
    if (lines.length >= maxLines) break;
    const candidate = current ? `${current} ${word}` : word;
    if (estimateTextWidth(candidate, fontSize, font) <= maxWidth) {
      current = candidate;
    } else if (!current) {
      pushWrappedWord(word);
    } else {
      lines.push(current);
      if (lines.length >= maxLines) {
        current = '';
        break;
      }
      if (estimateTextWidth(word, fontSize, font) <= maxWidth) {
        current = word;
      } else {
        current = '';
        pushWrappedWord(word);
      }
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }

  return lines.length > 0 ? lines : [''];
}

class PdfWriter {
  readonly width: number;
  readonly height: number;
  readonly marginX = 42;
  readonly marginTop = 46;
  readonly marginBottom = 46;
  readonly contentWidth: number;
  readonly baseFontSize: number;
  readonly title: string;
  readonly metadataLine: string | null;

  private pages: string[][] = [];
  private y = 0;

  constructor(options: PdfOptions, metadataLine: string | null) {
    const baseW = options.pageSize === 'a4' ? 595.28 : 612;
    const baseH = options.pageSize === 'a4' ? 841.89 : 792;
    this.width = options.orientation === 'landscape' ? baseH : baseW;
    this.height = options.orientation === 'landscape' ? baseW : baseH;
    this.contentWidth = this.width - this.marginX * 2;
    this.baseFontSize =
      options.fontPreset === 'small' ? 8.5 : options.fontPreset === 'large' ? 11 : 9.5;
    this.title = options.title.trim() || 'JSON Data Report';
    this.metadataLine = options.includeMetadata ? metadataLine : null;

    this.addPage(true);
  }

  private currentStream(): string[] {
    return this.pages[this.pages.length - 1];
  }

  get cursorY(): number {
    return this.y;
  }

  advanceY(delta: number): void {
    this.y -= delta;
  }

  addPage(isFirst = false): void {
    const cmds: string[] = [];
    this.pages.push(cmds);
    this.y = this.height - this.marginTop;

    if (isFirst) {
      // Top blue brand bar
      this.drawRect(this.marginX, this.y + 8, this.contentWidth, 3, [0.04, 0.52, 1]);
      this.y -= 10;
      const titleSize = this.baseFontSize + 7;
      const titleLines = wrapTextToWidth(this.title, this.contentWidth, titleSize, 'F2', 3);
      for (const tl of titleLines) {
        this.drawText(tl, this.marginX, this.y, titleSize, 'F2', [0.07, 0.09, 0.14]);
        this.y -= titleSize + 4;
      }
      if (this.metadataLine) {
        const metaSize = Math.max(7.5, this.baseFontSize - 1.5);
        this.drawText(this.metadataLine, this.marginX, this.y, metaSize, 'F1', [0.42, 0.45, 0.51]);
        this.y -= metaSize + 6;
      }
      this.drawLine(this.marginX, this.y + 2, this.width - this.marginX, this.y + 2, 0.6, [0.84, 0.86, 0.9]);
      this.y -= 12;
    } else {
      const headerSize = Math.max(7.5, this.baseFontSize - 1.5);
      this.drawText(this.title, this.marginX, this.y + 4, headerSize, 'F2', [0.42, 0.45, 0.51]);
      this.drawLine(this.marginX, this.y - 2, this.width - this.marginX, this.y - 2, 0.5, [0.87, 0.89, 0.92]);
      this.y -= 14;
    }
  }

  ensureSpace(neededHeight: number, onNewPage?: () => void): void {
    if (this.y - neededHeight < this.marginBottom) {
      this.addPage(false);
      onNewPage?.();
    }
  }

  drawText(
    text: string,
    x: number,
    y: number,
    size: number,
    font: 'F1' | 'F2' | 'F3' | 'F4',
    rgb: [number, number, number] = [0.1, 0.12, 0.16]
  ): void {
    this.currentStream().push(
      `BT /${font} ${size.toFixed(2)} Tf ${rgb[0].toFixed(3)} ${rgb[1].toFixed(3)} ${rgb[2].toFixed(3)} rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm ${pdfEscapeString(text)} Tj ET`
    );
  }

  drawRect(
    x: number,
    y: number,
    w: number,
    h: number,
    fillRgb?: [number, number, number],
    strokeRgb?: [number, number, number],
    lineWidth = 0.5
  ): void {
    const parts: string[] = ['q'];
    if (fillRgb) {
      parts.push(`${fillRgb[0].toFixed(3)} ${fillRgb[1].toFixed(3)} ${fillRgb[2].toFixed(3)} rg`);
    }
    if (strokeRgb) {
      parts.push(
        `${lineWidth.toFixed(2)} w ${strokeRgb[0].toFixed(3)} ${strokeRgb[1].toFixed(3)} ${strokeRgb[2].toFixed(3)} RG`
      );
    }
    const op = fillRgb && strokeRgb ? 'B' : fillRgb ? 'f' : 'S';
    parts.push(`${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re ${op} Q`);
    this.currentStream().push(parts.join(' '));
  }

  drawLine(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    lineWidth = 0.5,
    rgb: [number, number, number] = [0.85, 0.87, 0.9]
  ): void {
    this.currentStream().push(
      `q ${lineWidth.toFixed(2)} w ${rgb[0].toFixed(3)} ${rgb[1].toFixed(3)} ${rgb[2].toFixed(3)} RG ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S Q`
    );
  }

  drawSectionTitle(label: string): void {
    const size = this.baseFontSize + 2;
    this.ensureSpace(size + 18);
    this.drawRect(this.marginX, this.y - 3, 3, size + 2, [0.04, 0.52, 1]);
    this.drawText(label, this.marginX + 8, this.y, size, 'F2', [0.07, 0.1, 0.16]);
    this.y -= size + 8;
  }

  drawTable(columns: string[], rows: string[][]): void {
    const colCount = Math.max(1, columns.length);
    const cellPadX = 5;
    const cellPadY = 4;
    const tableFont =
      colCount > 7 ? Math.max(6.5, this.baseFontSize - 2) : colCount > 5 ? Math.max(7.5, this.baseFontSize - 1) : this.baseFontSize - 0.5;
    const lineHeight = tableFont + 3;

    // Weight columns mildly by average content length
    const weights = columns.map((col, idx) => {
      let maxLen = Math.min(col.length + 2, 24);
      const sampleCount = Math.min(rows.length, 30);
      for (let r = 0; r < sampleCount; r += 1) {
        maxLen = Math.max(maxLen, Math.min((rows[r][idx] ?? '').length, 34));
      }
      return Math.max(8, maxLen);
    });
    const weightSum = weights.reduce((a, b) => a + b, 0);
    const colWidths = weights.map((w) => (w / weightSum) * this.contentWidth);

    const drawHeaderRow = () => {
      const wrappedHeaders = columns.map((col, idx) =>
        wrapTextToWidth(col, Math.max(18, colWidths[idx] - cellPadX * 2), tableFont, 'F2', 3)
      );
      const maxLines = Math.max(1, ...wrappedHeaders.map((lines) => lines.length));
      const rowHeight = maxLines * lineHeight + cellPadY * 2;
      this.ensureSpace(rowHeight + 14);

      const topY = this.y;
      const bottomY = topY - rowHeight;
      this.drawRect(this.marginX, bottomY, this.contentWidth, rowHeight, [0.93, 0.96, 0.99], [0.8, 0.85, 0.92], 0.5);

      let x = this.marginX;
      for (let c = 0; c < colCount; c += 1) {
        if (c > 0) {
          this.drawLine(x, topY, x, bottomY, 0.4, [0.82, 0.86, 0.92]);
        }
        let textY = topY - cellPadY - tableFont + 1;
        for (const line of wrappedHeaders[c]) {
          this.drawText(line, x + cellPadX, textY, tableFont, 'F2', [0.08, 0.14, 0.24]);
          textY -= lineHeight;
        }
        x += colWidths[c];
      }
      this.y = bottomY;
    };

    drawHeaderRow();

    rows.forEach((row, rowIdx) => {
      const wrappedCells = columns.map((_, idx) =>
        wrapTextToWidth(row[idx] ?? '', Math.max(18, colWidths[idx] - cellPadX * 2), tableFont, 'F1', 12)
      );
      const maxLines = Math.max(1, ...wrappedCells.map((lines) => lines.length));
      const rowHeight = maxLines * lineHeight + cellPadY * 2;

      this.ensureSpace(rowHeight, () => {
        drawHeaderRow();
      });

      const topY = this.y;
      const bottomY = topY - rowHeight;
      const bg: [number, number, number] | undefined =
        rowIdx % 2 === 1 ? [0.98, 0.985, 0.995] : undefined;
      this.drawRect(this.marginX, bottomY, this.contentWidth, rowHeight, bg, [0.87, 0.89, 0.92], 0.4);

      let x = this.marginX;
      for (let c = 0; c < colCount; c += 1) {
        if (c > 0) {
          this.drawLine(x, topY, x, bottomY, 0.35, [0.89, 0.91, 0.94]);
        }
        let textY = topY - cellPadY - tableFont + 1;
        for (const line of wrappedCells[c]) {
          this.drawText(line, x + cellPadX, textY, tableFont, 'F1', [0.16, 0.19, 0.24]);
          textY -= lineHeight;
        }
        x += colWidths[c];
      }
      this.y = bottomY;
    });

    this.y -= 10;
  }

  buildBytes(): Uint8Array {
    // Append consistent footer with page numbers to every page
    const totalPages = this.pages.length;
    const footerFont = 8;
    const footerY = 24;
    for (let p = 0; p < totalPages; p += 1) {
      const stream = this.pages[p];
      stream.push(
        `q 0.50 w 0.870 0.890 0.920 RG ${this.marginX.toFixed(2)} ${(footerY + 12).toFixed(2)} m ${(this.width - this.marginX).toFixed(2)} ${(footerY + 12).toFixed(2)} l S Q`
      );
      stream.push(
        `BT /F1 ${footerFont.toFixed(2)} Tf 0.480 0.510 0.560 rg 1 0 0 1 ${this.marginX.toFixed(2)} ${footerY.toFixed(2)} Tm ${pdfEscapeString('Generated client-side with jsonlint.com')} Tj ET`
      );
      const pageLabel = `Page ${p + 1} of ${totalPages}`;
      const labelW = estimateTextWidth(pageLabel, footerFont, 'F1');
      stream.push(
        `BT /F1 ${footerFont.toFixed(2)} Tf 0.480 0.510 0.560 rg 1 0 0 1 ${(this.width - this.marginX - labelW).toFixed(2)} ${footerY.toFixed(2)} Tm ${pdfEscapeString(pageLabel)} Tj ET`
      );
    }

    const parts: Uint8Array[] = [];
    let byteOffset = 0;

    const pushBytes = (bytes: Uint8Array) => {
      parts.push(bytes);
      byteOffset += bytes.length;
    };

    const pushStr = (s: string) => {
      pushBytes(stringToLatin1Bytes(s));
    };

    // PDF 1.4 Header with binary marker comment
    pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

    const totalObjs = 7 + totalPages * 2;
    const offsets: number[] = new Array(totalObjs + 1).fill(0);

    const writeObj = (id: number, body: string) => {
      offsets[id] = byteOffset;
      pushStr(`${id} 0 obj\n${body}\nendobj\n`);
    };

    const pageIds: number[] = [];
    for (let p = 0; p < totalPages; p += 1) {
      pageIds.push(9 + p * 2);
    }

    writeObj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    writeObj(2, `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${totalPages} >>`);
    writeObj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    writeObj(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    writeObj(5, '<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>');
    writeObj(6, '<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>');
    writeObj(
      7,
      `<< /Title ${pdfEscapeString(this.title)} /Creator ${pdfEscapeString('JSONLint JSON to PDF')} /Producer ${pdfEscapeString('JSONLint Pure-TS PDF 1.4 Writer')} >>`
    );

    for (let p = 0; p < totalPages; p += 1) {
      const contentObjId = 8 + p * 2;
      const pageObjId = 9 + p * 2;
      const streamBytes = stringToLatin1Bytes(`${this.pages[p].join('\n')}\n`);

      offsets[contentObjId] = byteOffset;
      pushStr(`${contentObjId} 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n`);
      pushBytes(streamBytes);
      pushStr('endstream\nendobj\n');

      writeObj(
        pageObjId,
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.width.toFixed(2)} ${this.height.toFixed(2)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R /F4 6 0 R >> >> /Contents ${contentObjId} 0 R >>`
      );
    }

    const xrefOffset = byteOffset;
    pushStr(`xref\n0 ${totalObjs + 1}\n`);
    pushStr('0000000000 65535 f \n');
    for (let id = 1; id <= totalObjs; id += 1) {
      const padded = String(offsets[id]).padStart(10, '0');
      pushStr(`${padded} 00000 n \n`);
    }

    pushStr(
      `trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R /Info 7 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
    );

    const finalBytes = new Uint8Array(byteOffset);
    let cursor = 0;
    for (const chunk of parts) {
      finalBytes.set(chunk, cursor);
      cursor += chunk.length;
    }
    return finalBytes;
  }
}

function renderStructuredPdfNode(
  writer: PdfWriter,
  data: unknown,
  depth = 0
): void {
  const indentX = writer.marginX + Math.min(depth, 4) * 14;
  const availW = writer.width - writer.marginX - indentX;
  const fontSize = writer.baseFontSize;
  const lineH = fontSize + 4;

  if (Array.isArray(data)) {
    if (data.length === 0) {
      writer.ensureSpace(lineH);
      writer.drawText('(empty array)', indentX, writer.cursorY, fontSize, 'F1', [0.45, 0.49, 0.55]);
      writer.advanceY(lineH);
      return;
    }
    if (data.every((item) => isPlainObject(item))) {
      const tbl = extractTableData(data);
      writer.drawTable(tbl.columns, tbl.rows);
      return;
    }
    data.forEach((item, idx) => {
      if (isPlainObject(item) || Array.isArray(item)) {
        writer.ensureSpace(lineH + 6);
        writer.drawText(`Item #${idx + 1}`, indentX, writer.cursorY, fontSize, 'F2', [0.04, 0.42, 0.85]);
        writer.advanceY(lineH);
        renderStructuredPdfNode(writer, item, depth + 1);
      } else {
        const lines = wrapTextToWidth(`- ${formatCellValue(item)}`, availW, fontSize, 'F1', 10);
        for (const line of lines) {
          writer.ensureSpace(lineH);
          writer.drawText(line, indentX, writer.cursorY, fontSize, 'F1', [0.16, 0.19, 0.24]);
          writer.advanceY(lineH);
        }
      }
    });
    return;
  }

  if (isPlainObject(data)) {
    const scalars: Array<[string, string]> = [];
    const complexes: Array<[string, unknown]> = [];
    for (const [k, v] of Object.entries(data)) {
      if (isPlainObject(v) || (Array.isArray(v) && v.some((x) => typeof x === 'object' && x !== null))) {
        complexes.push([k, v]);
      } else {
        scalars.push([k, formatCellValue(v)]);
      }
    }

    if (scalars.length > 0) {
      const labelW = Math.min(160, availW * 0.34);
      const valW = Math.max(80, availW - labelW - 10);
      for (const [k, val] of scalars) {
        const keyLines = wrapTextToWidth(k, labelW - 6, fontSize, 'F2', 3);
        const valLines = wrapTextToWidth(val, valW, fontSize, 'F1', 15);
        const rowLines = Math.max(keyLines.length, valLines.length);
        const rowH = rowLines * lineH + 5;
        writer.ensureSpace(rowH);

        const startY = writer.cursorY;
        keyLines.forEach((kl, i) => {
          writer.drawText(kl, indentX, startY - i * lineH, fontSize, 'F2', [0.22, 0.26, 0.33]);
        });
        valLines.forEach((vl, i) => {
          writer.drawText(vl, indentX + labelW + 6, startY - i * lineH, fontSize, 'F1', [0.1, 0.12, 0.16]);
        });
        writer.drawLine(indentX, startY - rowH + 6, writer.width - writer.marginX, startY - rowH + 6, 0.3, [0.91, 0.93, 0.95]);
        writer.advanceY(rowH);
      }
      writer.advanceY(6);
    }

    for (const [k, v] of complexes) {
      if (depth === 0) {
        writer.drawSectionTitle(k);
      } else {
        writer.ensureSpace(lineH + 10);
        writer.drawText(k, indentX, writer.cursorY, fontSize + 0.5, 'F2', [0.08, 0.16, 0.28]);
        writer.advanceY(lineH + 2);
      }
      renderStructuredPdfNode(writer, v, depth + 1);
      writer.advanceY(4);
    }
    return;
  }

  const lines = wrapTextToWidth(formatCellValue(data), availW, fontSize, 'F1', 20);
  for (const line of lines) {
    writer.ensureSpace(lineH);
    writer.drawText(line, indentX, writer.cursorY, fontSize, 'F1', [0.16, 0.19, 0.24]);
    writer.advanceY(lineH);
  }
}

export function generatePdfBytes(data: unknown, rawJson: string, options: PdfOptions): Uint8Array {
  const stats = summarizeJsonStats(data, rawJson);
  const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  const metaLine = `Generated: ${nowStr}   |   Root: ${stats.rootType} (${stats.itemCount} ${
    stats.itemCount === 1 ? 'entry' : 'entries'
  })   |   Size: ${stats.bytes.toLocaleString()} bytes`;

  const writer = new PdfWriter(options, metaLine);

  if (options.layout === 'table') {
    const tbl = extractTableData(data);
    if (tbl.summaryPairs.length > 0) {
      writer.drawSectionTitle('Summary Metadata');
      writer.drawTable(['Field', 'Value'], tbl.summaryPairs);
    }
    writer.drawSectionTitle(`Data Table (${tbl.sourceNote})`);
    writer.drawTable(tbl.columns, tbl.rows);
  } else if (options.layout === 'report') {
    renderStructuredPdfNode(writer, data, 0);
  } else {
    // Formatted JSON Code layout
    const formatted = JSON.stringify(data, null, 2);
    const codeLines = formatted.split('\n');
    const codeSize = Math.max(7.5, writer.baseFontSize - 1);
    const lineH = codeSize + 3.5;
    const gutterW = Math.max(30, String(codeLines.length).length * codeSize * 0.65 + 12);
    const codeX = writer.marginX + gutterW + 6;
    const maxCharsPerLine = Math.max(24, Math.floor((writer.contentWidth - gutterW - 10) / (codeSize * 0.6)));

    codeLines.forEach((rawLine, idx) => {
      const clean = sanitizeWinAnsi(rawLine);
      const chunks: string[] = [];
      if (clean.length === 0) {
        chunks.push('');
      } else {
        for (let pos = 0; pos < clean.length; pos += maxCharsPerLine) {
          chunks.push(clean.slice(pos, pos + maxCharsPerLine));
        }
      }

      chunks.forEach((chunk, chunkIdx) => {
        writer.ensureSpace(lineH);
        const y = writer.cursorY;
        // Light gutter background
        writer.drawRect(writer.marginX, y - 3, gutterW, lineH, [0.95, 0.96, 0.98]);
        if (chunkIdx === 0) {
          const lnStr = String(idx + 1).padStart(String(codeLines.length).length, ' ');
          writer.drawText(lnStr, writer.marginX + 5, y, codeSize, 'F3', [0.5, 0.54, 0.6]);
        }
        writer.drawText(chunk, codeX, y, codeSize, 'F3', [0.1, 0.13, 0.18]);
        writer.advanceY(lineH);
      });
    });
  }

  return writer.buildBytes();
}

// ============================================================================
// Print / Save as PDF HTML Builder
// ============================================================================

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderReportHtml(data: unknown, depth = 0): string {
  if (Array.isArray(data)) {
    if (data.length === 0) return '<p class="muted">(empty array)</p>';
    if (data.every((item) => isPlainObject(item))) {
      const tbl = extractTableData(data);
      return `<table><thead><tr>${tbl.columns
        .map((c) => `<th>${escapeHtml(c)}</th>`)
        .join('')}</tr></thead><tbody>${tbl.rows
        .map((r) => `<tr>${r.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`)
        .join('')}</tbody></table>`;
    }
    return `<ul>${data
      .map((item) =>
        isPlainObject(item) || Array.isArray(item)
          ? `<li>${renderReportHtml(item, depth + 1)}</li>`
          : `<li>${escapeHtml(formatCellValue(item))}</li>`
      )
      .join('')}</ul>`;
  }
  if (isPlainObject(data)) {
    const scalars: Array<[string, string]> = [];
    const complexes: Array<[string, unknown]> = [];
    for (const [k, v] of Object.entries(data)) {
      if (isPlainObject(v) || (Array.isArray(v) && v.some((x) => typeof x === 'object' && x !== null))) {
        complexes.push([k, v]);
      } else {
        scalars.push([k, formatCellValue(v)]);
      }
    }
    let html = '';
    if (scalars.length > 0) {
      html += `<div class="kv-grid">${scalars
        .map(
          ([k, v]) =>
            `<div class="kv-card"><div class="kv-k">${escapeHtml(k)}</div><div class="kv-v">${escapeHtml(v)}</div></div>`
        )
        .join('')}</div>`;
    }
    for (const [k, v] of complexes) {
      html += `<section class="section"><h3>${escapeHtml(k)}</h3>${renderReportHtml(v, depth + 1)}</section>`;
    }
    return html;
  }
  return `<p>${escapeHtml(formatCellValue(data))}</p>`;
}

function buildPrintableHtml(data: unknown, rawJson: string, options: PdfOptions): string {
  const stats = summarizeJsonStats(data, rawJson);
  const title = options.title.trim() || 'JSON Data Report';
  const fontPx = options.fontPreset === 'small' ? 11 : options.fontPreset === 'large' ? 14 : 12.5;
  const pageRule = `${options.pageSize} ${options.orientation}`;
  const nowStr = new Date().toLocaleString();

  let bodyHtml = '';
  if (options.layout === 'table') {
    const tbl = extractTableData(data);
    if (tbl.summaryPairs.length > 0) {
      bodyHtml += `<div class="kv-grid">${tbl.summaryPairs
        .map(
          ([k, v]) =>
            `<div class="kv-card"><div class="kv-k">${escapeHtml(k)}</div><div class="kv-v">${escapeHtml(v)}</div></div>`
        )
        .join('')}</div>`;
    }
    bodyHtml += `<table><thead><tr>${tbl.columns
      .map((c) => `<th>${escapeHtml(c)}</th>`)
      .join('')}</tr></thead><tbody>${tbl.rows
      .map((r) => `<tr>${r.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`)
      .join('')}</tbody></table>`;
  } else if (options.layout === 'report') {
    bodyHtml = renderReportHtml(data);
  } else {
    const lines = JSON.stringify(data, null, 2).split('\n');
    bodyHtml = `<div class="code-block">${lines
      .map(
        (line, i) =>
          `<div class="code-line"><span class="ln">${i + 1}</span><span class="lc">${escapeHtml(line) || '&nbsp;'}</span></div>`
      )
      .join('')}</div>`;
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>
  @page { size: ${pageRule}; margin: 14mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif; color: #111827; font-size: ${fontPx}px; line-height: 1.5; margin: 0; padding: 12px; }
  .header { border-top: 4px solid #0A84FF; padding-top: 10px; padding-bottom: 10px; border-bottom: 1px solid #d1d5db; margin-bottom: 16px; }
  h1 { font-size: 1.65em; margin: 0 0 4px 0; color: #0f172a; }
  .meta { color: #6b7280; font-size: 0.85em; }
  h3 { font-size: 1.15em; margin: 16px 0 8px 0; padding-left: 8px; border-left: 3px solid #0A84FF; color: #0f172a; break-after: avoid; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 0.92em; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  th { background: #eff6ff; color: #1e293b; text-align: left; font-weight: 600; padding: 6px 8px; border: 1px solid #cbd5e1; }
  td { padding: 5px 8px; border: 1px solid #e2e8f0; vertical-align: top; word-break: break-word; }
  tbody tr:nth-child(even) { background: #f8fafc; }
  .kv-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 8px; margin-bottom: 14px; }
  .kv-card { border: 1px solid #e2e8f0; border-radius: 6px; padding: 7px 10px; background: #f8fafc; break-inside: avoid; }
  .kv-k { font-size: 0.78em; font-weight: 600; color: #64748b; text-transform: uppercase; letter-spacing: 0.03em; }
  .kv-v { font-weight: 500; color: #0f172a; margin-top: 2px; word-break: break-word; }
  .code-block { font-family: "JetBrains Mono", Menlo, Consolas, monospace; font-size: 0.88em; border: 1px solid #e2e8f0; border-radius: 6px; overflow: hidden; }
  .code-line { display: flex; border-bottom: 1px solid #f1f5f9; }
  .ln { width: 42px; text-align: right; padding: 2px 8px; background: #f1f5f9; color: #64748b; user-select: none; flex-shrink: 0; }
  .lc { padding: 2px 10px; white-space: pre-wrap; word-break: break-all; }
  .footer { margin-top: 20px; padding-top: 8px; border-top: 1px solid #e5e7eb; font-size: 0.8em; color: #6b7280; display: flex; justify-content: space-between; }
</style>
</head>
<body>
  <div class="header">
    <h1>${escapeHtml(title)}</h1>
    ${
      options.includeMetadata
        ? `<div class="meta">Generated ${escapeHtml(nowStr)} &bull; Root: ${escapeHtml(stats.rootType)} (${stats.itemCount} entries) &bull; ${stats.bytes.toLocaleString()} bytes</div>`
        : ''
    }
  </div>
  ${bodyHtml}
  <div class="footer">
    <span>Generated client-side with jsonlint.com</span>
    <span>${escapeHtml(options.layout.toUpperCase())} &bull; ${escapeHtml(options.orientation.toUpperCase())}</span>
  </div>
</body>
</html>`;
}

// ============================================================================
// Sample Presets
// ============================================================================

interface PdfPreset {
  id: string;
  label: string;
  title: string;
  layout: PdfLayout;
  orientation: PdfOrientation;
  json: string;
}

const PRESETS: PdfPreset[] = [
  {
    id: 'sales-table',
    label: 'Sales Report (Table)',
    title: 'Q3 SaaS Revenue & Plan Breakdown',
    layout: 'table',
    orientation: 'landscape',
    json: JSON.stringify(
      [
        { invoice: 'INV-2041', customer: 'Northwind Labs', plan: 'Enterprise', seats: 45, mrrUsd: 2250, status: 'Paid', region: 'US-East' },
        { invoice: 'INV-2042', customer: 'BluePeak Systems', plan: 'Pro', seats: 12, mrrUsd: 480, status: 'Paid', region: 'EU-West' },
        { invoice: 'INV-2043', customer: 'Helios Robotics', plan: 'Enterprise', seats: 80, mrrUsd: 4000, status: 'Pending', region: 'US-West' },
        { invoice: 'INV-2044', customer: 'Verve Analytics', plan: 'Starter', seats: 5, mrrUsd: 125, status: 'Paid', region: 'AP-South' },
        { invoice: 'INV-2045', customer: 'Orbit Freight Co.', plan: 'Pro', seats: 24, mrrUsd: 960, status: 'Paid', region: 'US-East' },
        { invoice: 'INV-2046', customer: 'Cedar Health', plan: 'Enterprise', seats: 60, mrrUsd: 3000, status: 'Overdue', region: 'EU-Central' },
      ],
      null,
      2
    ),
  },
  {
    id: 'api-report',
    label: 'Service Health Report',
    title: 'Production API Health & Deployment Summary',
    layout: 'report',
    orientation: 'portrait',
    json: JSON.stringify(
      {
        service: 'checkout-gateway',
        environment: 'production',
        version: '3.14.2',
        healthy: true,
        sla: {
          uptimePercent: 99.98,
          p50LatencyMs: 38,
          p95LatencyMs: 124,
          errorRatePercent: 0.04,
        },
        regions: [
          { region: 'us-east-1', instances: 6, status: 'healthy', cpuPct: 41 },
          { region: 'eu-west-1', instances: 4, status: 'healthy', cpuPct: 36 },
          { region: 'ap-northeast-1', instances: 3, status: 'degraded', cpuPct: 79 },
        ],
        maintainers: ['ada@acme.dev', 'grace@acme.dev', 'ken@acme.dev'],
      },
      null,
      2
    ),
  },
  {
    id: 'code-export',
    label: 'Config Snapshot (Code)',
    title: 'Application Configuration Snapshot',
    layout: 'code',
    orientation: 'portrait',
    json: JSON.stringify(
      {
        name: 'jsonlint-edge-worker',
        compatibilityDate: '2026-04-01',
        routes: ['/api/v1/validate', '/api/v1/format', '/api/v1/schema'],
        rateLimits: {
          anonymousPerMin: 60,
          authenticatedPerMin: 1200,
          burstMultiplier: 2,
        },
        headers: {
          cacheControl: 'public, max-age=3600',
          contentType: 'application/json; charset=utf-8',
        },
      },
      null,
      2
    ),
  },
];

// ============================================================================
// React Component
// ============================================================================

export function JsonToPdfTool() {
  const [jsonInput, setJsonInput] = useState<string>(PRESETS[0].json);
  const [layout, setLayout] = useState<PdfLayout>(PRESETS[0].layout);
  const [title, setTitle] = useState<string>(PRESETS[0].title);
  const [orientation, setOrientation] = useState<PdfOrientation>(PRESETS[0].orientation);
  const [pageSize, setPageSize] = useState<PdfPageSize>('letter');
  const [fontPreset, setFontPreset] = useState<PdfFontPreset>('medium');
  const [includeMetadata, setIncludeMetadata] = useState<boolean>(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [previewDate, setPreviewDate] = useState<string>('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setPreviewDate(new Date().toLocaleDateString());
  }, []);

  const parsed = useMemo(() => {
    const trimmed = jsonInput.trim();
    if (!trimmed) {
      return { status: 'empty' as const, data: null as unknown, error: null as string | null };
    }
    try {
      const data = JSON.parse(trimmed) as unknown;
      return { status: 'valid' as const, data, error: null as string | null };
    } catch (err) {
      return {
        status: 'invalid' as const,
        data: null as unknown,
        error: `Invalid JSON: ${err instanceof Error ? err.message : 'Parse error'}`,
      };
    }
  }, [jsonInput]);

  const tablePreview = useMemo(
    () => (parsed.status === 'valid' ? extractTableData(parsed.data) : null),
    [parsed]
  );

  const formattedCodeLines = useMemo(
    () => (parsed.status === 'valid' ? JSON.stringify(parsed.data, null, 2).split('\n') : []),
    [parsed]
  );

  const stats = useMemo(
    () => (parsed.status === 'valid' ? summarizeJsonStats(parsed.data, jsonInput) : null),
    [parsed, jsonInput]
  );

  const pdfOptions: PdfOptions = {
    layout,
    title,
    orientation,
    pageSize,
    fontPreset,
    includeMetadata,
  };

  const handleLoadPreset = (preset: PdfPreset) => {
    setJsonInput(preset.json);
    setLayout(preset.layout);
    setTitle(preset.title);
    setOrientation(preset.orientation);
    setNotice(`Loaded "${preset.label}" sample.`);
  };

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const content = typeof ev.target?.result === 'string' ? ev.target.result : '';
      setJsonInput(content);
      setTitle(file.name.replace(/\.json$/i, ''));
      setNotice(`Loaded ${file.name}.`);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleDownloadPdf = useCallback(() => {
    if (parsed.status !== 'valid') return;
    const bytes = generatePdfBytes(parsed.data, jsonInput, pdfOptions);
    const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const safeSlug =
      (title.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'json-report');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeSlug}.pdf`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice(`Downloaded ${safeSlug}.pdf (${(bytes.length / 1024).toFixed(1)} KB, PDF 1.4).`);
  }, [parsed, jsonInput, pdfOptions, title]);

  const handlePrintPdf = useCallback(() => {
    if (parsed.status !== 'valid') return;
    const html = buildPrintableHtml(parsed.data, jsonInput, pdfOptions);
    const popup = window.open('', '_blank', 'width=960,height=740');
    if (popup) {
      popup.document.open();
      popup.document.write(html);
      popup.document.close();
      popup.focus();
      window.setTimeout(() => popup.print(), 250);
      return;
    }

    // Popup-blocked fallback: hidden print iframe
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);
    const doc = iframe.contentWindow?.document;
    if (doc) {
      doc.open();
      doc.write(html);
      doc.close();
      window.setTimeout(() => {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
        window.setTimeout(() => document.body.removeChild(iframe), 1500);
      }, 250);
    }
  }, [parsed, jsonInput, pdfOptions]);

  const previewFontClass =
    fontPreset === 'small' ? 'text-[11px]' : fontPreset === 'large' ? 'text-sm' : 'text-xs';

  return (
    <div className="space-y-3">
      {/* Layout Selector & Presets */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex flex-wrap rounded-lg p-0.5 border"
          style={{
            background: 'var(--bg-tertiary)',
            borderColor: 'var(--border-primary)',
          }}
          role="tablist"
          aria-label="PDF layout mode"
        >
          {(
            [
              { id: 'table', label: 'Data Table' },
              { id: 'report', label: 'Structured Report' },
              { id: 'code', label: 'Formatted JSON Code' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={layout === tab.id}
              onClick={() => setLayout(tab.id)}
              className="px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer"
              style={{
                background: layout === tab.id ? 'var(--accent-primary)' : 'transparent',
                color: layout === tab.id ? '#ffffff' : 'var(--text-secondary)',
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
            Presets:
          </span>
          {PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => handleLoadPreset(preset)}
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

      {/* PDF Customization Controls */}
      <div
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 p-3 rounded-lg border text-xs"
        style={{
          background: 'var(--bg-secondary)',
          borderColor: 'var(--border-primary)',
        }}
      >
        <div className="sm:col-span-2 flex flex-col gap-1">
          <label htmlFor="pdf-doc-title" className="font-medium" style={{ color: 'var(--text-muted)' }}>
            Document Title
          </label>
          <input
            id="pdf-doc-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="JSON Data Report"
            className="input-base !py-1.5 !text-xs"
          />
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="pdf-orientation" className="font-medium" style={{ color: 'var(--text-muted)' }}>
            Orientation &amp; Paper
          </label>
          <div className="flex gap-1.5">
            <select
              id="pdf-orientation"
              value={orientation}
              onChange={(e) => setOrientation(e.target.value as PdfOrientation)}
              className="flex-1 px-2 py-1.5 rounded text-xs cursor-pointer"
              style={{
                background: 'var(--bg-tertiary)',
                color: 'var(--text-primary)',
                border: '1px solid var(--border-primary)',
              }}
            >
              <option value="portrait">Portrait</option>
              <option value="landscape">Landscape</option>
            </select>
            <select
              aria-label="Paper size"
              value={pageSize}
              onChange={(e) => setPageSize(e.target.value as PdfPageSize)}
              className="px-2 py-1.5 rounded text-xs cursor-pointer"
              style={{
                background: 'var(--bg-tertiary)',
                color: 'var(--text-primary)',
                border: '1px solid var(--border-primary)',
              }}
            >
              <option value="letter">Letter</option>
              <option value="a4">A4</option>
            </select>
          </div>
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="pdf-font-size" className="font-medium" style={{ color: 'var(--text-muted)' }}>
            Font Size
          </label>
          <select
            id="pdf-font-size"
            value={fontPreset}
            onChange={(e) => setFontPreset(e.target.value as PdfFontPreset)}
            className="px-2 py-1.5 rounded text-xs cursor-pointer"
            style={{
              background: 'var(--bg-tertiary)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border-primary)',
            }}
          >
            <option value="small">Compact (8.5 pt)</option>
            <option value="medium">Standard (9.5 pt)</option>
            <option value="large">Large (11 pt)</option>
          </select>
        </div>

        <div className="flex items-end pb-1">
          <label
            className="inline-flex items-center gap-1.5 cursor-pointer select-none"
            style={{ color: 'var(--text-secondary)' }}
          >
            <input
              type="checkbox"
              checked={includeMetadata}
              onChange={(e) => setIncludeMetadata(e.target.checked)}
              className="rounded cursor-pointer"
            />
            <span>Include timestamp &amp; metadata</span>
          </label>
        </div>
      </div>

      {/* Action Buttons */}
      <div
        className="flex flex-wrap items-center gap-2 p-3 rounded-lg border"
        style={{
          background: 'var(--bg-secondary)',
          borderColor: 'var(--border-primary)',
        }}
      >
        <button
          type="button"
          onClick={handleDownloadPdf}
          disabled={parsed.status !== 'valid'}
          className="btn btn-primary !py-1.5 !px-4 !text-xs disabled:opacity-50"
        >
          Download .pdf File
        </button>

        <button
          type="button"
          onClick={handlePrintPdf}
          disabled={parsed.status !== 'valid'}
          className="btn btn-secondary !py-1.5 !px-3.5 !text-xs disabled:opacity-50"
        >
          Print / Save as PDF
        </button>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json,text/plain"
          onChange={handleFileUpload}
          className="hidden"
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="btn btn-secondary !py-1.5 !px-3 !text-xs"
        >
          Upload .json
        </button>

        <button
          type="button"
          onClick={() => {
            setJsonInput('');
            setNotice(null);
          }}
          className="btn btn-secondary !py-1.5 !px-3 !text-xs ml-auto"
        >
          Clear
        </button>
      </div>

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

      {parsed.error && (
        <div
          className="px-3.5 py-2.5 rounded-lg text-sm animate-fade-in"
          style={{
            background: 'rgba(239, 68, 68, 0.1)',
            color: 'var(--accent-red)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
          }}
        >
          {parsed.error}
        </div>
      )}

      {/* Split View: JSON Input & Live PDF Sheet Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 min-w-0">
          <div className="editor-panel-header">
            <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
              Input JSON
            </label>
            {stats && (
              <span className="text-[11px] font-mono" style={{ color: 'var(--text-muted)' }}>
                {stats.rootType} • {stats.itemCount} {stats.itemCount === 1 ? 'item' : 'items'}
              </span>
            )}
          </div>
          <div className={`editor-container ${parsed.status === 'invalid' ? 'invalid' : ''}`}>
            <LazyJsonEditor
              value={jsonInput}
              onChange={(val) => {
                setJsonInput(val);
                setNotice(null);
              }}
              height="480px"
              language="json"
              onDrop={setJsonInput}
            />
          </div>
        </div>

        {/* Live Paper Preview */}
        <div className="lg:col-span-7 min-w-0">
          <div className="editor-panel-header">
            <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
              Live PDF Preview ({pageSize.toUpperCase()} {orientation})
            </label>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              100% client-side PDF 1.4
            </span>
          </div>

          <div
            className="rounded-lg border p-4 overflow-auto h-[480px]"
            style={{
              background: 'var(--bg-tertiary)',
              borderColor: 'var(--border-primary)',
            }}
          >
            {parsed.status !== 'valid' ? (
              <div
                className="h-full flex items-center justify-center text-sm"
                style={{ color: 'var(--text-muted)' }}
              >
                {parsed.status === 'empty'
                  ? 'Paste valid JSON on the left to preview your PDF report.'
                  : 'Fix the JSON syntax error to render the PDF preview.'}
              </div>
            ) : (
              <div
                className={`mx-auto rounded shadow-md bg-white text-slate-900 p-6 ${previewFontClass}`}
                style={{
                  maxWidth: orientation === 'landscape' ? '100%' : '620px',
                  minHeight: '420px',
                }}
              >
                {/* Document Header */}
                <div className="border-t-4 border-[#0A84FF] pt-3 pb-3 border-b border-slate-200 mb-4">
                  <div className="text-lg font-bold text-slate-900 leading-tight">
                    {title.trim() || 'JSON Data Report'}
                  </div>
                  {includeMetadata && stats && (
                    <div className="text-[11px] text-slate-500 mt-1">
                      {previewDate ? `Generated ${previewDate}` : 'Generated locally'} • Root: {stats.rootType} (
                      {stats.itemCount} entries) • {stats.bytes.toLocaleString()} bytes
                    </div>
                  )}
                </div>

                {/* Layout 1: Data Table */}
                {layout === 'table' && tablePreview && (
                  <div className="space-y-3">
                    {tablePreview.summaryPairs.length > 0 && (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {tablePreview.summaryPairs.map(([k, v], idx) => (
                          <div
                            key={idx}
                            className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5"
                          >
                            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                              {k}
                            </div>
                            <div className="font-medium text-slate-900 break-words">{v}</div>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="text-[11px] font-semibold text-slate-600">
                      {tablePreview.sourceNote}
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left">
                        <thead>
                          <tr className="bg-blue-50 text-slate-800">
                            {tablePreview.columns.map((col) => (
                              <th
                                key={col}
                                className="border border-slate-300 px-2 py-1.5 font-semibold whitespace-nowrap"
                              >
                                {col}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {tablePreview.rows.map((row, rIdx) => (
                            <tr
                              key={rIdx}
                              className={rIdx % 2 === 1 ? 'bg-slate-50' : 'bg-white'}
                            >
                              {row.map((cell, cIdx) => (
                                <td
                                  key={cIdx}
                                  className="border border-slate-200 px-2 py-1.5 text-slate-700 align-top break-words"
                                >
                                  {cell}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* Layout 2: Structured Report */}
                {layout === 'report' && (
                  <ReportPreviewNode data={parsed.data} depth={0} />
                )}

                {/* Layout 3: Formatted JSON Code */}
                {layout === 'code' && (
                  <div className="rounded border border-slate-200 overflow-hidden font-mono text-[11px] leading-relaxed">
                    {formattedCodeLines.map((line, idx) => (
                      <div
                        key={idx}
                        className="flex border-b border-slate-100 last:border-b-0"
                      >
                        <span className="w-10 shrink-0 select-none text-right pr-2 py-0.5 bg-slate-100 text-slate-400">
                          {idx + 1}
                        </span>
                        <span className="px-2.5 py-0.5 whitespace-pre-wrap break-all text-slate-800">
                          {line || ' '}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Paper Footer */}
                <div className="mt-6 pt-2 border-t border-slate-200 flex items-center justify-between text-[10px] text-slate-400">
                  <span>Generated client-side with jsonlint.com</span>
                  <span>Page 1</span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function ReportPreviewNode({ data, depth }: { data: unknown; depth: number }) {
  if (Array.isArray(data)) {
    if (data.length === 0) {
      return <div className="text-slate-400 italic">(empty array)</div>;
    }
    if (data.every((item) => isPlainObject(item))) {
      const tbl = extractTableData(data);
      return (
        <div className="overflow-x-auto mb-3">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="bg-blue-50 text-slate-800">
                {tbl.columns.map((c) => (
                  <th key={c} className="border border-slate-300 px-2 py-1 font-semibold">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tbl.rows.map((r, ri) => (
                <tr key={ri} className={ri % 2 === 1 ? 'bg-slate-50' : 'bg-white'}>
                  {r.map((cell, ci) => (
                    <td key={ci} className="border border-slate-200 px-2 py-1 text-slate-700">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    return (
      <ul className="list-disc pl-5 space-y-0.5 mb-2 text-slate-700">
        {data.map((item, idx) => (
          <li key={idx}>
            {isPlainObject(item) || Array.isArray(item) ? (
              <ReportPreviewNode data={item} depth={depth + 1} />
            ) : (
              formatCellValue(item)
            )}
          </li>
        ))}
      </ul>
    );
  }

  if (isPlainObject(data)) {
    const scalars: Array<[string, string]> = [];
    const complexes: Array<[string, unknown]> = [];
    for (const [k, v] of Object.entries(data)) {
      if (
        isPlainObject(v) ||
        (Array.isArray(v) && v.some((x) => typeof x === 'object' && x !== null))
      ) {
        complexes.push([k, v]);
      } else {
        scalars.push([k, formatCellValue(v)]);
      }
    }

    return (
      <div className="space-y-3">
        {scalars.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {scalars.map(([k, v]) => (
              <div
                key={k}
                className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5"
              >
                <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                  {k}
                </div>
                <div className="font-medium text-slate-900 break-words mt-0.5">{v}</div>
              </div>
            ))}
          </div>
        )}
        {complexes.map(([k, v]) => (
          <div key={k} className="space-y-1.5">
            <div className="font-semibold text-slate-900 border-l-[3px] border-[#0A84FF] pl-2">
              {k}
            </div>
            <div className="pl-2">
              <ReportPreviewNode data={v} depth={depth + 1} />
            </div>
          </div>
        ))}
      </div>
    );
  }

  return <div className="text-slate-800">{formatCellValue(data)}</div>;
}
