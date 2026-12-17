import { useEffect, useState } from 'react';
import type { EditorProps } from '@monaco-editor/react';

type EditorComponent = React.ComponentType<EditorProps>;

let cachedEditor: EditorComponent | null = null;
let loadPromise: Promise<EditorComponent> | null = null;

function loadMonacoEditor(): Promise<EditorComponent> {
  if (cachedEditor) return Promise.resolve(cachedEditor);
  if (!loadPromise) {
    loadPromise = import('@monaco-editor/react').then((mod) => {
      const candidate =
        (mod.default as unknown as { default?: EditorComponent })?.default ??
        (mod.default as unknown as EditorComponent) ??
        (mod as unknown as { Editor?: EditorComponent }).Editor;
      cachedEditor = candidate;
      return candidate;
    });
  }
  return loadPromise;
}

/**
 * Client-only wrapper around @monaco-editor/react.
 * Avoids Node SSR CJS/ESM interop failures and keeps Monaco out of static HTML renders.
 */
export function MonacoEditorClient(props: EditorProps) {
  const [EditorComp, setEditorComp] = useState<EditorComponent | null>(() =>
    typeof window !== 'undefined' ? cachedEditor : null
  );

  useEffect(() => {
    if (EditorComp) return;
    let active = true;
    loadMonacoEditor()
      .then((comp) => {
        if (active && comp) setEditorComp(() => comp);
      })
      .catch((err) => {
        console.error('Failed to load Monaco Editor:', err);
      });
    return () => {
      active = false;
    };
  }, [EditorComp]);

  if (!EditorComp) {
    const height = typeof props.height === 'number' ? `${props.height}px` : props.height || '400px';
    return (
      <div
        className="rounded-lg animate-pulse"
        style={{
          background: 'var(--bg-secondary)',
          height,
        }}
      />
    );
  }

  return <EditorComp {...props} />;
}
