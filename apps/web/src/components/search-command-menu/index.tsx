import { useNavigate } from "@tanstack/react-router";
import {
  ArrowRight,
  Boxes,
  FileText,
  FolderKanban,
  Hash,
  Inbox,
  IterationCw,
  Layers,
  MessageSquare,
  PenTool,
  Search,
  Users,
  Zap,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  HighlightedSnippet,
  type SearchSnippet,
} from "@/components/shared/highlighted-snippet";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandCollection,
  CommandDialog,
  CommandDialogPopup,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
  CommandPanel,
  CommandSeparator,
} from "@/components/ui/command";
import { shortcuts } from "@/constants/shortcuts";
import useGlobalSearch from "@/hooks/queries/search/use-global-search";
import useActiveWorkspace from "@/hooks/queries/workspace/use-active-workspace";
import { useRegisterShortcuts } from "@/hooks/use-keyboard-shortcuts";
import {
  type PlanningResultType,
  planningResultPath,
} from "@/lib/search-result-path";

type SearchResultItem = {
  id: string;
  title: string;
  description?: string;
  content?: string;
  type:
    | "task"
    | "project"
    | "workspace"
    | "comment"
    | "activity"
    | "page"
    | "whiteboard"
    | PlanningResultType;
  projectName?: string;
  projectId?: string;
  workspaceId?: string;
  taskNumber?: number;
  projectSlug?: string;
  priority?: string;
  status?: string;
  /** For comments and activities: the task they belong to. */
  taskId?: string;
  snippet?: SearchSnippet;
};

type SearchGroup = {
  value: string;
  label: string;
  items: SearchResultItem[];
};

type SearchCommandMenuProps = {
  open: boolean;
  setOpen: (open: boolean) => void;
};

