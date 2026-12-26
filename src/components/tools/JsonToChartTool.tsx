import { useMemo, useState, useEffect, useCallback } from 'react';
import { render as renderChartKit } from '@chartkitdev/core/all';
import { LazyJsonEditor as JsonEditor } from '@/components/react/LazyJsonEditor';
import { useTheme } from '@/components/react/ThemeProvider';
import {
  buildChartKitSpec,
  buildPlaygroundUrl,
  CHARTKIT_HOME_URL,
  CHARTKIT_SPEC_URL,
  detectChartableJson,
  downloadSvgFile,
  MAX_DONUT_SLICES,
  renderSvgToPngBlob,
  type ChartThemePreset,
  type ChartableType,
} from '@/lib/chartkit-detect';

interface SampleDataset {
  id: string;
  label: string;
  chartType: ChartableType;
  json: string;
}

const SAMPLE_DATASETS: SampleDataset[] = [
  {
    id: 'revenue',
    label: 'Monthly Revenue',
    chartType: 'line',
    json: JSON.stringify(
      {
        monthlyRevenue: [
          { month: '2026-01', revenue: 42000, expenses: 29500, profit: 12500 },
          { month: '2026-02', revenue: 46800, expenses: 30200, profit: 16600 },
          { month: '2026-03', revenue: 51400, expenses: 31800, profit: 19600 },
          { month: '2026-04', revenue: 49900, expenses: 31100, profit: 18800 },
          { month: '2026-05', revenue: 58200, expenses: 33900, profit: 24300 },
          { month: '2026-06', revenue: 64500, expenses: 35600, profit: 28900 },
        ],
      },
      null,
      2
    ),
  },
  {
    id: 'traffic',
    label: 'Traffic Sources',
    chartType: 'donut',
    json: JSON.stringify(
      {
        trafficSources: [
          { channel: 'Organic Search', sessions: 18400, conversions: 642 },
          { channel: 'Direct', sessions: 9200, conversions: 389 },
          { channel: 'GitHub Referral', sessions: 5600, conversions: 312 },
          { channel: 'Newsletter', sessions: 4100, conversions: 248 },
          { channel: 'Social', sessions: 2900, conversions: 94 },
        ],
      },
      null,
      2
    ),
  },
  {
    id: 'quarterly',
    label: 'Quarterly Metrics',
    chartType: 'bar',
    json: JSON.stringify(
      [
        { quarter: 'Q1 2025', arr: 410, customers: 185, cac: 320 },
        { quarter: 'Q2 2025', arr: 495, customers: 224, cac: 305 },
        { quarter: 'Q3 2025', arr: 580, customers: 268, cac: 290 },
        { quarter: 'Q4 2025', arr: 675, customers: 312, cac: 278 },
        { quarter: 'Q1 2026', arr: 790, customers: 365, cac: 265 },
        { quarter: 'Q2 2026', arr: 920, customers: 428, cac: 254 },
      ],
      null,
      2
    ),
  },
];

const CHART_TYPES: Array<{ id: ChartableType; label: string }> = [
  { id: 'bar', label: 'Bar' },
  { id: 'line', label: 'Line' },
  { id: 'stacked-area', label: 'Stacked Area' },
  { id: 'donut', label: 'Donut' },
  { id: 'scatter', label: 'Scatter' },
];

const THEME_PRESETS: Array<{ id: ChartThemePreset; label: string; pngBg: string }> = [
  { id: 'soft', label: 'Soft', pngBg: '#ffffff' },
  { id: 'refined', label: 'Refined', pngBg: '#ffffff' },
  { id: 'editorial', label: 'Editorial', pngBg: '#fbfaf7' },
  { id: 'midnight', label: 'Midnight', pngBg: '#0f172a' },
];

