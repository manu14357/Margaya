import type { Editor } from "@tiptap/core";
import type { LucideIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EditorRange } from "./use-editor-asset-upload";

/**
 * The page editor's groups, in display order, then the task editor's three
 * (which the page editor maps onto its own; see `page-slash-commands.ts`).
 */
export const SLASH_GROUP_ORDER = [
  "basic",
  "ai",
  "list",
  "style",
  "align",
  "page",
  "content",
  "whiteboard",
  "date",
  "database",
  "actions",
  "text",
  "lists",
  "insert",
] as const;

export type SlashCommandGroup = (typeof SLASH_GROUP_ORDER)[number];

export type SlashCommand = {
  id: string;
  label: string;
  group: SlashCommandGroup;
  shortcut?: string;
  /** Shown in a 20px cell before the label (the page editor's menu). */
  icon?: LucideIcon;
  /** Shown instead of an icon: a colour sample, by CSS class. */
  swatchClassName?: string;
  /** Extra words the query matches (space separated), in any language. */
  search: string;
  /** More names the query matches, e.g. "h1" or "hr". */
  aliases?: readonly string[];
  /** Hidden while false, e.g. outside a text block. */
  when?: (editor: Editor) => boolean;
  /**
   * A submenu: choosing the command opens these instead of running it. A
   * query also finds them directly, so their labels must stand on their own.
   */
  children?: readonly SlashCommand[];
  run: (editor: Editor, range: EditorRange) => void;
};

export type SlashMenuState = {
  from: number;
  to: number;
  query: string;
  top: number;
  left: number;
  selectedIndex: number;
  /** The open submenu: its parent's id and where its own query starts. */
  submenu: { id: string; queryStart: number } | null;
};

type Options = {
  editor: Editor | null;
  commands: SlashCommand[];
  /** Read at call time: the menu stays closed while it is false. */
  canEdit: () => boolean;
  /** Where the menu goes, relative to the editor shell. */
  positionAt: (editor: Editor, pos: number) => { top: number; left: number };
};

function words(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[\s\-_/·:,()]+/)
    .filter(Boolean);
}

/** How well one query token matches a command: lower is better, null none. */
function tokenScore(command: SlashCommand, token: string): number | null {
  const label = command.label.toLowerCase();
  if (label.startsWith(token)) return 0;
  if (words(label).some((word) => word.startsWith(token))) return 1;
  const aliases = [
    ...(command.aliases ?? []).map((alias) => alias.toLowerCase()),
    ...words(command.search),
  ];
  if (aliases.some((alias) => alias === token)) return 1;
  if (aliases.some((alias) => alias.startsWith(token))) return 2;
  if (label.includes(token)) return 3;
  if (aliases.some((alias) => alias.includes(token))) return 4;
  return null;
}

/** The command's score for the whole query, or null when a token misses. */
export function slashMatchScore(
  command: SlashCommand,
  query: string,
): number | null {
  const tokens = words(query);
  if (tokens.length === 0) return 0;
  let total = 0;
  for (const token of tokens) {
    const score = tokenScore(command, token);
    if (score === null) return null;
    total += score;
  }
  return total;
}

function groupRank(group: SlashCommandGroup): number {
  return SLASH_GROUP_ORDER.indexOf(group);
}

/**
 * The commands to show for `query`, in display (and keyboard) order. Without
 * a query: every top-level command, by group. With one: the matches, the
 * submenus' items included, best group first and best match first within
 * each group, so the first item is always the best match.
 */