function SearchCommandMenu({ open, setOpen }: SearchCommandMenuProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const { data: workspace } = useActiveWorkspace();
  const navigate = useNavigate();

  const searchEnabled = query.trim().length >= 3;

  const { data: searchResults, isFetching } = useGlobalSearch({
    q: query,
    type: "all",
    workspaceId: workspace?.id,
    limit: 20,
  });

  useRegisterShortcuts({
    shortcuts: {
      [shortcuts.search.prefix]: () => {
        setOpen(true);
      },
    },
  });

  useEffect(() => {
    if (!open) {
      setQuery("");
    }
  }, [open]);

  // This list mixes types and stops at 20; the search page is tasks only,
  // shows more of them and can be shared.
  const openSearchPage = () => {
    if (!workspace?.id) return;
    setOpen(false);
    navigate({
      to: "/dashboard/workspace/$workspaceId/search",
      params: { workspaceId: workspace.id },
      search: { q: query.trim() },
    });
  };

  const handleSelect = (item: SearchResultItem) => {
    setOpen(false);
    setQuery("");

    const planningPath = workspace?.id
      ? planningResultPath(item, workspace.id)
      : null;
    if (planningPath) {
      navigate({ href: planningPath });
      return;
    }

    switch (item.type) {
      case "task":
        if (item.projectId && item.id && workspace?.id) {
          navigate({
            to: "/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId",
            params: {
              workspaceId: workspace.id,
              projectId: item.projectId,
              taskId: item.id,
            },
          });
        }
        break;
      case "project":
        if (item.id && workspace?.id) {
          navigate({
            to: "/dashboard/workspace/$workspaceId/project/$projectId/board",
            params: {
              workspaceId: workspace.id,
              projectId: item.id,
            },
          });
        }
        break;
      case "workspace":
        if (item.id) {
          navigate({
            to: "/dashboard/workspace/$workspaceId",
            params: {
              workspaceId: item.id,
            },
          });
        }
        break;
      case "page":
        if (item.projectId && item.id && workspace?.id) {
          navigate({
            to: "/dashboard/workspace/$workspaceId/project/$projectId/pages/$pageId",
            params: {
              workspaceId: workspace.id,
              projectId: item.projectId,
              pageId: item.id,
            },
          });
        }
        break;
      case "whiteboard":
        if (item.projectId && item.id && workspace?.id) {
          navigate({
            to: "/dashboard/workspace/$workspaceId/project/$projectId/whiteboards/$whiteboardId",
            params: {
              workspaceId: workspace.id,
              projectId: item.projectId,
              whiteboardId: item.id,
            },
          });
        }
        break;
      case "comment":
      case "activity":
        if (item.projectId && item.taskId && workspace?.id) {
          navigate({
            to: "/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId",
            params: {
              workspaceId: workspace.id,
              projectId: item.projectId,
              taskId: item.taskId,
            },
          });
        }
        break;
    }
  };

  const getItemIcon = (type: string) => {
    switch (type) {
      case "task":
        return Hash;
      case "project":
        return FolderKanban;
      case "workspace":
        return Users;
      case "comment":
        return MessageSquare;
      case "activity":
        return Zap;
      case "cycle":
        return IterationCw;
      case "module":
        return Boxes;
      case "view":
        return Layers;
      case "intake":
        return Inbox;
      case "whiteboard":
        return PenTool;
      default:
        return FileText;
    }
  };

  const groupedItems = useMemo<SearchGroup[]>(() => {
    if (!searchEnabled) return [];
    const results = (searchResults?.results ?? []) as SearchResultItem[];
    const grouped = results.reduce(
      (acc: Record<string, SearchResultItem[]>, item: SearchResultItem) => {
        if (!acc[item.type]) acc[item.type] = [];
        acc[item.type].push(item);
        return acc;
      },
      {} as Record<string, SearchResultItem[]>,
    );

    const groupLabel = (type: string) => {
      switch (type as SearchResultItem["type"]) {
        case "task":
          return t("navigation:search.groups.task");
        case "project":
          return t("navigation:search.groups.project");
        case "workspace":
          return t("navigation:search.groups.workspace");
        case "comment":
          return t("navigation:search.groups.comment");
        case "activity":
          return t("navigation:search.groups.activity");
        case "page":
          return t("navigation:search.groups.page");
        case "whiteboard":
          return t("navigation:search.groups.whiteboard");
        case "cycle":
          return t("navigation:projectNav.cycles");
        case "module":
          return t("navigation:projectNav.modules");
        case "view":
          return t("navigation:projectNav.views");
        case "intake":
          return t("navigation:projectNav.intake");
        default:
          return t("navigation:search.groups.fallback");
      }
    };

    return Object.entries(grouped).map(([type, items]) => ({
      value: type,
      label: groupLabel(type),
      items,
    }));
  }, [searchEnabled, searchResults?.results, t]);

  return (
    <CommandDialog open={open} onOpenChange={setOpen}>
      <CommandDialogPopup instant>
        {/* The server already matched the query (titles, task keys such as
            WEB-2, descriptions), so filtering again here would drop results. */}
        <Command
          items={groupedItems}
          filter={null}
          itemToStringValue={(item) => (item as SearchResultItem).title}
        >
          <CommandInput
            placeholder={t("navigation:search.inputPlaceholder")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <CommandPanel>
            <CommandEmpty>
              <div className="text-center py-6">
                <Search className="h-8 w-8 mx-auto mb-2 text-muted-foreground" />
                <p className="text-sm text-muted-foreground">
                  {!searchEnabled
                    ? t("navigation:search.minCharsHint")
                    : isFetching
                      ? t("workspace:search.searching")
                      : t("navigation:commandPalette.empty")}
                </p>
              </div>
            </CommandEmpty>
            <CommandList>
              {(group: SearchGroup, groupIndex: number) => (
                <Fragment key={group.value}>
                  <CommandGroup items={group.items}>
                    <CommandGroupLabel>{group.label}</CommandGroupLabel>
                    <CommandCollection>
                      {(item: SearchResultItem) => {
                        const Icon = getItemIcon(item.type);
                        return (
                          <CommandItem
                            key={`${item.type}-${item.id}`}
                            value={`${item.title} ${item.description || ""} ${item.type} ${item.id}`}
                            onClick={() => handleSelect(item)}
                            className="flex items-start gap-3 py-3"
                            aria-label={`${item.type}: ${item.title}`}
                          >
                            <Icon
                              className="h-4 w-4 mt-0.5 text-muted-foreground flex-shrink-0"
                              aria-hidden="true"
                            />
                            <div className="flex-1 min-w-0">
                              <div className="font-medium text-sm truncate">
                                {item.title}
                              </div>
                              {item.snippet ? (
                                <>
                                  {item.type !== "task" && item.projectName && (
                                    <div className="text-xs text-muted-foreground truncate mt-1">
                                      {item.projectName}
                                    </div>
                                  )}
                                  <HighlightedSnippet
                                    snippet={item.snippet}
                                    className="text-xs text-muted-foreground/80 line-clamp-2 mt-0.5"
                                  />
                                </>
                              ) : item.type === "page" ||
                                item.type === "whiteboard" ? (
                                <>
                                  {item.projectName && (
                                    <div className="text-xs text-muted-foreground truncate mt-1">
                                      {item.projectName}
                                    </div>
                                  )}
                                  {item.content && (
                                    <div className="text-xs text-muted-foreground/80 line-clamp-2 mt-0.5">
                                      {item.content}
                                    </div>
                                  )}
                                </>
                              ) : (
                                item.description && (
                                  <div className="text-xs text-muted-foreground truncate mt-1">
                                    {item.description}
                                  </div>
                                )
                              )}
                            </div>
                          </CommandItem>
                        );
                      }}
                    </CommandCollection>
                  </CommandGroup>
                  {groupIndex < groupedItems.length - 1 && <CommandSeparator />}
                </Fragment>
              )}
            </CommandList>
          </CommandPanel>
          {searchEnabled && workspace?.id ? (
            <CommandFooter>
              <Button size="xs" variant="ghost" onClick={openSearchPage}>
                {t("navigation:search.allTasks")}
                <ArrowRight />
              </Button>
            </CommandFooter>
          ) : null}
        </Command>
      </CommandDialogPopup>
    </CommandDialog>
  );
}

export default SearchCommandMenu;
