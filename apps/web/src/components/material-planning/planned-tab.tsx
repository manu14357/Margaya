import { ClipboardList, Lock, LockOpen, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  EmptyState,
  errorText,
  ListRows,
  ListToolbar,
  LoadError,
  OptionSelect,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { SupplierPicker } from "@/components/purchasing/supplier-picker";
import { FormField } from "@/components/purchasing/supplier-ui";
import { SiteFilter, useSearchText } from "@/components/scheduling/schedule-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import type { PlannedOrder } from "@/fetchers/planning/planning";
import { usePlanningMutations } from "@/hooks/mutations/planning/use-planning-mutations";
import { usePlannedOrders } from "@/hooks/queries/planning/use-planning";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import {
  FieldProblem,
  LastRunLine,
  RefusalLine,
  RunPlanningAction,
  refusalsOf,
  useMadeOrders,
} from "./planning-ui";
import {
  isBadQuantity,
  readQuantity,
  useDay,
  usePlanningWords,
  useQuantity,
} from "./planning-words";

const VIEWS = ["open", "firm", "planned", "converted"] as const;
type View = (typeof VIEWS)[number];

/** Planned orders: firm them so runs keep them, change them, or turn them into orders. */
export function PlannedTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const [q, setQ] = useSearchText(search.q, (value) =>
    onSearchChange({ q: value }),
  );
  const view: View = VIEWS.find((one) => one === search.status) ?? "open";
  const kind =
    search.kind === "make" || search.kind === "buy" ? search.kind : undefined;
  const list = usePlannedOrders(workspaceId, {
    status: view,
    kind,
    siteId: search.siteId,
    q: search.q,
  });
  const permissions = useWorkspacePermission();
  const mayUpdate = permissions.canUpdatePlanning();
  const mayApply = permissions.canApplyPlanning();
  const { convert, updatePlanned, deletePlanned } =
    usePlanningMutations(workspaceId);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [refusals, setRefusals] = useState<ReadonlyMap<string, string>>(
    new Map(),
  );
  const [editing, setEditing] = useState<PlannedOrder | null>(null);
  const rows = list.data?.plannedOrders ?? [];
  const open = rows.filter((row) => row.status !== "converted");
  const chosen = open
    .filter((row) => selected.has(row.id))
    .map((row) => row.id);

  const madeOrders = useMadeOrders(workspaceId);
  const runConvert = (ids: string[]) =>
    convert.mutate(ids, {
      onSuccess: (results) => {
        const made = results.filter(
          (one) => one.outcome === "converted",
        ).length;
        const refused = results.filter((one) => one.outcome !== "converted");
        setRefusals(refusalsOf(results));
        if (made > 0)
          toast.success(
            t("planning:planned.converted", { count: made }),
            madeOrders(results),
          );
        if (refused.length > 0) {
          toast.error(
            refused[0]?.message
              ? t("planning:worklist.refusedWhy", {
                  count: refused.length,
                  message: refused[0].message,
                })
              : t("planning:worklist.refused", { count: refused.length }),
          );
        }
        setSelected(new Set());
      },
      onError: (error) =>
        toast.error(errorText(error, t("planning:worklist.applyFailed"))),
    });
  const firm = (row: PlannedOrder, next: boolean) =>
    updatePlanned.mutate(
      { id: row.id, firm: next },
      {
        onError: (error) =>
          toast.error(errorText(error, t("planning:planned.saveFailed"))),
      },
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <RunPlanningAction workspaceId={workspaceId} />
      <ListToolbar
        trailing={
          mayApply && chosen.length > 0 ? (
            <Button
              size="sm"
              disabled={convert.isPending}
              onClick={() => runConvert(chosen)}
            >
              {t("planning:planned.convertSelected", { count: chosen.length })}
            </Button>
          ) : undefined
        }
      >
        <ToolbarSearch
          value={q}
          onChange={setQ}
          label={t("planning:worklist.search")}
        />
        <OptionSelect
          size="sm"
          label={t("planning:worklist.status")}
          value={view}
          onChange={(next) =>
            onSearchChange({ status: next === "open" ? "" : (next ?? "") })
          }
          options={[
            { value: "open", label: t("planning:planned.viewOpen") },
            { value: "firm", label: t("planning:planned.viewFirm") },
            { value: "planned", label: t("planning:planned.viewPlanned") },
            { value: "converted", label: t("planning:planned.viewConverted") },
          ]}
        />
        <OptionSelect
          size="sm"
          label={t("planning:worklist.kind")}
          noneLabel={t("planning:planned.anyKind")}
          value={kind ?? null}
          onChange={(next) => onSearchChange({ kind: next ?? "" })}
          options={[
            { value: "make", label: t("planning:planned.make") },
            { value: "buy", label: t("planning:planned.buy") },
          ]}
        />
        <SiteFilter
          workspaceId={workspaceId}
          value={search.siteId}
          onChange={(siteId) => onSearchChange({ siteId })}
        />
      </ListToolbar>
      <LastRunLine workspaceId={workspaceId} />
      {list.isPending ? (
        <RowsSkeleton />
      ) : list.isError ? (
        <LoadError onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<ClipboardList aria-hidden />}
          title={t("planning:planned.emptyTitle")}
          description={t("planning:planned.emptyDescription")}
        />
      ) : (
        <ListRows label={t("planning:tabs.planned")}>
          {rows.map((row) => (
            <PlannedRow
              key={row.id}
              row={row}
              selectable={mayApply && row.status !== "converted"}
              selected={selected.has(row.id)}
              refusal={refusals.get(row.id)}
              onSelect={(next) =>
                setSelected((before) => {
                  const after = new Set(before);
                  if (next) after.add(row.id);
                  else after.delete(row.id);
                  return after;
                })
              }
              mayUpdate={mayUpdate && row.status !== "converted"}
              busy={updatePlanned.isPending || deletePlanned.isPending}
              onFirm={(next) => firm(row, next)}
              onEdit={() => setEditing(row)}
              onDelete={() =>
                deletePlanned.mutate(row.id, {
                  onSuccess: () => toast.success(t("planning:planned.deleted")),
                  onError: (error) =>
                    toast.error(
                      errorText(error, t("planning:planned.saveFailed")),
                    ),
                })
              }
            />
          ))}
        </ListRows>
      )}
      {editing && (
        <EditPlannedDialog
          workspaceId={workspaceId}
          row={editing}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function PlannedRow({
  row,
  selectable,
  selected,
  refusal,
  onSelect,
  mayUpdate,
  busy,
  onFirm,
  onEdit,
  onDelete,
}: {
  row: PlannedOrder;
  selectable: boolean;
  selected: boolean;
  /** Why the last try made no order of it. */
  refusal?: string;
  onSelect: (selected: boolean) => void;
  mayUpdate: boolean;
  busy: boolean;
  onFirm: (firm: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const { reason } = usePlanningWords();
  const quantity = useQuantity();
  const day = useDay();
  const status = {
    planned: t("planning:planned.statusPlanned"),
    firm: t("planning:planned.statusFirm"),
    converted: t("planning:planned.statusConverted"),
  }[row.status];
  return (
    <li className="flex min-w-0 items-start gap-2 px-3 py-2 hover:bg-accent/40 sm:px-4">
      {selectable && (
        <Checkbox
          className="mt-1"
          aria-label={t("planning:worklist.select", { item: row.item.number })}
          checked={selected}
          onCheckedChange={(next) => onSelect(next === true)}
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <Badge variant={row.kind === "make" ? "success" : "info"}>
            {row.kind === "make"
              ? t("planning:planned.make")
              : t("planning:planned.buy")}
          </Badge>
          <Badge variant={row.status === "firm" ? "warning" : "outline"}>
            {status}
          </Badge>
          <span className="font-mono text-[11px] text-muted-foreground">
            {row.item.number}
          </span>
          <span className="min-w-0 truncate font-medium text-[13px]">
            {row.item.name}
          </span>
          <span className="text-[13px] tabular-nums">
            {quantity(row.quantity)} {row.item.unit}
          </span>
        </div>
        {row.reason && (
          <p className="text-[13px] text-foreground/90">
            {reason(row.reason, row.kind === "make")}
          </p>
        )}
        <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-muted-foreground text-xs">
          <span>{t("planning:worklist.dueOn", { day: day(row.dueDate) })}</span>
          <span>
            {row.kind === "make"
              ? t("planning:worklist.startBy", { day: day(row.releaseDate) })
              : t("planning:worklist.orderBy", { day: day(row.releaseDate) })}
          </span>
          <span>{row.site.name}</span>
          {row.supplier && <span>{row.supplier.name}</span>}
          {row.order && <span className="font-mono">{row.order.number}</span>}
        </p>
        <RefusalLine message={refusal} />
      </div>
      {mayUpdate && (
        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={busy}
            aria-label={
              row.status === "firm"
                ? t("planning:planned.unfirm")
                : t("planning:planned.firm")
            }
            title={
              row.status === "firm"
                ? t("planning:planned.unfirm")
                : t("planning:planned.firm")
            }
            onClick={() => onFirm(row.status !== "firm")}
          >
            {row.status === "firm" ? (
              <LockOpen aria-hidden />
            ) : (
              <Lock aria-hidden />
            )}
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={busy}
            aria-label={t("planning:planned.edit")}
            title={t("planning:planned.edit")}
            onClick={onEdit}
          >
            <Pencil aria-hidden />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={busy}
            aria-label={t("planning:planned.delete")}
            title={t("planning:planned.delete")}
            onClick={onDelete}
          >
            <Trash2 aria-hidden />
          </Button>
        </div>
      )}
    </li>
  );
}

function EditPlannedDialog({
  workspaceId,
  row,
  onClose,
}: {
  workspaceId: string;
  row: PlannedOrder;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { updatePlanned } = usePlanningMutations(workspaceId);
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const [typed, setTyped] = useState(row.quantity);
  const quantity = readQuantity(typed);
  const [dueDate, setDueDate] = useState(row.dueDate);
  const [supplierId, setSupplierId] = useState<string | null>(
    row.supplier?.id ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  return (
    <FormDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t("planning:planned.editTitle", { item: row.item.number })}
      description={t("planning:planned.editDescription")}
      submitLabel={t("planning:planned.save")}
      pending={updatePlanned.isPending}
      submitDisabled={!(Number(quantity) > 0) || !dueDate}
      error={error}
      className="sm:max-w-md"
      onSubmit={() =>
        updatePlanned.mutate(
          {
            id: row.id,
            ...(quantity && quantity !== row.quantity ? { quantity } : {}),
            ...(dueDate !== row.dueDate ? { dueDate } : {}),
            ...(row.kind === "buy" && supplierId !== (row.supplier?.id ?? null)
              ? { supplierId }
              : {}),
            firm: true,
          },
          {
            onSuccess: onClose,
            onError: (caught) =>
              setError(errorText(caught, t("planning:planned.saveFailed"))),
          },
        )
      }
    >
      <FormField
        id="planned-quantity"
        label={t("planning:planned.quantity", { unit: row.item.unit })}
      >
        <Input
          id="planned-quantity"
          inputMode="decimal"
          value={typed}
          aria-invalid={isBadQuantity(typed) || undefined}
          onChange={(event) => setTyped(event.target.value.trim())}
        />
        {isBadQuantity(typed) && (
          <FieldProblem>{t("planning:common.quantityProblem")}</FieldProblem>
        )}
      </FormField>
      <FormField id="planned-due" label={t("planning:planned.due")}>
        <Input
          id="planned-due"
          type="date"
          value={dueDate}
          required
          onChange={(event) => setDueDate(event.target.value)}
        />
      </FormField>
      {row.kind === "buy" && isEnabled("purchasing") && (
        <FormField id="planned-supplier" label={t("planning:planned.supplier")}>
          <SupplierPicker
            id="planned-supplier"
            workspaceId={workspaceId}
            itemId={row.item.id}
            value={supplierId}
            onChange={(next) => setSupplierId(next)}
            noneLabel={t("planning:planned.noSupplier")}
          />
        </FormField>
      )}
    </FormDialog>
  );
}
