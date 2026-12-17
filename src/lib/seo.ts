export const SITE_URL = 'https://jsonlint.com';
export const SITE_NAME = 'JSONLint';
export const DEFAULT_TITLE = 'JSONLint - The JSON Validator';
export const DEFAULT_DESCRIPTION =
  'JSONLint is the free online validator, json formatter, and json beautifier tool for JSON, a lightweight data-interchange format.';
export const DEFAULT_KEYWORDS = [
  'JSON',
  'validator',
  'formatter',
  'beautifier',
  'lint',
  'parser',
  'online tool',
  'JSON checker',
];

export function buildCanonicalUrl(pathname: string): string {
  if (!pathname || pathname === '/') {
    return `${SITE_URL}/`;
  }
  if (/^https?:\/\//i.test(pathname)) {
    return pathname.replace(/\/+$/, '') || `${SITE_URL}/`;
  }
  const clean = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const normalized = clean.replace(/\/+$/, '');
  return `${SITE_URL}${normalized || '/'}`;
}

export function formatPageTitle(title?: string, absolute = false): string {
  if (!title) return DEFAULT_TITLE;
  if (absolute) return title;
  if (title.includes('JSONLint')) return title;
  return `${title} | JSONLint`;
}

export function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}
