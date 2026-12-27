import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { APIRoute } from 'astro';
import {
  CONTENT_DIR,
  DATASETS_DIR,
  getAllSitemapMarkdownPages,
} from '@/lib/markdown';
import { getAllErrorCodes } from '@/lib/error-codes';
import { SITE_URL } from '@/lib/seo';

export const prerender = true;

interface SitemapEntry {
  url: string;
  changefreq: 'daily' | 'weekly' | 'monthly';
  priority: string;
  lastmod: string;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const REPO_ROOT = process.cwd();
const GIT_LOG_PATHS = [
  'src/pages',
  'src/lib/error-codes.ts',
  'docs/content/completed',
  'docs/datasets',
] as const;

let cachedGitDates: Map<string, string> | null = null;

/**
 * Resolves each tracked source file's latest commit date (`YYYY-MM-DD`) in a
 * single batched `git log` invocation. Falls back gracefully when git history
 * is unavailable or shallow.
 */
function loadGitLastModMap(): Map<string, string> {
  if (cachedGitDates) return cachedGitDates;

  const map = new Map<string, string>();
  try {
    const stdout = execFileSync(
      'git',
      [
        '-c',
        'core.quotepath=false',
        'log',
        '--format=COMMIT:%cs',
        '--name-only',
        '--',
        ...GIT_LOG_PATHS,
      ],
      {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        maxBuffer: 10 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      }
    );

    let currentDate: string | null = null;
    for (const rawLine of stdout.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.startsWith('COMMIT:')) {
        const dateStr = line.slice('COMMIT:'.length).trim();
        currentDate = ISO_DATE_RE.test(dateStr) ? dateStr : null;
        continue;
      }
      if (currentDate) {
        const normalized = line.replace(/\\/g, '/');
        if (!map.has(normalized)) {
          map.set(normalized, currentDate);
        }
      }
    }
  } catch {
    // Git unavailable or not a git worktree — fall back to fs.statSync mtime per file
  }

  cachedGitDates = map;
  return map;
}

function getFileLastMod(relPath: string, gitDates: Map<string, string>): string | undefined {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const gitDate = gitDates.get(normalized);
  if (gitDate && ISO_DATE_RE.test(gitDate)) {
    return gitDate;
  }

  try {
    const absPath = path.join(REPO_ROOT, normalized);
    const mtime = fs.statSync(absPath).mtime;
    if (!Number.isNaN(mtime.getTime())) {
      return mtime.toISOString().slice(0, 10);
    }
  } catch {
    // Ignore missing files
  }
  return undefined;
}

function resolveLastMod(relPaths: readonly string[], preferredDate?: string): string {
  if (preferredDate && ISO_DATE_RE.test(preferredDate.trim())) {
    return preferredDate.trim();
  }

  const gitDates = loadGitLastModMap();
  let latest: string | undefined;

  for (const relPath of relPaths) {
    const candidate = getFileLastMod(relPath, gitDates);
    if (candidate && (!latest || candidate > latest)) {
      latest = candidate;
    }
  }

  return latest ?? new Date().toISOString().slice(0, 10);
}

