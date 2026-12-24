import type { MatchInput } from "@/fetchers/ai-extract/readings";
import { DRAFT_TTL_MS } from "@/lib/create-flow-storage";
import type { ReadingForm } from "./reading-form";

// What a person changed on a document that has no draft yet, kept in this
// tab only, so that a refresh does not lose it. Gone when the draft is made,
// when they leave without it, and after the time every unsent draft has.

export type ReadingEdits = {
  form: ReadingForm;
  matchInput: MatchInput;
  partyName: string | null;
};
type Stored = ReadingEdits & { updatedAt: string; savedAt: number };

const keyOf = (readingId: string) => `margaya:document-reading:${readingId}`;

/** The edits of this very reading: a document read again starts afresh. */
export function loadEdits(
  reading: { id: string; updatedAt: string },
  now = Date.now(),
): ReadingEdits | null {
  try {
    const raw = window.sessionStorage.getItem(keyOf(reading.id));
    if (!raw) return null;
    const stored = JSON.parse(raw) as Partial<Stored>;
    const { form, matchInput, partyName } = stored;
    if (
      stored.updatedAt !== reading.updatedAt ||
      now - (stored.savedAt ?? 0) > DRAFT_TTL_MS ||
      !Array.isArray(form?.lines) ||
      !form.values
    ) {
      clearEdits(reading.id);
      return null;
    }
    return { form, matchInput: matchInput ?? {}, partyName: partyName ?? null };
  } catch {
    // Blocked or broken storage: the document as it was read.
    return null;
  }
}

export function saveEdits(
  reading: { id: string; updatedAt: string },
  edits: ReadingEdits,
  now = Date.now(),
) {
  try {
    const stored: Stored = {
      ...edits,
      updatedAt: reading.updatedAt,
      savedAt: now,
    };
    window.sessionStorage.setItem(keyOf(reading.id), JSON.stringify(stored));
  } catch {
    // Dropped: the page itself still holds them.
  }
}

export function clearEdits(readingId: string) {
  try {
    window.sessionStorage.removeItem(keyOf(readingId));
  } catch {
    // Nothing to clean up.
  }
}
