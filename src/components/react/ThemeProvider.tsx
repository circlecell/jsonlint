import { useEffect, useState } from 'react';

export type Theme = 'dark' | 'light' | 'system';
export type ResolvedTheme = 'dark' | 'light';

function readSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined') return 'dark';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function readStoredTheme(): Theme {
  if (typeof window === 'undefined') return 'system';
  try {
    const stored = localStorage.getItem('jsonlint-theme');
    if (stored === 'dark' || stored === 'light' || stored === 'system') return stored;
  } catch {
    // ignore storage errors
  }
  return 'system';
}

function readResolvedTheme(): ResolvedTheme {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.classList.contains('light') ? 'light' : 'dark';
}

/**
 * Standalone React hook that stays in sync with BaseLayout.astro's theme controller.
 * Works inside any Astro React island without requiring a shared React Provider root.
 */
export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(() => readStoredTheme());
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() => readResolvedTheme());

  useEffect(() => {
    setThemeState(readStoredTheme());
    setResolvedTheme(readResolvedTheme());

    const handleThemeEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ theme?: Theme; resolvedTheme?: ResolvedTheme }>).detail;
      if (detail?.theme) setThemeState(detail.theme);
      if (detail?.resolvedTheme) {
        setResolvedTheme(detail.resolvedTheme);
      } else {
        setResolvedTheme(readResolvedTheme());
      }
    };

    const observer = new MutationObserver(() => {
      setResolvedTheme(readResolvedTheme());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    window.addEventListener('jsonlint:theme-change', handleThemeEvent);
    return () => {
      observer.disconnect();
      window.removeEventListener('jsonlint:theme-change', handleThemeEvent);
    };
  }, []);

  const setTheme = (newTheme: Theme) => {
    const resolved = newTheme === 'system' ? readSystemTheme() : newTheme;
    setThemeState(newTheme);
    setResolvedTheme(resolved);
    try {
      localStorage.setItem('jsonlint-theme', newTheme);
    } catch {
      // ignore
    }
    document.documentElement.classList.remove('light', 'dark');
    document.documentElement.classList.add(resolved);
    window.dispatchEvent(
      new CustomEvent('jsonlint:theme-change', {
        detail: { theme: newTheme, resolvedTheme: resolved },
      })
    );
  };

  return { theme, resolvedTheme, setTheme };
}
