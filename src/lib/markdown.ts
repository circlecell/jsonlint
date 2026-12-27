import fs from 'node:fs';
import path from 'node:path';
import { parseFrontmatter } from './frontmatter';
import { remark } from 'remark';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';
import rehypeShiki from '@shikijs/rehype';
import rehypeStringify from 'rehype-stringify';
import jsonlintDark from './themes/jsonlint-dark.json';
import jsonlintLight from './themes/jsonlint-light.json';
import { SITE_URL } from './seo';

export const CONTENT_DIR = path.join(process.cwd(), 'docs/content/completed');
export const DATASETS_DIR = path.join(process.cwd(), 'docs/datasets');

export interface HeadingItem {
  id: string;
  text: string;
  level: number;
}

export interface ArticleSummary {
  slug: string;
  title: string;
  description: string;
  category?: string;
  priority: number;
  updated?: string;
}

export interface MarkdownPageData {
  slug: string;
  content: string;
  headings: HeadingItem[];
  title: string;
  description: string;
  readingTime: number;
  category?: string;
  updated?: string;
}

export function getAllMarkdownFiles(dir: string, fileList: string[] = []): string[] {
  if (!fs.existsSync(dir)) return fileList;

  const files = fs.readdirSync(dir);
  for (const file of files) {
    const filePath = path.join(dir, file);
    if (fs.statSync(filePath).isDirectory()) {
      getAllMarkdownFiles(filePath, fileList);
    } else if (file.endsWith('.md')) {
      fileList.push(filePath);
    }
  }
  return fileList;
}

export function getAllArticleSummaries(includePrivacy = false): ArticleSummary[] {
  const contentFiles = getAllMarkdownFiles(CONTENT_DIR);
  const articles: ArticleSummary[] = [];

  for (const filePath of contentFiles) {
    const relativePath = path.relative(CONTENT_DIR, filePath);
    const slug = relativePath.replace(/\.md$/, '').replace(/\\/g, '/');

    if (!includePrivacy && slug === 'privacy') continue;

    const fileContents = fs.readFileSync(filePath, 'utf8');
    const { data } = parseFrontmatter(fileContents);

    articles.push({
      slug,
      title: data.title || slug,
      description: data.description || '',
      category: typeof data.category === 'string' ? data.category : undefined,
      priority: typeof data.priority === 'number' ? data.priority : 100,
      updated: typeof data.updated === 'string' ? data.updated : undefined,
    });
  }

  return articles.sort((a, b) => a.priority - b.priority || a.title.localeCompare(b.title));
}

