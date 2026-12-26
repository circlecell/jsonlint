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
  lastmod?: string;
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
  }));

  const contentEntries: SitemapEntry[] = getAllSitemapMarkdownPages(CONTENT_DIR)
    .filter((page) => page.slug !== 'privacy')
    .map((page) => ({
      url: `${SITE_URL}/${page.slug}`,
      changefreq: 'monthly',
      priority: '0.7',
      ...(page.updated ? { lastmod: page.updated } : {}),
    }));

  const datasetEntries: SitemapEntry[] = getAllSitemapMarkdownPages(DATASETS_DIR).map(
    (page) => ({
      url: `${SITE_URL}/datasets/${page.slug}`,
      changefreq: 'monthly',
      priority: '0.6',
      ...(page.updated ? { lastmod: page.updated } : {}),
    })
  );

  const errorEntries: SitemapEntry[] = [
    {
      url: `${SITE_URL}/errors`,
      changefreq: 'monthly',
      priority: '0.7',
    },
    ...getAllErrorCodes().map((e) => ({
      url: `${SITE_URL}/errors/${e.code}`,
      changefreq: 'monthly' as const,
      priority: '0.6',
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
        entry.lastmod ? `    <lastmod>${escapeXml(entry.lastmod)}</lastmod>` : null,
        `    <changefreq>${entry.changefreq}</changefreq>`,
        `    <priority>${entry.priority}</priority>`,
      ].filter(Boolean);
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
