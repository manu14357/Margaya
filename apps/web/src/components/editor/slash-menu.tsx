import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { useFitBelowCaret } from "./fit-below-caret";
import {
  groupSlashCommands,
  type SlashCommand,
  type SlashCommandGroup,
  type SlashMenuState,
} from "./use-slash-menu";

type SlashMenuProps = {
  menu: SlashMenuState;
  filtered: SlashCommand[];
  onRun: (command: SlashCommand) => void;
  onSelect: (index: number) => void;
  /** A group's heading; the task editor's Text · Lists · Insert by default. */
  groupLabel?: (group: SlashCommandGroup) => string;
  /** The open submenu's parent (its label heads the list). */
  parent?: SlashCommand | null;
  /** Leaves the submenu. */
  onBack?: () => void;
};

/** The label with the part matching the query in bold. */
export function highlightMatch(label: string, query: string) {
  const needle = query.trim().toLowerCase();
  const start = needle ? label.toLowerCase().indexOf(needle) : -1;
  if (start < 0) return label;
  const end = start + needle.length;
  return (
    <>
      {label.slice(0, start)}
      <mark>{label.slice(start, end)}</mark>
      {label.slice(end)}
    </>
  );
}

/**
 * The "/" menu: a listbox of grouped commands. The highlighted item stays
 * scrolled into view; a submenu shows its parent's name and a way back.
 */
export default function SlashMenu({
  menu,
  filtered,
  onRun,
  onSelect,
  groupLabel,
  parent,
  onBack,
}: SlashMenuProps) {
  const { t } = useTranslation();
  const listId = useId();
  const listRef = useRef<HTMLDivElement | null>(null);
  // Near the bottom of the screen the list opens above the line instead.
  useFitBelowCaret(
    listRef,
    `${menu.top}:${menu.left}:${filtered.length}:${parent?.id ?? ""}`,
  );
  const legacyTitles: Partial<Record<SlashCommandGroup, string>> = {
    text: t("tasks:detail.editor.slash.groups.text"),
    lists: t("tasks:detail.editor.slash.groups.lists"),
    insert: t("tasks:detail.editor.slash.groups.insert"),
  };
  const titleOf = (group: SlashCommandGroup) =>
    groupLabel?.(group) ?? legacyTitles[group] ?? "";
  const query = parent
    ? menu.query.slice(menu.submenu?.queryStart ?? 0)
    : menu.query;
  const activeId = filtered[menu.selectedIndex]
    ? `${listId}-${filtered[menu.selectedIndex]?.id}`
    : undefined;

  useEffect(() => {
    if (!activeId) return;
    const options =
      listRef.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [];
    const item = Array.from(options).find((option) => option.id === activeId);
    item?.scrollIntoView?.({ block: "nearest" });
  }, [activeId]);

  return (
    <div
      ref={listRef}
      id={listId}
      role="listbox"
      tabIndex={-1}
      aria-label={parent?.label ?? t("pages:editor.slash.ariaLabel")}
      aria-activedescendant={activeId}
      className="margaya-tiptap-slash-menu"
      style={{ top: menu.top, left: menu.left, position: "absolute" }}
    >
      {parent && (
        <button
          type="button"
          tabIndex={-1}
          className="margaya-tiptap-slash-back"
          onMouseDown={(event) => {
            event.preventDefault();
            onBack?.();
          }}
        >
          <ChevronLeft className="size-3.5" aria-hidden="true" />
          <span>{parent.label}</span>
        </button>
      )}
      {filtered.length > 0 ? (
        groupSlashCommands(filtered).map(({ group, items }, groupIndex) => {
          const titleId = `${listId}-group-${groupIndex}`;
          const title = parent ? "" : titleOf(group);
          return (
            // Each group appears once: the list is sorted by group.
            // biome-ignore lint/a11y/useSemanticElements: an option group inside a listbox, not a form fieldset
            <div
              key={group}
              role="group"
              aria-labelledby={title ? titleId : undefined}
              className="margaya-tiptap-slash-group"
            >
              {title && (
                <div
                  id={titleId}
                  role="presentation"
                  className="margaya-tiptap-slash-group-title"
                >
                  {title}
                </div>
              )}
              {items.map((command) => {
                const index = filtered.indexOf(command);
                const selected = menu.selectedIndex === index;
                const hasChildren = Boolean(command.children?.length);
                return (
                  <div
                    key={command.id}
                    id={`${listId}-${command.id}`}
                    role="option"
                    tabIndex={-1}
                    aria-selected={selected}
                    aria-haspopup={hasChildren ? "listbox" : undefined}
                    className={cn(
                      "margaya-tiptap-slash-item",
                      selected && "is-selected",
                    )}
                    onMouseEnter={() => onSelect(index)}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      onRun(command);
                    }}
                  >
                    {command.swatchClassName ? (
                      <span
                        className="margaya-tiptap-slash-icon"
                        aria-hidden="true"
                      >
                        <span
                          className={cn(
                            "margaya-slash-swatch",
                            command.swatchClassName,
                          )}
                        >
                          A
                        </span>
                      </span>
                    ) : (
                      command.icon && (
                        <span
                          className="margaya-tiptap-slash-icon"
                          aria-hidden="true"
                        >
                          <command.icon className="size-3.5" />
                        </span>
                      )
                    )}
                    <span className="margaya-tiptap-slash-label">
                      {highlightMatch(command.label, query)}
                    </span>
                    {command.shortcut && (
                      <span className="margaya-tiptap-slash-shortcut">
                        {command.shortcut}
                      </span>
                    )}
                    {hasChildren && (
                      <ChevronRight
                        className="size-3.5 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          );
        })
      ) : (
        <div className="margaya-tiptap-slash-empty">
          {t("tasks:detail.editor.slash.empty")}
        </div>
      )}
    </div>
  );
}