function staticRouteToSourceFile(route: string): string {
  if (route === '' || route === '/') {
    return 'src/pages/index.astro';
  }
  return `src/pages/${route.replace(/^\/+/, '')}.astro`;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const STATIC_PAGES = [
  '',
  '/about',
  '/learn',
  '/datasets',
  '/tools',
  '/pro',
  '/json-formatter',
  '/json-formatter/chrome-extension',
  '/json-parser',
  '/json-editor',
  '/json-minify',
  '/json-diff',
  '/json-i18n-diff',
  '/json-merge',
  '/jq-playground',
  '/json-repair',
  '/json-search',
  '/json-log-extractor',
  '/json-schema',
  '/json-schema-generator',
  '/json-schema-to-typescript',
  '/json-schema-diff',
  '/json-mock-generator',
  '/json-patch-builder',
  '/json-error-analyzer',
  '/json-size-analyzer',
  '/json-token-counter',
  '/json-path',
  '/json-tree',
  '/json-sort',
  '/json-flatten',
  '/json-escape',
  '/json-unescape',
  '/json-stringify',
  '/json-pretty-print',
  '/json-to-csv',
  '/json-to-excel',
  '/json-to-yaml',
  '/json-to-toml',
  '/json-to-xml',
  '/json-to-toon',
  '/json-to-pdf',
  '/json-to-table',
  '/json-to-chart',
  '/json-to-zod',
  '/json-to-typescript',
  '/json-to-python',
  '/json-to-java',
  '/json-to-csharp',
  '/json-to-go',
  '/json-to-rust',
  '/json-to-swift',
  '/json-to-kotlin',
  '/json-to-php',
  '/json-to-sql',
  '/json-to-markdown',
  '/json-base64',
  '/jwt-decoder',
  '/csv-to-json',
  '/xml-to-json',
  '/yaml-to-json',
  '/toml-to-json',
  '/toon-to-json',
  '/yaml-to-xml',
  '/xml-to-yaml',
  '/sql-to-json',
  '/excel-to-json',
  '/jsonc-to-json',
  '/env-to-json',
  '/query-string-to-json',
  '/txt-to-json',
  '/jsonl-validator',
  '/yaml-validator',
  '/yaml-formatter',
  '/xml-validator',
  '/xml-formatter',
  '/toml-validator',
  '/sql-formatter',
];

export const GET: APIRoute = () => {
  const staticEntries: SitemapEntry[] = STATIC_PAGES.map((page) => ({
    url: page === '' ? `${SITE_URL}/` : `${SITE_URL}${page}`,
    changefreq: page === '' ? 'daily' : 'weekly',
    priority: (page === '' ? 1 : page.includes('json-to-') ? 0.8 : 0.9).toFixed(1),
    lastmod: resolveLastMod([staticRouteToSourceFile(page)]),
  }));

  const contentEntries: SitemapEntry[] = getAllSitemapMarkdownPages(CONTENT_DIR)
    .filter((page) => page.slug !== 'privacy')
    .map((page) => ({
      url: `${SITE_URL}/${page.slug}`,
      changefreq: 'monthly',
      priority: '0.7',
      lastmod: resolveLastMod(
        [`docs/content/completed/${page.slug}.md`],
        page.updated
      ),
    }));

  const datasetEntries: SitemapEntry[] = getAllSitemapMarkdownPages(DATASETS_DIR).map(
    (page) => ({
      url: `${SITE_URL}/datasets/${page.slug}`,
      changefreq: 'monthly',
      priority: '0.6',
      lastmod: resolveLastMod(
        [`docs/datasets/${page.slug}.md`],
        page.updated
      ),
    })
  );

  const errorsHubLastMod = resolveLastMod([
    'src/pages/errors.astro',
    'src/lib/error-codes.ts',
  ]);
  const errorCodeLastMod = resolveLastMod([
    'src/lib/error-codes.ts',
    'src/pages/errors/[code].astro',
  ]);

  const errorEntries: SitemapEntry[] = [
    {
      url: `${SITE_URL}/errors`,
      changefreq: 'monthly',
      priority: '0.7',
      lastmod: errorsHubLastMod,
    },
    ...getAllErrorCodes().map((e) => ({
      url: `${SITE_URL}/errors/${e.code}`,
      changefreq: 'monthly' as const,
      priority: '0.6',
      lastmod: errorCodeLastMod,
    })),
  ];

  const entries = [
    ...staticEntries,
    ...contentEntries,
    ...datasetEntries,
    ...errorEntries,
  ];

  const urlsXml = entries
    .map((entry) => {
      const parts = [
        `    <loc>${escapeXml(entry.url)}</loc>`,
        `    <lastmod>${escapeXml(entry.lastmod)}</lastmod>`,
        `    <changefreq>${entry.changefreq}</changefreq>`,
        `    <priority>${entry.priority}</priority>`,
      ];
      return `  <url>\n${parts.join('\n')}\n  </url>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urlsXml}\n</urlset>\n`;

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
    },
  });
};
