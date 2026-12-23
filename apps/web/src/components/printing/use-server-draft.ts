import { useEffect, useState } from "react";

type State<T> = { base: T; draft: T; conflict: boolean };

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/** `server` over the draft, except the fields the person has changed. */
function merge<T extends object>(current: State<T>, server: T): State<T> {
  const draft = { ...server };
  let conflict = false;
  for (const key of Object.keys(server) as (keyof T)[]) {
    if (same(current.draft[key], current.base[key])) continue;
    draft[key] = current.draft[key];
    if (
      !same(current.base[key], server[key]) &&
      !same(current.draft[key], server[key])
    ) {
      conflict = true;
    }
  }
  return { base: server, draft, conflict: conflict || current.conflict };
}

/**
 * A draft of something other people can save too. What they save shows up in
 * the fields this person hasn't touched; their own typing is never thrown
 * away. `conflict` is true when both changed the same field, so saving
 * would replace the other person's change.
 */
export function useServerDraft<T extends object>(server: T) {
  const [state, setState] = useState<State<T>>({
    base: server,
    draft: server,
    conflict: false,
  });
  const serverJson = JSON.stringify(server);
  useEffect(() => {
    const next = JSON.parse(serverJson) as T;
    setState((current) =>
      same(current.base, next) ? current : merge(current, next),
    );
  }, [serverJson]);

  const dirty = !same(state.draft, state.base);
  return {
    draft: state.draft,
    dirty,
    conflict: dirty && state.conflict,
    setDraft: (change: (draft: T) => T) =>
      setState((current) => ({ ...current, draft: change(current.draft) })),
    /** After a save of `sent`: what was typed meanwhile stays unsaved. */
    saved: (sent: T, result: T) =>
      setState((current) => ({
        ...merge({ ...current, base: sent }, result),
        conflict: false,
      })),
  };
}
