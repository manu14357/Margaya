import { Link } from "@tanstack/react-router";
import { ExternalLink, Package, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import { errorText } from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  ItemSummary,
  SetTaskItemsInput,
  TaskItem,
  TaskItemRole,
} from "@/fetchers/item/item";
import { useSetTaskItems } from "@/hooks/mutations/item/use-item-mutations";
import { useTaskItems } from "@/hooks/queries/item/use-items";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import type { TaskPropertySlotProps } from "@/lib/task-property-slots";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { TASK_ITEM_ROLES, useItemLabels } from "./item-labels";
import { useDescribeItemProblem } from "./item-problems";
import { ItemSearchList } from "./item-search-list";
import { useRevisionLabel } from "./item-ui";

/** The API's limit per task. */
export const MAX_ITEMS_PER_TASK = 50;

type Line = SetTaskItemsInput["items"][number];

/** The request body for the task's current rows, so one change keeps the rest. */
export function linesOf(rows: readonly TaskItem[]): Line[] {
  return rows.map((row) => ({
    itemId: row.item.id,
    quantity: row.quantity,
    unitId: row.unit.id,
    role: row.role,
  }));
}

/**
 * The task sidebar's "Items" property: the parts and materials the task uses
 * or makes, with quantity and role. Linking runs the API's guard: new parts
 * of an open engineering change are refused, and obsolete, draft or
 * superseded items ask to acknowledge a warning first.
 */