export function getAllDatasetLinks(): { slug: string; name: string }[] {
  if (!fs.existsSync(DATASETS_DIR)) return [];
  const datasetFiles = getAllMarkdownFiles(DATASETS_DIR);

  return datasetFiles
    .map((filePath) => {
      const relativePath = path.relative(DATASETS_DIR, filePath);
      const slug = relativePath.replace(/\.md$/, '').replace(/\\/g, '/');
      const name = slug
        .split('/')
        .pop()!
        .split('-')
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ');
      return { slug, name };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function getAllStaticMarkdownSlugs(): string[] {
  const slugs: string[] = [];

  for (const file of getAllMarkdownFiles(CONTENT_DIR)) {
    const rel = path.relative(CONTENT_DIR, file).replace(/\.md$/, '').replace(/\\/g, '/');
    slugs.push(rel);
  }

  for (const file of getAllMarkdownFiles(DATASETS_DIR)) {
    const rel = path.relative(DATASETS_DIR, file).replace(/\.md$/, '').replace(/\\/g, '/');
    slugs.push(`datasets/${rel}`);
  }

  return slugs;
}

function normalizeFrontmatterDate(value: unknown): string | undefined {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().split('T')[0];
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }
  return undefined;
}

export function getAllSitemapMarkdownPages(dir: string, basePath = ''): { slug: string; updated?: string }[] {
  if (!fs.existsSync(dir)) return [];

  const pages: { slug: string; updated?: string }[] = [];
  const items = fs.readdirSync(dir);

  for (const item of items) {
    const filePath = path.join(dir, item);
    if (fs.statSync(filePath).isDirectory()) {
      pages.push(...getAllSitemapMarkdownPages(filePath, `${basePath}${item}/`));
    } else if (item.endsWith('.md')) {
      const slug = `${basePath}${item.replace(/\.md$/, '')}`;
      const { data } = parseFrontmatter(fs.readFileSync(filePath, 'utf8'));
      const updated = normalizeFrontmatterDate(data.updated ?? data.lastUpdated);
      pages.push({
        slug,
        updated,
      });
    }
  }

  return pages;
}

export async function getMarkdownContent(slugPath: string): Promise<MarkdownPageData | null> {
  const normalized = slugPath.replace(/^\/+|\/+$/g, '');
  const isDatasetPage = normalized.startsWith('datasets/');

  const fullPath = isDatasetPage
    ? path.join(DATASETS_DIR, `${normalized.slice('datasets/'.length)}.md`)
    : path.join(CONTENT_DIR, `${normalized}.md`);

  if (!fs.existsSync(fullPath)) {
    return null;
  }

  const fileContents = fs.readFileSync(fullPath, 'utf8');
  const { data, content } = parseFrontmatter(fileContents);

  // Strip a leading Markdown H1 — the layout already renders the title as the single <h1>
  const bodyWithoutTitle = content.replace(/^\s*#\s+.*(?:\r?\n)+/, '');
  const contentWithEnv = bodyWithoutTitle.replace(/%%NEXT_PUBLIC_BASE_URL%%/g, SITE_URL);

  const processedContent = await remark()
    .use(remarkGfm)
    .use(remarkRehype)
    .use(rehypeShiki, {
      themes: {
        light: jsonlintLight,
        dark: jsonlintDark,
      },
      defaultColor: false,
    } as never)
    .use(rehypeStringify)
    .process(contentWithEnv);

  let contentHtml = processedContent.toString();

  // Prevent crawl-budget leakage on internal parameterized tool launcher links (?url= / ?json=)
  contentHtml = contentHtml.replace(
    /<a\b([^>]*\bhref=["'](?:\/|https:\/\/jsonlint\.com\/)?\?(?:url|json)=[^"']*["'][^>]*)>/gi,
    (match, attrs: string) => {
      if (/\brel=/i.test(attrs)) {
        if (/\bnofollow\b/i.test(attrs)) return match;
        return `<a${attrs.replace(/\brel=(["'])([^"']*)\1/i, 'rel=$1$2 nofollow$1')}>`;
      }
      return `<a${attrs} rel="nofollow">`;
    }
  );

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

  // Add IDs to h2/h3 headings for anchor links & build-time Table of Contents
  const headings: HeadingItem[] = [];
  let headingCounter = 0;
  contentHtml = contentHtml.replace(/<(h[23])>([\s\S]*?)<\/\1>/gi, (_match, tag: string, innerContent: string) => {
    const plainText = decodeHtmlEntities(innerContent.replace(/<[^>]+>/g, '')).trim();
    const id =
      plainText
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || `heading-${headingCounter + 1}`;
    headingCounter += 1;
    headings.push({
      id,
      text: plainText,
      level: parseInt(tag.charAt(1), 10),
    });
    return `<${tag} id="${id}">${innerContent}</${tag}>`;
  });

  const text = contentHtml.replace(/<[^>]+>/g, '');
  const words = text.split(/\s+/).filter(Boolean).length;
  const readingTime = Math.max(1, Math.ceil(words / 200));

  return {
    slug: normalized,
    content: contentHtml,
    headings,
    title: data.title || 'JSONLint',
    description: data.description || '',
    readingTime,
    category: typeof data.category === 'string' ? data.category : undefined,
    updated: typeof data.updated === 'string' ? data.updated : undefined,
  };
}