export function filterSlashCommands(
  commands: readonly SlashCommand[],
  query: string,
  editor?: Editor | null,
): SlashCommand[] {
  const available = (command: SlashCommand) =>
    !editor || !command.when || command.when(editor);
  const visible = commands.filter(available);
  const indexed = (list: SlashCommand[]) =>
    list.map((command, index) => ({ command, index }));

  if (!query.trim()) {
    return indexed(visible)
      .sort(
        (a, b) =>
          groupRank(a.command.group) - groupRank(b.command.group) ||
          a.index - b.index,
      )
      .map(({ command }) => command);
  }

  const candidates: SlashCommand[] = [];
  for (const command of visible) {
    candidates.push(command);
    for (const child of command.children ?? []) {
      if (available(child)) candidates.push({ ...child, group: command.group });
    }
  }
  const scored = indexed(candidates)
    .map((entry) => ({
      ...entry,
      score: slashMatchScore(entry.command, query),
    }))
    .filter(
      (entry): entry is typeof entry & { score: number } =>
        entry.score !== null,
    );
  const bestByGroup = new Map<SlashCommandGroup, number>();
  for (const entry of scored) {
    const best = bestByGroup.get(entry.command.group);
    if (best === undefined || entry.score < best) {
      bestByGroup.set(entry.command.group, entry.score);
    }
  }
  return scored
    .sort((a, b) => {
      const groupA = bestByGroup.get(a.command.group) ?? 0;
      const groupB = bestByGroup.get(b.command.group) ?? 0;
      return (
        groupA - groupB ||
        groupRank(a.command.group) - groupRank(b.command.group) ||
        a.score - b.score ||
        a.index - b.index
      );
    })
    .map(({ command }) => command);
}

/** The groups of an ordered command list, in the order they first appear. */
export function groupSlashCommands(
  commands: readonly SlashCommand[],
): Array<{ group: SlashCommandGroup; items: SlashCommand[] }> {
  const groups: Array<{ group: SlashCommandGroup; items: SlashCommand[] }> = [];
  for (const command of commands) {
    const last = groups[groups.length - 1];
    if (last && last.group === command.group) last.items.push(command);
    else groups.push({ group: command.group, items: [command] });
  }
  return groups;
}

/** The commands of the open submenu, or the top-level list. */
function visibleCommands(
  commands: readonly SlashCommand[],
  menu: SlashMenuState | null,
  editor: Editor | null,
): SlashCommand[] {
  const query = menu?.query ?? "";
  if (menu?.submenu) {
    const parent = commands.find((command) => command.id === menu.submenu?.id);
    if (parent?.children) {
      const children = parent.children.map((child) => ({
        ...child,
        group: parent.group,
      }));
      return filterSlashCommands(
        children,
        query.slice(menu.submenu.queryStart),
        editor,
      );
    }
  }
  return filterSlashCommands(commands, query, editor);
}

/**
 * The "/" command menu: opens after a slash at a word start, filters as the
 * user types, and takes Arrow keys, Home, End, Enter, Tab and Escape while it
 * is open. A command with children opens a submenu (Enter, Tab or Arrow
 * Right; Arrow Left or Escape goes back).
 */
