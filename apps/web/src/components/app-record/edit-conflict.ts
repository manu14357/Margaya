import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { HttpError } from "@/lib/http-error";

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * Two people with the same form open. `opened` is what I started from,
 * `mine` what I typed, `latest` the record as it is now. Null when nobody
 * else changed it; otherwise my form with their changes in it, and what
 * stood in the fields we both changed.
 */
export function mergeEdits<T extends object>(
  opened: T,
  mine: T,
  latest: T,
): { draft: T; clashes: (keyof T)[] } | null {
  const keys = Object.keys(opened) as (keyof T)[];
  const theirs = keys.filter((key) => !same(opened[key], latest[key]));
  if (theirs.length === 0) return null;
  const draft = { ...latest };
  const clashes: (keyof T)[] = [];
  for (const key of keys) {
    if (same(opened[key], mine[key])) continue;
    draft[key] = mine[key];
    if (theirs.includes(key) && !same(mine[key], latest[key])) {
      clashes.push(key);
    }
  }
  return { draft, clashes };
}

/** The API's answer when somebody else saved between our look and our save. */
const isLate = (caught: unknown) =>
  caught instanceof HttpError &&
  caught.status === 409 &&
  caught.message.includes('"CHANGED_SINCE_READ"');

const isId = (key: PropertyKey) => /Id$/.test(String(key));

/**
 * Looks at the record once more right before a form is saved, so nobody's
 * change is written over without a word. `check` answers null when the form
 * may be saved; otherwise what to put in it and what to tell the person.
 * Send `readAt()` with the save: the API refuses it when somebody was faster
 * still, and `late` then runs the save again, from the look on.
 */
export function useEditConflict() {
  const { t } = useTranslation();
  const [checking, setChecking] = useState(false);
  const read = useRef<string>(undefined);
  const lateAt = useRef(0);
  const check = async <T extends object>(
    opened: T,
    mine: T,
    /** The record now; null when it is gone, which saving will say. */
    load: () => Promise<{ form: T; updatedAt: string } | null>,
  ): Promise<{ latest: T; draft: T; message: string } | null> => {
    setChecking(true);
    try {
      const found = await load().catch(() => null);
      read.current = found?.updatedAt;
      const latest = found?.form ?? null;
      const merged = latest && mergeEdits(opened, mine, latest);
      if (!latest || !merged) return null;
      const { draft, clashes } = merged;
      const values = clashes
        .filter((key) => !isId(key) && typeof latest[key] !== "object")
        .map((key) => String(latest[key]).trim() || "–");
      const message =
        clashes.length === 0
          ? t("records:editConflict.merged")
          : values.length === clashes.length
            ? t("records:editConflict.clash", { values: values.join(", ") })
            : t("records:editConflict.clashPlain");
      return { latest, draft, message };
    } finally {
      setChecking(false);
    }
  };
  const late = (caught: unknown, again: () => void): boolean => {
    // Not twice within a second: then the error itself is shown.
    if (!isLate(caught) || Date.now() - lateAt.current < 1_000) return false;
    lateAt.current = Date.now();
    again();
    return true;
  };
  return { check, checking, late, readAt: () => read.current };
}
