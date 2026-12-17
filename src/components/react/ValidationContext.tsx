import { useCallback, useState } from 'react';

export type ValidationState = 'idle' | 'valid' | 'invalid';

/**
 * Standalone validation state hook that broadcasts status updates to Header.astro's
 * logo SVG badge via a CustomEvent so Header requires zero React JS.
 */
export function useValidation() {
  const [status, setStatusState] = useState<ValidationState>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorLine, setErrorLine] = useState<number | null>(null);

  const setStatus = useCallback((next: ValidationState) => {
    setStatusState(next);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('jsonlint:validation-status', { detail: { status: next } })
      );
    }
  }, []);

  return {
    status,
    setStatus,
    errorMessage,
    setErrorMessage,
    errorLine,
    setErrorLine,
  };
}
