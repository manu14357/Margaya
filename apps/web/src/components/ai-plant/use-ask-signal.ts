import { useCallback, useEffect, useRef } from "react";

/**
 * A signal for each question to AI. Asking again, closing the answer and
 * leaving the page end the one before, so it stops costing and does not
 * hold one of the few requests a person has at a time.
 */
export function useAskSignal() {
  const running = useRef<AbortController | null>(null);
  const stop = useCallback(() => {
    running.current?.abort();
    running.current = null;
  }, []);
  const next = useCallback(() => {
    stop();
    running.current = new AbortController();
    return running.current.signal;
  }, [stop]);
  useEffect(() => stop, [stop]);
  return { next, stop };
}
