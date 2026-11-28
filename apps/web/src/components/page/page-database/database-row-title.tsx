import { type DatabaseRow, rowValue } from "@margaya/editor-schema";
import {
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { setCell } from "@/lib/page-database/ops";
import { useDatabase } from "./database-context";

/**
 * Types a row's title where the row shows (a new or renamed card or
 * calendar entry): focused at once and scrolled into view (a new card can
 * land in a column off to the side), Enter or leaving saves, Escape keeps
 * what it was.
 */
export function RowTitleInput({
  row,
  onDone,
  className,
}: {
  row: DatabaseRow;
  onDone: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const { data, update } = useDatabase();
  const title = data.properties[0];
  const current = title ? rowValue(row, title) : null;
  const [text, setText] = useState(typeof current === "string" ? current : "");
  const done = useRef(false);
  const ref = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const input = ref.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    input.select();
    input.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, []);

  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    const next = text.trim();
    if (save && title && next !== (current ?? "")) {
      update((data) => setCell(data, row.id, title.id, next || null));
    }
    onDone();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Typing here never reaches the board's drag keys or the page.
    event.stopPropagation();
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      finish(true);
    } else if (event.key === "Escape") {
      event.preventDefault();
      finish(false);
    }
  };

  return (
    <input
      ref={ref}
      // biome-ignore lint/a11y/noAutofocus: the row was just added to be named
      autoFocus
      className={cn("margaya-db-input margaya-db-title-input", className)}
      value={text}
      placeholder={t("pages:database.row.namePlaceholder")}
      aria-label={t("pages:database.row.nameLabel")}
      onChange={(event) => setText(event.target.value)}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => event.stopPropagation()}
      onBlur={() => finish(true)}
    />
  );
}

/** How long a click waits to see whether it is a double-click. */
const DOUBLE_CLICK_MS = 250;

/**
 * A card's or entry's own button: a click opens the row's details, a
 * double-click or F2 renames it in place. From the keyboard (Enter or
 * Space) and when read-only, the click opens at once.
 */
export function useOpenOrRename(rowId: string) {
  const { editable, expandRow, editRowTitle } = useDatabase();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const rename = () => {
    clear();
    editRowTitle(rowId);
  };
  return {
    onClick: (event: MouseEvent<HTMLElement>) => {
      clear();
      if (!editable || event.detail === 0) {
        expandRow(rowId);
        return;
      }
      if (event.detail > 1) return;
      timer.current = setTimeout(() => {
        timer.current = null;
        expandRow(rowId);
      }, DOUBLE_CLICK_MS);
    },
    onDoubleClick: () => {
      if (editable) rename();
    },
    /** True when it handled the key. */
    onKeyDown: (event: KeyboardEvent<HTMLElement>): boolean => {
      if (event.key !== "F2" || !editable) return false;
      event.preventDefault();
      rename();
      return true;
    },
  };
}

/**
 * Puts focus back on a card or entry after its name was typed in place
 * (Enter or Escape), unless the person already moved on to something else.
 */
export function useFocusAfterNaming(
  naming: boolean,
  ref: RefObject<HTMLElement | null>,
) {
  const was = useRef(naming);
  useEffect(() => {
    if (naming) {
      was.current = true;
      return;
    }
    if (!was.current) return;
    was.current = false;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    ref.current?.focus({ preventScroll: true });
  }, [naming, ref]);
}
