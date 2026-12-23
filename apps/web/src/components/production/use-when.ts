import { useEffect, useRef } from "react";

/**
 * Runs `run` each time `active` turns true, and on the first render when it
 * is: a dialog stays mounted while closed, so it starts empty (or drops a
 * password) by its own hand.
 */
export function useWhen(active: boolean, run: () => void) {
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    if (active) latest.current();
  }, [active]);
}
