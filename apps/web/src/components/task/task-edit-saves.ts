import { useEffect, useSyncExternalStore } from "react";

// Debounced saves of a task's title and description. They live outside the
// components because an edit outlives them: closing the panel or opening
// another task must neither drop a pending save nor lose a failed one.
//
// A description also remembers the stored text it started from. When someone
// else saved in the meantime, the server refuses it, and the edit waits here
// as a conflict until the person says which text stays.

/** The text someone else saved while this edit was being written. */
export type EditConflict = {
  theirs: string;
  /** Null when who saved it isn't known. */
  by: { id: string; name: string } | null;
  at: string | null;
};

export type SendOptions = {
  /** The stored text the edit started from, when it is known. */
  basedOn?: string;
  /** The person chose to put this text over the other one. */
  replacesConflict?: boolean;
};

type Handlers = {
  send: (value: string, options: SendOptions) => Promise<unknown>;
  /** Tells the user the save failed. Returns the id of what it showed. */
  notifyFailed: (retry: () => void) => string;
  dismissFailed: (shownId: string) => void;
  /** Reads a conflict from a failed save; null for any other failure. */
  conflictOf?: (error: unknown) => EditConflict | null;
  /** Tells the user about a conflict while the task isn't on the screen. */
  notifyConflict?: (conflict: EditConflict) => string;
};

type Edit = Handlers & {
  value: string;
  /** Which edit this is, so a late answer can't settle a newer one. */
  version: number;
  timer: ReturnType<typeof setTimeout> | null;
  shownFailure: string | null;
  failed: boolean;
  conflict: EditConflict | null;
  replacesConflict: boolean;
};

const edits = new Map<string, Edit>();
/** The stored text each field was last filled with or saved as. */
const storedTexts = new Map<string, string>();
/** Saves on their way: a second one would be judged against the first. */
const sending = new Set<string>();
/** Texts already sent for an edit; an answer to them may have been lost. */
const sentTexts = new Map<string, Set<string>>();
/** Fields on the screen, which show their conflict themselves. */
const shown = new Map<string, number>();
const listeners = new Set<() => void>();
let lastVersion = 0;

const changed = () => {
  for (const listener of listeners) listener();
};

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = "";
}

/** Back online: what failed for want of a connection goes out by itself. */
function retryFailed() {
  for (const [key, edit] of edits) {
    if (edit.failed && !edit.conflict) void deliver(key);
  }
}

function clearDelivery(edit: Edit) {
  if (edit.timer) clearTimeout(edit.timer);
  edit.timer = null;
  if (edit.shownFailure) edit.dismissFailed(edit.shownFailure);
  edit.shownFailure = null;
  edit.failed = false;
}

function add(key: string, edit: Edit) {
  if (edits.size === 0) {
    window.addEventListener("beforeunload", warnBeforeUnload);
    window.addEventListener("online", retryFailed);
  }
  edits.set(key, edit);
}

function remove(key: string) {
  edits.delete(key);
  sentTexts.delete(key);
  if (edits.size === 0) {
    window.removeEventListener("beforeunload", warnBeforeUnload);
    window.removeEventListener("online", retryFailed);
  }
}

function announceConflict(key: string, edit: Edit) {
  if (!edit.conflict || shown.has(key) || edit.shownFailure) return;
  edit.shownFailure = edit.notifyConflict?.(edit.conflict) ?? null;
}

