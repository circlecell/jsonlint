/**
 * Registry and URL resolver for per-page 1200x630 OpenGraph PNG cards
 * generated into public/images/og/<slug>.png by scripts/generate-og.mjs.
 */

const OG_IMAGE_SLUG_LIST = [
  // Hubs (6)
  'home',
  'tools',
  'learn',
  'datasets',
  'errors',
  'pro',

  // Flagship & Wave 1/2 Tools (28)
  'json-formatter',
  'json-editor',
  'json-parser',
  'json-tree',
  'json-diff',
  'json-repair',
  'json-schema',
  'json-schema-generator',
  'json-path',
  'json-pretty-print',
  'json-minify',
  'json-escape',
  'json-to-csv',
  'json-to-yaml',
  'json-to-typescript',
  'json-to-python',
  'json-to-zod',
  'json-token-counter',
  'jwt-decoder',
  'jsonl-validator',
  'yaml-validator',
  'xml-validator',
  'xml-formatter',
  'toml-validator',
  'json-mock-generator',
  'json-patch-builder',
  'json-log-extractor',
  'json-i18n-diff',

  // Wave 3 Tools (14)
  'json-to-toon',
  'toon-to-json',
  'json-schema-to-typescript',
  'json-schema-diff',
  'sql-formatter',
  'yaml-formatter',
  'yaml-to-xml',
  'xml-to-yaml',
  'json-merge',
  'jq-playground',
  'env-to-json',
  'query-string-to-json',
  'json-to-pdf',
  'txt-to-json',
] as const;

export const OG_IMAGE_SLUGS: ReadonlySet<string> = new Set<string>(OG_IMAGE_SLUG_LIST);

export const DEFAULT_OG_IMAGE = '/images/og-default.png';

function normalizePathname(pathname: string): string {
  if (!pathname) return '/';

  let clean = pathname.trim();
  if (/^https?:\/\//i.test(clean)) {
    try {
      clean = new URL(clean).pathname;
    } catch {
      return '/';
    }
  }

  clean = clean.split(/[?#]/, 1)[0] ?? '/';
  if (!clean.startsWith('/')) {
    clean = `/${clean}`;
  }

  const trimmed = clean.replace(/\/+$/, '');
  return (trimmed || '/').toLowerCase();
}

/**
 * Resolves the tailored 1200x630 OpenGraph image path for any route on jsonlint.com.
 *
 * - `/` -> `/images/og/home.png`
 * - `/<slug>` (when `<slug>` is in `OG_IMAGE_SLUGS`) -> `/images/og/<slug>.png`
 * - `/errors/<code...>` -> `/images/og/errors.png`
 * - `/datasets/<slug...>` -> `/images/og/datasets.png`
 * - fallback -> `/images/og-default.png`
 */
export function resolveOgImageForPath(pathname: string): string {
  const normalized = normalizePathname(pathname);

  if (normalized === '/') {
    return '/images/og/home.png';
  }

  if (normalized.startsWith('/errors/')) {
    return '/images/og/errors.png';
  }

  if (normalized.startsWith('/datasets/')) {
    return '/images/og/datasets.png';
  }

  const segments = normalized.slice(1).split('/');
  if (segments.length === 1) {
    const slug = segments[0];
    if (slug && OG_IMAGE_SLUGS.has(slug)) {
      return `/images/og/${slug}.png`;
    }
  }

  return DEFAULT_OG_IMAGE;
}

/**
 * Builds clean, non-redundant alt text for `og:image:alt` and `twitter:image:alt`.
 */
export function getOgImageAlt(title: string): string {
  const cleaned = (title || '')
    .trim()
    .replace(/\s*[|\-–—]\s*JSONLint\s*$/i, '')
    .trim();

  if (!cleaned) {
    return 'JSONLint — Free Online JSON Validator, Formatter & Developer Toolkit';
  }

  if (/jsonlint/i.test(cleaned)) {
    return `${cleaned} — Free Client-Side Developer Tool`;
  }

  return `${cleaned} — JSONLint Free Client-Side Developer Tool`;
}
