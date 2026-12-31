import { useCallback, useState } from 'react';

/**
 * Lets an error from outside React (a tick, an animation frame) stop the part of the page it belongs to,
 * as one from drawing it would: it is thrown again while the component renders, where `ErrorBoundary`
 * catches it.
 */
export function useStop(): (error: unknown) => void {
  const [, setError] = useState(null);
  return useCallback((error: unknown) => {
    setError(() => {
      throw error;
    });
  }, []);
}
