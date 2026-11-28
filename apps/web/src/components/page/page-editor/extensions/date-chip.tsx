import { DateChip as DateChipNode } from "@margaya/editor-schema";
import { Link, useParams } from "@tanstack/react-router";
import type { Editor } from "@tiptap/core";
import type { NodeViewProps } from "@tiptap/react";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditorState,
} from "@tiptap/react";
import { BookOpen, CalendarDays } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  calendarDayToDate,
  formatCalendarDay,
  formatCalendarDayLong,
  toCalendarDay,
} from "@/lib/pages/date-chip";
import {
  nodeNear,
  onNodeEditRequest,
  requestNodeEdit,
  takePendingEdit,
} from "./edit-requests";
import "./page-content-blocks.css";

/**
 * The reader's journal for the day in the open project, or null outside a
 * project page (public pages, previews).
 */
function useJournalDayLink(day: string) {
  const params = useParams({ strict: false }) as {
    workspaceId?: string;
    projectId?: string;
  };
  if (!day || !params.workspaceId || !params.projectId) return null;
  return {
    to: "/dashboard/workspace/$workspaceId/project/$projectId/pages" as const,
    params: { workspaceId: params.workspaceId, projectId: params.projectId },
    search: { tab: "journal" as const, date: day },
  };
}

/**
 * A date in a line of text, shown in the reader's locale. While editing,
 * the chip opens a calendar to change the day. Reading, it links to the
 * reader's journal on that day.
 */
function DateChipView({
  node,
  editor,
  getPos,
  updateAttributes,
}: NodeViewProps) {
  const { t, i18n } = useTranslation();
  const day = String(node.attrs.date ?? "");
  const locale = i18n?.resolvedLanguage ?? i18n?.language;
  const editable = useEditorState({
    editor,
    selector: ({ editor: current }) => current.isEditable,
  });
  const [open, setOpen] = useState(() => takePendingEdit(editor, getPos()));
  const getPosRef = useRef(getPos);
  getPosRef.current = getPos;

  useEffect(
    () =>
      onNodeEditRequest(editor, (pos) => {
        if (pos !== getPosRef.current()) return false;
        setOpen(true);
        return true;
      }),
    [editor],
  );

  const label = day
    ? formatCalendarDay(day, locale)
    : t("pages:editor.date.empty");
  const fullLabel = day ? formatCalendarDayLong(day, locale) : label;
  const journalLink = useJournalDayLink(day);

  if (!editable && journalLink) {
    return (
      <NodeViewWrapper as="span" className="margaya-date-chip-node">
        <Link
          {...journalLink}
          className="margaya-date-chip"
          title={t("pages:journal.openDayChip", { date: fullLabel })}
          aria-label={t("pages:journal.openDayChip", { date: fullLabel })}
        >
          <CalendarDays className="size-3.5" aria-hidden="true" />
          <time dateTime={day}>{label}</time>
        </Link>
      </NodeViewWrapper>
    );
  }

  if (!editable) {
    return (
      <NodeViewWrapper as="span" className="margaya-date-chip-node">
        <time className="margaya-date-chip" dateTime={day} title={fullLabel}>
          <CalendarDays className="size-3.5" aria-hidden="true" />
          {label}
        </time>
      </NodeViewWrapper>
    );
  }

  const selected = calendarDayToDate(day) ?? undefined;
  return (
    <NodeViewWrapper as="span" className="margaya-date-chip-node">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <button
              type="button"
              className="margaya-date-chip"
              contentEditable={false}
              aria-label={t("pages:editor.date.change", { date: fullLabel })}
              title={fullLabel}
            />
          }
        >
          <CalendarDays className="size-3.5" aria-hidden="true" />
          <time dateTime={day}>{label}</time>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto p-0">
          <Calendar
            mode="single"
            selected={selected}
            defaultMonth={selected}
            onSelect={(date) => {
              if (!date) return;
              updateAttributes({ date: toCalendarDay(date) });
              setOpen(false);
              editor.commands.focus();
            }}
          />
          {journalLink && (
            <div className="border-t p-1">
              <Link
                {...journalLink}
                onClick={() => setOpen(false)}
                className="flex items-center gap-2 rounded-sm px-2 py-1.5 text-muted-foreground text-sm outline-hidden hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
              >
                <BookOpen className="size-3.5" aria-hidden="true" />
                {t("pages:journal.openDay")}
              </Link>
            </div>
          )}
        </PopoverContent>
      </Popover>
    </NodeViewWrapper>
  );
}

/** Inserts a date chip for `day` at `range`, then a space. */
export function insertDateChip(
  editor: Editor,
  range: { from: number; to: number },
  day: string,
  { pick = false }: { pick?: boolean } = {},
) {
  editor
    .chain()
    .focus()
    .insertContentAt(range, [
      { type: "dateChip", attrs: { date: day } },
      { type: "text", text: " " },
    ])
    .run();
  if (!pick) return;
  const pos = nodeNear(
    editor.state.doc,
    "dateChip",
    editor.state.selection.from,
  );
  if (pos !== null) requestNodeEdit(editor, pos);
}

export const DateChip = DateChipNode.extend({
  addNodeView() {
    return ReactNodeViewRenderer(DateChipView, {
      // The calendar popover is portalled; the chip owns its own clicks.
      stopEvent: ({ event }) =>
        event.target instanceof Element &&
        event.target.closest(".margaya-date-chip") !== null &&
        (event.type === "mousedown" || event.type === "click"),
    });
  },
});
