import {
  Archive,
  ArchiveRestore,
  ArrowDownToLine,
  CalendarIcon,
  Menu,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import {
  Fragment,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { Calendar } from "@/components/ui/calendar";
import {
  Command,
  CommandCollection,
  CommandDialog,
  CommandDialogPopup,
  CommandEmpty,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
  CommandPanel,
  CommandSeparator,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Toggle, ToggleGroup } from "@/components/ui/toggle-group";
import { useBulkOperations } from "@/hooks/mutations/task/use-bulk-operations";
import { useGetColumns } from "@/hooks/queries/column/use-get-columns";
import useGetLabelsByWorkspace from "@/hooks/queries/label/use-get-labels-by-workspace";
import useActiveWorkspace from "@/hooks/queries/workspace/use-active-workspace";
import { useLiftToasts } from "@/hooks/use-lift-toasts";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { getColumnIcon } from "@/lib/column";
import { getPriorityLabel } from "@/lib/i18n/domain";
import { resolveLabelColor } from "@/lib/label-color";
import { getPriorityIcon } from "@/lib/priority";
import { blockedWriteMessage } from "@/lib/task-approval/errors";
import { TaskPropertySlotOutlet } from "@/lib/task-property-slots";
import { toast } from "@/lib/toast";
import useBulkSelectionStore from "@/store/bulk-selection";
import useProjectStore from "@/store/project";
import { Button } from "../ui/button";
import { Toolbar, ToolbarGroup, ToolbarSeparator } from "../ui/toolbar";
import { BulkBarFrame } from "./bulk-bar-frame";
import { useBulkAssigneeGroups } from "./use-bulk-assignee-groups";
import { useBulkDelete } from "./use-bulk-delete";
import { useBulkMoveToProject } from "./use-bulk-move-to-project";

type BulkActionItem = {
  value: string;
  label: string;
  icon?: ReactNode;
  onRun: () => void;
};

type BulkActionGroup = {
  value: string;
  label: string;
  items: BulkActionItem[];
};

type BulkDateField = "dueDate" | "startDate";

type BulkToolbarProps = {
  /**
   * The project the selected tasks belong to. Without it the loaded board's
   * project is used; null (a workspace list) leaves out per-project actions.
   */
  projectId?: string | null;
};

function BulkToolbar({ projectId }: BulkToolbarProps = {}) {
  const { t } = useTranslation();
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  useLiftToasts(bar);
  const { selectedTaskIds, clearSelection, selectAll } =
    useBulkSelectionStore();

  const priorityOptions = useMemo(
    () => [
      { value: "urgent", label: getPriorityLabel("urgent") },
      { value: "high", label: getPriorityLabel("high") },
      { value: "medium", label: getPriorityLabel("medium") },
      { value: "low", label: getPriorityLabel("low") },
      { value: "no-priority", label: getPriorityLabel("no-priority") },
    ],
    [],
  );
  const { project: storeProject } = useProjectStore();
  const project =
    projectId === null ||
    (projectId !== undefined && storeProject?.id !== projectId)
      ? undefined
      : storeProject;
  // Outside the board (the spreadsheet) the columns load on their own.
  const { data: projectColumns } = useGetColumns(
    projectId && !project ? projectId : "",
  );
  const statusColumns = useMemo(
    () =>
      project?.columns ??
      (projectColumns ?? []).map((column) => ({
        id: column.slug,
        name: column.name,
        isFinal: column.isFinal,
        icon: column.icon,
        group: column.group,
      })),
    [project?.columns, projectColumns],
  );
  const {
    bulkMoveToBacklog,
    bulkArchive,
    bulkChangeStatus,
    bulkPriority,
    bulkAddLabel,
    bulkRemoveLabel,
    bulkDueDate,
    bulkStartDate,
    bulkUnarchive,
  } = useBulkOperations();
  const { data: workspace } = useActiveWorkspace();
  const { data: workspaceLabels = [] } = useGetLabelsByWorkspace(
    workspace?.id ?? "",
  );
  const { canUpdateTasks, canDeleteTasks, canAssignTasks, canUpdateLabels } =
    useWorkspacePermission();
  const canEdit = canUpdateTasks();
  const canDelete = canDeleteTasks();
  const canAssign = canAssignTasks();
  const canEditLabels = canUpdateLabels();
  const [isActionsOpen, setIsActionsOpen] = useState(false);
  const [isDatePickerOpen, setIsDatePickerOpen] = useState(false);
  const [dateField, setDateField] = useState<BulkDateField>("dueDate");

  const selectedCount = selectedTaskIds.size;

  const uniqueLabels = useMemo(() => {
    const labelMap = new Map<string, (typeof workspaceLabels)[0]>();
    for (const label of workspaceLabels) {
      const existing = labelMap.get(label.name);
      if (!existing || (label.taskId === null && existing.taskId !== null)) {
        labelMap.set(label.name, label);
      }
    }
    return Array.from(labelMap.values());
  }, [workspaceLabels]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTypingContext = Boolean(
        target?.closest(
          "input, textarea, [contenteditable='true'], .ProseMirror",
        ),
      );

      if ((e.metaKey || e.ctrlKey) && e.key === "a") {
        if (isTypingContext) return;
        e.preventDefault();
        selectAll();
      }

      // Escape inside a dialog (the actions palette, a confirmation) closes
      // that dialog only; the selection stays.
      if (
        e.key === "Escape" &&
        !target?.closest('[role="dialog"], [role="alertdialog"]')
      ) {
        e.preventDefault();
        clearSelection();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [selectAll, clearSelection]);

  const handleMoveToBacklog = useCallback(async () => {
    try {
      await bulkMoveToBacklog(Array.from(selectedTaskIds));
      toast.success(
        t("tasks:bulk.moveToBacklogSuccess", { count: selectedCount }),
      );
      clearSelection();
    } catch (_error) {
      toast.error(t("tasks:bulk.moveToBacklogError"));
    }
  }, [bulkMoveToBacklog, selectedTaskIds, selectedCount, clearSelection, t]);

  const handleBulkArchive = useCallback(async () => {
    try {
      await bulkArchive(Array.from(selectedTaskIds));
      toast.success(t("tasks:bulk.archiveSuccess", { count: selectedCount }));
      clearSelection();
      setIsActionsOpen(false);
    } catch (_error) {
      toast.error(t("tasks:bulk.archiveError"));
    }
  }, [bulkArchive, selectedTaskIds, selectedCount, clearSelection, t]);

  const handleBulkChangeStatus = useCallback(
    async (status: string) => {
      try {
        await bulkChangeStatus({
          taskIds: Array.from(selectedTaskIds),
          status,
        });
        toast.success(t("tasks:bulk.updateSuccess", { count: selectedCount }));
        clearSelection();
        setIsActionsOpen(false);
      } catch (error) {
        // A locked task or a column that needs an approval says why.
        toast.error(blockedWriteMessage(error) ?? t("tasks:bulk.updateError"));
      }
    },
    [bulkChangeStatus, selectedTaskIds, selectedCount, clearSelection, t],
  );

  const finishAssigneeAction = useCallback(() => {
    clearSelection();
    setIsActionsOpen(false);
  }, [clearSelection]);
  const assigneeGroups = useBulkAssigneeGroups({
    project,
    workspaceId: workspace?.id ?? "",
    selectedTaskIds,
    enabled: canAssign,
    onDone: finishAssigneeAction,
  });
  const closeActions = useCallback(() => setIsActionsOpen(false), []);
  const { requestDelete, dialog: deleteDialog } = useBulkDelete({
    selectedTaskIds,
    onDone: clearSelection,
  });
  const { groups: moveGroups, dialog: moveDialog } = useBulkMoveToProject({
    workspaceId: workspace?.id ?? "",
    currentProjectId: project?.id ?? projectId ?? null,
    selectedTaskIds,
    enabled: canEdit,
    onPick: closeActions,
    onDone: clearSelection,
  });

  const handleBulkPriority = useCallback(
    async (priority: string) => {
      try {
        await bulkPriority({
          taskIds: Array.from(selectedTaskIds),
          priority,
        });
        toast.success(t("tasks:bulk.updateSuccess", { count: selectedCount }));
        clearSelection();
        setIsActionsOpen(false);
      } catch (_error) {
        toast.error(t("tasks:bulk.updatePriorityError"));
      }
    },
    [bulkPriority, selectedTaskIds, selectedCount, clearSelection, t],
  );

  const handleBulkAddLabel = useCallback(
    async (labelId: string) => {
      try {
        await bulkAddLabel({
          taskIds: Array.from(selectedTaskIds),
          labelId,
        });
        toast.success(
          t("tasks:bulk.addLabelSuccess", { count: selectedCount }),
        );
        clearSelection();
        setIsActionsOpen(false);
      } catch (_error) {
        toast.error(t("tasks:bulk.addLabelError"));
      }
    },
    [bulkAddLabel, selectedTaskIds, selectedCount, clearSelection, t],
  );

  const handleBulkRemoveLabel = useCallback(
    async (labelId: string) => {
      try {
        const result = await bulkRemoveLabel({
          taskIds: Array.from(selectedTaskIds),
          labelId,
        });
        toast.success(
          t("tasks:bulk.removeLabelSuccess", { count: result.updatedCount }),
        );
        clearSelection();
        setIsActionsOpen(false);
      } catch (_error) {
        toast.error(t("tasks:bulk.removeLabelError"));
      }
    },
    [bulkRemoveLabel, selectedTaskIds, clearSelection, t],
  );

  const handleBulkUnarchive = useCallback(async () => {
    try {
      const result = await bulkUnarchive(Array.from(selectedTaskIds));
      if (result.updatedCount === 0) {
        toast.info(t("tasks:bulk.unarchiveNone"));
      } else {
        toast.success(
          t("tasks:bulk.unarchiveSuccess", { count: result.updatedCount }),
        );
      }
      clearSelection();
      setIsActionsOpen(false);
    } catch (_error) {
      toast.error(t("tasks:bulk.unarchiveError"));
    }
  }, [bulkUnarchive, selectedTaskIds, clearSelection, t]);

  const handleBulkDate = useCallback(
    async (date: Date | undefined) => {
      const taskIds = Array.from(selectedTaskIds);
      const value = date?.toISOString() ?? null;
      try {
        if (dateField === "startDate") {
          await bulkStartDate({ taskIds, startDate: value });
        } else {
          await bulkDueDate({ taskIds, dueDate: value });
        }
        toast.success(t("tasks:bulk.updateSuccess", { count: selectedCount }));
        clearSelection();
        setIsDatePickerOpen(false);
      } catch (_error) {
        toast.error(
          dateField === "startDate"
            ? t("tasks:bulk.updateStartDateError")
            : t("tasks:bulk.updateDueDateError"),
        );
      }
    },
    [
      bulkDueDate,
      bulkStartDate,
      dateField,
      selectedTaskIds,
      selectedCount,
      clearSelection,
      t,
    ],
  );

  const groupedItems = useMemo<BulkActionGroup[]>(() => {
    const groups: BulkActionGroup[] = [];
    if (canEdit) {
      groups.push({
        value: "status",
        label: t("tasks:bulk.changeStatus"),
        items: statusColumns.map((col) => ({
          value: `status-${col.id}`,
          label: col.name,
          icon: getColumnIcon(col.id, col.isFinal, col.icon, col.group),
          onRun: () => {
            void handleBulkChangeStatus(col.id);
          },
        })),
      });
    }
    // Never first: the list opens with its first entry picked, and Enter
    // must not delete.
    if (canEdit || canDelete) {
      groups.push({
        value: "actions",
        label: t("tasks:bulk.actions"),
        items: [
          ...(canEdit
            ? [
                {
                  value: "bulk-archive",
                  label: t("tasks:bulk.archive"),
                  icon: <Archive className="h-4 w-4 text-muted-foreground" />,
                  onRun: () => {
                    void handleBulkArchive();
                  },
                },
                {
                  value: "bulk-unarchive",
                  label: t("tasks:bulk.unarchive"),
                  icon: (
                    <ArchiveRestore className="h-4 w-4 text-muted-foreground" />
                  ),
                  onRun: () => {
                    void handleBulkUnarchive();
                  },
                },
              ]
            : []),
          ...(canDelete
            ? [
                {
                  value: "bulk-delete",
                  label: t("tasks:bulk.delete"),
                  icon: <Trash2 className="h-4 w-4 text-muted-foreground" />,
                  onRun: () => {
                    setIsActionsOpen(false);
                    requestDelete();
                  },
                },
              ]
            : []),
        ],
      });
    }
    groups.push(...moveGroups);
    groups.push(...assigneeGroups);
    if (canEdit) {
      groups.push({
        value: "priority",
        label: t("tasks:bulk.setPriority"),
        items: priorityOptions.map((opt) => ({
          value: `priority-${opt.value}`,
          label: opt.label,
          icon: getPriorityIcon(opt.value),
          onRun: () => {
            void handleBulkPriority(opt.value);
          },
        })),
      });
    }
    if (canEditLabels) {
      groups.push({
        value: "label",
        label: t("tasks:bulk.addLabel"),
        items: uniqueLabels.map((label) => ({
          value: `label-${label.id}`,
          label: label.name,
          icon: (
            <span
              className="inline-block w-3 h-3 rounded-full shrink-0"
              style={{
                backgroundColor: resolveLabelColor(label.color),
              }}
            />
          ),
          onRun: () => {
            void handleBulkAddLabel(label.id);
          },
        })),
      });
      groups.push({
        value: "remove-label",
        label: t("tasks:bulk.removeLabel"),
        items: uniqueLabels.map((label) => ({
          value: `remove-label-${label.id}`,
          label: label.name,
          icon: <Tag className="h-3 w-3 text-muted-foreground" />,
          onRun: () => {
            void handleBulkRemoveLabel(label.id);
          },
        })),
      });
    }
    return groups;
  }, [
    canEdit,
    canDelete,
    canEditLabels,
    statusColumns,
    moveGroups,
    assigneeGroups,
    uniqueLabels,
    requestDelete,
    handleBulkArchive,
    handleBulkChangeStatus,
    handleBulkPriority,
    handleBulkAddLabel,
    handleBulkRemoveLabel,
    handleBulkUnarchive,
    priorityOptions,
    t,
  ]);

  if (selectedCount === 0) return null;
  // Nothing the user can do in bulk → no toolbar.
  if (!canEdit && !canDelete && !canAssign && !canEditLabels) return null;

  return (
    <BulkBarFrame ref={setBar}>
      {/* Scrolls on phones; wraps on wider screens when the column is narrow. */}
      <Toolbar className="max-w-full items-center gap-1 overflow-x-auto rounded-xl border-border/80 bg-background px-1.5 py-1 shadow-lg/8 [scrollbar-width:none] md:flex-wrap md:justify-center">
        <ToolbarGroup className="shrink-0 px-1.5">
          <span className="whitespace-nowrap text-sm font-medium text-foreground">
            {t("tasks:bulk.selectedCount", { count: selectedCount })}
          </span>
        </ToolbarGroup>

        {canEdit && (
          <>
            <ToolbarSeparator orientation="vertical" className="my-1 h-5" />
            <ToolbarGroup>
              <Button size="sm" variant="ghost" onClick={handleMoveToBacklog}>
                <ArrowDownToLine className="size-4" />
                {t("tasks:bulk.moveToBacklog")}
              </Button>
            </ToolbarGroup>

            <ToolbarSeparator orientation="vertical" className="my-1 h-5" />
            <ToolbarGroup>
              <Popover
                open={isDatePickerOpen}
                onOpenChange={setIsDatePickerOpen}
              >
                <PopoverTrigger asChild>
                  <Button size="sm" variant="ghost">
                    <CalendarIcon className="size-4" />
                    {t("tasks:bulk.setDates")}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="p-0" align="center">
                  <div className="flex justify-center border-b border-border p-2">
                    <ToggleGroup
                      size="sm"
                      variant="outline"
                      aria-label={t("tasks:bulk.dateField")}
                      value={[dateField]}
                      onValueChange={(values) => {
                        const next = values[0];
                        if (next === "dueDate" || next === "startDate") {
                          setDateField(next);
                        }
                      }}
                    >
                      <Toggle value="startDate" className="px-2 text-xs">
                        {t("tasks:bulk.startDate")}
                      </Toggle>
                      <Toggle value="dueDate" className="px-2 text-xs">
                        {t("tasks:bulk.dueDate")}
                      </Toggle>
                    </ToggleGroup>
                  </div>
                  <Calendar
                    mode="single"
                    onSelect={handleBulkDate}
                    className="w-full bg-popover"
                  />
                  <div className="p-0 border-t border-border">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-full justify-start gap-2 text-muted-foreground hover:text-foreground rounded-none"
                      onClick={() => handleBulkDate(undefined)}
                    >
                      <X className="h-4 w-4" />
                      {dateField === "startDate"
                        ? t("tasks:bulk.clearStartDate")
                        : t("tasks:bulk.clearDueDate")}
                    </Button>
                  </div>
                </PopoverContent>
              </Popover>
            </ToolbarGroup>

            <TaskPropertySlotOutlet
              location="bulkAction"
              projectId={project?.id ?? projectId ?? ""}
              workspaceId={workspace?.id ?? ""}
              props={{
                taskIds: Array.from(selectedTaskIds),
                surface: "board",
                onDone: clearSelection,
              }}
              renderSlot={(node) => (
                <>
                  {/* A slot may show nothing (no estimates set up): then its
                      line would double the next one. */}
                  <ToolbarSeparator
                    orientation="vertical"
                    className="my-1 h-5 has-[+:empty]:hidden"
                  />
                  <ToolbarGroup className="empty:hidden">{node}</ToolbarGroup>
                </>
              )}
            />
          </>
        )}

        {/* On phones the bar scrolls; every action and the way out stay in
            sight at its end. */}
        <div className="-end-1.5 sticky flex shrink-0 items-center gap-1 bg-background pe-1.5 md:contents">
          {groupedItems.length > 0 && (
            <>
              <ToolbarSeparator orientation="vertical" className="my-1 h-5" />
              <ToolbarGroup>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setIsActionsOpen(true)}
                >
                  <Menu className="size-4" />
                  {t("tasks:bulk.actions")}
                </Button>
              </ToolbarGroup>
            </>
          )}

          <ToolbarSeparator orientation="vertical" className="my-1 h-5" />

          <ToolbarGroup>
            <Button
              size="sm"
              variant="ghost"
              onClick={clearSelection}
              aria-label={t("tasks:bulk.clearSelection")}
            >
              <X className="size-4" />
            </Button>
          </ToolbarGroup>
        </div>
      </Toolbar>

      <CommandDialog open={isActionsOpen} onOpenChange={setIsActionsOpen}>
        <CommandDialogPopup instant>
          <Command items={groupedItems}>
            <CommandInput placeholder={t("tasks:bulk.searchActions")} />
            <CommandPanel>
              <CommandEmpty>{t("tasks:bulk.noActionsFound")}</CommandEmpty>
              <CommandList>
                {(group: BulkActionGroup, groupIndex: number) => (
                  <Fragment key={group.value}>
                    <CommandGroup items={group.items}>
                      <CommandGroupLabel>{group.label}</CommandGroupLabel>
                      <CommandCollection>
                        {(item: BulkActionItem) => (
                          <CommandItem
                            key={item.value}
                            value={item.value}
                            onClick={item.onRun}
                            className="gap-1.5 px-3"
                          >
                            <span className="shrink-0">{item.icon}</span>
                            <span className="flex-1 text-sm">{item.label}</span>
                          </CommandItem>
                        )}
                      </CommandCollection>
                    </CommandGroup>
                    {groupIndex < groupedItems.length - 1 && (
                      <CommandSeparator />
                    )}
                  </Fragment>
                )}
              </CommandList>
            </CommandPanel>
          </Command>
        </CommandDialogPopup>
      </CommandDialog>
      {moveDialog}
      {deleteDialog}
    </BulkBarFrame>
  );
}

export default BulkToolbar;
