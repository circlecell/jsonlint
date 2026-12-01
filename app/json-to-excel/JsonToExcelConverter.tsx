'use client';

import { useState, useCallback } from 'react';
import { JsonEditor } from '@/components/JsonEditor';

// Flatten nested objects to dot notation
function flattenObject(obj: any, prefix = ''): Record<string, any> {
  const result: Record<string, any> = {};
  
  for (const [key, value] of Object.entries(obj)) {
    const newKey = prefix ? `${prefix}.${key}` : key;
    
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      Object.assign(result, flattenObject(value, newKey));
    } else if (Array.isArray(value)) {
      // Convert arrays to comma-separated strings
      result[newKey] = value.map(v => 
        typeof v === 'object' ? JSON.stringify(v) : String(v)
      ).join(', ');
    } else {
      result[newKey] = value;
    }
  }
  
  return result;
}

function flattenArray(arr: any[]): any[] {
  return arr.map(item => flattenObject(item));
}

// Calculate column widths based on content
function calculateColumnWidths(data: any[], headers: string[]): number[] {
  return headers.map(header => {
    const maxContentLength = Math.max(
      header.length,
      ...data.map(row => String(row[header] ?? '').length)
    );
    return Math.min(Math.max(maxContentLength + 2, 10), 50);
  });
}