export function JsonToChartTool() {
  const { resolvedTheme } = useTheme();
  const [input, setInput] = useState(SAMPLE_DATASETS[0].json);
  const [activeSample, setActiveSample] = useState<string>(SAMPLE_DATASETS[0].id);
  const [chartType, setChartType] = useState<ChartableType>(SAMPLE_DATASETS[0].chartType);
  const [themePreset, setThemePreset] = useState<ChartThemePreset>('refined');
  const [themeTouched, setThemeTouched] = useState(false);
  const [xField, setXField] = useState<string>('');
  const [yFields, setYFields] = useState<string[]>([]);
  const [copiedSpec, setCopiedSpec] = useState(false);
  const [copiedSvg, setCopiedSvg] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportingPng, setExportingPng] = useState(false);

  // Follow site theme automatically until user manually picks a ChartKit preset
  useEffect(() => {
    if (!themeTouched) {
      setThemePreset(resolvedTheme === 'dark' ? 'midnight' : 'soft');
    }
  }, [resolvedTheme, themeTouched]);

  const parsedState = useMemo(() => {
    if (!input.trim()) {
      return { error: null as string | null, dataset: null };
    }
    try {
      const parsed = JSON.parse(input);
      const dataset = detectChartableJson(parsed, { allowIdOnly: true });
      if (!dataset) {
        return {
          error:
            'No chartable array found. Provide an array of at least 2 objects (or an object wrapping one) with a label field and at least 1 numeric field.',
          dataset: null,
        };
      }
      return { error: null as string | null, dataset };
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : 'Invalid JSON',
        dataset: null,
      };
    }
  }, [input]);

  const dataset = parsedState.dataset;

  // Keep field selections valid when dataset structure changes
  useEffect(() => {
    if (!dataset) return;
    const validXKeys = chartType === 'scatter' ? [...dataset.numericKeys, ...dataset.labelKeys] : [...dataset.labelKeys, ...dataset.numericKeys];
    if (!xField || !validXKeys.includes(xField)) {
      const nextX =
        chartType === 'scatter' && dataset.numericKeys.length >= 2
          ? dataset.numericKeys[0]
          : dataset.suggestedX;
      setXField(nextX);
    }

    const filteredY = yFields.filter((f) => dataset.numericKeys.includes(f));
    if (filteredY.length === 0) {
      if (chartType === 'scatter' && dataset.numericKeys.length >= 2) {
        const secondNumeric = dataset.numericKeys.find((k) => k !== xField) ?? dataset.numericKeys[1];
        setYFields([secondNumeric]);
      } else {
        setYFields(dataset.suggestedY.slice(0, chartType === 'donut' ? 1 : 4));
      }
    } else if ((chartType === 'donut' || chartType === 'scatter') && filteredY.length > 1) {
      setYFields([filteredY[0]]);
    } else if (filteredY.length !== yFields.length) {
      setYFields(filteredY);
    }
  }, [dataset, chartType, xField, yFields]);

  const resolvedX = useMemo(() => {
    if (!dataset) return '';
    if (xField && dataset.allKeys.includes(xField)) return xField;
    return dataset.suggestedX;
  }, [dataset, xField]);

  const resolvedY = useMemo(() => {
    if (!dataset) return [] as string[];
    const valid = yFields.filter((f) => dataset.numericKeys.includes(f));
    if (valid.length > 0) {
      return chartType === 'donut' || chartType === 'scatter' ? [valid[0]] : valid.slice(0, 4);
    }
    return chartType === 'donut' || chartType === 'scatter'
      ? dataset.suggestedY.slice(0, 1)
      : dataset.suggestedY.slice(0, 4);
  }, [dataset, yFields, chartType]);

  const spec = useMemo(() => {
    if (!dataset || !resolvedX || resolvedY.length === 0) return null;
    return buildChartKitSpec(dataset, {
      type: chartType,
      xField: resolvedX,
      yFields: resolvedY,
      theme: themePreset,
    });
  }, [dataset, chartType, resolvedX, resolvedY, themePreset]);

  const svg = useMemo(() => {
    if (!spec) return '';
    try {
      return renderChartKit(spec);
    } catch {
      return '';
    }
  }, [spec]);

  const playgroundUrl = useMemo(() => (spec ? buildPlaygroundUrl(spec) : null), [spec]);

  const handleLoadSample = (sample: SampleDataset) => {
    setActiveSample(sample.id);
    setInput(sample.json);
    setChartType(sample.chartType);
    setXField('');
    setYFields([]);
    setExportError(null);
  };

  const handleChartTypeChange = (nextType: ChartableType) => {
    setChartType(nextType);
    setExportError(null);
    if (!dataset) return;
    if (nextType === 'scatter' && dataset.numericKeys.length >= 2) {
      const nextX = dataset.numericKeys.includes(xField) ? xField : dataset.numericKeys[0];
      const nextY = dataset.numericKeys.find((k) => k !== nextX) ?? dataset.numericKeys[0];
      setXField(nextX);
      setYFields([nextY]);
    } else if (nextType === 'donut') {
      if (!dataset.labelKeys.includes(xField)) {
        setXField(dataset.suggestedX);
      }
      setYFields([resolvedY[0] ?? dataset.suggestedY[0]]);
    } else if (!dataset.labelKeys.includes(xField)) {
      setXField(dataset.suggestedX);
    }
  };

  const handleToggleYField = (field: string) => {
    if (chartType === 'donut' || chartType === 'scatter') {
      setYFields([field]);
      return;
    }
    setYFields((prev) => {
      if (prev.includes(field)) {
        return prev.length > 1 ? prev.filter((k) => k !== field) : prev;
      }
      if (prev.length >= 4) {
        return [...prev.slice(1), field];
      }
      return [...prev, field];
    });
  };

  const handleCopySpec = useCallback(async () => {
    if (!spec) return;
    await navigator.clipboard.writeText(JSON.stringify(spec, null, 2));
    setCopiedSpec(true);
    setTimeout(() => setCopiedSpec(false), 2000);
  }, [spec]);

  const handleCopySvg = useCallback(async () => {
    if (!svg) return;
    await navigator.clipboard.writeText(svg);
    setCopiedSvg(true);
    setTimeout(() => setCopiedSvg(false), 2000);
  }, [svg]);

  const handleDownloadSvg = () => {
    if (!svg) return;
    downloadSvgFile(svg, `jsonlint-${chartType}-chart.svg`);
  };

  const handleDownloadPng = async () => {
    if (!svg) return;
    setExportError(null);
    setExportingPng(true);
    try {
      const preset = THEME_PRESETS.find((p) => p.id === themePreset);
      const blob = await renderSvgToPngBlob(svg, {
        scale: 2,
        background: preset?.pngBg ?? '#ffffff',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `jsonlint-${chartType}-chart.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Failed to export PNG.');
    } finally {
      setExportingPng(false);
    }
  };

  const xOptions = dataset
    ? Array.from(
        new Set(
          chartType === 'scatter'
            ? [...dataset.numericKeys, ...dataset.labelKeys]
            : [...dataset.labelKeys, ...dataset.numericKeys]
        )
      )
    : [];

  return (
    <div className="space-y-4">
      {/* Sample datasets & quick actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
            Samples:
          </span>
          {SAMPLE_DATASETS.map((sample) => (
            <button
              key={sample.id}
              type="button"
              onClick={() => handleLoadSample(sample)}
              className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer ${
                activeSample === sample.id ? 'font-medium' : ''
              }`}
              style={{
                background: activeSample === sample.id ? 'var(--bg-tertiary)' : 'var(--bg-secondary)',
                borderColor:
                  activeSample === sample.id ? 'var(--accent-blue)' : 'var(--border-primary)',
                color:
                  activeSample === sample.id ? 'var(--accent-blue)' : 'var(--text-secondary)',
              }}
            >
              {sample.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => {
            setInput('');
            setActiveSample('');
            setExportError(null);
          }}
          className="btn btn-secondary text-xs"
        >
          Clear
        </button>
      </div>

      {/* Main split workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: JSON Input */}
        <div className="lg:col-span-5">
          <div className="editor-panel-header">
            <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
              JSON Input
            </label>
            {dataset && (
              <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {dataset.sourceKey ? `${dataset.sourceKey}[] · ` : ''}
                {dataset.rows.length} rows
                {dataset.truncated ? ` (capped from ${dataset.totalRows})` : ''}
              </span>
            )}
          </div>
          <div
            className="rounded-lg overflow-hidden"
            style={{ border: '1px solid var(--border-primary)' }}
          >
            <JsonEditor
              value={input}
              onChange={(val) => {
                setInput(val);
                setActiveSample('');
              }}
              height="400px"
            />
          </div>
          {parsedState.error && (
            <div
              className="mt-2 px-3 py-2 rounded-md text-xs"
              style={{ background: 'rgba(239, 68, 68, 0.1)', color: 'var(--accent-red)' }}
            >
              {parsedState.error}
            </div>
          )}
        </div>

        {/* Right: Controls + Live ChartKit Preview */}
        <div className="lg:col-span-7 space-y-3">
          {/* Controls bar */}
          <div
            className="p-3 rounded-lg border space-y-3"
            style={{
              background: 'var(--bg-secondary)',
              borderColor: 'var(--border-primary)',
            }}
          >
            {/* Chart type + Theme preset */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Chart type">
                {CHART_TYPES.map((ct) => {
                  const active = chartType === ct.id;
                  return (
                    <button
                      key={ct.id}
                      type="button"
                      onClick={() => handleChartTypeChange(ct.id)}
                      className="px-2.5 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer"
                      style={{
                        background: active ? 'var(--accent-blue)' : 'var(--bg-tertiary)',
                        borderColor: active ? 'var(--accent-blue)' : 'var(--border-primary)',
                        color: active ? '#ffffff' : 'var(--text-secondary)',
                      }}
                    >
                      {ct.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <label
                  htmlFor="ck-theme-preset"
                  className="text-xs font-medium"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Theme
                </label>
                <select
                  id="ck-theme-preset"
                  value={themePreset}
                  onChange={(e) => {
                    setThemeTouched(true);
                    setThemePreset(e.target.value as ChartThemePreset);
                  }}
                  className="px-2 py-1 text-xs rounded-md border"
                  style={{
                    background: 'var(--bg-tertiary)',
                    borderColor: 'var(--border-primary)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {THEME_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* X / Y field selectors */}
            {dataset && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-2 border-t" style={{ borderColor: 'var(--border-primary)' }}>
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="ck-x-field"
                    className="text-xs font-medium whitespace-nowrap"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {chartType === 'donut' ? 'Slice Label' : 'X Field'}
                  </label>
                  <select
                    id="ck-x-field"
                    value={resolvedX}
                    onChange={(e) => setXField(e.target.value)}
                    className="px-2 py-1 text-xs rounded-md border font-mono"
                    style={{
                      background: 'var(--bg-tertiary)',
                      borderColor: 'var(--border-primary)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {xOptions.map((field) => (
                      <option key={field} value={field}>
                        {field}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-medium mr-1" style={{ color: 'var(--text-muted)' }}>
                    {chartType === 'donut' ? 'Value:' : 'Y Field(s):'}
                  </span>
                  {dataset.numericKeys.map((field) => {
                    const checked = resolvedY.includes(field);
                    return (
                      <button
                        key={field}
                        type="button"
                        onClick={() => handleToggleYField(field)}
                        className="px-2 py-0.5 text-xs font-mono rounded border transition-colors cursor-pointer"
                        style={{
                          background: checked ? 'rgba(59, 130, 246, 0.14)' : 'var(--bg-tertiary)',
                          borderColor: checked ? 'var(--accent-blue)' : 'var(--border-primary)',
                          color: checked ? 'var(--accent-blue)' : 'var(--text-secondary)',
                        }}
                        aria-pressed={checked}
                      >
                        {field}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Chart preview surface */}
          <div
            className="rounded-lg border p-4 min-h-[300px] flex items-center justify-center overflow-x-auto"
            style={{
              background: themePreset === 'midnight' ? '#0f172a' : themePreset === 'editorial' ? '#fbfaf7' : '#ffffff',
              borderColor: 'var(--border-primary)',
            }}
          >
            {svg ? (
              <div
                className="w-full max-w-full [&_svg]:w-full [&_svg]:h-auto [&_svg]:block"
                dangerouslySetInnerHTML={{ __html: svg }}
              />
            ) : (
              <p className="text-sm text-center" style={{ color: 'var(--text-muted)' }}>
                Paste valid JSON containing an array of objects to render an instant SVG chart.
              </p>
            )}
          </div>

          {chartType === 'donut' && dataset && dataset.rows.length > MAX_DONUT_SLICES && (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Donut preview shows the first {MAX_DONUT_SLICES} of {dataset.rows.length} rows for readability.
            </p>
          )}

          {/* Export action bar */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadSvg}
              disabled={!svg}
              className="btn btn-primary text-xs"
            >
              Download SVG
            </button>
            <button
              type="button"
              onClick={handleDownloadPng}
              disabled={!svg || exportingPng}
              className="btn btn-secondary text-xs"
            >
              {exportingPng ? 'Exporting PNG…' : 'Download PNG'}
            </button>
            <button
              type="button"
              onClick={handleCopySvg}
              disabled={!svg}
              className="btn btn-secondary text-xs"
            >
              {copiedSvg ? 'SVG Copied!' : 'Copy SVG'}
            </button>
            <button
              type="button"
              onClick={handleCopySpec}
              disabled={!spec}
              className="btn btn-secondary text-xs"
            >
              {copiedSpec ? 'Spec Copied!' : 'Copy ChartKit Spec'}
            </button>
            {playgroundUrl && (
              <a
                href={playgroundUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-secondary text-xs inline-flex items-center gap-1"
              >
                Open in ChartKit Playground ↗
              </a>
            )}
          </div>

          {exportError && (
            <p className="text-xs" style={{ color: 'var(--accent-red)' }}>
              {exportError}
            </p>
          )}

          {/* Natural attribution */}
          <div
            className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs"
            style={{ color: 'var(--text-muted)' }}
          >
            <span>
              Rendered client-side with{' '}
              <a
                href={CHARTKIT_HOME_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:underline"
                style={{ color: 'var(--text-secondary)' }}
              >
                ChartKit
              </a>
            </span>
            <span aria-hidden="true">·</span>
            <a
              href={CHARTKIT_SPEC_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:underline"
              style={{ color: 'var(--text-secondary)' }}
            >
              ChartKit JSON Spec
            </a>
            <span aria-hidden="true">·</span>
            <code
              className="px-1.5 py-0.5 rounded font-mono"
              style={{ background: 'var(--bg-tertiary)' }}
            >
              npm install @chartkitdev/core
            </code>
          </div>
        </div>
      </div>
    </div>
  );
}
