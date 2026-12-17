import {
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { loadAll, dump, YAMLException, CORE_SCHEMA, mergeTag } from 'js-yaml';
import { XMLParser, XMLBuilder, XMLValidator } from 'fast-xml-parser';
import copy from 'copy-to-clipboard';
import { LazyJsonEditor } from '@/components/react/LazyJsonEditor';

const YAML_SCHEMA = CORE_SCHEMA.withTags(mergeTag);

export type YamlXmlMode = 'yaml-to-xml' | 'xml-to-yaml';
type IndentSpaces = 2 | 4;
type AttrPrefixOption = '@_' | '@' | '-' | 'ignore';
type XmlFormatStyle = 'pretty' | 'compact';

export interface YamlXmlConverterProps {
  mode: YamlXmlMode;
}

interface ConversionError {
  title: string;
  code?: string;
  message: string;
  line: number;
  column: number;
  snippet: string;
}

interface ConversionResult {
  status: 'idle' | 'valid' | 'invalid';
  output: string;
  error: ConversionError | null;
  warnings: string[];
}

const YAML_SAMPLES: Record<string, { label: string; rootElement: string; yaml: string }> = {
  kubernetes: {
    label: 'Kubernetes',
    rootElement: 'manifest',
    yaml: `apiVersion: v1
kind: Service
metadata:
  name: jsonlint-api
  namespace: production
  labels:
    app: jsonlint
    tier: backend
spec:
  type: ClusterIP
  selector:
    app: jsonlint
  ports:
    - name: http
      protocol: TCP
      port: 80
      targetPort: 8080`,
  },
  spring: {
    label: 'Spring Config',
    rootElement: 'application',
    yaml: `server:
  port: 8443
  compression:
    enabled: true
    minResponseSize: 1024
spring:
  application:
    name: billing-service
  datasource:
    url: jdbc:postgresql://db.internal:5432/billing
    hikari:
      maximumPoolSize: 20
      connectionTimeoutMs: 3000
logging:
  level:
    root: INFO
    com.jsonlint: DEBUG`,
  },
  configAttrs: {
    label: 'Config w/ Attributes',
    rootElement: 'configuration',
    yaml: `configuration:
  "@_environment": production
  "@_version": "2.0"
  server:
    "@_host": 0.0.0.0
    "@_port": "8443"
    tls:
      "@_enabled": "true"
      minVersion: TLSv1.3
  features:
    flag:
      - "@_name": strictValidation
        "@_enabled": "true"
        "#text": Enforce strict XML 1.0 well-formedness
      - "@_name": compactOutput
        "@_enabled": "false"
        "#text": Strip indentation whitespace`,
  },
};

const XML_SAMPLES: Record<string, { label: string; xml: string }> = {
  maven: {
    label: 'Maven POM',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <groupId>com.jsonlint</groupId>
  <artifactId>format-bridge</artifactId>
  <version>3.1.0</version>
  <packaging>jar</packaging>
  <properties>
    <java.version>21</java.version>
    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
  </properties>
  <dependencies>
    <dependency>
      <groupId>com.fasterxml.jackson.dataformat</groupId>
      <artifactId>jackson-dataformat-yaml</artifactId>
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
  rss: {
    label: 'RSS Feed',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>JSONLint Engineering</title>
    <link>https://jsonlint.com/</link>
    <description>Developer tools for JSON, YAML, XML, and SQL.</description>
    <item>
      <title>Converting YAML and XML Safely</title>
      <link>https://jsonlint.com/yaml-to-xml</link>
      <guid isPermaLink="true">https://jsonlint.com/yaml-to-xml</guid>
      <pubDate>Thu, 17 Dec 2026 10:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Formatting SQL Across Six Dialects</title>
      <link>https://jsonlint.com/sql-formatter</link>
      <guid isPermaLink="true">https://jsonlint.com/sql-formatter</guid>
      <pubDate>Wed, 16 Dec 2026 09:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>`,
  },
  springConfig: {
    label: 'Spring / Config XML',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<configuration environment="production" region="us-east-1">
  <server host="0.0.0.0" port="8443" tls="true">
    <timeouts connectMs="3000" readMs="15000" />
    <compression enabled="true" minBytes="1024" />
  </server>
  <logging level="INFO">
    <appender name="stdout" format="json" />
    <appender name="file" path="/var/log/app.log" maxSizeMB="100" />
  </logging>
  <features>
    <flag name="strictMode" enabled="true">Require valid schemas</flag>
    <flag name="auditTrail" enabled="true">Log config diffs</flag>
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

function sanitizeXmlName(rawName: string, fallback = 'item'): string {
  const cleaned = rawName.trim().replace(/[^a-zA-Z0-9_.:-]/g, '_');
  if (!cleaned) return fallback;
  if (!/^[a-zA-Z_:]/.test(cleaned)) {
    return `_${cleaned}`;
  }
  return cleaned;
}

function normalizeForXmlBuilder(
  value: unknown,
  attrPrefix: AttrPrefixOption
): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => {
      if (Array.isArray(item)) {
        return { item: normalizeForXmlBuilder(item, attrPrefix) };
      }
      return normalizeForXmlBuilder(item, attrPrefix);
    });
  }

  const out: Record<string, unknown> = {};
  for (const [rawKey, rawVal] of Object.entries(value as Record<string, unknown>)) {
    if (rawKey === '#text' || rawKey === '#cdata') {
      out[rawKey] = rawVal === undefined ? null : rawVal;
      continue;
    }

    if (attrPrefix !== 'ignore' && rawKey.startsWith(attrPrefix) && rawKey.length > attrPrefix.length) {
      const attrName = sanitizeXmlName(rawKey.slice(attrPrefix.length), 'attr');
      out[`${attrPrefix}${attrName}`] = rawVal === null || rawVal === undefined ? '' : rawVal;
      continue;
    }

    const safeTag = sanitizeXmlName(rawKey, 'item');
    out[safeTag] = normalizeForXmlBuilder(rawVal, attrPrefix);
  }
  return out;
}

export function convertYamlToXml(
  yamlText: string,
  options: {
    rootElement: string;
    includeDeclaration: boolean;
    attrPrefix: AttrPrefixOption;
    indentSpaces: IndentSpaces;
    xmlFormat: XmlFormatStyle;
  }
): ConversionResult {
  if (!yamlText.trim()) {
    return { status: 'idle', output: '', error: null, warnings: [] };
  }

  const warnings: string[] = [];
  let docs: unknown[];
  try {
    docs = loadAll(yamlText, { schema: YAML_SCHEMA });
  } catch (err) {
    if (err instanceof YAMLException || (err && typeof err === 'object' && 'mark' in err)) {
      const yamlErr = err as YAMLException;
      const line = yamlErr.mark ? yamlErr.mark.line + 1 : 1;
      const column = yamlErr.mark ? yamlErr.mark.column + 1 : 1;
      return {
        status: 'invalid',
        output: '',
        error: {
          title: 'Invalid YAML Input',
          message: yamlErr.reason || yamlErr.message || 'Malformed YAML syntax',
          line,
          column,
          snippet: buildCaretSnippet(yamlText, line, column),
        },
        warnings,
      };
    }
    return {
      status: 'invalid',
      output: '',
      error: {
        title: 'Invalid YAML Input',
        message: err instanceof Error ? err.message : 'Unable to parse YAML',
        line: 1,
        column: 1,
        snippet: buildCaretSnippet(yamlText, 1, 1),
      },
      warnings,
    };
  }

  if (docs.length === 0) {
    return { status: 'idle', output: '', error: null, warnings: [] };
  }

  try {
    const rawRoot = options.rootElement.trim();
    const safeRoot = sanitizeXmlName(rawRoot || 'root', 'root');
    const ignoreAttributes = options.attrPrefix === 'ignore';

    let payload: unknown;
    if (docs.length > 1) {
      warnings.push(
        `Multi-document YAML stream (${docs.length} documents) wrapped as <document> elements inside <${safeRoot}>.`
      );
      payload = {
        [safeRoot]: {
          document: docs.map((d) => normalizeForXmlBuilder(d, options.attrPrefix)),
        },
      };
    } else {
      const doc = docs[0];
      const normalized = normalizeForXmlBuilder(doc, options.attrPrefix);
      if (normalized !== null && typeof normalized === 'object' && !Array.isArray(normalized)) {
        const obj = normalized as Record<string, unknown>;
        const keys = Object.keys(obj);
        const singleKey = keys.length === 1 ? keys[0] : null;
        const singleIsAttr =
          singleKey !== null &&
          !ignoreAttributes &&
          singleKey.startsWith(options.attrPrefix);
        const singleIsSpecial = singleKey === '#text' || singleKey === '#cdata';
        const singleValIsArray = singleKey !== null && Array.isArray(obj[singleKey]);

        const canUseExistingRoot =
          singleKey !== null &&
          !singleIsAttr &&
          !singleIsSpecial &&
          !singleValIsArray &&
          (rawRoot === '' || singleKey === safeRoot);

        payload = canUseExistingRoot ? obj : { [safeRoot]: obj };
      } else if (Array.isArray(normalized)) {
        payload = { [safeRoot]: { item: normalized } };
      } else {
        payload = { [safeRoot]: normalized };
      }
    }

    const builder = new XMLBuilder({
      ignoreAttributes,
      attributeNamePrefix: ignoreAttributes ? '@_' : options.attrPrefix,
      format: options.xmlFormat === 'pretty',
      indentBy: ' '.repeat(options.indentSpaces),
      suppressEmptyNode: true,
      suppressBooleanAttributes: false,
      cdataPropName: '#cdata',
      textNodeName: '#text',
      processEntities: true,
    });

    const built = String(builder.build(payload)).trim();
    const decl = options.includeDeclaration
      ? options.xmlFormat === 'pretty'
        ? '<?xml version="1.0" encoding="UTF-8"?>\n'
        : '<?xml version="1.0" encoding="UTF-8"?>'
      : '';
    const finalXml = `${decl}${built}${options.xmlFormat === 'pretty' ? '\n' : ''}`;

    return {
      status: 'valid',
      output: finalXml,
      error: null,
      warnings,
    };
  } catch (err) {
    return {
      status: 'invalid',
      output: '',
      error: {
        title: 'XML Generation Error',
        message: err instanceof Error ? err.message : 'Unable to build XML from YAML',
        line: 1,
        column: 1,
        snippet: '',
      },
      warnings,
    };
  }
}

export function convertXmlToYaml(
  xmlText: string,
  options: {
    attrPrefix: AttrPrefixOption;
    indentSpaces: IndentSpaces;
  }
): ConversionResult {
  if (!xmlText.trim()) {
    return { status: 'idle', output: '', error: null, warnings: [] };
  }

  const validationRes = XMLValidator.validate(xmlText, {
    allowBooleanAttributes: true,
  });

  if (validationRes !== true) {
    const line = validationRes.err.line || 1;
    const column = validationRes.err.col || 1;
    return {
      status: 'invalid',
      output: '',
      error: {
        title: 'Malformed XML Input',
        code: validationRes.err.code || 'InvalidXml',
        message: validationRes.err.msg || 'Malformed XML syntax',
        line,
        column,
        snippet: buildCaretSnippet(xmlText, line, column),
      },
      warnings: [],
    };
  }

  try {
    const ignoreAttributes = options.attrPrefix === 'ignore';
    const parser = new XMLParser({
      ignoreAttributes,
      attributeNamePrefix: ignoreAttributes ? '@_' : options.attrPrefix,
      ignoreDeclaration: true,
      allowBooleanAttributes: true,
      parseTagValue: true,
      parseAttributeValue: false,
      cdataPropName: '#cdata',
      textNodeName: '#text',
      numberParseOptions: { hex: false, leadingZeros: false },
    });

    const parsed = parser.parse(xmlText);
    const yamlOut = dump(parsed, {
      indent: options.indentSpaces,
      lineWidth: -1,
      noRefs: true,
    });

    return {
      status: 'valid',
      output: yamlOut,
      error: null,
      warnings: [],
    };
  } catch (err) {
    return {
      status: 'invalid',
      output: '',
      error: {
        title: 'YAML Serialization Error',
        message: err instanceof Error ? err.message : 'Unable to convert XML to YAML',
        line: 1,
        column: 1,
        snippet: '',
      },
      warnings: [],
    };
  }
}

export function YamlXmlConverter({ mode }: YamlXmlConverterProps) {
  const [activeMode, setActiveMode] = useState<YamlXmlMode>(mode);
  const isYamlToXml = activeMode === 'yaml-to-xml';

  const [input, setInput] = useState<string>(
    mode === 'yaml-to-xml' ? YAML_SAMPLES.kubernetes.yaml : XML_SAMPLES.maven.xml
  );
  const [rootElement, setRootElement] = useState<string>('manifest');
  const [includeDeclaration, setIncludeDeclaration] = useState<boolean>(true);
  const [attrPrefix, setAttrPrefix] = useState<AttrPrefixOption>('@_');
  const [indentSpaces, setIndentSpaces] = useState<IndentSpaces>(2);
  const [xmlFormat, setXmlFormat] = useState<XmlFormatStyle>('pretty');
  const [copiedOutput, setCopiedOutput] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const conversion = useMemo<ConversionResult>(() => {
    if (isYamlToXml) {
      return convertYamlToXml(input, {
        rootElement,
        includeDeclaration,
        attrPrefix,
        indentSpaces,
        xmlFormat,
      });
    }
    return convertXmlToYaml(input, {
      attrPrefix,
      indentSpaces,
    });
  }, [
    isYamlToXml,
    input,
    rootElement,
    includeDeclaration,
    attrPrefix,
    indentSpaces,
    xmlFormat,
  ]);

  const stats = useMemo(() => {
    if (!input.trim()) return null;
    const enc = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
    const inBytes = enc ? enc.encode(input).length : input.length;
    const outBytes = enc ? enc.encode(conversion.output).length : conversion.output.length;
    return {
      inLines: input.split(/\r\n|\r|\n/).length,
      inSize: formatBytes(inBytes),
      outLines: conversion.output ? conversion.output.split(/\r\n|\r|\n/).length : 0,
      outSize: formatBytes(outBytes),
    };
  }, [input, conversion.output]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  const handleConvertAction = useCallback(() => {
    if (!input.trim()) {
      setNotice(
        isYamlToXml ? 'Paste or upload YAML to convert.' : 'Paste or upload XML to convert.'
      );
      return;
    }
    if (conversion.status === 'valid') {
      setNotice(
        isYamlToXml
          ? `Converted YAML to ${xmlFormat === 'pretty' ? `${indentSpaces}-space formatted` : 'compact'} XML.`
          : `Converted XML to ${indentSpaces}-space formatted YAML 1.2.`
      );
    }
  }, [input, isYamlToXml, conversion.status, xmlFormat, indentSpaces]);

  const handleSwapDirection = useCallback(() => {
    const nextMode: YamlXmlMode = isYamlToXml ? 'xml-to-yaml' : 'yaml-to-xml';
    if (conversion.status === 'valid' && conversion.output.trim()) {
      setInput(conversion.output);
      if (nextMode === 'yaml-to-xml') {
        setRootElement('');
      }
      setActiveMode(nextMode);
      setNotice(
        nextMode === 'xml-to-yaml'
          ? 'Swapped direction to XML → YAML using your converted XML.'
          : 'Swapped direction to YAML → XML using your converted YAML.'
      );
    } else {
      setActiveMode(nextMode);
      if (nextMode === 'yaml-to-xml') {
        setInput(YAML_SAMPLES.kubernetes.yaml);
        setRootElement(YAML_SAMPLES.kubernetes.rootElement);
      } else {
        setInput(XML_SAMPLES.maven.xml);
      }
      setNotice(
        nextMode === 'xml-to-yaml'
          ? 'Switched to XML → YAML with Maven POM sample.'
          : 'Switched to YAML → XML with Kubernetes sample.'
      );
    }
  }, [isYamlToXml, conversion.status, conversion.output]);

  const handleCopyOutput = useCallback(async () => {
    if (!conversion.output) return;
    try {
      await navigator.clipboard.writeText(conversion.output);
    } catch {
      copy(conversion.output);
    }
    setCopiedOutput(true);
    setTimeout(() => setCopiedOutput(false), 2000);
  }, [conversion.output]);

  const handleDownloadOutput = useCallback(() => {
    if (!conversion.output) return;
    const mime = isYamlToXml
      ? 'application/xml;charset=utf-8'
      : 'text/yaml;charset=utf-8';
    const blob = new Blob([conversion.output], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = isYamlToXml ? 'converted.xml' : 'converted.yaml';
    a.click();
    URL.revokeObjectURL(url);
  }, [conversion.output, isYamlToXml]);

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
    const acceptRe = isYamlToXml
      ? /\.(ya?ml|txt)$/i
      : /\.(xml|rss|atom|svg|xsd|pom|xhtml|plist|txt)$/i;
    if (acceptRe.test(file.name) || file.type === 'text/plain') {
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

  const handleClear = () => {
    setInput('');
    setNotice(null);
  };

  const inverseHref = activeMode === 'yaml-to-xml' ? '/xml-to-yaml' : '/yaml-to-xml';
  const inverseLabel =
    activeMode === 'yaml-to-xml' ? 'Open XML → YAML Tool' : 'Open YAML → XML Tool';

  return (
    <div className="space-y-3">
      {/* Sample presets & quick actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
            Samples:
          </span>
          {isYamlToXml
            ? Object.entries(YAML_SAMPLES).map(([key, sample]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setInput(sample.yaml);
                    setRootElement(sample.rootElement);
                    setNotice(`Loaded ${sample.label} YAML sample.`);
                  }}
                  className="px-2.5 py-1 text-xs rounded-full transition-colors cursor-pointer hover:bg-[var(--bg-tertiary)]"
                  style={{
                    background: 'var(--bg-secondary)',
                    color: 'var(--text-secondary)',
                    border: '1px solid var(--border-primary)',
                  }}
                >
                  {sample.label}
                </button>
              ))
            : Object.entries(XML_SAMPLES).map(([key, sample]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setInput(sample.xml);
                    setNotice(`Loaded ${sample.label} XML sample.`);
                  }}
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
            accept={
              isYamlToXml
                ? '.yaml,.yml,text/yaml,application/x-yaml,.txt'
                : '.xml,.rss,.atom,.svg,.xsd,.pom,.xhtml,application/xml,text/xml,.txt'
            }
            onChange={handleFileUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="btn-inline"
          >
            {isYamlToXml ? 'Upload .yaml' : 'Upload .xml'}
          </button>
          <button
            type="button"
            onClick={handleClear}
            disabled={!input}
            className="btn-inline"
          >
            Clear
          </button>
          <a
            href={inverseHref}
            className="btn-inline no-underline"
            style={{ color: 'var(--accent-blue)' }}
          >
            {inverseLabel} ↗
          </a>
        </div>
      </div>

      {/* Side-by-side Editors */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Input pane */}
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
                {isYamlToXml ? 'YAML Input' : 'XML Input'}
              </label>
              {conversion.status === 'valid' && (
                <span
                  className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                  style={{
                    background: 'var(--status-valid-bg)',
                    color: 'var(--accent-green)',
                  }}
                >
                  {isYamlToXml ? 'Valid YAML' : 'Well-Formed XML'}
                </span>
              )}
              {conversion.status === 'invalid' && (
                <span
                  className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                  style={{
                    background: 'var(--status-error-bg)',
                    color: 'var(--accent-red)',
                  }}
                >
                  Syntax Error
                </span>
              )}
            </div>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Drop <code>{isYamlToXml ? '.yaml' : '.xml'}</code> file
            </span>
          </div>

          <div
            className={`editor-container ${
              conversion.status === 'valid' ? 'valid' : ''
            } ${conversion.status === 'invalid' ? 'invalid' : ''}`}
          >
            <LazyJsonEditor
              value={input}
              onChange={setInput}
              height="420px"
              language={isYamlToXml ? 'yaml' : 'xml'}
              errorLine={conversion.error?.line ?? null}
              onDrop={setInput}
            />
          </div>
        </div>

        {/* Output pane */}
        <div className="min-w-0">
          <div className="editor-panel-header">
            <span
              className="text-sm font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              {isYamlToXml ? 'XML Output' : 'YAML Output'}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleCopyOutput}
                disabled={!conversion.output}
                className="btn-inline"
              >
                {copiedOutput ? 'Copied!' : isYamlToXml ? 'Copy XML' : 'Copy YAML'}
              </button>
              <button
                type="button"
                onClick={handleDownloadOutput}
                disabled={!conversion.output}
                className="btn-inline"
              >
                {isYamlToXml ? 'Download .xml' : 'Download .yaml'}
              </button>
            </div>
          </div>

          <div className="editor-container">
            <LazyJsonEditor
              value={
                conversion.status === 'valid'
                  ? conversion.output
                  : conversion.status === 'invalid'
                    ? isYamlToXml
                      ? '<!-- Fix YAML syntax errors to generate XML output -->'
                      : '# Fix XML syntax errors to generate YAML output'
                    : isYamlToXml
                      ? '<!-- Converted XML will appear here -->'
                      : '# Converted YAML will appear here'
              }
              readOnly
              height="420px"
              language={isYamlToXml ? 'xml' : 'yaml'}
            />
          </div>
        </div>
      </div>

      {/* Options & Action Toolbar */}
      <div
        className="flex flex-wrap items-center gap-2.5 p-3 rounded-lg border"
        style={{
          background: 'var(--bg-secondary)',
          borderColor: 'var(--border-primary)',
        }}
      >
        <button
          type="button"
          onClick={handleConvertAction}
          className="btn btn-primary"
        >
          <ArrowRightIcon className="w-4 h-4" />
          {isYamlToXml ? 'Convert to XML' : 'Convert to YAML'}
        </button>

        <button
          type="button"
          onClick={handleSwapDirection}
          className="btn btn-secondary"
          title="Swap input and output direction"
        >
          <SwapIcon className="w-4 h-4" />
          Swap
        </button>

        {isYamlToXml && (
          <div className="flex items-center gap-1.5">
            <label
              htmlFor="yaml-xml-root-input"
              className="text-xs font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              Root:
            </label>
            <input
              id="yaml-xml-root-input"
              type="text"
              value={rootElement}
              onChange={(e) => setRootElement(e.target.value)}
              placeholder="root"
              className="px-2.5 py-1.5 text-sm rounded-lg border w-28 font-mono"
              style={{
                background: 'var(--bg-tertiary)',
                borderColor: 'var(--border-primary)',
                color: 'var(--text-primary)',
              }}
              aria-label="XML root element name"
            />
          </div>
        )}

        <select
          value={attrPrefix}
          onChange={(e) => setAttrPrefix(e.target.value as AttrPrefixOption)}
          className="px-2.5 py-2 text-sm rounded-lg border cursor-pointer"
          style={{
            background: 'var(--bg-tertiary)',
            borderColor: 'var(--border-primary)',
            color: 'var(--text-primary)',
          }}
          aria-label="XML attribute prefix"
        >
          <option value="@_">Attributes: @_prefix</option>
          <option value="@">Attributes: @prefix</option>
          <option value="-">Attributes: -prefix</option>
          <option value="ignore">Ignore attributes</option>
        </select>

        <select
          value={indentSpaces}
          onChange={(e) => setIndentSpaces(Number(e.target.value) as IndentSpaces)}
          className="px-2.5 py-2 text-sm rounded-lg border cursor-pointer"
          style={{
            background: 'var(--bg-tertiary)',
            borderColor: 'var(--border-primary)',
            color: 'var(--text-primary)',
          }}
          aria-label="Output indentation"
        >
          <option value={2}>2 spaces</option>
          <option value={4}>4 spaces</option>
        </select>

        {isYamlToXml && (
          <>
            <select
              value={xmlFormat}
              onChange={(e) => setXmlFormat(e.target.value as XmlFormatStyle)}
              className="px-2.5 py-2 text-sm rounded-lg border cursor-pointer"
              style={{
                background: 'var(--bg-tertiary)',
                borderColor: 'var(--border-primary)',
                color: 'var(--text-primary)',
              }}
              aria-label="XML formatting style"
            >
              <option value="pretty">Pretty XML</option>
              <option value="compact">Compact XML</option>
            </select>

            <label
              className="flex items-center gap-1.5 text-sm cursor-pointer select-none px-1"
              style={{ color: 'var(--text-secondary)' }}
            >
              <input
                type="checkbox"
                checked={includeDeclaration}
                onChange={(e) => setIncludeDeclaration(e.target.checked)}
                className="rounded cursor-pointer"
              />
              XML Declaration
            </label>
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

      {/* Valid status + live stats */}
      {conversion.status === 'valid' && stats && (
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5 rounded-lg text-sm animate-fade-in"
          style={{
            background: 'rgba(16, 185, 129, 0.1)',
            border: '1px solid rgba(16, 185, 129, 0.25)',
          }}
        >
          <CheckCircleIcon className="w-4 h-4 text-accent-green shrink-0" />
          <span className="font-medium text-accent-green">
            {isYamlToXml ? 'YAML → XML Converted' : 'XML → YAML Converted'}
          </span>
          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Input: {stats.inLines.toLocaleString()} lines ({stats.inSize}) • Output:{' '}
            {stats.outLines.toLocaleString()} lines ({stats.outSize})
          </span>
        </div>
      )}

      {/* Warnings */}
      {conversion.warnings.length > 0 && (
        <div
          className="space-y-1.5 px-3.5 py-3 rounded-lg animate-fade-in"
          style={{
            background: 'rgba(245, 158, 11, 0.1)',
            border: '1px solid rgba(245, 158, 11, 0.25)',
          }}
        >
          <div className="flex items-center gap-2 text-sm">
            <WarningIcon className="w-4 h-4 text-accent-amber shrink-0" />
            <span className="font-medium text-accent-amber">Conversion Notice</span>
          </div>
          {conversion.warnings.map((w, idx) => (
            <p key={idx} className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              {w}
            </p>
          ))}
        </div>
      )}

      {/* Live validation error diagnostic card */}
      {conversion.status === 'invalid' && conversion.error && (
        <div
          className="space-y-2.5 px-3.5 py-3 rounded-lg animate-fade-in"
          style={{
            background: 'rgba(239, 68, 68, 0.1)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
          }}
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <XCircleIcon className="w-4 h-4 text-accent-red shrink-0" />
            <span className="font-semibold text-accent-red">
              {conversion.error.title}
            </span>
            {conversion.error.code && (
              <span
                className="font-mono text-xs px-1.5 py-0.5 rounded"
                style={{
                  background: 'var(--bg-tertiary)',
                  color: 'var(--accent-red)',
                }}
              >
                {conversion.error.code}
              </span>
            )}
            <span
              className="font-mono text-xs px-1.5 py-0.5 rounded"
              style={{
                background: 'var(--bg-tertiary)',
                color: 'var(--accent-red)',
              }}
            >
              line {conversion.error.line}, col {conversion.error.column}
            </span>
          </div>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            {conversion.error.message}
          </p>
          {conversion.error.snippet && (
            <pre
              className="p-2.5 rounded text-xs font-mono overflow-x-auto"
              style={{
                background: 'var(--bg-secondary)',
                color: 'var(--text-primary)',
                border: '1px solid var(--border-primary)',
              }}
            >
              {conversion.error.snippet}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

function ArrowRightIcon({ className }: { className?: string }) {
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
      <line x1="5" y1="12" x2="19" y2="12" />
      <polyline points="12 5 19 12 12 19" />
    </svg>
  );
}

function SwapIcon({ className }: { className?: string }) {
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
      <polyline points="17 1 21 5 17 9" />
      <path d="M3 11V9a4 4 0 0 1 4-4h14" />
      <polyline points="7 23 3 19 7 15" />
      <path d="M21 13v2a4 4 0 0 1-4 4H3" />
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
