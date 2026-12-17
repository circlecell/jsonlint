#!/usr/bin/env node
/**
 * Post-build & Cloudflare cost/billing verification script for jsonlint.com.
 *
 * Exits with code 1 if ANY check fails:
 *  1. Required root files exist in dist/ (404.html, robots.txt, sitemap.xml, llms.txt, _redirects, _headers)
 *  2. Every canonical <loc> URL in dist/sitemap.xml resolves to a built .html file in dist/
 *  3. Every .html file in dist/ passes SEO, structured-data, asset, link, and island audits:
 *     - Non-empty <title> with zero literal backticks (`) and non-empty <meta name="description">
 *     - Valid <meta property="og:image" content="https://jsonlint.com/images/..."> pointing to an existing non-empty file in dist/
 *     - Valid <link rel="canonical" href="https://jsonlint.com..."> (no trailing slash except root /)
 *     - Exactly ONE <h1> per page
 *     - Valid JSON inside every <script type="application/ld+json">, and at least 1 valid JSON-LD block on every canonical page (except 404.html and privacy.html)
 *     - Every referenced /_astro/... asset exists in dist/
 *     - Zero stale ready.dev links anywhere in built HTML
 *     - Zero <astro-island> tags on pure static content pages
 *  4. Every internal redirect target in public/_redirects (including wildcard sources like /jison/*) resolves to a file in dist/
 *  5. dist/_headers includes X-Robots-Tag: noindex under /_astro/*, /datasets/*.json, and /images/*
 *  6. Cloudflare billing & Workers Static Assets guardrails:
 *     - wrangler.jsonc has NO "main" entrypoint (0 Worker invocations)
 *     - assets.not_found_handling === "404-page"
 *     - assets.html_handling === "drop-trailing-slash"
 *     - workers_dev === false and preview_urls === false
 *     - ZERO paid bindings (kv_namespaces, d1_databases, durable_objects, r2_buckets,
 *       queues, ai, vectorize, hyperdrive, analytics_engine_datasets)
 *     - Total dist/ file count < 20,000 (Cloudflare Free plan limit)
 *     - Every dist/ file < 25 MiB (Cloudflare hard limit; warns if > 5 MiB)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const WRANGLER_PATH = path.join(ROOT, 'wrangler.jsonc');
const REDIRECTS_PATH = path.join(ROOT, 'public', '_redirects');
const COMPLETED_DOCS_DIR = path.join(ROOT, 'docs', 'content', 'completed');

const SITE_ORIGIN = 'https://jsonlint.com';
const CF_FREE_MAX_FILES = 20_000;
const CF_HARD_MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MiB
const CF_WARN_FILE_BYTES = 5 * 1024 * 1024; // 5 MiB

const REQUIRED_ROOT_FILES = [
  '404.html',
  'robots.txt',
  'sitemap.xml',
  'llms.txt',
  '_redirects',
  '_headers',
];

const PAID_BINDING_KEYS = [
  'kv_namespaces',
  'd1_databases',
  'durable_objects',
  'r2_buckets',
  'queues',
  'ai',
  'vectorize',
  'hyperdrive',
  'analytics_engine_datasets',
];

const PURE_STATIC_SLUGS = new Set([
  'about',
  'tools',
  'pro',
  'errors',
  'json-formatter/chrome-extension',
  '404',
]);

const JSON_LD_EXEMPT_SLUGS = new Set(['404', 'privacy']);

const REQUIRED_NOINDEX_HEADER_PATHS = [
  '/_astro/*',
  '/datasets/*.json',
  '/images/*',
];

const errors = [];
const warnings = [];

function fail(msg) {
  errors.push(msg);
}

function warn(msg) {
  warnings.push(msg);
}

function isFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(fullPath, out);
    } else if (entry.isFile()) {
      out.push(fullPath);
    }
  }
  return out;
}

/**
 * Strips // and /* *\/ comments and trailing commas from JSONC safely
 * without modifying string literals (e.g. "https://...").
 */
