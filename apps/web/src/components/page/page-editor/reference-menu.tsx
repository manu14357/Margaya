import { CheckSquare, FilePlus } from "lucide-react";
import {
  forwardRef,
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useImperativeHandle,
  useMemo,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Input } from "@/components/ui/input";
import useGlobalSearch from "@/hooks/queries/search/use-global-search";
import { cn } from "@/lib/cn";
import { getInitials } from "@/lib/get-initials";
import {
  type MemberCandidate,
  type PageCandidate,
  type ReferenceItem,
  type ReferenceKind,
  referenceItems,
  type SearchCandidate,
} from "@/lib/pages/page-references";
import PageLogo from "../page-logo";

const SEARCH_DEBOUNCE_MS = 150;
const SEARCH_LIMIT = 6;

export type ReferenceSource = {
  workspaceId: string;
  currentPageId?: string;
  getMembers: () => readonly MemberCandidate[];
  getProjectPages: () => readonly PageCandidate[];
  canCreatePage: () => boolean;
};

function useDebounced(value: string) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const handle = setTimeout(() => setDebounced(value), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(handle);
  }, [value]);
  return debounced;
}

/** The items for `query`: local lists at once, workspace search after a pause. */
export function useReferenceItems(
  source: ReferenceSource,
  query: string,
  kinds: readonly ReferenceKind[],
) {
  const { t } = useTranslation();
  const term = useDebounced(query.trim());
  const pages = useGlobalSearch({
    q: kinds.includes("page") ? term : "",
    type: "pages",
    workspaceId: source.workspaceId,
    limit: SEARCH_LIMIT,
  });
  const tasks = useGlobalSearch({
    q: kinds.includes("task") ? term : "",
    type: "tasks",
    workspaceId: source.workspaceId,
    limit: SEARCH_LIMIT,
  });
  const searchResults = useMemo<SearchCandidate[]>(
    () => [...(pages.data?.results ?? []), ...(tasks.data?.results ?? [])],
    [pages.data, tasks.data],
  );
  const items = referenceItems({
    query,
    kinds,
    members: source.getMembers(),
    projectPages: source.getProjectPages(),
    searchResults,
    currentPageId: source.currentPageId,
    workspaceId: source.workspaceId,
    canCreatePage: source.canCreatePage(),
    untitled: t("pages:list.untitled"),
  });
  const searching =
    Boolean(query.trim()) &&
    (term !== query.trim() || pages.isFetching || tasks.isFetching);
  return { items, searching };
}

export type ReferenceMenuHandle = {
  onKeyDown: (event: KeyboardEvent | ReactKeyboardEvent) => boolean;
};

type ReferenceMenuProps = {
  items: ReferenceItem[];
  searching: boolean;
  onSelect: (item: ReferenceItem) => void;
  /** The listbox's accessible name. */
  label: string;
};

function groupTitle(kind: ReferenceItem["kind"]) {
  switch (kind) {
    case "member":
      return "pages:editor.references.groups.members";
    case "task":
      return "pages:editor.references.groups.tasks";
    default:
      return "pages:editor.references.groups.pages";
  }
}

/** The grouped list: members, pages and tasks, then "Create page". */
export const ReferenceMenu = forwardRef<
  ReferenceMenuHandle,
  ReferenceMenuProps