// Fixed parts of the .xlsx package (everything except the workbook and sheet data)
const CONTENT_TYPES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
</Types>`;
const ROOT_RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
const WORKBOOK_RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
</Relationships>`;
// Style 0 = default cell, style 1 = header (bold on a grey fill)
const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE0E0E0"/><bgColor indexed="64"/></patternFill></fill></fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>
</styleSheet>`;

// CRC-32 checksum (required by the ZIP container that .xlsx uses)
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let k = 0; k < 8; k++) {
      crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// Pack files into a ZIP archive (stored, no compression)
function createZip(files: { name: string; content: string }[], type: string): Blob {
  const encoder = new TextEncoder();
  const entries = files.map(file => {
    const name = encoder.encode(file.name);
    const content = encoder.encode(file.content);
    return { name, content, crc: crc32(content) };
  });
  const localSize = entries.reduce((sum, entry) => sum + 30 + entry.name.length + entry.content.length, 0);
  const centralSize = entries.reduce((sum, entry) => sum + 46 + entry.name.length, 0);
  const out = new Uint8Array(localSize + centralSize + 22);
  const view = new DataView(out.buffer);
  const offsets: number[] = [];
  let pos = 0;

  // Local file headers, each followed by the file content
  for (const entry of entries) {
    offsets.push(pos);
    view.setUint32(pos, 0x04034b50, true);
    view.setUint16(pos + 4, 20, true); // version needed
    view.setUint16(pos + 12, 0x21, true); // date: 1980-01-01
    view.setUint32(pos + 14, entry.crc, true);
    view.setUint32(pos + 18, entry.content.length, true); // compressed size
    view.setUint32(pos + 22, entry.content.length, true); // uncompressed size
    view.setUint16(pos + 26, entry.name.length, true);
    out.set(entry.name, pos + 30);
    out.set(entry.content, pos + 30 + entry.name.length);
    pos += 30 + entry.name.length + entry.content.length;
  }

  // Central directory
  const centralStart = pos;
  entries.forEach((entry, i) => {
    view.setUint32(pos, 0x02014b50, true);
    view.setUint16(pos + 4, 20, true); // version made by
    view.setUint16(pos + 6, 20, true); // version needed
    view.setUint16(pos + 14, 0x21, true); // date: 1980-01-01
    view.setUint32(pos + 16, entry.crc, true);
    view.setUint32(pos + 20, entry.content.length, true); // compressed size
    view.setUint32(pos + 24, entry.content.length, true); // uncompressed size
    view.setUint16(pos + 28, entry.name.length, true);
    view.setUint32(pos + 42, offsets[i], true); // local header offset
    out.set(entry.name, pos + 46);
    pos += 46 + entry.name.length;
  });

  // End of central directory
  view.setUint32(pos, 0x06054b50, true);
  view.setUint16(pos + 8, entries.length, true);
  view.setUint16(pos + 10, entries.length, true);
  view.setUint32(pos + 12, pos - centralStart, true);
  view.setUint32(pos + 16, centralStart, true);

  return new Blob([out], { type });
}

// Column index to Excel letter (0 -> A, 26 -> AA)
function columnLetter(index: number): string {
  let letter = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    letter = String.fromCharCode(65 + ((n - 1) % 26)) + letter;
  }
  return letter;
}

// Generate Excel file using pure JavaScript (no external dependencies)
function generateXlsx(data: any[], sheetName: string): Blob {
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error('Data must be a non-empty array');
  }

  const headers = Object.keys(data[0]);
  if (data.length + 1 > 1048576 || headers.length > 16384) {
    throw new Error('Excel sheets are limited to 1,048,576 rows and 16,384 columns');
  }
  const columns = headers.map((_, i) => columnLetter(i));
  // Excel rejects sheet names longer than 31 characters or containing \ / ? * [ ] :
  const safeSheetName = sheetName.replace(/[\\/?*[\]:]/g, '_').replace(/^'+|'+$/g, '').trim().slice(0, 31) || 'Sheet1';
  
  // Worksheet XML template
  let xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>`;

  // Text cells point into the shared strings table, as in files saved by Excel itself
  const strings: string[] = [];
  const textCell = (ref: string, text: string, style = ''): string => {
    strings.push(`<si><t xml:space="preserve">${escapeXml(text)}</t></si>`);
    return `<c r="${ref}"${style} t="s"><v>${strings.length - 1}</v></c>`;
  };

  // Add header row
  xml += '\n    <row r="1">';
  headers.forEach((header, i) => {
    xml += textCell(`${columns[i]}1`, header, ' s="1"');
  });
  xml += '</row>';

  // Add data rows
  data.forEach((row, rowIndex) => {
    const rowNumber = rowIndex + 2;
    xml += `\n    <row r="${rowNumber}">`;
    headers.forEach((header, i) => {
      const { type, displayValue } = getCellType(row[header]);
      const ref = `${columns[i]}${rowNumber}`;
      if (type === 'Number') {
        xml += `<c r="${ref}"><v>${displayValue}</v></c>`;
      } else if (type === 'Boolean') {
        xml += `<c r="${ref}" t="b"><v>${displayValue}</v></c>`;
      } else if (displayValue !== '') {
        xml += textCell(ref, displayValue);
      }
    });
    xml += '</row>';
  });

  xml += `
  </sheetData>
</worksheet>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="${escapeXml(safeSheetName)}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;
  const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${strings.join('')}</sst>`;

  return createZip([
    { name: '[Content_Types].xml', content: CONTENT_TYPES_XML },
    { name: '_rels/.rels', content: ROOT_RELS_XML },
    { name: 'xl/workbook.xml', content: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', content: WORKBOOK_RELS_XML },
    { name: 'xl/styles.xml', content: STYLES_XML },
    { name: 'xl/sharedStrings.xml', content: sharedStringsXml },
    { name: 'xl/worksheets/sheet1.xml', content: xml },
  ], 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}

function escapeXml(str: string): string {
  return String(str)
    // Drop control characters that are not allowed in XML (Excel refuses to open the file)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function getCellType(value: any): { type: string; displayValue: string } {
  if (value === null || value === undefined) {
    return { type: 'String', displayValue: '' };
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return { type: 'Number', displayValue: String(value) };
  }
  if (typeof value === 'boolean') {
    return { type: 'Boolean', displayValue: value ? '1' : '0' };
  }
  return { type: 'String', displayValue: String(value) };
}

export function JsonToExcelConverter() {
  const [input, setInput] = useState(`[
  {
    "name": "Alice Johnson",
    "age": 30,
    "department": "Engineering",
    "salary": 95000,
    "active": true
  },
  {
    "name": "Bob Smith",
    "age": 25,
    "department": "Marketing",
    "salary": 65000,
    "active": true
  },
  {
    "name": "Carol Williams",
    "age": 35,
    "department": "Engineering",
    "salary": 110000,
    "active": false
  }
]`);
  const [error, setError] = useState<string | null>(null);
  const [sheetName, setSheetName] = useState('Sheet1');
  const [flattenNested, setFlattenNested] = useState(true);
  const [preview, setPreview] = useState<{ headers: string[]; rows: any[] } | null>(null);

  const generatePreview = useCallback(() => {
    try {
      let parsed = JSON.parse(input);
      
      // Wrap single object in array
      if (!Array.isArray(parsed)) {
        parsed = [parsed];
      }
      
      if (parsed.length === 0) {
        throw new Error('JSON array is empty');
      }

      // Flatten if needed
      const data = flattenNested ? flattenArray(parsed) : parsed;
      const headers = Object.keys(data[0]);
      
      setPreview({ headers, rows: data.slice(0, 5) }); // Show first 5 rows
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Invalid JSON');
      setPreview(null);
    }
  }, [input, flattenNested]);

  const handleDownload = useCallback(() => {
    try {
      let parsed = JSON.parse(input);
      
      if (!Array.isArray(parsed)) {
        parsed = [parsed];
      }
      
      if (parsed.length === 0) {
        throw new Error('JSON array is empty');
      }

      const data = flattenNested ? flattenArray(parsed) : parsed;
      const blob = generateXlsx(data, sheetName);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${sheetName.replace(/[^a-zA-Z0-9]/g, '_')}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Conversion failed');
    }
  }, [input, sheetName, flattenNested]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div>
          <div className="editor-panel-header">
            <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
              JSON Input (array of objects)
            </label>
          </div>
          <JsonEditor
            value={input}
            onChange={setInput}
            height="350px"
            language="json"
          />
        </div>

        <div>
          <div className="editor-panel-header">
            <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
              Preview (first 5 rows)
            </label>
          </div>
          <div 
            className="h-[350px] overflow-auto rounded border"
            style={{ 
              background: 'var(--bg-secondary)',
              borderColor: 'var(--border-primary)'
            }}
          >
            {preview ? (
              <table className="w-full text-sm">
                <thead>
                  <tr style={{ background: 'var(--bg-tertiary)' }}>
                    {preview.headers.map((h, i) => (
                      <th 
                        key={i} 
                        className="px-3 py-2 text-left font-medium border-b"
                        style={{ 
                          color: 'var(--text-primary)',
                          borderColor: 'var(--border-primary)'
                        }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((row, i) => (
                    <tr key={i}>
                      {preview.headers.map((h, j) => (
                        <td 
                          key={j}
                          className="px-3 py-2 border-b"
                          style={{ 
                            color: 'var(--text-secondary)',
                            borderColor: 'var(--border-primary)'
                          }}
                        >
                          {String(row[h] ?? '')}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div 
                className="h-full flex items-center justify-center text-sm"
                style={{ color: 'var(--text-muted)' }}
              >
                Click "Preview" to see table structure
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-4 p-3 rounded" style={{ background: 'var(--bg-secondary)' }}>
        <div className="flex items-center gap-2">
          <label className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            Sheet name:
          </label>
          <input
            type="text"
            value={sheetName}
            onChange={(e) => setSheetName(e.target.value || 'Sheet1')}
            className="px-2 py-1 rounded text-sm w-28"
            style={{
              background: 'var(--bg-primary)',
              border: '1px solid var(--border-primary)',
              color: 'var(--text-primary)',
            }}
          />
        </div>

        <label className="flex items-center gap-2 text-sm cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
          <input
            type="checkbox"
            checked={flattenNested}
            onChange={(e) => setFlattenNested(e.target.checked)}
            className="rounded"
          />
          Flatten nested objects
        </label>

        <button
          onClick={generatePreview}
          className="px-4 py-2 rounded font-medium transition-colors"
          style={{
            background: 'var(--bg-tertiary)',
            color: 'var(--text-primary)',
            border: '1px solid var(--border-primary)',
          }}
        >
          Preview
        </button>

        <button
          onClick={handleDownload}
          className="px-4 py-2 rounded font-medium transition-colors"
          style={{
            background: 'var(--accent-blue)',
            color: 'white',
          }}
        >
          Download Excel
        </button>
      </div>

      {error && (
        <div
          className="p-3 rounded text-sm"
          style={{
            background: 'rgba(239, 68, 68, 0.1)',
            color: 'var(--accent-red)',
            border: '1px solid var(--accent-red)',
          }}
        >
          {error}
        </div>
      )}

      <div
        className="p-3 rounded text-sm"
        style={{
          background: 'var(--bg-secondary)',
          border: '1px solid var(--border-primary)',
          color: 'var(--text-muted)',
        }}
      >
        💡 <strong>Tip:</strong> Your JSON should be an array of objects where each object becomes a row. 
        Nested objects will be flattened to dot notation (e.g., <code>address.city</code>).
      </div>
    </div>
  );
}
