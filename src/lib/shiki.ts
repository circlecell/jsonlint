import {
  createHighlighterCore,
  type HighlighterCore,
  type LanguageRegistration,
  type ThemeRegistrationRaw,
} from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import jsonLang from '@shikijs/langs/json';
import jsonlintDark from './themes/jsonlint-dark.json';
import jsonlintLight from './themes/jsonlint-light.json';

export type SupportedShikiLanguage =
  | 'json'
  | 'javascript'
  | 'typescript'
  | 'python'
  | 'java'
  | 'go'
  | 'csharp'
  | 'bash'
  | 'xml'
  | 'yaml'
  | 'sql'
  | 'html'
  | 'css'
  | 'swift'
  | 'kotlin'
  | 'php'
  | 'rust';

export const EXTRA_LANGUAGES: Exclude<SupportedShikiLanguage, 'json'>[] = [
  'javascript',
  'typescript',
  'python',
  'java',
  'go',
  'csharp',
  'bash',
  'xml',
  'yaml',
  'sql',
  'html',
  'css',
  'swift',
  'kotlin',
  'php',
  'rust',
];

export const SUPPORTED_LANGUAGES: SupportedShikiLanguage[] = ['json', ...EXTRA_LANGUAGES];

export type JsonLintTheme = 'jsonlint-dark' | 'jsonlint-light';

// Explicit dynamic import map so Vite only bundles the 17 extra grammars we actually use
// instead of all 300+ Shiki languages + 608 KB Oniguruma WASM.
const LANG_LOADERS: Record<
  Exclude<SupportedShikiLanguage, 'json'>,
  () => Promise<{ default: LanguageRegistration[] }>
> = {
  javascript: () => import('@shikijs/langs/javascript'),
  typescript: () => import('@shikijs/langs/typescript'),
  python: () => import('@shikijs/langs/python'),
  java: () => import('@shikijs/langs/java'),
  go: () => import('@shikijs/langs/go'),
  csharp: () => import('@shikijs/langs/csharp'),
  bash: () => import('@shikijs/langs/bash'),
  xml: () => import('@shikijs/langs/xml'),
  yaml: () => import('@shikijs/langs/yaml'),
  sql: () => import('@shikijs/langs/sql'),
  html: () => import('@shikijs/langs/html'),
  css: () => import('@shikijs/langs/css'),
  swift: () => import('@shikijs/langs/swift'),
  kotlin: () => import('@shikijs/langs/kotlin'),
  php: () => import('@shikijs/langs/php'),
  rust: () => import('@shikijs/langs/rust'),
};

const themes = [
  jsonlintDark as unknown as ThemeRegistrationRaw,
  jsonlintLight as unknown as ThemeRegistrationRaw,
];

let highlighterPromise: Promise<HighlighterCore> | null = null;
const loadedLanguages = new Set<string>(['json']);

export async function getHighlighter(): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    highlighterPromise = createHighlighterCore({
      themes,
      langs: [jsonLang],
      engine: createJavaScriptRegexEngine(),
    });
  }
  return highlighterPromise;
}

export async function loadLanguage(lang: string): Promise<void> {
  if (loadedLanguages.has(lang)) return;
  const loader = LANG_LOADERS[lang as Exclude<SupportedShikiLanguage, 'json'>];
  if (!loader) return;
  const [highlighter, mod] = await Promise.all([getHighlighter(), loader()]);
  await highlighter.loadLanguage(mod.default);
  loadedLanguages.add(lang);
}

export async function loadAllLanguages(): Promise<void> {
  const toLoad = EXTRA_LANGUAGES.filter((l) => !loadedLanguages.has(l));
  if (toLoad.length > 0) {
    await Promise.all(toLoad.map((l) => loadLanguage(l)));
  }
}

export async function highlightCode(
  code: string,
  lang: SupportedShikiLanguage = 'json',
  theme: JsonLintTheme = 'jsonlint-dark'
): Promise<string> {
  await loadLanguage(lang);
  const highlighter = await getHighlighter();
  return highlighter.codeToHtml(code, { lang, theme });
}

export async function highlightCodeDualTheme(
  code: string,
  lang: SupportedShikiLanguage = 'json'
): Promise<string> {
  await loadLanguage(lang);
  const highlighter = await getHighlighter();
  return highlighter.codeToHtml(code, {
    lang,
    themes: {
      light: 'jsonlint-light',
      dark: 'jsonlint-dark',
    },
    defaultColor: false,
  });
}

export { jsonlintDark, jsonlintLight };