export default function TaskItemsProperty({
  task,
  layout,
  workspaceId,
}: TaskPropertySlotProps["sidebar"]) {
  const { t } = useTranslation();
  const labels = useItemLabels();
  const revLabel = useRevisionLabel();
  const describe = useDescribeItemProblem();
  const apps = useWorkspaceApps(workspaceId);
  const { canReadItems, canUpdateTasks } = useWorkspacePermission();
  const readable = apps.isEnabled("items") && canReadItems();
  const taskItems = useTaskItems(workspaceId, task.id, readable);
  const save = useSetTaskItems(workspaceId, task.id);
  const preflight = usePreflight();
  const [open, setOpen] = useState(false);
  const [quantities, setQuantities] = useState<Record<string, string>>({});

  if (!readable) return null;
  const rows = taskItems.data?.items ?? [];
  const editable = canUpdateTasks();
  const stack = layout === "stack";
  if (!editable && rows.length === 0 && !taskItems.isError) return null;

  const send = (lines: Line[]) =>
    void preflight
      .run((acknowledgedWarnings) =>
        save.mutateAsync({ items: lines, acknowledgedWarnings }),
      )
      .catch((caught) =>
        toast.error(errorText(caught, t("items:task.saveError"))),
      );

  const add = (item: ItemSummary) => {
    if (rows.some((row) => row.item.id === item.id)) {
      send(linesOf(rows).filter((line) => line.itemId !== item.id));
      return;
    }
    send([...linesOf(rows), { itemId: item.id, role: "material" }]);
  };
  const remove = (itemId: string) =>
    send(linesOf(rows).filter((line) => line.itemId !== itemId));
  const setRole = (itemId: string, role: TaskItemRole) =>
    send(
      linesOf(rows).map((line) =>
        line.itemId === itemId ? { ...line, role } : line,
      ),
    );
  const commitQuantity = (itemId: string) => {
    const typed = quantities[itemId];
    if (typed === undefined) return;
    const row = rows.find((entry) => entry.item.id === itemId);
    const next = typedDecimal(typed) || null;
    setQuantities((current) => {
      const { [itemId]: _, ...rest } = current;
      return rest;
    });
    if (!row || next === row.quantity) return;
    send(
      linesOf(rows).map((line) =>
        line.itemId === itemId ? { ...line, quantity: next } : line,
      ),
    );
  };

  const summary =
    rows.length === 0
      ? stack
        ? t("items:task.add")
        : t("items:task.chip")
      : stack
        ? rows.map((row) => row.item.number).join(", ")
        : rows.length === 1
          ? (rows[0]?.item.number ?? "")
          : t("items:task.count", { count: rows.length });

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            title={
              rows.length > 0
                ? rows
                    .map((row) => `${row.item.number} · ${row.item.name}`)
                    .join("\n")
                : t("items:task.label")
            }
            className={cn(
              "h-7 justify-start gap-1.5 px-1.5",
              stack && "w-full",
            )}
          >
            <Package aria-hidden className="size-3.5 text-muted-foreground" />
            <span
              className={cn(
                "min-w-0 truncate font-semibold text-xs",
                rows.length === 0 && "text-muted-foreground",
              )}
            >
              {taskItems.isError ? t("items:task.loadError") : summary}
            </span>
            <span className="sr-only">{t("items:task.label")}</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent
          className="w-96 max-w-[calc(100vw-2rem)] p-0"
          align="start"
        >
          {open && (
            <>
              {rows.length > 0 && (
                <ul
                  aria-label={t("items:task.linked")}
                  className="max-h-64 divide-y divide-border/60 overflow-y-auto border-border border-b"
                >
                  {rows.map((row) => (
                    <li key={row.item.id} className="space-y-1.5 px-2 py-2">
                      <div className="flex min-w-0 items-center gap-2 text-xs">
                        <span className="shrink-0 font-mono text-muted-foreground">
                          {row.item.revision
                            ? `${row.item.number} · ${revLabel(row.item.revision)}`
                            : row.item.number}
                        </span>
                        <span className="min-w-0 flex-1 truncate">
                          {row.item.name}
                        </span>
                        <Link
                          to="/dashboard/workspace/$workspaceId/items/item/$itemId"
                          params={{ workspaceId, itemId: row.item.id }}
                          className="rounded p-1 text-muted-foreground hover:bg-accent/50 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                          aria-label={t("items:task.open", {
                            number: row.item.number,
                          })}
                        >
                          <ExternalLink aria-hidden className="size-3.5" />
                        </Link>
                        {editable && (
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            disabled={save.isPending}
                            aria-label={t("items:task.remove", {
                              number: row.item.number,
                            })}
                            title={t("items:task.remove", {
                              number: row.item.number,
                            })}
                            onClick={() => remove(row.item.id)}
                          >
                            <X aria-hidden />
                          </Button>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Input
                          inputMode="decimal"
                          className="h-7 w-24 [&_[data-slot=input]]:h-6.5 [&_[data-slot=input]]:text-xs"
                          aria-label={t("items:task.quantity", {
                            number: row.item.number,
                          })}
                          placeholder={t("items:task.quantityPlaceholder")}
                          disabled={!editable || save.isPending}
                          value={quantities[row.item.id] ?? row.quantity ?? ""}
                          onChange={(event) =>
                            setQuantities((current) => ({
                              ...current,
                              [row.item.id]: event.target.value,
                            }))
                          }
                          onBlur={() => commitQuantity(row.item.id)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              commitQuantity(row.item.id);
                            }
                          }}
                        />
                        <span className="text-muted-foreground text-xs">
                          {row.unit.code}
                        </span>
                        <Select
                          value={row.role}
                          disabled={!editable || save.isPending}
                          onValueChange={(value) =>
                            value && setRole(row.item.id, value as TaskItemRole)
                          }
                        >
                          <SelectTrigger
                            size="sm"
                            className="ms-auto h-7 w-auto min-w-28 text-xs"
                            aria-label={t("items:task.role", {
                              number: row.item.number,
                            })}
                          >
                            <SelectValue>{labels.role[row.role]}</SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            {TASK_ITEM_ROLES.map((role) => (
                              <SelectItem key={role} value={role}>
                                {labels.role[role]}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {editable ? (
                rows.length >= MAX_ITEMS_PER_TASK ? (
                  <p className="px-2 py-2 text-muted-foreground text-xs">
                    {t("items:task.full", { count: MAX_ITEMS_PER_TASK })}
                  </p>
                ) : (
                  <ItemSearchList
                    workspaceId={workspaceId}
                    label={t("items:picker.search")}
                    chosenIds={rows.map((row) => row.item.id)}
                    disabled={save.isPending}
                    onPick={add}
                  />
                )
              ) : rows.length === 0 ? (
                <p className="px-2 py-2 text-muted-foreground text-xs">
                  {t("items:task.none")}
                </p>
              ) : null}
            </>
          )}
        </PopoverContent>
      </Popover>
      <PreflightDialog {...preflight.dialogProps} describe={describe} />
    </>
  );
}
