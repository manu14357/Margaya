import { Link } from "@tanstack/react-router";
import {
  ArchiveX,
  LogIn,
  LogOut,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  SearchX,
  Trash2,
  Wrench,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import type {
  Tool,
  ToolQuery,
  ToolState,
  ToolStatus,
} from "@/fetchers/tool/tools";
import {
  useDeleteTool,
  useUpdateTool,
} from "@/hooks/mutations/tool/use-tool-mutations";
import { useTools } from "@/hooks/queries/tool/use-tools";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatWhen } from "@/lib/maintenance/datetime";
import { toast } from "@/lib/toast";
import {
  ConfirmDelete,
  EmptyState,
  errorText,
  ListRowLink,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  OptionSelect,
  RowsSkeleton,
  ToolbarSearch,
} from "./maintenance-common";
import {
  CheckInDialog,
  CheckOutDialog,
  ToolFormDialog,
  ToolStateBadge,
  useHolderName,
} from "./tool-dialogs";
import { ToolLifeBadge } from "./tool-life";

const SEARCH_DEBOUNCE_MS = 250;
type StatusFilter = ToolStatus | "all";
type StateFilter = ToolState | "any";

/** The tool crib: every tool, where it is, and who has the ones out. */
export function ToolsTab({
  workspaceId,
  adding,
  onAddingChange,
}: {
  workspaceId: string;
  /** The add dialog; the page's top bar opens it too. */
  adding: boolean;
  onAddingChange: (adding: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const { canUpdateTools, canIssueTools } = useWorkspacePermission();
  const manage = canUpdateTools();
  const issue = canIssueTools();
  const holderName = useHolderName();
  const [status, setStatus] = useState<StatusFilter>("active");
  const [state, setState] = useState<StateFilter>("any");
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text]);
  const query: ToolQuery = {
    status,
    ...(state !== "any" ? { state } : {}),
    ...(q ? { q } : {}),
  };
  const list = useTools(workspaceId, query);
  const items = list.data?.items ?? [];
  const [editing, setEditing] = useState<Tool | null>(null);
  const [lending, setLending] = useState<Tool | null>(null);
  const [returning, setReturning] = useState<Tool | null>(null);
  const [deleting, setDeleting] = useState<Tool | null>(null);
  const update = useUpdateTool();
  const remove = useDeleteTool();

  const setToolStatus = async (tool: Tool, next: ToolStatus) => {
    try {
      await update.mutateAsync({ id: tool.id, input: { status: next } });
      const done = {
        active: t("maintenance:tools.markedActive", { number: tool.number }),
        lost: t("maintenance:tools.markedLost", { number: tool.number }),
        retired: t("maintenance:tools.markedRetired", { number: tool.number }),
      };
      toast.success(done[next]);
    } catch (caught) {
      toast.error(errorText(caught, t("maintenance:tools.statusError")));
    }
  };

  const onDelete = async (tool: Tool) => {
    try {
      await remove.mutateAsync(tool.id);
      setDeleting(null);
      toast.success(t("maintenance:tools.deleted", { number: tool.number }));
    } catch (caught) {
      setDeleting(null);
      toast.error(errorText(caught, t("maintenance:tools.deleteError")));
    }
  };

  const clear = () => {
    setText("");
    setQ("");
    setStatus("active");
    setState("any");
  };
  const filtered = q !== "" || status !== "active" || state !== "any";
  let content: React.ReactNode;
  if (list.isPending) {
    content = <RowsSkeleton />;
  } else if (list.isError) {
    content = <LoadError onRetry={() => void list.refetch()} />;
  } else if (items.length === 0 && state === "out" && q === "") {
    content = (
      <EmptyState
        icon={<Wrench aria-hidden />}
        title={t("maintenance:tools.outEmptyTitle")}
        description={t("maintenance:tools.outEmptyDescription")}
      />
    );
  } else if (items.length === 0 && filtered) {
    content = (
      <EmptyState
        icon={<SearchX aria-hidden />}
        title={t("maintenance:tools.noMatchTitle")}
        description={t("maintenance:tools.noMatchDescription")}
        action={
          <Button variant="ghost" size="sm" onClick={clear}>
            {t("maintenance:common.clearFilters")}
          </Button>
        }
      />
    );
  } else if (items.length === 0) {
    content = (
      <EmptyState
        icon={<Wrench aria-hidden />}
        title={t("maintenance:tools.emptyTitle")}
        description={t("maintenance:tools.emptyDescription")}
        action={
          manage ? (
            <Button size="sm" onClick={() => onAddingChange(true)}>
              <Plus aria-hidden />
              {t("maintenance:tools.add")}
            </Button>
          ) : undefined
        }
      />
    );
  } else {
    content = (
      <>
        <ListRows label={t("maintenance:tabs.tools")}>
          {items.map((tool) => {
            const out = tool.checkout;
            return (
              <li key={tool.id} className="flex min-w-0 items-center">
                <div className="min-w-0 flex-1">
                  <ListRowLink
                    link={
                      <Link
                        to="/dashboard/workspace/$workspaceId/maintenance/tools/$toolId"
                        params={{ workspaceId, toolId: tool.id }}
                      />
                    }
                    number={tool.number}
                    title={tool.name}
                    muted={tool.status !== "active"}
                    meta={
                      <>
                        <ToolStateBadge tool={tool} />
                        <ToolLifeBadge life={tool.life} />
                        <MetaLine
                          parts={[
                            out
                              ? t("maintenance:tools.heldBy", {
                                  name: holderName(out.holder),
                                })
                              : null,
                            out?.dueBackAt
                              ? out.overdue
                                ? t("maintenance:tools.overdueSince", {
                                    when: formatWhen(
                                      out.dueBackAt,
                                      i18n.language,
                                    ),
                                  })
                                : t("maintenance:tools.backBy", {
                                    when: formatWhen(
                                      out.dueBackAt,
                                      i18n.language,
                                    ),
                                  })
                              : null,
                            !out ? tool.location : null,
                            tool.serialNumber ? (
                              <span key="serial" className="font-mono">
                                {tool.serialNumber}
                              </span>
                            ) : null,
                          ]}
                        />
                      </>
                    }
                  />
                </div>
                {(issue || manage) && (
                  <div className="flex shrink-0 items-center gap-1 pe-2 sm:pe-3">
                    {issue && tool.status === "active" && (
                      <Button
                        size="xs"
                        variant="outline"
                        className="hidden sm:inline-flex"
                        onClick={() =>
                          out ? setReturning(tool) : setLending(tool)
                        }
                      >
                        {out
                          ? t("maintenance:tools.checkIn")
                          : t("maintenance:tools.checkOut")}
                      </Button>
                    )}
                    {(manage || tool.status === "active") && (
                      <ToolRowMenu
                        tool={tool}
                        issue={issue}
                        manage={manage}
                        onCheckOut={() => setLending(tool)}
                        onCheckIn={() => setReturning(tool)}
                        onEdit={() => setEditing(tool)}
                        onStatus={(next) => void setToolStatus(tool, next)}
                        onDelete={() => setDeleting(tool)}
                      />
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ListRows>
        {list.data?.truncated && (
          <p className="px-3 py-3 text-muted-foreground text-xs sm:px-4">
            {t("maintenance:tools.truncated")}
          </p>
        )}
      </>
    );
  }

  return (
    <div className="flex min-h-full flex-col">
      <ListToolbar>
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("maintenance:tools.search")}
        />
        <div data-tip="tools.where">
          <OptionSelect
            size="sm"
            label={t("maintenance:tools.stateFilter")}
            value={state}
            onChange={(value) =>
              setState((value as StateFilter | null) ?? "any")
            }
            options={[
              { value: "any", label: t("maintenance:tools.filterAnywhere") },
              { value: "in", label: t("maintenance:tools.filterIn") },
              { value: "out", label: t("maintenance:tools.filterOut") },
              { value: "overdue", label: t("maintenance:tools.filterOverdue") },
            ]}
          />
        </div>
        <OptionSelect
          size="sm"
          label={t("maintenance:tools.statusFilter")}
          value={status}
          onChange={(value) =>
            setStatus((value as StatusFilter | null) ?? "active")
          }
          options={[
            { value: "active", label: t("maintenance:tools.filterActive") },
            { value: "lost", label: t("maintenance:tools.filterLost") },
            { value: "retired", label: t("maintenance:tools.filterRetired") },
            { value: "all", label: t("maintenance:tools.filterAllStatuses") },
          ]}
        />
      </ListToolbar>
      {content}

      <ToolFormDialog
        workspaceId={workspaceId}
        tool={editing}
        open={editing !== null || adding}
        onOpenChange={(open) => {
          if (open) return;
          setEditing(null);
          onAddingChange(false);
        }}
      />
      <CheckOutDialog
        workspaceId={workspaceId}
        tool={lending}
        onOpenChange={(open) => (open ? undefined : setLending(null))}
      />
      <CheckInDialog
        tool={returning}
        onOpenChange={(open) => (open ? undefined : setReturning(null))}
      />
      <ConfirmDelete
        name={deleting?.name ?? ""}
        description={t("maintenance:tools.deleteDescription")}
        open={deleting !== null}
        onOpenChange={(open) => (open ? undefined : setDeleting(null))}
        onConfirm={() => deleting && void onDelete(deleting)}
        pending={remove.isPending}
      />
    </div>
  );
}

/** A tool's "…" menu: hand out or take back, edit, status, delete. */
export function ToolRowMenu({
  tool,
  issue,
  manage,
  onCheckOut,
  onCheckIn,
  onEdit,
  onStatus,
  onDelete,
}: {
  tool: Tool;
  issue: boolean;
  manage: boolean;
  onCheckOut: () => void;
  onCheckIn: () => void;
  onEdit: () => void;
  onStatus: (status: ToolStatus) => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const label = t("maintenance:common.actionsFor", { name: tool.name });
  const out = tool.checkout !== null;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            title={label}
          />
        }
      >
        <MoreHorizontal aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end">
        {issue && tool.status === "active" && (
          <MenuItem onClick={out ? onCheckIn : onCheckOut}>
            {out ? <LogIn aria-hidden /> : <LogOut aria-hidden />}
            {out
              ? t("maintenance:tools.checkIn")
              : t("maintenance:tools.checkOut")}
          </MenuItem>
        )}
        {manage && (
          <>
            <MenuItem onClick={onEdit}>
              <Pencil aria-hidden />
              {t("maintenance:common.edit")}
            </MenuItem>
            {tool.status === "active" ? (
              <>
                <MenuItem disabled={out} onClick={() => onStatus("lost")}>
                  <SearchX aria-hidden />
                  {t("maintenance:tools.markLost")}
                </MenuItem>
                <MenuItem disabled={out} onClick={() => onStatus("retired")}>
                  <ArchiveX aria-hidden />
                  {t("maintenance:tools.retire")}
                </MenuItem>
              </>
            ) : (
              <MenuItem onClick={() => onStatus("active")}>
                <RotateCcw aria-hidden />
                {tool.status === "lost"
                  ? t("maintenance:tools.markFound")
                  : t("maintenance:tools.reactivate")}
              </MenuItem>
            )}
            <MenuSeparator />
            <MenuItem variant="destructive" onClick={onDelete}>
              <Trash2 aria-hidden />
              {t("maintenance:common.delete")}
            </MenuItem>
          </>
        )}
      </MenuPopup>
    </Menu>
  );
}
