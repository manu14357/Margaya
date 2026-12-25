import { useCallback, useRef } from "react";

/**
 * Runs one call at a time and drops the ones made while it works. A
 * mutation's `isPending` arrives a render later than a second Ctrl+Enter, so
 * a shortcut guarded only by it can send the same comment twice.
 */
export function useSingleFlight<Args extends unknown[]>(
  run: (...args: Args) => Promise<unknown>,
) {
  const latest = useRef(run);
  latest.current = run;
  const running = useRef(false);
  return useCallback(async (...args: Args) => {
    if (running.current) return;
    running.current = true;
    try {
      await latest.current(...args);
    } finally {
      running.current = false;
    }
  }, []);
}