function parseJsonc(raw) {
  let noComments = '';
  let i = 0;
  let inString = false;
  let escaped = false;

  while (i < raw.length) {
    const ch = raw[i];
    const next = raw[i + 1];

    if (inString) {
      noComments += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      noComments += ch;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < raw.length && raw[i] !== '\n') i += 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) {
        i += 1;
      }
      i += 2;
      continue;
    }

    noComments += ch;
    i += 1;
  }

  // Strip trailing commas outside of string literals
  let clean = '';
  inString = false;
  escaped = false;
  for (let j = 0; j < noComments.length; j += 1) {
    const ch = noComments[j];
    if (inString) {
      clean += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      clean += ch;
      continue;
    }

    if (ch === ',') {
      let k = j + 1;
      while (k < noComments.length && /\s/.test(noComments[k])) k += 1;
      if (noComments[k] === '}' || noComments[k] === ']') {
        continue;
      }
    }

    clean += ch;
  }

  return JSON.parse(clean);
}

function parseAttributes(tag) {
  const attrs = {};
  const attrRe =
    /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match;
  while ((match = attrRe.exec(tag)) !== null) {
    attrs[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return attrs;
}

function stripScriptsStylesComments(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
}

function normalizeHtmlSlug(relHtmlPath) {
  const posix = relHtmlPath.replace(/\\/g, '/');
  if (posix === 'index.html') return '';
  if (posix.endsWith('/index.html')) {
    return posix.slice(0, -'/index.html'.length);
  }
  if (posix.endsWith('.html')) {
    return posix.slice(0, -'.html'.length);
  }
  return posix;
}

function getCompletedArticleSlugs() {
  const slugs = new Set();
  for (const filePath of walkFiles(COMPLETED_DOCS_DIR)) {
    if (!filePath.endsWith('.md')) continue;
    const rel = path
      .relative(COMPLETED_DOCS_DIR, filePath)
      .replace(/\\/g, '/')
      .replace(/\.md$/, '');
    slugs.add(rel);
  }
  return slugs;
}

function isPureStaticPage(slug, articleSlugs) {
  if (PURE_STATIC_SLUGS.has(slug)) return true;
  if (slug.startsWith('errors/')) return true;
  if (articleSlugs.has(slug)) return true;
  return false;
}

function resolveBuiltHtmlForPathname(pathname) {
  if (pathname === '/' || pathname === '') {
    const rootHtml = path.join(DIST_DIR, 'index.html');
    return isFile(rootHtml) ? rootHtml : null;
  }
  const clean = pathname.replace(/^\/+/, '').replace(/\/+$/, '');
  const asFile = path.join(DIST_DIR, `${clean}.html`);
  if (isFile(asFile)) return asFile;
  const asIndex = path.join(DIST_DIR, clean, 'index.html');
  if (isFile(asIndex)) return asIndex;
  return null;
}

function resolveInternalRedirectTarget(targetPath) {
  const cleanPath = targetPath.split(/[?#]/)[0];
  if (cleanPath === '/' || cleanPath === '') {
    return isFile(path.join(DIST_DIR, 'index.html'));
  }
  const rel = cleanPath.replace(/^\/+/, '').replace(/\/+$/, '');
  if (isFile(path.join(DIST_DIR, rel))) return true;
  if (isFile(path.join(DIST_DIR, `${rel}.html`))) return true;
  if (isFile(path.join(DIST_DIR, rel, 'index.html'))) return true;
  return false;
}

function auditWranglerConfig() {
  if (!isFile(WRANGLER_PATH)) {
    fail(`Missing wrangler.jsonc at ${WRANGLER_PATH}`);
    return;
  }

  let cfg;
  try {
    cfg = parseJsonc(fs.readFileSync(WRANGLER_PATH, 'utf8'));
  } catch (err) {
    fail(`Failed to parse wrangler.jsonc: ${err.message}`);
    return;
  }

  if (Object.prototype.hasOwnProperty.call(cfg, 'main') && cfg.main !== undefined) {
    fail(
      `wrangler.jsonc must NOT define "main" (found "${cfg.main}") — pure Workers Static Assets guarantees 0 Worker invocations`
    );
  }

  if (cfg.assets?.not_found_handling !== '404-page') {
    fail(
      `wrangler.jsonc assets.not_found_handling must be "404-page" (found ${JSON.stringify(
        cfg.assets?.not_found_handling
      )}) so 404 bot traffic never invokes a Worker`
    );
  }

  if (cfg.assets?.html_handling !== 'drop-trailing-slash') {
    fail(
      `wrangler.jsonc assets.html_handling must be "drop-trailing-slash" (found ${JSON.stringify(
        cfg.assets?.html_handling
      )})`
    );
  }

  if (cfg.workers_dev !== false) {
    fail(
      `wrangler.jsonc workers_dev must be false (found ${JSON.stringify(cfg.workers_dev)})`
    );
  }

  if (cfg.preview_urls !== false) {
    fail(
      `wrangler.jsonc preview_urls must be false (found ${JSON.stringify(cfg.preview_urls)})`
    );
  }

  const checkBindings = (scopeObj, scopeName) => {
    if (!scopeObj || typeof scopeObj !== 'object') return;
    for (const key of PAID_BINDING_KEYS) {
      if (Object.prototype.hasOwnProperty.call(scopeObj, key)) {
        fail(
          `wrangler.jsonc (${scopeName}) must NOT configure paid binding "${key}"`
        );
      }
    }
  };

  checkBindings(cfg, 'root');
  if (cfg.env && typeof cfg.env === 'object') {
    for (const [envName, envCfg] of Object.entries(cfg.env)) {
      if (
        envCfg &&
        typeof envCfg === 'object' &&
        Object.prototype.hasOwnProperty.call(envCfg, 'main')
      ) {
        fail(`wrangler.jsonc (env.${envName}) must NOT define "main"`);
      }
      checkBindings(envCfg, `env.${envName}`);
    }
  }
}

function auditRootFiles() {
  for (const relFile of REQUIRED_ROOT_FILES) {
    const full = path.join(DIST_DIR, relFile);
    if (!isFile(full)) {
      fail(`Missing required root file in dist/: ${relFile}`);
    }
  }
}

function auditSitemap() {
  const sitemapPath = path.join(DIST_DIR, 'sitemap.xml');
  if (!isFile(sitemapPath)) {
    return 0;
  }

  const xml = fs.readFileSync(sitemapPath, 'utf8');
  const locRe = /<loc>([\s\S]*?)<\/loc>/gi;
  const locs = [];
  let match;
  while ((match = locRe.exec(xml)) !== null) {
    locs.push(match[1].trim());
  }

  if (locs.length === 0) {
    fail('dist/sitemap.xml contains 0 <loc> URLs');
    return 0;
  }

  const seen = new Set();
  for (const loc of locs) {
    if (seen.has(loc)) {
      fail(`dist/sitemap.xml contains duplicate <loc>: ${loc}`);
      continue;
    }
    seen.add(loc);

    let url;
    try {
      url = new URL(loc);
    } catch {
      fail(`dist/sitemap.xml has invalid URL in <loc>: ${loc}`);
      continue;
    }

    if (url.origin !== SITE_ORIGIN) {
      fail(`dist/sitemap.xml <loc> has wrong origin (expected ${SITE_ORIGIN}): ${loc}`);
      continue;
    }

    if (url.pathname !== '/' && url.pathname.endsWith('/')) {
      fail(`dist/sitemap.xml <loc> has unexpected trailing slash: ${loc}`);
    }

    const builtHtml = resolveBuiltHtmlForPathname(url.pathname);
    if (!builtHtml) {
      fail(
        `dist/sitemap.xml <loc> has no matching HTML file in dist/: ${loc} (expected ${
          url.pathname === '/'
            ? 'index.html'
            : `${url.pathname.slice(1)}.html or ${url.pathname.slice(1)}/index.html`
        })`
      );
    }
  }

  return locs.length;
}

function auditRedirects() {
  if (!isFile(REDIRECTS_PATH)) {
    fail(`Missing redirects file at ${REDIRECTS_PATH}`);
    return 0;
  }

  const lines = fs.readFileSync(REDIRECTS_PATH, 'utf8').split(/\r?\n/);
  let ruleCount = 0;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const trimmed = lines[idx].trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const parts = trimmed.split(/\s+/);
    if (parts.length < 2) {
      fail(`public/_redirects:${idx + 1} invalid rule: "${trimmed}"`);
      continue;
    }

    const [source, target, statusCode] = parts;
    ruleCount += 1;

    if (!source.startsWith('/')) {
      fail(`public/_redirects:${idx + 1} source must start with "/": "${source}"`);
    }

    if (statusCode && !/^\d{3}$/.test(statusCode)) {
      fail(`public/_redirects:${idx + 1} invalid HTTP status code "${statusCode}"`);
    }

    if (/^https?:\/\//i.test(target)) {
      continue; // External redirect target
    }

    if (!target.startsWith('/')) {
      fail(
        `public/_redirects:${idx + 1} target must be absolute URL or start with "/": "${target}"`
      );
      continue;
    }

    // Support wildcard sources (e.g. /jison/* / 301) and optional :splat placeholders in targets
    const staticTarget = target.replace(/:splat\b/g, '').replace(/\/{2,}/g, '/');
    if (!resolveInternalRedirectTarget(staticTarget)) {
      fail(
        `public/_redirects:${idx + 1} internal redirect target "${target}" (from "${source}") does not exist in dist/`
      );
    }
  }

  if (ruleCount === 0) {
    fail('public/_redirects contains no redirect rules');
  }

  return ruleCount;
}

function auditHeaders() {
  const headersPath = path.join(DIST_DIR, '_headers');
  if (!isFile(headersPath)) {
    return; // Missing root file already reported by auditRootFiles()
  }

  const lines = fs.readFileSync(headersPath, 'utf8').split(/\r?\n/);
  const rules = new Map();
  let currentPath = null;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (!/^\s/.test(rawLine)) {
      currentPath = trimmed;
      if (!rules.has(currentPath)) {
        rules.set(currentPath, []);
      }
      continue;
    }

    if (!currentPath) continue;
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) continue;
    const name = trimmed.slice(0, colonIdx).trim().toLowerCase();
    const value = trimmed.slice(colonIdx + 1).trim();
    rules.get(currentPath).push({ name, value });
  }

  for (const requiredPath of REQUIRED_NOINDEX_HEADER_PATHS) {
    const headersForPath = rules.get(requiredPath);
    if (!headersForPath) {
      fail(`dist/_headers missing required rule block for "${requiredPath}"`);
      continue;
    }

    const hasNoindex = headersForPath.some(
      (h) => h.name === 'x-robots-tag' && /\bnoindex\b/i.test(h.value)
    );
    if (!hasNoindex) {
      fail(
        `dist/_headers rule "${requiredPath}" must include "X-Robots-Tag: noindex"`
      );
    }
  }
}

function auditHtmlPages(allDistFiles) {
  const htmlFiles = allDistFiles.filter((f) => f.endsWith('.html'));
  if (htmlFiles.length === 0) {
    fail('No .html files found in dist/');
    return { htmlCount: 0, pureStaticCount: 0, jsonLdCount: 0, checkedAstroAssets: 0 };
  }

  const completedArticleSlugs = getCompletedArticleSlugs();
  const checkedAstroAssets = new Map();
  const checkedOgImages = new Map();
  let pureStaticCount = 0;
  let jsonLdCount = 0;

  for (const htmlPath of htmlFiles) {
    const relPath = path.relative(DIST_DIR, htmlPath).replace(/\\/g, '/');
    const slug = normalizeHtmlSlug(relPath);
    const html = fs.readFileSync(htmlPath, 'utf8');
    const stripped = stripScriptsStylesComments(html);

    // 1. Non-empty <title> with zero literal backticks
    const titleMatch = stripped.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    if (!titleMatch || titleMatch[1].trim().length === 0) {
      fail(`${relPath}: missing or empty <title>`);
    } else {
      const titleText = titleMatch[1].trim();
      if (titleText.includes('`') || /&#0*96;|&#x0*60;/i.test(titleText)) {
        fail(`${relPath}: <title> contains literal backtick(s): "${titleText}"`);
      }
    }

    // 2. Non-empty <meta name="description"> & valid <meta property="og:image">
    const metaTags = stripped.match(/<meta\b[^>]*>/gi) ?? [];
    const parsedMetaTags = metaTags.map(parseAttributes);
    const descMeta = parsedMetaTags.find(
      (attrs) => attrs.name?.toLowerCase() === 'description'
    );
    if (!descMeta || !descMeta.content || descMeta.content.trim().length === 0) {
      fail(`${relPath}: missing or empty <meta name="description">`);
    }

    const ogImageMeta = parsedMetaTags.find(
      (attrs) => attrs.property?.toLowerCase() === 'og:image'
    );
    if (!ogImageMeta || !ogImageMeta.content || ogImageMeta.content.trim().length === 0) {
      fail(`${relPath}: missing or empty <meta property="og:image">`);
    } else {
      const ogImageHref = ogImageMeta.content.trim();
      let ogImageUrl = null;
      try {
        ogImageUrl = new URL(ogImageHref);
      } catch {
        // handled below
      }

      if (
        !ogImageUrl ||
        ogImageUrl.origin !== SITE_ORIGIN ||
        !ogImageUrl.pathname.startsWith('/images/')
      ) {
        fail(
          `${relPath}: invalid og:image "${ogImageHref}" (must start with ${SITE_ORIGIN}/images/)`
        );
      } else {
        let validOgFile = checkedOgImages.get(ogImageUrl.pathname);
        if (validOgFile === undefined) {
          let decoded = ogImageUrl.pathname;
          try {
            decoded = decodeURIComponent(ogImageUrl.pathname);
          } catch {
            // keep original path
          }
          const fullOgPath = path.join(DIST_DIR, decoded.replace(/^\/+/, ''));
          validOgFile = isFile(fullOgPath) && fs.statSync(fullOgPath).size > 0;
          checkedOgImages.set(ogImageUrl.pathname, validOgFile);
        }
        if (!validOgFile) {
          fail(
            `${relPath}: og:image "${ogImageHref}" does not point to an existing non-empty file in dist/`
          );
        }
      }
    }

    // 3. Valid <link rel="canonical" href="https://jsonlint.com..."> (no trailing slash except root /)
    const linkTags = stripped.match(/<link\b[^>]*>/gi) ?? [];
    const canonicalLinks = linkTags
      .map(parseAttributes)
      .filter((attrs) => attrs.rel?.toLowerCase() === 'canonical');
    if (canonicalLinks.length !== 1) {
      fail(
        `${relPath}: expected exactly 1 <link rel="canonical"> (found ${canonicalLinks.length})`
      );
    } else {
      const href = (canonicalLinks[0].href ?? '').trim();
      let parsedUrl = null;
      try {
        parsedUrl = new URL(href);
      } catch {
        // handled below
      }
      if (!parsedUrl || parsedUrl.origin !== SITE_ORIGIN) {
        fail(
          `${relPath}: invalid canonical href "${href}" (must start with ${SITE_ORIGIN})`
        );
      } else if (parsedUrl.pathname !== '/' && href.endsWith('/')) {
        fail(`${relPath}: canonical href must not have trailing slash: "${href}"`);
      } else if (relPath !== 'index.html' && relPath !== '404.html' && parsedUrl.pathname === '/') {
        fail(`${relPath}: non-root page has root canonical href "${href}"`);
      }
    }

    // 4. Exactly ONE <h1> per page
    const h1Matches = stripped.match(/<h1(?:\s[^>]*)?>/gi) ?? [];
    if (h1Matches.length !== 1) {
      fail(`${relPath}: expected exactly 1 <h1> (found ${h1Matches.length})`);
    }

    // 5. Valid JSON inside every <script type="application/ld+json">
    const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
    let scriptMatch;
    let validJsonLdOnPage = 0;
    while ((scriptMatch = scriptRe.exec(html)) !== null) {
      const attrs = parseAttributes(scriptMatch[1]);
      if (attrs.type?.toLowerCase() === 'application/ld+json') {
        jsonLdCount += 1;
        const body = scriptMatch[2].trim();
        if (!body) {
          fail(`${relPath}: empty <script type="application/ld+json">`);
          continue;
        }
        try {
          JSON.parse(body);
          validJsonLdOnPage += 1;
        } catch (err) {
          fail(`${relPath}: invalid JSON-LD (${err.message})`);
        }
      }
    }

    if (!JSON_LD_EXEMPT_SLUGS.has(slug) && validJsonLdOnPage < 1) {
      fail(
        `${relPath}: canonical page missing valid <script type="application/ld+json"> block`
      );
    }

    // 6. Every referenced /_astro/... asset exists in dist/
    const astroAssetRe = /["'`(](\/_astro\/[^"'`)\s<>?#\\]+)/g;
    let assetMatch;
    const seenOnPage = new Set();
    while ((assetMatch = astroAssetRe.exec(html)) !== null) {
      const assetUrl = assetMatch[1];
      if (seenOnPage.has(assetUrl)) continue;
      seenOnPage.add(assetUrl);

      let exists = checkedAstroAssets.get(assetUrl);
      if (exists === undefined) {
        let decoded = assetUrl;
        try {
          decoded = decodeURIComponent(assetUrl);
        } catch {
          // keep original path
        }
        exists = isFile(path.join(DIST_DIR, decoded.replace(/^\/+/, '')));
        checkedAstroAssets.set(assetUrl, exists);
      }
      if (!exists) {
        fail(`${relPath}: missing referenced asset "${assetUrl}" in dist/`);
      }
    }

    // 7. Zero stale ready.dev links anywhere in built HTML
    if (/ready\.dev/i.test(html)) {
      fail(`${relPath}: contains stale "ready.dev" reference`);
    }

    // 8. Zero <astro-island> tags on pure static content pages
    if (isPureStaticPage(slug, completedArticleSlugs)) {
      pureStaticCount += 1;
      if (/<astro-island\b/i.test(stripped)) {
        fail(
          `${relPath}: pure static content page contains <astro-island> (must ship 0 JS islands)`
        );
      }
    }
  }

  return {
    htmlCount: htmlFiles.length,
    pureStaticCount,
    jsonLdCount,
    checkedAstroAssets: checkedAstroAssets.size,
  };
}

function auditDistLimits(allDistFiles) {
  const fileCount = allDistFiles.length;
  const pctOfLimit = ((fileCount / CF_FREE_MAX_FILES) * 100).toFixed(2);

  if (fileCount >= CF_FREE_MAX_FILES) {
    fail(
      `dist/ has ${fileCount.toLocaleString()} files, exceeding Cloudflare Free plan limit (${CF_FREE_MAX_FILES.toLocaleString()})`
    );
  }

  let totalBytes = 0;
  let largestFile = { relPath: '', size: 0 };

  for (const filePath of allDistFiles) {
    const { size } = fs.statSync(filePath);
    const relPath = path.relative(DIST_DIR, filePath).replace(/\\/g, '/');
    totalBytes += size;

    if (size > largestFile.size) {
      largestFile = { relPath, size };
    }

    if (size >= CF_HARD_MAX_FILE_BYTES) {
      fail(
        `dist/${relPath} is ${formatBytes(size)}, exceeding Cloudflare 25 MiB per-file limit`
      );
    } else if (size > CF_WARN_FILE_BYTES) {
      warn(
        `dist/${relPath} is ${formatBytes(size)} (> 5 MiB warning threshold)`
      );
    }
  }

  return { fileCount, pctOfLimit, totalBytes, largestFile };
}

function main() {
  if (!fs.existsSync(DIST_DIR) || !fs.statSync(DIST_DIR).isDirectory()) {
    console.error(`verify:dist FAILED — dist/ directory does not exist at ${DIST_DIR}`);
    process.exit(1);
  }

  const allDistFiles = walkFiles(DIST_DIR);

  auditWranglerConfig();
  auditRootFiles();
  auditHeaders();
  const sitemapCount = auditSitemap();
  const redirectCount = auditRedirects();
  const htmlStats = auditHtmlPages(allDistFiles);
  const limitStats = auditDistLimits(allDistFiles);

  console.log(
    `[cf-limits] ${limitStats.fileCount.toLocaleString()} / ${CF_FREE_MAX_FILES.toLocaleString()} files (${limitStats.pctOfLimit}% of CF Free limit) | total ${formatBytes(
      limitStats.totalBytes
    )} | largest: ${limitStats.largestFile.relPath || 'n/a'} (${formatBytes(
      limitStats.largestFile.size
    )})`
  );

  for (const w of warnings) {
    console.warn(`[warn] ${w}`);
  }

  if (errors.length > 0) {
    console.error(`\nverify:dist FAILED with ${errors.length} error(s):`);
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log(
    `verify:dist OK — ${htmlStats.htmlCount} HTML pages (${htmlStats.pureStaticCount} zero-island static), ${sitemapCount} sitemap URLs, ${redirectCount} redirects, ${htmlStats.jsonLdCount} JSON-LD blocks, ${htmlStats.checkedAstroAssets} _astro assets, 0 Worker invocations ($0 CF static hosting).`
  );
}

main();
