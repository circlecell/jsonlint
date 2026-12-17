import {
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { XMLValidator, XMLParser } from 'fast-xml-parser';
import copy from 'copy-to-clipboard';
import { LazyJsonEditor } from '@/components/react/LazyJsonEditor';

type IndentOption = '2' | '4' | 'tab';

type XmlTokenType =
  | 'pi'
  | 'comment'
  | 'cdata'
  | 'doctype'
  | 'open'
  | 'close'
  | 'selfClosing'
  | 'text';

interface XmlToken {
  type: XmlTokenType;
  raw: string;
  tagName?: string;
}

interface XmlErrorDetail {
  code: string;
  message: string;
  line: number;
  column: number;
  snippet: string;
}

interface XmlStats {
  rootElement: string | null;
  topLevelElements: number;
  elements: number;
  attributes: number;
  comments: number;
  cdataSections: number;
  lines: number;
  bytesFormatted: string;
}

const SAMPLES: Record<string, { label: string; xml: string }> = {
  rss: {
    label: 'RSS Feed',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>JSONLint Developer Updates</title>
    <link>https://jsonlint.com/</link>
    <description>Guides, tools, and releases for working with JSON, YAML, and XML.</description>
    <language>en-us</language>
    <!-- Latest published articles -->
    <item>
      <title>Mastering JSON Schema Draft 2020-12</title>
      <link>https://jsonlint.com/json-schema</link>
      <guid isPermaLink="true">https://jsonlint.com/json-schema</guid>
      <pubDate>Mon, 16 Dec 2026 09:00:00 GMT</pubDate>
      <description><![CDATA[Learn how to validate complex payloads with <code>$defs</code> &amp; unevaluatedProperties.]]></description>
    </item>
    <item>
      <title>Comparing JSON, YAML, and XML for APIs</title>
      <link>https://jsonlint.com/json-vs-xml</link>
      <guid isPermaLink="true">https://jsonlint.com/json-vs-xml</guid>
      <pubDate>Fri, 13 Dec 2026 14:30:00 GMT</pubDate>
      <description>A practical breakdown of payload size, readability, and schema ecosystems.</description>
    </item>
  </channel>
</rss>`,
  },
  maven: {
    label: 'Maven POM',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0"
         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 http://maven.apache.org/xsd/maven-4.0.0.xsd">
  <modelVersion>4.0.0</modelVersion>

  <groupId>com.jsonlint</groupId>
  <artifactId>schema-service</artifactId>
  <version>2.4.0</version>
  <packaging>jar</packaging>

  <properties>
    <java.version>21</java.version>
    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
  </properties>

  <dependencies>
    <dependency>
      <groupId>com.fasterxml.jackson.core</groupId>
      <artifactId>jackson-databind</artifactId>
      <version>2.18.2</version>
    </dependency>
    <dependency>
      <groupId>org.junit.jupiter</groupId>
      <artifactId>junit-jupiter</artifactId>
      <version>5.11.4</version>
      <scope>test</scope>
    </dependency>
  </dependencies>
</project>`,
  },
  config: {
    label: 'Config XML',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<configuration environment="production">
  <!-- HTTP server settings -->
  <server host="0.0.0.0" port="8443" tls="true">
    <timeouts connectMs="3000" readMs="15000" />
    <compression enabled="true" minBytes="1024" />
  </server>
  <logging level="INFO">
    <appender name="stdout" format="json" />
    <appender name="file" path="/var/log/app.log" maxSizeMB="100" />
  </logging>
  <features>
    <flag name="strictValidation" enabled="true" />
    <flag name="betaTreeEditor" enabled="false" />
  </features>
</configuration>`,
  },
};

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(2)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function buildCaretSnippet(source: string, line: number, column: number): string {
  const lines = source.split(/\r\n|\r|\n/);
  const target = lines[line - 1] ?? '';
  const visible = target.slice(0, 200);
  const caretPos = Math.min(Math.max(column - 1, 0), visible.length);
  return `${visible}\n${' '.repeat(caretPos)}^`;
}

/**
 * Quote-aware XML tokenizer that preserves attributes, CDATA, comments,
 * processing instructions, DOCTYPE declarations, and self-closing tags.
 */
function tokenizeXml(xml: string): XmlToken[] {
  const tokens: XmlToken[] = [];
  const len = xml.length;
  let i = 0;

  while (i < len) {
    if (xml[i] === '<') {
      // Comment: <!-- ... -->
      if (xml.startsWith('<!--', i)) {
        const end = xml.indexOf('-->', i + 4);
        const closeIdx = end === -1 ? len : end + 3;
        tokens.push({ type: 'comment', raw: xml.slice(i, closeIdx) });
        i = closeIdx;
        continue;
      }

      // CDATA: <![CDATA[ ... ]]>
      if (xml.startsWith('<![CDATA[', i)) {
        const end = xml.indexOf(']]>', i + 9);
        const closeIdx = end === -1 ? len : end + 3;
        tokens.push({ type: 'cdata', raw: xml.slice(i, closeIdx) });
        i = closeIdx;
        continue;
      }

      // Processing Instruction / XML Declaration: <? ... ?>
      if (xml.startsWith('<?', i)) {
        const end = xml.indexOf('?>', i + 2);
        const closeIdx = end === -1 ? len : end + 2;
        tokens.push({ type: 'pi', raw: xml.slice(i, closeIdx) });
        i = closeIdx;
        continue;
      }

      // DOCTYPE or other declaration: <!DOCTYPE ...> (may contain internal [ ... ])
      if (xml.startsWith('<!', i)) {
        let j = i + 2;
        let inBracket = 0;
        let quote: string | null = null;
        while (j < len) {
          const ch = xml[j];
          if (quote) {
            if (ch === quote) quote = null;
          } else if (ch === '"' || ch === "'") {
            quote = ch;
          } else if (ch === '[') {
            inBracket++;
          } else if (ch === ']' && inBracket > 0) {
            inBracket--;
          } else if (ch === '>' && inBracket === 0) {
            j++;
            break;
          }
          j++;
        }
        tokens.push({ type: 'doctype', raw: xml.slice(i, j) });
        i = j;
        continue;
      }

      // Regular opening, closing, or self-closing tag (quote-aware scan for >)
      let j = i + 1;
      let quote: string | null = null;
      while (j < len) {
        const ch = xml[j];
        if (quote) {
          if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === '>') {
          j++;
          break;
        }
        j++;
      }

      const raw = xml.slice(i, j);
      if (raw.startsWith('</')) {
        const nameMatch = raw.match(/^<\/\s*([^\s>]+)/);
        tokens.push({ type: 'close', raw, tagName: nameMatch?.[1] });
      } else if (raw.endsWith('/>')) {
        const nameMatch = raw.match(/^<\s*([^\s/>]+)/);
        tokens.push({ type: 'selfClosing', raw, tagName: nameMatch?.[1] });
      } else {
        const nameMatch = raw.match(/^<\s*([^\s/>]+)/);
        tokens.push({ type: 'open', raw, tagName: nameMatch?.[1] });
      }
      i = j;
    } else {
      const nextTag = xml.indexOf('<', i);
      const end = nextTag === -1 ? len : nextTag;
      tokens.push({ type: 'text', raw: xml.slice(i, end) });
      i = end;
    }
  }

  return tokens;
}

/**
 * Normalize whitespace inside an opening/self-closing tag outside of quoted attribute values.
 */
function normalizeTagWhitespace(rawTag: string): string {
  let out = '';
  let quote: string | null = null;
  let prevWasSpace = false;

  for (let i = 0; i < rawTag.length; i++) {
    const ch = rawTag[i];
    if (quote) {
      out += ch;
      if (ch === quote) quote = null;
      prevWasSpace = false;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      prevWasSpace = false;
    } else if (/\s/.test(ch)) {
      if (!prevWasSpace) {
        out += ' ';
        prevWasSpace = true;
      }
    } else {
      out += ch;
      prevWasSpace = false;
    }
  }

  return out.replace(/\s+>/g, '>').replace(/\s+\/>/g, ' />');
}

function prettyPrintXml(xml: string, indentUnit: string): string {
  const tokens = tokenizeXml(xml);
  const lines: string[] = [];
  let depth = 0;

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];

    if (token.type === 'text') {
      const trimmed = token.raw.trim();
      if (trimmed) {
        lines.push(`${indentUnit.repeat(depth)}${trimmed}`);
      }
      continue;
    }

    if (
      token.type === 'pi' ||
      token.type === 'doctype' ||
      token.type === 'comment' ||
      token.type === 'cdata'
    ) {
      lines.push(`${indentUnit.repeat(depth)}${token.raw}`);
      continue;
    }

    if (token.type === 'selfClosing') {
      lines.push(`${indentUnit.repeat(depth)}${normalizeTagWhitespace(token.raw)}`);
      continue;
    }

    if (token.type === 'open') {
      const openTag = normalizeTagWhitespace(token.raw);
      const next = tokens[i + 1];
      const nextNext = tokens[i + 2];

      // Empty pair: <tag></tag>
      if (next && next.type === 'close' && next.tagName === token.tagName) {
        lines.push(`${indentUnit.repeat(depth)}${openTag}${next.raw}`);
        i += 1;
        continue;
      }

      // Single text or CDATA leaf: <tag>text</tag>
      if (
        next &&
        (next.type === 'text' || next.type === 'cdata') &&
        nextNext &&
        nextNext.type === 'close' &&
        nextNext.tagName === token.tagName
      ) {
        if (next.type === 'text') {
          const inner = next.raw.trim();
          if (!inner.includes('\n')) {
            lines.push(`${indentUnit.repeat(depth)}${openTag}${inner}${nextNext.raw}`);
            i += 2;
            continue;
          }
        } else if (!next.raw.includes('\n')) {
          lines.push(`${indentUnit.repeat(depth)}${openTag}${next.raw}${nextNext.raw}`);
          i += 2;
          continue;
        }
      }

      lines.push(`${indentUnit.repeat(depth)}${openTag}`);
      depth++;
      continue;
    }

    if (token.type === 'close') {
      depth = Math.max(0, depth - 1);
      lines.push(`${indentUnit.repeat(depth)}${token.raw}`);
    }
  }

  return lines.join('\n') + '\n';
}

function minifyXml(xml: string): string {
  const tokens = tokenizeXml(xml);
  const parts: string[] = [];

  for (const token of tokens) {
    if (token.type === 'text') {
      const trimmed = token.raw.trim();
      if (trimmed) parts.push(trimmed);
    } else if (token.type === 'open' || token.type === 'selfClosing') {
      parts.push(normalizeTagWhitespace(token.raw).replace(/\s+\/>$/, '/>'));
    } else {
      parts.push(token.raw);
    }
  }

  return parts.join('');
}

function countTagAttributes(rawTag: string): number {
  let count = 0;
  let quote: string | null = null;
  for (let i = 0; i < rawTag.length; i++) {
    const ch = rawTag[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '=') {
      count++;
    }
  }
  return count;
}

function analyzeXmlStats(xml: string): XmlStats {
  const tokens = tokenizeXml(xml);
  let depth = 0;
  let elements = 0;
  let attributes = 0;
  let comments = 0;
  let cdataSections = 0;
  let rootElement: string | null = null;
  let topLevelElements = 0;

  for (const token of tokens) {
    if (token.type === 'open') {
      if (depth === 0) {
        if (!rootElement && token.tagName) rootElement = token.tagName;
        topLevelElements++;
      }
      elements++;
      attributes += countTagAttributes(token.raw);
      depth++;
    } else if (token.type === 'selfClosing') {
      if (depth === 0) {
        if (!rootElement && token.tagName) rootElement = token.tagName;
        topLevelElements++;
      }
      elements++;
      attributes += countTagAttributes(token.raw);
    } else if (token.type === 'close') {
      depth = Math.max(0, depth - 1);
    } else if (token.type === 'comment') {
      comments++;
    } else if (token.type === 'cdata') {
      cdataSections++;
    }
  }

  const bytes =
    typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(xml).length
      : xml.length;

  return {
    rootElement,
    topLevelElements,
    elements,
    attributes,
    comments,
    cdataSections,
    lines: xml.split(/\r\n|\r|\n/).length,
    bytesFormatted: formatBytes(bytes),
  };
}

export interface XmlValidatorProps {
  mode?: 'validate' | 'format';
}

const MINIFIED_FORMAT_SAMPLE = `<?xml version="1.0" encoding="UTF-8"?><order id="ORD-2026-419" status="confirmed"><customer id="CUST-88"><name>Ada Lovelace</name><email>ada@analytical.dev</email></customer><items><item sku="JSON-PRO" qty="2" currency="USD"><title>Enterprise Schema License</title><price>49.00</price></item><item sku="SUPPORT-24X7" qty="1" currency="USD"><title>Priority SLA Add-on</title><price>99.00</price></item></items><!-- Ship via digital delivery --><notes><![CDATA[Webhook endpoint: https://api.example.com/hook?env=prod&v=2]]></notes></order>`;

export function XmlValidator({ mode = 'validate' }: XmlValidatorProps = {}) {
  const isFormatMode = mode === 'format';
  const [input, setInput] = useState<string>(
    isFormatMode ? MINIFIED_FORMAT_SAMPLE : SAMPLES.rss.xml
  );
  const [indentOption, setIndentOption] = useState<IndentOption>('2');
  const [showJsonPane, setShowJsonPane] = useState(false);
  const [copiedXml, setCopiedXml] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const validation = useMemo<{
    status: 'idle' | 'valid' | 'invalid';
    error: XmlErrorDetail | null;
    warnings: string[];
  }>(() => {
    if (!input.trim()) {
      return { status: 'idle', error: null, warnings: [] };
    }

    const res = XMLValidator.validate(input, { allowBooleanAttributes: true });
    if (res === true) {
      const warnings: string[] = [];
      const analyzed = analyzeXmlStats(input);
      if (analyzed.topLevelElements > 1) {
        warnings.push(
          `Multiple root elements detected (${analyzed.topLevelElements}). Strict XML 1.0 documents require a single root element wrapping the entire document.`
        );
      } else if (analyzed.topLevelElements === 0) {
        warnings.push(
          'No root XML element found. A well-formed XML document should contain a root element.'
        );
      }
      return { status: 'valid', error: null, warnings };
    }

    const line = res.err.line || 1;
    const column = res.err.col || 1;
    return {
      status: 'invalid',
      error: {
        code: res.err.code || 'InvalidXml',
        message: res.err.msg || 'Malformed XML syntax',
        line,
        column,
        snippet: buildCaretSnippet(input, line, column),
      },
      warnings: [],
    };
  }, [input]);

  const stats = useMemo<XmlStats | null>(() => {
    if (!input.trim()) return null;
    return analyzeXmlStats(input);
  }, [input]);

  const jsonOutput = useMemo(() => {
    if (!showJsonPane || validation.status !== 'valid') return '';
    try {
      const parser = new XMLParser({
        ignoreAttributes: false,
        attributeNamePrefix: '@_',
        allowBooleanAttributes: true,
        parseTagValue: true,
        parseAttributeValue: false,
        cdataPropName: '#cdata',
      });
      const parsed = parser.parse(input);
      return JSON.stringify(parsed, null, 2);
    } catch (e) {
      return `// Conversion error: ${e instanceof Error ? e.message : 'Unable to convert XML'}`;
    }
  }, [input, showJsonPane, validation.status]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  const handleValidateClick = useCallback(() => {
    if (!input.trim()) {
      setNotice('Paste or upload XML to validate.');
      return;
    }
    if (validation.status === 'valid') {
      setNotice(
        stats?.rootElement
          ? `Well-formed XML (<${stats.rootElement}>, ${stats.elements} elements).`
          : 'Well-formed XML.'
      );
    }
  }, [input, validation.status, stats]);

  const handlePrettyPrint = useCallback(
    (overrideIndent?: IndentOption) => {
      if (!input.trim()) {
        setNotice('Paste or upload XML to format.');
        return;
      }
      if (validation.status !== 'valid') {
        if (validation.error) {
          setNotice(
            `Cannot format malformed XML — fix ${validation.error.code} at line ${validation.error.line}, col ${validation.error.column}.`
          );
        }
        return;
      }
      const opt = overrideIndent ?? indentOption;
      const unit = opt === 'tab' ? '\t' : ' '.repeat(parseInt(opt, 10));
      const formatted = prettyPrintXml(input, unit);
      setInput(formatted);
      setNotice(
        `Formatted XML with ${opt === 'tab' ? 'tab' : `${opt}-space`} indentation.`
      );
    },
    [input, indentOption, validation.status, validation.error]
  );

  const handleIndentChange = useCallback(
    (nextIndent: IndentOption) => {
      setIndentOption(nextIndent);
      if (isFormatMode && validation.status === 'valid' && input.trim()) {
        const unit = nextIndent === 'tab' ? '\t' : ' '.repeat(parseInt(nextIndent, 10));
        setInput(prettyPrintXml(input, unit));
        setNotice(
          `Re-formatted XML with ${nextIndent === 'tab' ? 'tab' : `${nextIndent}-space`} indentation.`
        );
      }
    },
    [isFormatMode, validation.status, input]
  );

  const handleMinify = useCallback(() => {
    if (validation.status !== 'valid') return;
    const minified = minifyXml(input);
    setInput(minified);
    setNotice('Minified XML (preserved attributes, comments, and CDATA).');
  }, [input, validation.status]);

  const handleToggleJson = () => {
    setShowJsonPane((prev) => !prev);
  };

  const handleCopyXml = useCallback(async () => {
    if (!input) return;
    try {
      await navigator.clipboard.writeText(input);
    } catch {
      copy(input);
    }
    setCopiedXml(true);
    setTimeout(() => setCopiedXml(false), 2000);
  }, [input]);

  const handleCopyJson = useCallback(async () => {
    if (!jsonOutput) return;
    try {
      await navigator.clipboard.writeText(jsonOutput);
    } catch {
      copy(jsonOutput);
    }
    setCopiedJson(true);
    setTimeout(() => setCopiedJson(false), 2000);
  }, [jsonOutput]);

  const handleDownloadXml = useCallback(() => {
    if (!input.trim()) return;
    const blob = new Blob([input], { type: 'application/xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'formatted.xml';
    a.click();
    URL.revokeObjectURL(url);
  }, [input]);

  const handleDownloadJson = useCallback(() => {
    if (!jsonOutput) return;
    const blob = new Blob([jsonOutput], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'converted.json';
    a.click();
    URL.revokeObjectURL(url);
  }, [jsonOutput]);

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
    if (
      /\.(xml|rss|atom|svg|xsd|xhtml|pom|plist|txt)$/i.test(file.name) ||
      file.type.includes('xml') ||
      file.type === 'text/plain'
    ) {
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
    setInput(SAMPLES[key].xml);
    setNotice(`Loaded ${SAMPLES[key].label} XML sample.`);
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
            Samples:
          </span>
          {isFormatMode && (
            <button
              type="button"
              onClick={() => {
                setInput(MINIFIED_FORMAT_SAMPLE);
                setNotice('Loaded Minified XML sample — click Format XML to beautify.');
              }}
              className="px-2.5 py-1 text-xs rounded-full transition-colors cursor-pointer hover:bg-[var(--bg-tertiary)]"
              style={{
                background: 'var(--bg-secondary)',
                color: 'var(--text-secondary)',
                border: '1px solid var(--border-primary)',
              }}
            >
              Minified XML
            </button>
          )}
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
            accept=".xml,.rss,.atom,.svg,.xsd,.xhtml,.plist,application/xml,text/xml,.txt"
            onChange={handleFileUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="btn-inline"
          >
            Upload .xml
          </button>
          <button
            type="button"
            onClick={handleDownloadXml}
            disabled={!input.trim()}
            className="btn-inline"
          >
            Download
          </button>
          <button
            type="button"
            onClick={handleCopyXml}
            disabled={!input.trim()}
            className="btn-inline"
          >
            {copiedXml ? 'Copied!' : 'Copy'}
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

      {/* Editor pane(s) */}
      <div
        className={`grid grid-cols-1 gap-4 ${showJsonPane ? 'lg:grid-cols-2' : ''}`}
      >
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
                XML Editor
              </label>
              {validation.status === 'valid' && (
                <span
                  className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                  style={{
                    background: 'var(--status-valid-bg)',
                    color: 'var(--accent-green)',
                  }}
                >
                  Well-Formed XML
                </span>
              )}
              {validation.status === 'invalid' && (
                <span
                  className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                  style={{
                    background: 'var(--status-error-bg)',
                    color: 'var(--accent-red)',
                  }}
                >
                  {validation.error?.code || 'Invalid XML'}
                </span>
              )}
            </div>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Drop <code>.xml</code> file
            </span>
          </div>

          <div
            className={`editor-container ${
              validation.status === 'valid' ? 'valid' : ''
            } ${validation.status === 'invalid' ? 'invalid' : ''}`}
          >
            <LazyJsonEditor
              value={input}
              onChange={setInput}
              height="420px"
              language="xml"
              errorLine={validation.error?.line ?? null}
              onDrop={setInput}
            />
          </div>
        </div>

        {showJsonPane && (
          <div className="min-w-0">
            <div className="editor-panel-header">
              <span
                className="text-sm font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                JSON Output Preview
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleCopyJson}
                  disabled={!jsonOutput}
                  className="btn-inline"
                >
                  {copiedJson ? 'Copied!' : 'Copy JSON'}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadJson}
                  disabled={!jsonOutput}
                  className="btn-inline"
                >
                  Download .json
                </button>
                <button
                  type="button"
                  onClick={() => setShowJsonPane(false)}
                  className="btn-inline"
                  aria-label="Hide JSON preview"
                >
                  Hide
                </button>
              </div>
            </div>

            <div className="editor-container">
              <LazyJsonEditor
                value={
                  validation.status === 'valid'
                    ? jsonOutput
                    : '// Fix XML well-formedness errors to preview JSON output'
                }
                readOnly
                height="420px"
                language="json"
              />
            </div>
          </div>
        )}
      </div>

      {/* Primary Action Toolbar */}
      <div
        className="flex flex-wrap items-center gap-2.5 p-3 rounded-lg border"
        style={{
          background: 'var(--bg-secondary)',
          borderColor: 'var(--border-primary)',
        }}
      >
        {isFormatMode ? (
          <>
            <button
              type="button"
              onClick={() => handlePrettyPrint()}
              className="btn btn-primary"
            >
              <FormatIcon className="w-4 h-4" />
              Format XML
            </button>

            <select
              value={indentOption}
              onChange={(e) => handleIndentChange(e.target.value as IndentOption)}
              className="px-2.5 py-2 text-sm rounded-lg border cursor-pointer"
              style={{
                background: 'var(--bg-tertiary)',
                borderColor: 'var(--border-primary)',
                color: 'var(--text-primary)',
              }}
              aria-label="XML indentation style"
            >
              <option value="2">2 spaces</option>
              <option value="4">4 spaces</option>
              <option value="tab">Tab</option>
            </select>

            <button
              type="button"
              onClick={handleMinify}
              disabled={validation.status !== 'valid'}
              className="btn btn-secondary disabled:opacity-50"
            >
              Minify XML
            </button>

            <button
              type="button"
              onClick={handleValidateClick}
              disabled={!input.trim()}
              className="btn btn-secondary disabled:opacity-50"
            >
              Validate
            </button>

            <button
              type="button"
              onClick={handleToggleJson}
              className="btn btn-secondary ml-auto"
              style={
                showJsonPane
                  ? {
                      borderColor: 'var(--accent-blue)',
                      color: 'var(--accent-blue)',
                    }
                  : undefined
              }
            >
              {showJsonPane ? 'Hide JSON Preview' : 'Convert to JSON'}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={handleValidateClick}
              className="btn btn-primary"
            >
              <CheckIcon className="w-4 h-4" />
              Validate XML
            </button>

            <button
              type="button"
              onClick={() => handlePrettyPrint()}
              disabled={validation.status !== 'valid'}
              className="btn btn-secondary disabled:opacity-50"
            >
              Pretty Print
            </button>

            <select
              value={indentOption}
              onChange={(e) => setIndentOption(e.target.value as IndentOption)}
              className="px-2.5 py-2 text-sm rounded-lg border cursor-pointer"
              style={{
                background: 'var(--bg-tertiary)',
                borderColor: 'var(--border-primary)',
                color: 'var(--text-primary)',
              }}
              aria-label="XML indentation style"
            >
              <option value="2">2 spaces</option>
              <option value="4">4 spaces</option>
              <option value="tab">Tab</option>
            </select>

            <button
              type="button"
              onClick={handleMinify}
              disabled={validation.status !== 'valid'}
              className="btn btn-secondary disabled:opacity-50"
            >
              Minify
            </button>

            <button
              type="button"
              onClick={handleToggleJson}
              className="btn btn-secondary ml-auto"
              style={
                showJsonPane
                  ? {
                      borderColor: 'var(--accent-blue)',
                      color: 'var(--accent-blue)',
                    }
                  : undefined
              }
            >
              {showJsonPane ? 'Hide JSON Preview' : 'Convert to JSON'}
            </button>
          </>
        )}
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

      {/* Valid status + stats banner */}
      {validation.status === 'valid' && (
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5 rounded-lg text-sm animate-fade-in"
          style={{
            background: 'rgba(16, 185, 129, 0.1)',
            border: '1px solid rgba(16, 185, 129, 0.25)',
          }}
        >
          <CheckCircleIcon className="w-4 h-4 text-accent-green shrink-0" />
          <span className="font-medium text-accent-green">Well-Formed XML</span>
          {stats && (
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {stats.rootElement && <>root <code>&lt;{stats.rootElement}&gt;</code> • </>}
              {stats.elements.toLocaleString()} elements •{' '}
              {stats.attributes.toLocaleString()} attributes •{' '}
              {stats.lines.toLocaleString()} lines • {stats.bytesFormatted}
            </span>
          )}
        </div>
      )}

      {/* Warnings (e.g., multiple root elements) */}
      {validation.warnings.length > 0 && (
        <div
          className="space-y-1.5 px-3.5 py-3 rounded-lg animate-fade-in"
          style={{
            background: 'rgba(245, 158, 11, 0.1)',
            border: '1px solid rgba(245, 158, 11, 0.25)',
          }}
        >
          <div className="flex items-center gap-2 text-sm">
            <WarningIcon className="w-4 h-4 text-accent-amber shrink-0" />
            <span className="font-medium text-accent-amber">XML Structure Notice</span>
          </div>
          {validation.warnings.map((w, idx) => (
            <p key={idx} className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              {w}
            </p>
          ))}
        </div>
      )}

      {/* Error diagnostic card */}
      {validation.status === 'invalid' && validation.error && (
        <div
          className="space-y-2.5 px-3.5 py-3 rounded-lg animate-fade-in"
          style={{
            background: 'rgba(239, 68, 68, 0.1)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
          }}
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <XCircleIcon className="w-4 h-4 text-accent-red shrink-0" />
            <span className="font-semibold text-accent-red">Malformed XML</span>
            <span
              className="font-mono text-xs px-1.5 py-0.5 rounded"
              style={{
                background: 'var(--bg-tertiary)',
                color: 'var(--accent-red)',
              }}
            >
              {validation.error.code}
            </span>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              line {validation.error.line}, col {validation.error.column}
            </span>
          </div>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            {validation.error.message}
          </p>
          {validation.error.snippet && (
            <pre
              className="p-2.5 rounded text-xs font-mono overflow-x-auto"
              style={{
                background: 'var(--bg-secondary)',
                color: 'var(--text-primary)',
                border: '1px solid var(--border-primary)',
              }}
            >
              {validation.error.snippet}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

function CheckIcon({ className }: { className?: string }) {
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
      <polyline points="20 6 9 17 4 12" />
    </svg>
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
