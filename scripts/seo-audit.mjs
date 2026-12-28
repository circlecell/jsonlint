#!/usr/bin/env node
/**
 * Automated Technical SEO & Internal Link-Graph Auditor for jsonlint.com.
 *
 * Crawls every built `.html` file in `dist/`, `dist/sitemap.xml`, and `public/_redirects`
 * (falling back to `dist/_redirects`) using zero external npm dependencies.
 *
 * Audits performed:
 *  1. Internal Link Integrity:
 *     - Broken internal links (404)
 *     - Internal links hitting a `_redirects` rule (redirect-chain waste)
 *     - Trailing-slash internal links (except `/`)
 *     - `.html` internal links & non-HTTPS self-links
 *  2. Crawl Budget & Parameter Hygiene:
 *     - Internal `<a href>` with `?url=` or `?json=` missing `rel="nofollow"`
 *  3. Link Graph, Click Depth & Orphan Audit:
 *     - BFS from `/` across followable internal HTML links
 *     - Max click depth, click-depth histogram, unreachable/orphan indexable pages
 *     - Deep pages (depth > 3) & under-linked pages (< 3 unique referring pages)
 *     - Top 15 most-linked and bottom 15 least-linked indexable pages
 *     - Sitemap parity (noindex URLs in sitemap / indexable pages missing from sitemap)
 *  4. Title, Meta Description & H1 Hygiene:
 *     - Duplicate `<title>`, `<meta name="description">`, and `<h1>` across indexable pages
 *     - Title length warnings (< 25 or > 65 chars) & description length warnings (< 90 or > 162 chars)
 *     - Zero literal backticks (`) or double-escaped entities (`&amp;amp;`, `&amp;#x26;`, `&#x26;` in metadata)
 *  5. Heading Hierarchy:
 *     - Exactly 1 `<h1>` per page
 *     - Skipped heading levels inside `<main>` (e.g. `h1 -> h3`, `h2 -> h4`)
 *  6. Anchor Text Quality:
 *     - Empty anchors lacking `aria-label`, `title`, or inner image/SVG label
 *     - Weak generic anchor text (`click here`, `read more`, `learn more`, `here`)
 *  7. Thin Content Audit:
 *     - Visible `<main>` word count per indexable page; flags thin pages (< 200 words)
 *  8. Schema & OG Coverage:
 *     - JSON-LD `@type` coverage (`WebApplication`, `BreadcrumbList`, `FAQPage`, `Article`,
 *       `TechArticle`, `Dataset`, `CollectionPage`, `ItemList`, etc.)
 *     - Percentage of pages using custom `/images/og/*.png` vs `/images/og-default.png`
 *
 * Usage:
 *   node scripts/seo-audit.mjs            # Full report (exits 0)
 *   node scripts/seo-audit.mjs --strict   # Exits 1 on any ERROR
 *   node scripts/seo-audit.mjs --json     # Machine-readable JSON output
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const PUBLIC_REDIRECTS_PATH = path.join(ROOT, 'public', '_redirects');
const DIST_REDIRECTS_PATH = path.join(DIST_DIR, '_redirects');
const SITEMAP_PATH = path.join(DIST_DIR, 'sitemap.xml');

const SITE_ORIGIN = 'https://jsonlint.com';
const SITE_HOSTS = new Set(['jsonlint.com', 'www.jsonlint.com']);

const TITLE_MIN = 25;
const TITLE_MAX = 65;
const DESC_MIN = 90;
const DESC_MAX = 162;
const THIN_WORD_FLOOR = 200;
const MAX_RECOMMENDED_DEPTH = 3;
const MIN_RECOMMENDED_REFERRERS = 3;

const WEAK_ANCHOR_PHRASES = new Set([
  'click here',
  'read more',
  'learn more',
  'here',
]);

const TRACKED_SCHEMA_TYPES = [
  'WebApplication',
  'BreadcrumbList',
  'FAQPage',
  'Article',
  'TechArticle',
  'Dataset',
  'CollectionPage',
  'ItemList',
  'Organization',
  'WebSite',
  'SoftwareApplication',
  'AboutPage',
];

const SITEMAP_EXEMPT_ROUTES = new Set(['/privacy']);

const cliArgs = new Set(process.argv.slice(2));
const STRICT_MODE = cliArgs.has('--strict');
const JSON_OUTPUT = cliArgs.has('--json');

const errors = [];
const warnings = [];

function addError(category, message) {
  errors.push({ category, message });
}

function addWarning(category, message) {
  warnings.push({ category, message });
}

function isFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function decodeHtmlEntities(input) {
  if (!input) return '';
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : _m;
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : _m;
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '—')
    .replace(/&rarr;/gi, '→')
    .replace(/&larr;/gi, '←')
    .replace(/&bull;/gi, '•')
    .replace(/&copy;/gi, '©')
    .replace(/&hellip;/gi, '…')
    .replace(/&rsquo;/gi, '’')
    .replace(/&lsquo;/gi, '‘')
    .replace(/&rdquo;/gi, '”')
    .replace(/&ldquo;/gi, '“')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function parseAttributes(tagStr) {
  const attrs = {};
  const attrRe =
    /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  // Skip opening tag name if full `<tag ...>` passed
  const body = tagStr.replace(/^<\s*[a-zA-Z0-9:-]+\b/, '').replace(/\/?>$/, '');
  let match;
  while ((match = attrRe.exec(body)) !== null) {
    const key = match[1].toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[key] = decodeHtmlEntities(val);
  }
  return attrs;
}

function stripNonVisibleBlocks(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<template\b[^>]*>[\s\S]*?<\/template>/gi, '')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, '');
}

function stripCodeBlocks(html) {
  return html
    .replace(/<pre\b[^>]*>[\s\S]*?<\/pre>/gi, '')
    .replace(/<code\b[^>]*>[\s\S]*?<\/code>/gi, '')
    .replace(/<textarea\b[^>]*>[\s\S]*?<\/textarea>/gi, '');
}

function extractMainHtml(strippedHtml) {
  const mainMatch = strippedHtml.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  if (mainMatch) return mainMatch[1];
  const bodyMatch = strippedHtml.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  return bodyMatch ? bodyMatch[1] : strippedHtml;
}

function stripNonEditorialFromMain(mainHtml) {
  return mainHtml
    .replace(/<nav\b[^>]*aria-label=["']Tools navigation["'][\s\S]*?<\/nav>/gi, '')
    .replace(/<nav\b[^>]*aria-label=["']Breadcrumb["'][\s\S]*?<\/nav>/gi, '')
    .replace(/<aside\b[\s\S]*?<\/aside>/gi, '');
}

function extractProseCustomHtml(mainNoNav) {
  const blocks = [];
  const startRe = /<div\b[^>]*class=["'][^"']*\bprose-custom\b[^"']*["'][^>]*>/gi;
  let match;
  while ((match = startRe.exec(mainNoNav)) !== null) {
    let depth = 1;
    const tagRe = /<\/?div\b[^>]*>/gi;
    tagRe.lastIndex = match.index + match[0].length;
    let tagMatch;
    while ((tagMatch = tagRe.exec(mainNoNav)) !== null) {
      depth += tagMatch[0].startsWith('</') ? -1 : 1;
      if (depth === 0) {
        let block = mainNoNav.slice(match.index + match[0].length, tagMatch.index);
        block = block.replace(/<div\b[^>]*class=["'][^"']*\bnot-prose\b[^"']*["'][\s\S]*?<\/div>\s*<hr/gi, '<hr');
        blocks.push(block);
        break;
      }
    }
  }
  return blocks.join('\n');
}

function collectFollowableInternalTargets(htmlFragment, sourceRoute, pages) {
  const targets = new Set();
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let aMatch;
  while ((aMatch = anchorRe.exec(htmlFragment)) !== null) {
    const attrs = parseAttributes(aMatch[1]);
    if (attrs.href === undefined) continue;
    const relTokens = new Set(
      (attrs.rel ?? '')
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean)
    );
    if (relTokens.has('nofollow')) continue;
    const resolved = resolveInternalLink(attrs.href, sourceRoute);
    if (resolved.kind !== 'internal') continue;
    const normalizedTarget = normalizePathname(resolved.rawPathname);
    if (normalizedTarget !== sourceRoute && pages.has(normalizedTarget)) {
      targets.add(normalizedTarget);
    }
  }
  return targets;
}

function relHtmlToRoute(relPath) {
  const posix = relPath.replace(/\\/g, '/');
  if (posix === 'index.html') return '/';
  if (posix.endsWith('/index.html')) {
    return `/${posix.slice(0, -'/index.html'.length)}`;
  }
  if (posix.endsWith('.html')) {
    return `/${posix.slice(0, -'.html'.length)}`;
  }
  return `/${posix}`;
}

function normalizePathname(pathname) {
  if (!pathname || pathname === '/') return '/';
  const clean = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const stripped = clean.replace(/\/+$/, '');
  return stripped || '/';
}

function loadRedirectRules() {
  const filePath = isFile(PUBLIC_REDIRECTS_PATH)
    ? PUBLIC_REDIRECTS_PATH
    : isFile(DIST_REDIRECTS_PATH)
      ? DIST_REDIRECTS_PATH
      : null;

  if (!filePath) {
    addWarning('redirects', 'No _redirects file found in public/ or dist/');
    return [];
  }

  const rules = [];
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const parts = trimmed.split(/\s+/);
    if (parts.length < 2) continue;
    const [source, target, status = '301'] = parts;
    const isWildcard = source.endsWith('/*');
    const prefix = isWildcard ? source.slice(0, -1) : null; // keeps trailing slash, e.g. `/jison/`
    rules.push({ line: i + 1, source, target, status, isWildcard, prefix });
  }
  return rules;
}

function matchRedirectRule(pathname, redirectRules) {
  // Exact static rules first (Cloudflare evaluation order), then wildcards
  for (const rule of redirectRules) {
    if (!rule.isWildcard && rule.source === pathname) {
      return rule;
    }
  }
  for (const rule of redirectRules) {
    if (rule.isWildcard && rule.prefix && pathname.startsWith(rule.prefix)) {
      return rule;
    }
  }
  return null;
}

function loadSitemapRoutes() {
  const routes = new Set();
  if (!isFile(SITEMAP_PATH)) {
    addError('sitemap', 'Missing dist/sitemap.xml');
    return routes;
  }
  const xml = fs.readFileSync(SITEMAP_PATH, 'utf8');
  const locRe = /<loc>([\s\S]*?)<\/loc>/gi;
  let match;
  while ((match = locRe.exec(xml)) !== null) {
    const rawLoc = decodeHtmlEntities(match[1].trim());
    try {
      const parsed = new URL(rawLoc);
      if (parsed.origin === SITE_ORIGIN) {
        routes.add(normalizePathname(parsed.pathname));
      }
    } catch {
      addError('sitemap', `Invalid <loc> URL in dist/sitemap.xml: ${rawLoc}`);
    }
  }
  return routes;
}

function resolveStaticAssetExists(pathname) {
  if (pathname === '/' || pathname === '') {
    return isFile(path.join(DIST_DIR, 'index.html'));
  }
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    // keep raw
  }
  const rel = decoded.replace(/^\/+/, '').replace(/\/+$/, '');
  if (!rel) return isFile(path.join(DIST_DIR, 'index.html'));
  if (isFile(path.join(DIST_DIR, rel))) return true;
  if (isFile(path.join(DIST_DIR, `${rel}.html`))) return true;
  if (isFile(path.join(DIST_DIR, rel, 'index.html'))) return true;
  return false;
}

function collectJsonLdTypes(node, typesSet) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdTypes(item, typesSet);
    return;
  }

  const rawType = node['@type'];
  if (typeof rawType === 'string' && rawType.trim()) {
    typesSet.add(rawType.trim());
  } else if (Array.isArray(rawType)) {
    for (const t of rawType) {
      if (typeof t === 'string' && t.trim()) typesSet.add(t.trim());
    }
  }

  if (Array.isArray(node['@graph'])) {
    collectJsonLdTypes(node['@graph'], typesSet);
  }
  const isCollection =
    rawType === 'CollectionPage' ||
    (Array.isArray(rawType) && rawType.includes('CollectionPage'));
  if (isCollection && node.mainEntity && typeof node.mainEntity === 'object') {
    collectJsonLdTypes(node.mainEntity, typesSet);
  }
}

function resolveInternalLink(rawHref, sourceRoute) {
  const trimmed = rawHref.trim();
  if (!trimmed) return { kind: 'empty' };
  if (trimmed.startsWith('#')) return { kind: 'fragment' };
  if (/^(mailto:|tel:|javascript:|data:|blob:)/i.test(trimmed)) {
    return { kind: 'non-http' };
  }

  // Protocol-relative or absolute URL
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('//')) {
    let parsed;
    try {
      parsed = new URL(trimmed.startsWith('//') ? `https:${trimmed}` : trimmed);
    } catch {
      return { kind: 'external' };
    }
    if (!SITE_HOSTS.has(parsed.hostname.toLowerCase())) {
      return { kind: 'external' };
    }
    return {
      kind: 'internal',
      isHttpInsecure: parsed.protocol === 'http:',
      rawPathname: parsed.pathname,
      search: parsed.search,
      searchParams: parsed.searchParams,
      hash: parsed.hash,
    };
  }

  // Root-relative or page-relative internal URL
  const baseUrl = new URL(sourceRoute === '/' ? `${SITE_ORIGIN}/` : `${SITE_ORIGIN}${sourceRoute}`);
  let parsed;
  try {
    parsed = new URL(trimmed, baseUrl);
  } catch {
    return { kind: 'invalid' };
  }

  return {
    kind: 'internal',
    isHttpInsecure: false,
    rawPathname: parsed.pathname,
    search: parsed.search,
    searchParams: parsed.searchParams,
    hash: parsed.hash,
  };
}

function runAudit() {
  if (!fs.existsSync(DIST_DIR) || !fs.statSync(DIST_DIR).isDirectory()) {
    console.error(`seo-audit FAILED: dist/ directory not found at ${DIST_DIR}`);
    process.exit(1);
  }

  const allDistFiles = walkFiles(DIST_DIR);
  const htmlFiles = allDistFiles.filter((f) => f.endsWith('.html')).sort();
  if (htmlFiles.length === 0) {
    console.error('seo-audit FAILED: no .html files found in dist/');
    process.exit(1);
  }

  const redirectRules = loadRedirectRules();
  const sitemapRoutes = loadSitemapRoutes();

  // Map canonical route -> page metadata
  const pages = new Map();
  for (const fullPath of htmlFiles) {
    const relPath = path.relative(DIST_DIR, fullPath).replace(/\\/g, '/');
    const route = relHtmlToRoute(relPath);
    pages.set(route, {
      route,
      relPath,
      fullPath,
      html: fs.readFileSync(fullPath, 'utf8'),
      isNoindex: false,
      isIndexable: false,
      title: '',
      description: '',
      h1: '',
      wordCount: 0,
      ogImage: '',
      ogImageKind: 'missing', // 'custom' | 'default' | 'other' | 'missing'
      schemaTypes: new Set(),
      outboundFollowable: new Set(),
      inboundReferrers: new Set(),
      inboundChromeReferrers: new Set(),
      inboundMainContentReferrers: new Set(),
      inboundProseReferrers: new Set(),
      depth: Infinity,
    });
  }

  // Track duplicates across indexable pages
  const titlesMap = new Map();
  const descsMap = new Map();
  const h1Map = new Map();

  // Stats counters
  const stats = {
    totalHtmlPages: pages.size,
    indexablePages: 0,
    noindexPages: 0,
    sitemapUrls: sitemapRoutes.size,
    totalInternalLinksChecked: 0,
    uniqueFollowableEdges: 0,
    brokenLinks: 0,
    redirectLinks: 0,
    trailingSlashLinks: 0,
    htmlExtLinks: 0,
    nofollowParamIssues: 0,
    duplicateTitles: 0,
    duplicateDescriptions: 0,
    duplicateH1s: 0,
    titleLengthWarnings: 0,
    descriptionLengthWarnings: 0,
    headingSkipWarnings: 0,
    emptyAnchorWarnings: 0,
    weakAnchorWarnings: 0,
    thinPages: 0,
    ogCustomCount: 0,
    ogDefaultCount: 0,
    ogOtherCount: 0,
    ogMissingCount: 0,
    schemaTypeCounts: new Map(TRACKED_SCHEMA_TYPES.map((t) => [t, 0])),
    extraSchemaTypes: new Map(),
  };

  // Pass 1: Per-page metadata, headings, word counts, schema, OG, and anchors
  for (const page of pages.values()) {
    const { relPath, route, html } = page;
    const stripped = stripNonVisibleBlocks(html);
    const mainHtml = extractMainHtml(stripped);

    // Robots meta -> indexability
    const metaTags = stripped.match(/<meta\b[^>]*>/gi) ?? [];
    const parsedMetas = metaTags.map(parseAttributes);
    const robotsMeta = parsedMetas.find((m) => m.name?.toLowerCase() === 'robots');
    const robotsValue = (robotsMeta?.content ?? '').toLowerCase();
    page.isNoindex = relPath === '404.html' || /\bnoindex\b/.test(robotsValue);
    page.isIndexable = !page.isNoindex;

    if (page.isIndexable) {
      stats.indexablePages += 1;
    } else {
      stats.noindexPages += 1;
    }

    // --- 4. Title, Meta Description & H1 Hygiene ---
    const titleMatch = stripped.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    const rawTitle = titleMatch ? titleMatch[1].trim() : '';
    const decodedTitle = decodeHtmlEntities(rawTitle).replace(/\s+/g, ' ').trim();
    page.title = decodedTitle;

    if (!decodedTitle) {
      addError('metadata', `${relPath}: missing or empty <title>`);
    } else {
      if (rawTitle.includes('`') || /&#0*96;|&#x0*60;/i.test(rawTitle)) {
        addError('metadata', `${relPath}: <title> contains literal backtick: "${decodedTitle}"`);
      }
      if (/&#x0*26;|&amp;(?:amp|lt|gt|quot|apos|#x?[0-9a-f]+);/i.test(rawTitle)) {
        addError('metadata', `${relPath}: <title> contains double/hex-escaped entity: "${rawTitle}"`);
      }
      if (page.isIndexable) {
        if (decodedTitle.length < TITLE_MIN || decodedTitle.length > TITLE_MAX) {
          stats.titleLengthWarnings += 1;
          addWarning(
            'metadata',
            `${relPath}: <title> length is ${decodedTitle.length} chars (target ${TITLE_MIN}–${TITLE_MAX}): "${decodedTitle}"`
          );
        }
        const key = decodedTitle.toLowerCase();
        if (!titlesMap.has(key)) titlesMap.set(key, []);
        titlesMap.get(key).push(relPath);
      }
    }

    // Meta description (raw attribute check for double-encoding + decoded check)
    const rawDescTag = metaTags.find((tag) =>
      /\bname\s*=\s*(?:"description"|'description'|description\b)/i.test(tag)
    );
    const rawDescContentMatch = rawDescTag?.match(
      /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i
    );
    const rawDesc = rawDescContentMatch
      ? (rawDescContentMatch[1] ?? rawDescContentMatch[2] ?? '').trim()
      : '';
    const descMeta = parsedMetas.find((m) => m.name?.toLowerCase() === 'description');
    const decodedDesc = (descMeta?.content ?? '').replace(/\s+/g, ' ').trim();
    page.description = decodedDesc;

    if (!decodedDesc) {
      addError('metadata', `${relPath}: missing or empty <meta name="description">`);
    } else {
      if (rawDesc.includes('`') || /&#0*96;|&#x0*60;/i.test(rawDesc)) {
        addError('metadata', `${relPath}: <meta name="description"> contains literal backtick`);
      }
      if (/&#x0*26;|&amp;(?:amp|lt|gt|quot|apos|#x?[0-9a-f]+);/i.test(rawDesc)) {
        addError(
          'metadata',
          `${relPath}: <meta name="description"> contains double/hex-escaped entity: "${rawDesc}"`
        );
      }
      if (page.isIndexable) {
        if (decodedDesc.length < DESC_MIN || decodedDesc.length > DESC_MAX) {
          stats.descriptionLengthWarnings += 1;
          addWarning(
            'metadata',
            `${relPath}: meta description length is ${decodedDesc.length} chars (target ${DESC_MIN}–${DESC_MAX})`
          );
        }
        const key = decodedDesc.toLowerCase();
        if (!descsMap.has(key)) descsMap.set(key, []);
        descsMap.get(key).push(relPath);
      }
    }

    // Check visible body outside code/pre for double-escaped entities like `&amp;amp;` or `&amp;#x26;`
    const nonCodeMain = stripCodeBlocks(mainHtml);
    const doubleEntityMatch = nonCodeMain.match(
      /&amp;(?:amp|lt|gt|quot|apos|#x?[0-9a-f]+);/i
    );
    if (doubleEntityMatch) {
      addError(
        'entities',
        `${relPath}: visible body contains double-escaped entity "${doubleEntityMatch[0]}"`
      );
    }

    // --- 5. Heading Hierarchy & H1 uniqueness ---
    const allH1Matches = [...stripped.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)];
    if (allH1Matches.length !== 1) {
      addError(
        'headings',
        `${relPath}: expected exactly 1 <h1> (found ${allH1Matches.length})`
      );
    }
    if (allH1Matches.length >= 1) {
      const rawH1Inner = allH1Matches[0][1];
      const h1Text = decodeHtmlEntities(rawH1Inner.replace(/<[^>]+>/g, ''))
        .replace(/\s+/g, ' ')
        .trim();
      page.h1 = h1Text;
      if (!h1Text) {
        addError('headings', `${relPath}: <h1> is empty`);
      } else {
        if (rawH1Inner.includes('`') || /&#0*96;|&#x0*60;/i.test(rawH1Inner)) {
          addError('headings', `${relPath}: <h1> contains literal backtick: "${h1Text}"`);
        }
        if (/&#x0*26;|&amp;(?:amp|lt|gt|quot|apos|#x?[0-9a-f]+);/i.test(rawH1Inner)) {
          addError('headings', `${relPath}: <h1> contains double/hex-escaped entity: "${rawH1Inner}"`);
        }
        if (page.isIndexable) {
          const key = h1Text.toLowerCase();
          if (!h1Map.has(key)) h1Map.set(key, []);
          h1Map.get(key).push(relPath);
        }
      }
    }

    // Check skipped heading levels inside <main>
    const mainWithoutSvg = mainHtml.replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, '');
    const headingRe = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi;
    let prevLevel = 0;
    let hMatch;
    while ((hMatch = headingRe.exec(mainWithoutSvg)) !== null) {
      const level = parseInt(hMatch[1], 10);
      const headingText = decodeHtmlEntities(hMatch[2].replace(/<[^>]+>/g, ''))
        .replace(/\s+/g, ' ')
        .trim();
      if (prevLevel > 0 && level > prevLevel + 1) {
        stats.headingSkipWarnings += 1;
        addWarning(
          'headings',
          `${relPath}: skipped heading level h${prevLevel} -> h${level} ("${headingText.slice(0, 60)}")`
        );
      }
      prevLevel = level;
    }

    // --- 7. Thin Content Audit ---
    const visibleMainText = decodeHtmlEntities(
      mainWithoutSvg.replace(/<[^>]+>/g, ' ')
    )
      .replace(/\s+/g, ' ')
      .trim();
    const words = visibleMainText ? visibleMainText.split(/\s+/).filter(Boolean) : [];
    page.wordCount = words.length;
    if (page.isIndexable && page.wordCount < THIN_WORD_FLOOR) {
      stats.thinPages += 1;
      addWarning(
        'thin-content',
        `${relPath}: thin content (${page.wordCount} words < ${THIN_WORD_FLOOR} threshold)`
      );
    }

    // --- 8. Schema & OG Coverage ---
    const ogImageMeta = parsedMetas.find(
      (m) => m.property?.toLowerCase() === 'og:image'
    );
    const ogImg = (ogImageMeta?.content ?? '').trim();
    page.ogImage = ogImg;
    if (!ogImg) {
      page.ogImageKind = 'missing';
      stats.ogMissingCount += 1;
      addError('og', `${relPath}: missing <meta property="og:image">`);
    } else if (/\/images\/og\/[^/]+\.png$/i.test(ogImg)) {
      page.ogImageKind = 'custom';
      stats.ogCustomCount += 1;
    } else if (/\/images\/og-default\.png$/i.test(ogImg)) {
      page.ogImageKind = 'default';
      stats.ogDefaultCount += 1;
    } else {
      page.ogImageKind = 'other';
      stats.ogOtherCount += 1;
    }

    const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
    let sMatch;
    while ((sMatch = scriptRe.exec(html)) !== null) {
      const attrs = parseAttributes(sMatch[1]);
      if (attrs.type?.toLowerCase() !== 'application/ld+json') continue;
      const body = sMatch[2].trim();
      if (!body) {
        addError('schema', `${relPath}: empty <script type="application/ld+json">`);
        continue;
      }
      try {
        const parsed = JSON.parse(body);
        collectJsonLdTypes(parsed, page.schemaTypes);
      } catch (err) {
        addError('schema', `${relPath}: invalid JSON-LD (${err.message})`);
      }
    }

    for (const schemaType of page.schemaTypes) {
      if (stats.schemaTypeCounts.has(schemaType)) {
        stats.schemaTypeCounts.set(
          schemaType,
          stats.schemaTypeCounts.get(schemaType) + 1
        );
      } else {
        stats.extraSchemaTypes.set(
          schemaType,
          (stats.extraSchemaTypes.get(schemaType) ?? 0) + 1
        );
      }
    }

    // --- 1, 2, 6. Internal Link Integrity, Crawl Budget & Anchor Quality ---
    const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
    let aMatch;
    while ((aMatch = anchorRe.exec(stripped)) !== null) {
      const attrs = parseAttributes(aMatch[1]);
      const innerHtml = aMatch[2];
      const rawHref = attrs.href;

      if (rawHref === undefined) continue;

      // Anchor text quality
      const textOnly = decodeHtmlEntities(
        innerHtml
          .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
      )
        .replace(/\s+/g, ' ')
        .trim();

      const ariaLabel = (attrs['aria-label'] ?? '').trim();
      const titleAttr = (attrs.title ?? '').trim();
      const hasInnerAlt =
        /<img\b[^>]*\balt\s*=\s*(?:"[^"]+"|'[^']+')/i.test(innerHtml) ||
        /<svg\b[^>]*\baria-label\s*=\s*(?:"[^"]+"|'[^']+')/i.test(innerHtml);

      if (!textOnly && !ariaLabel && !titleAttr && !hasInnerAlt) {
        stats.emptyAnchorWarnings += 1;
        addWarning(
          'anchors',
          `${relPath}: empty anchor without aria-label/title (href="${rawHref}")`
        );
      } else if (textOnly) {
        const normalizedAnchor = textOnly
          .toLowerCase()
          .replace(/[→↗←.:!?\u2192\u2197]+/g, '')
          .replace(/\s+/g, ' ')
          .trim();
        if (WEAK_ANCHOR_PHRASES.has(normalizedAnchor)) {
          stats.weakAnchorWarnings += 1;
          addWarning(
            'anchors',
            `${relPath}: weak generic anchor text "${textOnly}" (href="${rawHref}")`
          );
        }
      }

      const resolved = resolveInternalLink(rawHref, route);
      if (resolved.kind !== 'internal') continue;

      stats.totalInternalLinksChecked += 1;

      const relTokens = new Set(
        (attrs.rel ?? '')
          .toLowerCase()
          .split(/\s+/)
          .filter(Boolean)
      );
      const isNofollow = relTokens.has('nofollow');

      if (resolved.isHttpInsecure) {
        addError(
          'links',
          `${relPath}: insecure http:// internal link "${rawHref}"`
        );
      }

      // Check trailing slash (except root `/`)
      if (resolved.rawPathname !== '/' && resolved.rawPathname.endsWith('/')) {
        stats.trailingSlashLinks += 1;
        addError(
          'links',
          `${relPath}: internal link has trailing slash "${rawHref}"`
        );
      }

      // Check `.html` internal links
      if (/\.html$/i.test(resolved.rawPathname)) {
        stats.htmlExtLinks += 1;
        addError(
          'links',
          `${relPath}: internal link ends with .html "${rawHref}"`
        );
      }

      // Crawl budget / query parameter hygiene (?url= or ?json= MUST have rel="nofollow")
      const hasCrawlParam =
        resolved.searchParams.has('url') ||
        resolved.searchParams.has('json') ||
        /[?&](?:url|json)=/i.test(resolved.search);
      if (hasCrawlParam && !isNofollow) {
        stats.nofollowParamIssues += 1;
        addError(
          'crawl-budget',
          `${relPath}: parameterized internal link "${rawHref}" is missing rel="nofollow"`
        );
      }

      // Check redirect-chain waste
      const normalizedTarget = normalizePathname(resolved.rawPathname);
      const hitRedirect =
        matchRedirectRule(resolved.rawPathname, redirectRules) ||
        matchRedirectRule(normalizedTarget, redirectRules);
      if (hitRedirect) {
        stats.redirectLinks += 1;
        addError(
          'redirects',
          `${relPath}: internal link "${rawHref}" hits _redirects rule "${hitRedirect.source} -> ${hitRedirect.target}" (link directly to target)`
        );
        continue;
      }

      // Check target existence in dist/
      const targetPage = pages.get(normalizedTarget);
      if (!targetPage && !resolveStaticAssetExists(resolved.rawPathname)) {
        stats.brokenLinks += 1;
        addError(
          'links',
          `${relPath}: broken internal link "${rawHref}" (404 — not found in dist/)`
        );
        continue;
      }

      // Add edge to internal HTML link graph (followable HTML-to-HTML, non-self)
      if (targetPage && !isNofollow && normalizedTarget !== route) {
        if (!page.outboundFollowable.has(normalizedTarget)) {
          page.outboundFollowable.add(normalizedTarget);
          targetPage.inboundReferrers.add(route);
          stats.uniqueFollowableEdges += 1;
        }
      }
    }

    // Editorial vs boilerplate link-graph layers (informational only)
    const headerHtml = (stripped.match(/<header\b[\s\S]*?<\/header>/gi) ?? []).join('\n');
    const footerHtml = (stripped.match(/<footer\b[\s\S]*?<\/footer>/gi) ?? []).join('\n');
    const mainNoNav = stripNonEditorialFromMain(mainHtml);
    const proseCustomHtml = extractProseCustomHtml(mainNoNav);

    for (const targetRoute of collectFollowableInternalTargets(`${headerHtml}\n${footerHtml}`, route, pages)) {
      pages.get(targetRoute).inboundChromeReferrers.add(route);
    }
    for (const targetRoute of collectFollowableInternalTargets(mainNoNav, route, pages)) {
      pages.get(targetRoute).inboundMainContentReferrers.add(route);
    }
    for (const targetRoute of collectFollowableInternalTargets(proseCustomHtml, route, pages)) {
      pages.get(targetRoute).inboundProseReferrers.add(route);
    }
  }

  // Report duplicate titles, descriptions, H1s
  for (const [key, files] of titlesMap.entries()) {
    if (files.length > 1) {
      stats.duplicateTitles += 1;
      addError(
        'duplicates',
        `Duplicate <title> ("${key}") on ${files.length} pages: ${files.join(', ')}`
      );
    }
  }
  for (const [key, files] of descsMap.entries()) {
    if (files.length > 1) {
      stats.duplicateDescriptions += 1;
      addError(
        'duplicates',
        `Duplicate <meta name="description"> on ${files.length} pages: ${files.join(', ')}`
      );
    }
  }
  for (const [key, files] of h1Map.entries()) {
    if (files.length > 1) {
      stats.duplicateH1s += 1;
      addError(
        'duplicates',
        `Duplicate <h1> ("${key}") on ${files.length} pages: ${files.join(', ')}`
      );
    }
  }

  // --- 3. BFS from `/` across followable internal HTML links ---
  const rootPage = pages.get('/');
  if (rootPage) {
    rootPage.depth = 0;
    const queue = ['/'];
    let head = 0;
    while (head < queue.length) {
      const currentRoute = queue[head];
      head += 1;
      const currentNode = pages.get(currentRoute);
      for (const nextRoute of currentNode.outboundFollowable) {
        const nextNode = pages.get(nextRoute);
        if (nextNode && nextNode.depth === Infinity) {
          nextNode.depth = currentNode.depth + 1;
          queue.push(nextRoute);
        }
      }
    }
  } else {
    addError('link-graph', 'Missing root index.html (/) — cannot run BFS click-depth audit');
  }

  const indexableList = [...pages.values()].filter((p) => p.isIndexable);
  const depthHistogram = new Map();
  let maxDepth = 0;
  const orphanPages = [];
  const deepPages = [];
  const underLinkedPages = [];

  for (const page of indexableList) {
    if (page.depth === Infinity) {
      orphanPages.push(page);
      depthHistogram.set('unreachable', (depthHistogram.get('unreachable') ?? 0) + 1);
      addError(
        'link-graph',
        `${page.relPath} (${page.route}): ORPHAN indexable page — unreachable via followable links from /`
      );
    } else {
      if (page.depth > maxDepth) maxDepth = page.depth;
      depthHistogram.set(page.depth, (depthHistogram.get(page.depth) ?? 0) + 1);
      if (page.depth > MAX_RECOMMENDED_DEPTH) {
        deepPages.push(page);
        addWarning(
          'link-graph',
          `${page.relPath} (${page.route}): click depth ${page.depth} (> ${MAX_RECOMMENDED_DEPTH})`
        );
      }
    }

    if (page.route !== '/' && page.inboundReferrers.size < MIN_RECOMMENDED_REFERRERS) {
      underLinkedPages.push(page);
      addWarning(
        'link-graph',
        `${page.relPath} (${page.route}): under-linked (${page.inboundReferrers.size} unique referring page(s) < ${MIN_RECOMMENDED_REFERRERS})`
      );
    }
  }

  // Sitemap parity checks
  for (const sRoute of sitemapRoutes) {
    const p = pages.get(sRoute);
    if (!p) {
      addError('sitemap', `Sitemap URL "${sRoute}" has no built HTML page in dist/`);
    } else if (p.isNoindex) {
      addError('sitemap', `Sitemap URL "${sRoute}" is marked noindex`);
    }
  }
  for (const page of indexableList) {
    if (!sitemapRoutes.has(page.route) && !SITEMAP_EXEMPT_ROUTES.has(page.route)) {
      addWarning(
        'sitemap',
        `${page.relPath} (${page.route}): indexable page is missing from dist/sitemap.xml`
      );
    }
  }

  // Rankings for reporting
  const sortedByInboundDesc = [...indexableList].sort(
    (a, b) => b.inboundReferrers.size - a.inboundReferrers.size || a.route.localeCompare(b.route)
  );
  const top15MostLinked = sortedByInboundDesc.slice(0, 15).map((p) => ({
    route: p.route,
    referrers: p.inboundReferrers.size,
    depth: Number.isFinite(p.depth) ? p.depth : null,
  }));

  const sortedByInboundAsc = [...indexableList]
    .filter((p) => p.route !== '/')
    .sort(
      (a, b) => a.inboundReferrers.size - b.inboundReferrers.size || a.route.localeCompare(b.route)
    );
  const bottom15LeastLinked = sortedByInboundAsc.slice(0, 15).map((p) => ({
    route: p.route,
    referrers: p.inboundReferrers.size,
    depth: Number.isFinite(p.depth) ? p.depth : null,
  }));

  // Editorial vs boilerplate link-graph summary (informational only)
  const chromeThreshold = Math.ceil(pages.size * 0.8);
  const sitewideChromePagesCount = indexableList.filter(
    (p) => p.inboundChromeReferrers.size >= chromeThreshold
  ).length;
  const zeroProsePagesCount = indexableList.filter(
    (p) => p.inboundProseReferrers.size === 0
  ).length;
  const bottom15ByMainContent = [...indexableList]
    .filter((p) => p.route !== '/' && p.route !== '/privacy')
    .sort(
      (a, b) =>
        a.inboundMainContentReferrers.size - b.inboundMainContentReferrers.size ||
        a.inboundProseReferrers.size - b.inboundProseReferrers.size ||
        a.route.localeCompare(b.route)
    )
    .slice(0, 15)
    .map((p) => ({
      route: p.route,
      mainRefs: p.inboundMainContentReferrers.size,
      proseRefs: p.inboundProseReferrers.size,
      totalRefs: p.inboundReferrers.size,
      depth: Number.isFinite(p.depth) ? p.depth : null,
    }));
  const editorialLinkGraph = {
    sitewideChromePagesCount,
    zeroProsePagesCount,
    bottom15ByMainContent,
  };

  const wordCountsSorted = indexableList.map((p) => p.wordCount).sort((a, b) => a - b);
  const medianWords =
    wordCountsSorted.length > 0
      ? wordCountsSorted[Math.floor(wordCountsSorted.length / 2)]
      : 0;
  const shortest10Pages = [...indexableList]
    .sort((a, b) => a.wordCount - b.wordCount || a.route.localeCompare(b.route))
    .slice(0, 10)
    .map((p) => ({ route: p.route, words: p.wordCount }));

  const customOgPct =
    stats.totalHtmlPages > 0
      ? Number(((stats.ogCustomCount / stats.totalHtmlPages) * 100).toFixed(1))
      : 0;
  const defaultOgPct =
    stats.totalHtmlPages > 0
      ? Number(((stats.ogDefaultCount / stats.totalHtmlPages) * 100).toFixed(1))
      : 0;

  if (JSON_OUTPUT) {
    const payload = {
      summary: {
        ...stats,
        maxClickDepth: maxDepth,
        orphanCount: orphanPages.length,
        deepPagesCount: deepPages.length,
        underLinkedCount: underLinkedPages.length,
        medianWordCount: medianWords,
        customOgPct,
        defaultOgPct,
        schemaTypeCounts: Object.fromEntries(stats.schemaTypeCounts),
        extraSchemaTypes: Object.fromEntries(stats.extraSchemaTypes),
        clickDepthHistogram: Object.fromEntries(depthHistogram),
        errorCount: errors.length,
        warningCount: warnings.length,
      },
      top15MostLinked,
      bottom15LeastLinked,
      editorialLinkGraph,
      shortest10Pages,
      errors,
      warnings,
    };
    console.log(JSON.stringify(payload, null, 2));
    if (STRICT_MODE && errors.length > 0) process.exit(1);
    return;
  }

  // --- Human-Readable Executive Report ---
  const hr = '─'.repeat(72);
  console.log(`\nJSONLint Technical SEO & Internal Link-Graph Audit`);
  console.log(hr);
  console.log(
    `Pages: ${stats.totalHtmlPages} total (${stats.indexablePages} indexable, ${stats.noindexPages} noindex) | Sitemap: ${stats.sitemapUrls} URLs`
  );
  console.log(
    `Internal links checked: ${stats.totalInternalLinksChecked.toLocaleString()} | Followable graph edges: ${stats.uniqueFollowableEdges.toLocaleString()}`
  );

  // Link Integrity & Crawl Budget
  console.log(`\n1. Internal Link Integrity & Crawl Budget`);
  console.log(
    `   Broken (404): ${stats.brokenLinks} | Redirect-chain hits: ${stats.redirectLinks} | Trailing-slash: ${stats.trailingSlashLinks} | .html links: ${stats.htmlExtLinks}`
  );
  console.log(
    `   ?url=/?json= missing rel="nofollow": ${stats.nofollowParamIssues}`
  );

  // Link Graph & Click Depth
  console.log(`\n2. Link Graph, Click Depth & Orphan Audit (BFS from /)`);
  console.log(
    `   Max click depth: ${maxDepth} | Orphans (unreachable): ${orphanPages.length} | Depth > ${MAX_RECOMMENDED_DEPTH}: ${deepPages.length} | Under-linked (< ${MIN_RECOMMENDED_REFERRERS} refs): ${underLinkedPages.length}`
  );
  const depthParts = [];
  for (let d = 0; d <= maxDepth; d += 1) {
    depthParts.push(`d=${d}: ${depthHistogram.get(d) ?? 0}`);
  }
  if (depthHistogram.get('unreachable')) {
    depthParts.push(`unreachable: ${depthHistogram.get('unreachable')}`);
  }
  console.log(`   Depth histogram: ${depthParts.join(' | ')}`);

  console.log(`\n   Top 15 Most-Linked Indexable Pages:`);
  for (const row of top15MostLinked) {
    console.log(
      `     ${String(row.referrers).padStart(4)} refs | d=${row.depth ?? '∞'} | ${row.route}`
    );
  }

  console.log(`\n   Bottom 15 Least-Linked Indexable Pages:`);
  for (const row of bottom15LeastLinked) {
    console.log(
      `     ${String(row.referrers).padStart(4)} refs | d=${row.depth ?? '∞'} | ${row.route}`
    );
  }

  console.log(`\n   Editorial Link Graph (excl. Header/Footer/ToolNav/Aside):`);
  console.log(
    `     Sitewide chrome pages (>=80% via Header/Footer): ${sitewideChromePagesCount} | Zero inline-prose pages: ${zeroProsePagesCount}`
  );
  console.log(`     Bottom 15 by Non-Nav <main> Refs:`);
  for (const row of bottom15ByMainContent) {
    console.log(
      `     main:${String(row.mainRefs).padStart(3)} | prose:${String(row.proseRefs).padStart(3)} | total:${String(row.totalRefs).padStart(3)} | d=${row.depth ?? '∞'} | ${row.route}`
    );
  }

  // Metadata, Headings, Anchors, Thin Content
  console.log(`\n3. On-Page Hygiene (Metadata, Headings, Anchors, Content Depth)`);
  console.log(
    `   Duplicate titles: ${stats.duplicateTitles} | Duplicate descriptions: ${stats.duplicateDescriptions} | Duplicate H1s: ${stats.duplicateH1s}`
  );
  console.log(
    `   Title length warns: ${stats.titleLengthWarnings} | Description length warns: ${stats.descriptionLengthWarnings} | Heading-skip warns: ${stats.headingSkipWarnings}`
  );
  console.log(
    `   Empty anchor warns: ${stats.emptyAnchorWarnings} | Weak anchor warns: ${stats.weakAnchorWarnings}`
  );
  console.log(
    `   Word counts (indexable): min ${wordCountsSorted[0] ?? 0} | median ${medianWords} | max ${
      wordCountsSorted[wordCountsSorted.length - 1] ?? 0
    } | thin (< ${THIN_WORD_FLOOR}w): ${stats.thinPages}`
  );

  // Schema & OG Coverage
  console.log(`\n4. Structured Data (JSON-LD) & OpenGraph Coverage`);
  const schemaSummary = [...stats.schemaTypeCounts.entries()]
    .filter(([, count]) => count > 0)
    .map(([type, count]) => `${type}: ${count}`)
    .join(' | ');
  console.log(`   JSON-LD types: ${schemaSummary || 'none'}`);
  if (stats.extraSchemaTypes.size > 0) {
    const extra = [...stats.extraSchemaTypes.entries()]
      .map(([type, count]) => `${type}: ${count}`)
      .join(' | ');
    console.log(`   Other JSON-LD types: ${extra}`);
  }
  console.log(
    `   OG images: custom /images/og/*.png = ${stats.ogCustomCount}/${stats.totalHtmlPages} (${customOgPct}%) | default fallback = ${stats.ogDefaultCount}/${stats.totalHtmlPages} (${defaultOgPct}%)${
      stats.ogOtherCount ? ` | other = ${stats.ogOtherCount}` : ''
    }${stats.ogMissingCount ? ` | missing = ${stats.ogMissingCount}` : ''}`
  );

  // Warnings
  if (warnings.length > 0) {
    console.log(`\nWarnings (${warnings.length}):`);
    for (const w of warnings) {
      console.warn(`  [warn:${w.category}] ${w.message}`);
    }
  }

  // Errors
  if (errors.length > 0) {
    console.log(`\nErrors (${errors.length}):`);
    for (const e of errors) {
      console.error(`  [ERROR:${e.category}] ${e.message}`);
    }
  }

  console.log(`\n${hr}`);
  console.log(
    `SEO Audit Summary: ${errors.length} error(s), ${warnings.length} warning(s)${
      STRICT_MODE ? ' [--strict]' : ''
    }`
  );

  if (STRICT_MODE && errors.length > 0) {
    console.error('seo-audit FAILED in --strict mode.');
    process.exit(1);
  }
}

runAudit();
