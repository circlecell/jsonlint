import {
  lazy,
  Suspense,
  useState,
  useCallback,
  useRef,
  useEffect,
  useTransition,
} from 'react';
import type { SupportedLanguage } from './JsonEditor';
import copy from '@/lib/clipboard';

const JsonEditor = lazy(() =>
  import('./JsonEditor').then((mod) => ({ default: mod.JsonEditor }))
);

interface LazyJsonEditorProps {
  value: string;
  onChange?: (value: string) => void;
  readOnly?: boolean;
  height?: string;
  errorLine?: number | null;
  className?: string;
  onDrop?: (content: string) => void;
  language?: SupportedLanguage | string;
}

const MOBILE_BREAKPOINT_PX = 768;

const LANGUAGE_LABELS: Record<string, string> = {
  json: 'JSON',
  yaml: 'YAML',
  xml: 'XML',
  sql: 'SQL',
  toml: 'TOML',
  csv: 'CSV',
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  python: 'Python',
  java: 'Java',
  go: 'Go',
  csharp: 'C#',
  rust: 'Rust',
  swift: 'Swift',
  kotlin: 'Kotlin',
  php: 'PHP',
  markdown: 'Markdown',
  html: 'HTML',
  css: 'CSS',
  bash: 'Bash',
  plaintext: 'text',
};

function getLanguageLabel(language?: SupportedLanguage | string): string {
  const normalized = (language || 'json').toLowerCase();
  return LANGUAGE_LABELS[normalized] ?? normalized.toUpperCase();
}

function getPlaceholder(language?: SupportedLanguage | string, readOnly?: boolean): string {
  if (readOnly) return '';
  return `Paste or type ${getLanguageLabel(language)} here...`;
}

/**
 * Zero-INP progressive JSON/code editor wrapper.
 * Renders an instant, fully interactive <textarea> on initial load:
 * - Mobile (< 768px): stays on the zero-lag <textarea> by default, with a subtle
 *   "Code Editor" button to opt into Monaco on demand.
 * - Desktop (>= 768px): upgrades asynchronously to Monaco on user interaction via
 *   requestIdleCallback / setTimeout + startTransition so the click/paste frame paints
 *   immediately with zero INP blocking.
 */
export function LazyJsonEditor(props: LazyJsonEditorProps) {
  const [activated, setActivated] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isPending, startTransition] = useTransition();

  const upgradeScheduledRef = useRef(false);
  const idleHandleRef = useRef<number | null>(null);
  const timeoutHandleRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (idleHandleRef.current !== null && typeof window !== 'undefined' && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleHandleRef.current);
      }
      if (timeoutHandleRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(timeoutHandleRef.current);
      }
      if (copyTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const activateMonaco = useCallback(() => {
    startTransition(() => {
      setActivated(true);
    });
  }, [startTransition]);

  const scheduleDesktopUpgrade = useCallback(() => {
    if (activated || upgradeScheduledRef.current) return;
    if (typeof window === 'undefined' || window.innerWidth < MOBILE_BREAKPOINT_PX) return;

    upgradeScheduledRef.current = true;

    const runUpgrade = () => {
      idleHandleRef.current = null;
      timeoutHandleRef.current = null;
      activateMonaco();
    };

    if (typeof window.requestIdleCallback === 'function') {
      idleHandleRef.current = window.requestIdleCallback(runUpgrade, { timeout: 600 });
    } else {
      timeoutHandleRef.current = window.setTimeout(runUpgrade, 150);
    }
  }, [activated, activateMonaco]);

  const handleCopy = useCallback(() => {
    if (!props.value) return;

    const markCopied = () => {
      setCopied(true);
      if (copyTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(copyTimerRef.current);
      }
      if (typeof window !== 'undefined') {
        copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
      }
    };

    copy(props.value);
    markCopied();
  }, [props.value]);

  const handleDragOver = useCallback(
    (e: React.DragEvent) => {
      if (props.readOnly) return;
      if (e.dataTransfer.types.includes('Files')) {
        e.preventDefault();
      }
    },
    [props.readOnly]
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      if (props.readOnly) return;
      const file = e.dataTransfer.files?.[0];
      if (!file) return;

      e.preventDefault();
      const reader = new FileReader();
      reader.onload = (event) => {
        const content = typeof event.target?.result === 'string' ? event.target.result : '';
        if (props.onDrop) {
          props.onDrop(content);
        } else {
          props.onChange?.(content);
        }
      };
      reader.readAsText(file);
      scheduleDesktopUpgrade();
    },
    [props.readOnly, props.onDrop, props.onChange, scheduleDesktopUpgrade]
  );

  const editorHeight = props.height || '500px';
  const languageLabel = getLanguageLabel(props.language);
  const placeholder = getPlaceholder(props.language, props.readOnly);
  const ariaLabel = `${languageLabel === 'text' ? 'Text' : languageLabel} editor`;

  const textareaView = (
    <div
      className={`relative rounded-lg overflow-hidden ${props.className || ''}`}
      style={{
        background: 'var(--bg-secondary)',
        height: editorHeight,
      }}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      <textarea
        value={props.value}
        onChange={(e) => {
          props.onChange?.(e.target.value);
          scheduleDesktopUpgrade();
        }}
        onFocus={scheduleDesktopUpgrade}
        onPaste={scheduleDesktopUpgrade}
        readOnly={props.readOnly}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        placeholder={placeholder}
        aria-label={ariaLabel}
        className="font-mono text-[13px] leading-relaxed p-4 w-full h-full resize-none focus:outline-none"
        style={{
          background: 'var(--bg-secondary)',
          color: 'var(--text-primary)',
        }}
      />

      <button
        type="button"
        onClick={handleCopy}
        className="btn-secondary rounded-md cursor-pointer p-2 z-10 absolute top-1.5 right-1.5 opacity-60 hover:opacity-100"
        title="Copy to clipboard"
        aria-label="Copy to clipboard"
      >
        {copied ? (
          <CheckIcon className="w-4 h-4 text-accent-green" />
        ) : (
          <CopyIcon className="w-4 h-4" />
        )}
      </button>

      <button
        type="button"
        onClick={activateMonaco}
        disabled={isPending}
        className="md:hidden absolute bottom-2 right-2 z-10 px-2.5 py-1 text-xs font-medium rounded-md border transition-opacity opacity-75 hover:opacity-100 cursor-pointer"
        style={{
          background: 'var(--bg-tertiary)',
          borderColor: 'var(--border-primary)',
          color: 'var(--text-secondary)',
        }}
        aria-label="Switch to full code editor"
      >
        {isPending ? 'Loading...' : 'Code Editor'}
      </button>
    </div>
  );

  if (!activated) {
    return textareaView;
  }

  return (
    <Suspense fallback={textareaView}>
      <JsonEditor {...(props as Parameters<typeof JsonEditor>[0])} />
    </Suspense>
  );
}

function CopyIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function CheckIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}
