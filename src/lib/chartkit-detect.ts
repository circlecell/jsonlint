export type ChartableType = 'bar' | 'line' | 'stacked-area' | 'donut' | 'scatter';
export type ChartThemePreset = 'soft' | 'refined' | 'editorial' | 'midnight';

export const MAX_CHART_ROWS = 500;
export const MAX_DONUT_SLICES = 12;
export const MAX_PLAYGROUND_URL_LENGTH = 12_000;
export const CHARTKIT_PLAYGROUND_BASE = 'https://chartkit.dev/playground';
export const CHARTKIT_HOME_URL = 'https://chartkit.dev';
export const CHARTKIT_SPEC_URL = 'https://chartkit.dev/docs/spec';

export interface ChartableDataset {
  sourceKey?: string;
  rows: Record<string, unknown>[];
  totalRows: number;
  truncated: boolean;
  labelKeys: string[];
  numericKeys: string[];
  allKeys: string[];
  suggestedX: string;
  suggestedY: string[];
  suggestedType: 'line' | 'bar';
}

export interface ChartSpecOptions {
  type: ChartableType;
  xField: string;
  yFields: string[];
  theme?: ChartThemePreset;
  title?: string;
}

const DATE_KEY_PATTERN =
  /(?:^|_|-)(date|day|week|month|quarter|year|time|timestamp|period|created|updated)(?:$|_|-)/i;