>(function ReferenceMenu({ items, searching, onSelect, label }, ref) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState(0);
  const untitled = t("pages:list.untitled");
  const itemsKey = items
    .map((item) => `${item.kind}:${"id" in item ? item.id : item.title}`)
    .join("|");

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset when the list changes
  useEffect(() => setSelected(0), [itemsKey]);

  useImperativeHandle(ref, () => ({
    onKeyDown: (event) => {
      if (items.length === 0) return false;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const step = event.key === "ArrowDown" ? 1 : -1;
        setSelected((index) => (index + step + items.length) % items.length);
        return true;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        const item = items[Math.min(selected, items.length - 1)];
        if (item) onSelect(item);
        return true;
      }
      return false;
    },
  }));

  if (items.length === 0) {
    return (
      <div className="margaya-tiptap-slash-empty" role="status">
        {searching
          ? t("pages:editor.references.searching")
          : t("pages:editor.references.empty")}
      </div>
    );
  }

  return (
    <div role="listbox" aria-label={label}>
      {items.map((item, index) => {
        const previous = items[index - 1];
        const kind = item.kind === "create" ? "page" : item.kind;
        const previousKind =
          previous && (previous.kind === "create" ? "page" : previous.kind);
        const showTitle = item.kind !== "create" && kind !== previousKind;
        return (
          <div key={`${item.kind}:${"id" in item ? item.id : item.title}`}>
            {showTitle && (
              <div className="margaya-tiptap-slash-group-title">
                {t(groupTitle(item.kind))}
              </div>
            )}
            <button
              type="button"
              role="option"
              aria-selected={index === selected}
              className={cn(
                "margaya-tiptap-slash-item gap-2",
                index === selected && "is-selected",
              )}
              onMouseEnter={() => setSelected(index)}
              onMouseDown={(event) => {
                event.preventDefault();
                onSelect(item);
              }}
            >
              <ReferenceIcon item={item} />
              <span className="margaya-tiptap-slash-label flex-1 truncate text-left">
                {item.kind === "create"
                  ? t("pages:editor.references.create", { title: item.title })
                  : item.kind === "member"
                    ? item.label
                    : item.kind === "task"
                      ? item.title
                      : item.title.trim() || untitled}
              </span>
              {item.kind === "task" && item.key && (
                <span className="margaya-tiptap-slash-shortcut">
                  {item.key}
                </span>
              )}
              {item.kind === "page" && item.projectName && (
                <span className="margaya-tiptap-slash-shortcut truncate">
                  {item.projectName}
                </span>
              )}
            </button>
          </div>
        );
      })}
    </div>
  );
});

function ReferenceIcon({ item }: { item: ReferenceItem }) {
  if (item.kind === "member") {
    return (
      <Avatar className="size-5">
        <AvatarImage src={item.image ?? ""} alt="" />
        <AvatarFallback className="text-[9px] font-medium">
          {getInitials(item.label)}
        </AvatarFallback>
      </Avatar>
    );
  }
  return (
    <span className="margaya-tiptap-slash-icon" aria-hidden="true">
      {item.kind === "page" ? (
        <PageLogo
          logoKind={item.logoKind}
          logoValue={item.logoValue ?? null}
          className="size-3.5"
        />
      ) : item.kind === "task" ? (
        <CheckSquare className="size-3.5" />
      ) : (
        <FilePlus className="size-3.5" />
      )}
    </span>
  );
}

type ReferencePickerProps = {
  source: ReferenceSource;
  kinds: readonly ReferenceKind[];
  top: number;
  left: number;
  onSelect: (item: ReferenceItem) => void;
  onClose: () => void;
};

/** The slash menu's "Link to page" and "Link to task": a search box and list. */
export function ReferencePicker({
  source,
  kinds,
  top,
  left,
  onSelect,
  onClose,
}: ReferencePickerProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const { items, searching } = useReferenceItems(source, query, kinds);
  const [menu, setMenu] = useState<ReferenceMenuHandle | null>(null);
  const placeholder = kinds.includes("task")
    ? t("pages:editor.references.searchTasks")
    : t("pages:editor.pageLinkPicker.search");

  return (
    <div
      className="margaya-tiptap-slash-menu w-80"
      style={{ top, left, position: "absolute" }}
    >
      <div className="p-1">
        <Input
          size="sm"
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              onClose();
              return;
            }
            if (menu?.onKeyDown(event)) event.preventDefault();
          }}
          onBlur={onClose}
          placeholder={placeholder}
          aria-label={placeholder}
        />
      </div>
      <div className="margaya-tiptap-slash-group">
        <ReferenceMenu
          ref={setMenu}
          items={items}
          searching={searching}
          onSelect={onSelect}
          label={placeholder}
        />
      </div>
    </div>
  );
}