export function useSlashMenu({
  editor,
  commands,
  canEdit,
  positionAt,
}: Options) {
  const [menu, setMenu] = useState<SlashMenuState | null>(null);
  const menuRef = useRef<SlashMenuState | null>(null);
  menuRef.current = menu;
  const canEditRef = useRef(canEdit);
  canEditRef.current = canEdit;
  const positionAtRef = useRef(positionAt);
  positionAtRef.current = positionAt;
  // Escape closes the menu for this slash; it stays closed while the user
  // keeps typing after it, until the slash goes away.
  const dismissedFromRef = useRef<number | null>(null);

  const filtered = useMemo(
    () => visibleCommands(commands, menu, editor),
    [commands, menu, editor],
  );
  const filteredRef = useRef(filtered);
  filteredRef.current = filtered;

  const parent = useMemo(
    () =>
      menu?.submenu
        ? (commands.find((command) => command.id === menu.submenu?.id) ?? null)
        : null,
    [commands, menu?.submenu],
  );

  const close = useCallback(() => setMenu(null), []);

  const openSubmenu = useCallback((command: SlashCommand) => {
    setMenu((current) =>
      current
        ? {
            ...current,
            selectedIndex: 0,
            submenu: { id: command.id, queryStart: current.query.length },
          }
        : current,
    );
  }, []);

  const back = useCallback(() => {
    setMenu((current) =>
      current?.submenu
        ? { ...current, submenu: null, selectedIndex: 0 }
        : current,
    );
  }, []);

  const run = useCallback(
    (command: SlashCommand) => {
      const current = menuRef.current;
      if (!canEditRef.current() || !editor || !current) return;
      if (command.children && command.children.length > 0) {
        openSubmenu(command);
        return;
      }
      command.run(editor, { from: current.from, to: current.to });
      setMenu(null);
    },
    [editor, openSubmenu],
  );

  const select = useCallback((index: number) => {
    setMenu((current) =>
      current ? { ...current, selectedIndex: index } : current,
    );
  }, []);

  useEffect(() => {
    if (!editor) return;
    const sync = () => {
      if (editor.isDestroyed) return;
      const { state } = editor;
      if (!canEditRef.current() || !state.selection.empty) {
        setMenu(null);
        return;
      }
      const { $from } = state.selection;
      if ($from.parent.type.name === "codeBlock") {
        setMenu(null);
        return;
      }
      const textBefore = state.doc.textBetween(
        $from.start(),
        $from.pos,
        "\n",
        "\0",
      );
      // Spaces are allowed after the first character ("/turn into"), but a
      // slash followed by a space closes the menu.
      const match = /(?:^|\s)\/([^\s/](?:[^/\n]{0,40}?)?)?$/.exec(textBefore);
      if (!match || /\s{2}$/.test(match[1] ?? "")) {
        dismissedFromRef.current = null;
        setMenu(null);
        return;
      }
      const query = match[1] || "";
      const from = $from.pos - query.length - 1;
      if (dismissedFromRef.current === from) return;
      dismissedFromRef.current = null;
      const to = $from.pos;
      const coords = positionAtRef.current(editor, $from.pos);
      setMenu((current) => {
        const sameSlash = current?.from === from;
        const submenu =
          sameSlash &&
          current?.submenu &&
          query.length >= current.submenu.queryStart
            ? current.submenu
            : null;
        return {
          from,
          to,
          query,
          top: coords.top - 2,
          left: coords.left,
          submenu,
          selectedIndex:
            sameSlash &&
            current.query === query &&
            current.submenu?.id === submenu?.id
              ? current.selectedIndex
              : 0,
        };
      });
    };
    editor.on("selectionUpdate", sync);
    editor.on("update", sync);
    return () => {
      editor.off("selectionUpdate", sync);
      editor.off("update", sync);
    };
  }, [editor]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const current = menuRef.current;
      if (!editor || !current || !editor.isFocused) return;
      if (event.isComposing) return;
      const list = filteredRef.current;
      if (list.length === 0 && /\s/.test(current.query)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        if (current.submenu) {
          back();
          return;
        }
        dismissedFromRef.current = current.from;
        setMenu(null);
        return;
      }
      if (event.key === "ArrowLeft" && current.submenu) {
        event.preventDefault();
        back();
        return;
      }
      if (list.length === 0) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        select((current.selectedIndex + step + list.length) % list.length);
        return;
      }
      if (event.key === "Home" || event.key === "End") {
        event.preventDefault();
        select(event.key === "Home" ? 0 : list.length - 1);
        return;
      }
      const command = list[current.selectedIndex] ?? list[0];
      if (event.key === "ArrowRight" && command?.children?.length) {
        event.preventDefault();
        openSubmenu(command);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        if (command) run(command);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [editor, run, select, back, openSubmenu]);

  // Keep the highlighted item inside the filtered list.
  useEffect(() => {
    if (!menu || filtered.length === 0) return;
    if (menu.selectedIndex >= filtered.length) select(0);
  }, [filtered, menu, select]);

  // A query with a space that matches nothing is ordinary text after all.
  const shown =
    menu && filtered.length === 0 && /\s/.test(menu.query) ? null : menu;

  return { menu: shown, filtered, parent, run, select, close, back };
}