const DATE_VALUE_PATTERN =
  /^(?:\d{4}-\d{2}(?:-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?)?)?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?(?:\s+\d{2,4})?|q[1-4](?:\s*['-]?\d{2,4})?|\d{4})$/i;

const ID_KEY_PATTERN = /^(?:id|uid|uuid|index|idx|row|rank)$|_id$|id$/i;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isDateLikeSeries(key: string, values: unknown[]): boolean {
  if (DATE_KEY_PATTERN.test(key)) {
    return true;
  }
  const strings = values.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
  if (strings.length < 2) return false;
  const sample = strings.slice(0, 20);
  const matched = sample.filter((s) => DATE_VALUE_PATTERN.test(s.trim())).length;
  return matched / sample.length >= 0.7;
}

function humanizeKey(key: string): string {
  return key
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\w/, (c) => c.toUpperCase());
}

function analyzeRowArray(
  rawArray: unknown[],
  sourceKey?: string,
  options?: { allowIdOnly?: boolean }
): ChartableDataset | null {
  if (rawArray.length < 2) return null;

  const objectRows = rawArray.filter(isPlainObject);
  if (objectRows.length < 2 || objectRows.length / rawArray.length < 0.8) {
    return null;
  }

  const totalRows = objectRows.length;
  const rows = totalRows > MAX_CHART_ROWS ? objectRows.slice(0, MAX_CHART_ROWS) : objectRows;
  const truncated = totalRows > MAX_CHART_ROWS;

  // Preserve key order from the first rows while gathering uniform keys
  const keyCounts = new Map<string, number>();
  const sampleLimit = Math.min(rows.length, 50);
  for (let i = 0; i < sampleLimit; i += 1) {
    for (const key of Object.keys(rows[i])) {
      keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
    }
  }

  const minPresence = Math.max(2, Math.ceil(sampleLimit * 0.75));
  const allKeys: string[] = [];
  const labelKeys: string[] = [];
  const numericKeys: string[] = [];

  for (const [key, count] of keyCounts.entries()) {
    if (count < minPresence) continue;
    allKeys.push(key);

    const vals: unknown[] = [];
    for (let i = 0; i < sampleLimit; i += 1) {
      if (rows[i][key] !== undefined && rows[i][key] !== null) {
        vals.push(rows[i][key]);
      }
    }
    if (vals.length < 2) continue;

    const numCount = vals.filter(isFiniteNumber).length;
    const strCount = vals.filter((v) => typeof v === 'string' && v.trim().length > 0).length;

    if (numCount / vals.length >= 0.8) {
      numericKeys.push(key);
    } else if (strCount / vals.length >= 0.8) {
      labelKeys.push(key);
    }
  }

  if (labelKeys.length === 0 || numericKeys.length === 0) {
    return null;
  }

  const nonIdNumeric = numericKeys.filter((k) => !ID_KEY_PATTERN.test(k));
  if (!options?.allowIdOnly && nonIdNumeric.length === 0) {
    return null;
  }

  const candidateY = nonIdNumeric.length > 0 ? nonIdNumeric : numericKeys;
  const dateLabelKey = labelKeys.find((k) =>
    isDateLikeSeries(
      k,
      rows.slice(0, 20).map((r) => r[k])
    )
  );

  const suggestedX = dateLabelKey ?? labelKeys[0];
  const suggestedY = candidateY.slice(0, 4);
  const suggestedType: 'line' | 'bar' = dateLabelKey ? 'line' : 'bar';

  return {
    sourceKey,
    rows,
    totalRows,
    truncated,
    labelKeys,
    numericKeys,
    allKeys,
    suggestedX,
    suggestedY,
    suggestedType,
  };
}

/**
 * Detects whether parsed JSON contains chartable tabular data:
 * a top-level array of >= 2 uniform objects, or an object wrapping a
 * primary array of >= 2 uniform objects, with >= 1 string/date label
 * key and >= 1 numeric metric key.
 */
export function detectChartableJson(
  data: unknown,
  options?: { allowIdOnly?: boolean }
): ChartableDataset | null {
  if (Array.isArray(data)) {
    return analyzeRowArray(data, undefined, options);
  }

  if (isPlainObject(data)) {
    let best: ChartableDataset | null = null;
    for (const [key, value] of Object.entries(data)) {
      if (!Array.isArray(value) || value.length < 2) continue;
      const candidate = analyzeRowArray(value, key, options);
      if (!candidate) continue;
      if (!best || candidate.totalRows > best.totalRows) {
        best = candidate;
      }
    }
    return best;
  }

  return null;
}

/**
 * Builds a schema-valid ChartKit v1 JSON specification from a detected dataset
 * and user-selected chart options.
 */
export function buildChartKitSpec(
  dataset: ChartableDataset,
  options: ChartSpecOptions
): Record<string, unknown> {
  const { type, xField, theme } = options;
  const cleanY = options.yFields.filter(Boolean).slice(0, 4);
  const yFields = cleanY.length > 0 ? cleanY : dataset.suggestedY.slice(0, 1);

  const sourceRows =
    type === 'donut' && dataset.rows.length > MAX_DONUT_SLICES
      ? dataset.rows.slice(0, MAX_DONUT_SLICES)
      : dataset.rows;

  const title =
    options.title ??
    (dataset.sourceKey
      ? humanizeKey(dataset.sourceKey)
      : `${yFields.map(humanizeKey).join(' & ')} by ${humanizeKey(xField)}`);

  const altY = yFields.map(humanizeKey).join(', ');
  const altType =
    type === 'stacked-area'
      ? 'Stacked area chart'
      : type === 'scatter'
        ? 'Scatter plot'
        : `${type.charAt(0).toUpperCase()}${type.slice(1)} chart`;
  const alt = `${altType} showing ${altY} by ${humanizeKey(xField)} (${sourceRows.length} data points).`;

  const encoding: Record<string, unknown> =
    type === 'donut' || type === 'scatter' || yFields.length === 1
      ? {
          x: { field: xField },
          y: { field: yFields[0] },
        }
      : {
          x: { field: xField },
          y: yFields.map((field) => ({ field })),
        };

  const spec: Record<string, unknown> = {
    version: '1',
    type,
    title,
    data: sourceRows,
    encoding,
    a11y: { alt },
  };

  if (theme) {
    spec.theme = { preset: theme };
  }

  return spec;
}

/**
 * Encodes a ChartKit spec into a shareable Playground URL, returning null
 * if the resulting URL exceeds the safe length limit (12,000 chars).
 */
export function buildPlaygroundUrl(spec: Record<string, unknown>): string | null {
  try {
    const encoded = encodeURIComponent(JSON.stringify(spec));
    const url = `${CHARTKIT_PLAYGROUND_BASE}#${encoded}`;
    if (url.length > MAX_PLAYGROUND_URL_LENGTH) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

/**
 * Triggers a browser download for a generated SVG string.
 */
export function downloadSvgFile(svg: string, filename = 'chart.svg'): void {
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Rasterizes a ChartKit SVG string to a 2x PNG Blob via HTML canvas.
 */
export async function renderSvgToPngBlob(
  svg: string,
  options?: { scale?: number; background?: string }
): Promise<Blob> {
  const scale = options?.scale ?? 2;
  const parser = new DOMParser();
  const doc = parser.parseFromString(svg, 'image/svg+xml');
  const svgEl = doc.documentElement;

  const widthAttr = Number.parseFloat(svgEl.getAttribute('width') || '');
  const heightAttr = Number.parseFloat(svgEl.getAttribute('height') || '');
  const viewBox = (svgEl.getAttribute('viewBox') || '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);

  const width =
    Number.isFinite(widthAttr) && widthAttr > 0
      ? widthAttr
      : viewBox.length === 4 && viewBox[2] > 0
        ? viewBox[2]
        : 720;
  const height =
    Number.isFinite(heightAttr) && heightAttr > 0
      ? heightAttr
      : viewBox.length === 4 && viewBox[3] > 0
        ? viewBox[3]
        : 400;

  const normalizedSvg = svg.includes('xmlns=')
    ? svg
    : svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');

  const svgBlob = new Blob([normalizedSvg], { type: 'image/svg+xml;charset=utf-8' });
  const svgUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Failed to load SVG into canvas image'));
      image.src = svgUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context is unavailable');
    }

    if (options?.background) {
      ctx.fillStyle = options.background;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((result) => resolve(result), 'image/png')
    );

    if (!blob) {
      throw new Error('Failed to encode PNG image');
    }
    return blob;
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}
