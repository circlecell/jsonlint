import { load } from 'js-yaml';

export interface ParsedFrontmatter {
  data: Record<string, any>;
  content: string;
}

const FRONTMATTER_RE = /^(?:\uFEFF)?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const EMPTY_FRONTMATTER_RE = /^(?:\uFEFF)?---[ \t]*\r?\n---[ \t]*(?:\r?\n|$)/;

/**
 * Lightweight YAML frontmatter parser backed by js-yaml v5.
 * Replaces gray-matter (which pulled in legacy js-yaml v3 and extra parsers).
 */
export function parseFrontmatter(rawInput: string): ParsedFrontmatter {
  const input = rawInput ?? '';

  const emptyMatch = input.match(EMPTY_FRONTMATTER_RE);
  if (emptyMatch) {
    return {
      data: {},
      content: input.slice(emptyMatch[0].length),
    };
  }

  const match = input.match(FRONTMATTER_RE);
  if (!match) {
    return {
      data: {},
      content: input.replace(/^\uFEFF/, ''),
    };
  }

  const parsed = load(match[1]);
  const data =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, any>)
      : {};

  return {
    data,
    content: input.slice(match[0].length),
  };
}