async function deliver(key: string) {
  const edit = edits.get(key);
  // One at a time: the newest text goes out when the one under way is done.
  if (!edit || edit.conflict || sending.has(key)) return;
  clearDelivery(edit);
  const { version, value } = edit;
  const sent = sentTexts.get(key) ?? new Set();
  sentTexts.set(key, sent.add(value));
  sending.add(key);
  try {
    await edit.send(value, {
      basedOn: storedTexts.get(key),
      replacesConflict: edit.replacesConflict,
    });
    storedTexts.set(key, value);
    const current = edits.get(key);
    if (current) current.replacesConflict = false;
    if (current?.version === version) remove(key);
  } catch (error) {
    const current = edits.get(key);
    const conflict = edit.conflictOf?.(error) ?? null;
    if (conflict && current) {
      const own =
        sent.has(conflict.theirs) || current.value === conflict.theirs;
      if (own) {
        // An earlier save got there, only its answer was lost.
        storedTexts.set(key, conflict.theirs);
        if (current.value === conflict.theirs) remove(key);
        else if (!current.timer) queueMicrotask(() => void deliver(key));
      } else {
        if (current.timer) clearTimeout(current.timer);
        current.timer = null;
        current.conflict = conflict;
        announceConflict(key, current);
        changed();
      }
      return;
    }
    console.error(`Failed to save ${key}:`, error);
    if (current?.version !== version) return;
    current.failed = true;
    current.shownFailure = current.notifyFailed(() => void deliver(key));
  } finally {
    sending.delete(key);
    // Typed and due while that one was under way.
    const next = edits.get(key);
    if (next && next.version !== version && !next.timer && !next.conflict) {
      void deliver(key);
    }
  }
}

export function taskEditKey(field: "title" | "description", taskId: string) {
  return `task ${field} ${taskId}`;
}

/**
 * Records an edit and saves it after `delayMs`, or right away without one.
 * Until it has saved, the tab warns before closing and `unsavedTaskEdit`
 * returns it. A failed save stays unsaved until a retry or a newer edit; a
 * conflicting one until the person decides (`resolveTaskEdit`).
 */
export function saveTaskEdit(
  key: string,
  value: string,
  handlers: Handlers,
  delayMs?: number,
) {
  const previous = edits.get(key);
  const conflict = previous?.conflict ?? null;
  if (previous && !conflict) clearDelivery(previous);
  add(key, {
    ...handlers,
    value,
    version: ++lastVersion,
    timer:
      delayMs === undefined || conflict
        ? null
        : setTimeout(() => {
            const edit = edits.get(key);
            if (edit) edit.timer = null;
            void deliver(key);
          }, delayMs),
    shownFailure: conflict ? (previous?.shownFailure ?? null) : null,
    failed: false,
    conflict,
    replacesConflict: previous?.replacesConflict ?? false,
  });
  if (delayMs === undefined && !conflict) void deliver(key);
}

/** Forgets an edit the user took back, along with any failure shown for it. */
export function discardTaskEdit(key: string) {
  const edit = edits.get(key);
  if (!edit) return;
  clearDelivery(edit);
  remove(key);
  if (edit.conflict) changed();
}

/** The text not yet saved: what an editor should show instead of the task's. */
export function unsavedTaskEdit(key: string): string | undefined {
  return edits.get(key)?.value;
}

/** The field now shows this stored text: the next edit starts from it. */
export function setStoredText(key: string, text: string) {
  storedTexts.set(key, text);
}

/**
 * Ends a conflict. "mine" saves this person's text over the other one, which
 * stays in the history; "theirs" drops the edit. Returns both texts.
 */
export function resolveTaskEdit(
  key: string,
  keep: "mine" | "theirs",
): { mine: string; theirs: string } | null {
  const edit = edits.get(key);
  if (!edit?.conflict) return null;
  const texts = { mine: edit.value, theirs: edit.conflict.theirs };
  storedTexts.set(key, texts.theirs);
  if (keep === "theirs") {
    discardTaskEdit(key);
    return texts;
  }
  edit.conflict = null;
  edit.replacesConflict = true;
  changed();
  void deliver(key);
  return texts;
}

/**
 * The field's open conflict, for the screen that shows it. While no such
 * screen is open, the conflict is told in a message instead.
 */
export function useTaskEditConflict(key: string): EditConflict | null {
  useEffect(() => {
    shown.set(key, (shown.get(key) ?? 0) + 1);
    const edit = edits.get(key);
    if (edit?.conflict && edit.shownFailure) {
      edit.dismissFailed(edit.shownFailure);
      edit.shownFailure = null;
    }
    return () => {
      const left = (shown.get(key) ?? 1) - 1;
      if (left > 0) shown.set(key, left);
      else shown.delete(key);
      const open = edits.get(key);
      if (open) announceConflict(key, open);
    };
  }, [key]);
  return useSyncExternalStore(
    subscribe,
    () => edits.get(key)?.conflict ?? null,
    () => null,
  );
}
