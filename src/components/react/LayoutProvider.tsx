import { useEffect, useState } from 'react';

export type LayoutWidth = 'fixed' | 'full';

function readLayoutWidth(): LayoutWidth {
  if (typeof document === 'undefined') return 'fixed';
  return document.documentElement.dataset.layoutWidth === 'full' ? 'full' : 'fixed';
}

export function useLayout() {
  const [width, setWidthState] = useState<LayoutWidth>(() => readLayoutWidth());

  useEffect(() => {
    setWidthState(readLayoutWidth());
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ width?: LayoutWidth }>).detail;
      setWidthState(detail?.width === 'full' ? 'full' : readLayoutWidth());
    };
    window.addEventListener('jsonlint:layout-change', handler);
    return () => window.removeEventListener('jsonlint:layout-change', handler);
  }, []);

  const setWidth = (newWidth: LayoutWidth) => {
    setWidthState(newWidth);
    document.documentElement.dataset.layoutWidth = newWidth;
    try {
      localStorage.setItem('jsonlint-layout-width', newWidth);
    } catch {
      // ignore
    }
    window.dispatchEvent(
      new CustomEvent('jsonlint:layout-change', { detail: { width: newWidth } })
    );
  };

  const toggleWidth = () => setWidth(width === 'fixed' ? 'full' : 'fixed');

  return { width, setWidth, toggleWidth };
}
