import { addDecimal, compareDecimal, divideDecimal } from "@margaya/apps";
import { ChevronRight } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import { QuantityInput, SitePicker } from "@/components/inventory/pickers";
import { isQuantity, useFormatQuantity } from "@/components/inventory/quantity";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { ItemPickerItem } from "@/fetchers/item-method/item-method";
import type { WorkOrderPriority } from "@/fetchers/production/work-orders";
import { useWorkOrderListMutations } from "@/hooks/mutations/production/use-work-order-mutations";
import { useProductionSettings } from "@/hooks/queries/production/use-work-orders";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useSites } from "@/hooks/queries/site/use-sites";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import {
  OrderItemPicker,
  orNull,
  PRIORITIES,
  useOrderError,
  usePriorityLabels,
} from "./order-ui";

export type OrderStart = {
  /** The item it makes, when the page already says. */
  item?: ItemPickerItem;
  quantity?: string;
  dueDate?: string | null;
  /** The task that becomes the order's card; its project counts. */
  task?: { id: string; key: string; projectId: string };
  /** The order this one makes a part for. */
  parent?: { id: string; number: string; projectId: string };
};

const MAX_SERIES = 100;
const days = (value: string) => /^\d{1,3}$/.test(value) && Number(value) <= 365;

/** How many orders a total splits into; null while the fields are not filled. */
export function seriesCount(total: string, size: string): number | null {
  if (!isQuantity(total) || !isQuantity(size)) return null;
  return Math.ceil(Number(divideDecimal(total, size, 6)));
}

/**
 * Starts work orders: one, or a series that splits a total into equal orders
 * with a due date each. Project and site come from the settings; what most
 * orders don't need is behind "More".
 */
export function OrderCreateDialog({
  workspaceId,
  start,
  open,
  onOpenChange,
  onCreated,
}: {
  workspaceId: string;
  start?: OrderStart;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** One order, or several of a series. */
  onCreated: (orders: { id: string; number: string }[]) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const explain = useOrderError();
  const priorities = usePriorityLabels();
  const format = useFormatQuantity();
  const { create, createSeries } = useWorkOrderListMutations(workspaceId);
  const settings = useProductionSettings(workspaceId, open);
  const sites = useSites(workspaceId);
  const { data: projects } = useGetProjects({ workspaceId });
  const { canInProject } = useWorkspacePermission();
  const submission = useSubmissionKey();

  const [item, setItem] = useState<ItemPickerItem | null>(null);
  const [quantity, setQuantity] = useState("");
  const [projectId, setProjectId] = useState<string | null>(null);
  const [siteId, setSiteId] = useState<string | null>(null);
  const [startDate, setStartDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [series, setSeries] = useState(false);
  const [size, setSize] = useState("");
  const [everyDays, setEveryDays] = useState("7");
  const [leadDays, setLeadDays] = useState("");
  const [more, setMore] = useState(false);
  const [allowance, setAllowance] = useState("");
  const [priority, setPriority] = useState<WorkOrderPriority>("normal");
  const [customerName, setCustomerName] = useState("");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: only on opening
  useEffect(() => {
    if (!open) return;
    submission.settle();
    setItem(start?.item ?? null);
    setQuantity(start?.quantity ?? "");
    setProjectId(start?.parent?.projectId ?? null);
    setSiteId(null);
    setStartDate("");
    setDueDate(start?.dueDate ?? "");
    setSeries(false);
    setSize("");
    setEveryDays("7");
    setLeadDays("");
    setMore(false);
    setAllowance("");
    setPriority("normal");
    setCustomerName("");
    setReference("");
    setNotes("");
    setError(null);
  }, [open]);

  const live = (sites.data ?? []).filter((site) => !site.archivedAt);
  const usualSite =
    settings.data?.defaultSite?.id ??
    (live.length === 1 ? (live[0]?.id ?? null) : null);
  // An order is a new task in its project: only where one may be made.
  const allowed = (projects ?? []).filter((project) =>
    canInProject(project.id, "createTasks"),
  );
  const usualProject =
    settings.data?.defaultProject?.id ??
    (allowed.length === 1 ? (allowed[0]?.id ?? null) : null);
  const chosenProject = projectId ?? usualProject;
  const count = series ? seriesCount(quantity, size) : null;
  const tooMany = count !== null && count > MAX_SERIES;
  const seriesReady =
    !series ||
    (count !== null &&
      !tooMany &&
      days(everyDays) &&
      (!leadDays || days(leadDays)));
  const ready =
    !!item &&
    isQuantity(quantity) &&
    (!!start?.task || !!chosenProject) &&
    seriesReady;

  const submit = () => {
    if (!item || !ready) return;
    setError(null);
    const common = {
      itemId: item.id,
      ...(start?.task ? {} : { projectId: chosenProject ?? undefined }),
      siteId: siteId ?? usualSite ?? undefined,
      priority,
      customerName: orNull(customerName),
      reference: orNull(reference),
      notes: orNull(notes),
    };
    const done = (orders: { id: string; number: string }[]) => {
      toast.success(
        orders.length === 1
          ? t("production:orders.toast.created", {
              number: orders[0]?.number ?? "",
            })
          : t("production:orders.toast.seriesCreated", {
              count: orders.length,
            }),
      );
      onOpenChange(false);
      onCreated(orders);
    };
    const failed = (caught: unknown) => setError(explain(caught));
    if (series) {
      const what = {
        ...common,
        total: quantity,
        size,
        ...(dueDate ? { firstDueDate: dueDate } : {}),
        everyDays: Number(everyDays),
        ...(leadDays ? { leadDays: Number(leadDays) } : {}),
      };
      createSeries.mutate(
        {
          ...what,
          idempotencyKey: submission.keyFor(JSON.stringify(what)),
        },
        { onSuccess: done, onError: failed },
      );
      return;
    }
    const what = {
      ...common,
      quantity,
      ...(allowance ? { scrapAllowance: allowance } : {}),
      startDate: startDate || null,
      dueDate: dueDate || null,
      ...(start?.task ? { taskId: start.task.id } : {}),
      ...(start?.parent ? { parentWorkOrderId: start.parent.id } : {}),
    };
    create.mutate(
      { ...what, idempotencyKey: submission.keyFor(JSON.stringify(what)) },
      { onSuccess: (order) => done([order]), onError: failed },
    );
  };

  // What is left over goes on the last order.
  const last =
    count && count > 1 && !tooMany
      ? addDecimal(quantity, `-${Number(size) * (count - 1)}`)
      : null;
  const uneven = last !== null && compareDecimal(last, size) !== 0;

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        start?.parent
          ? t("production:orders.create.childTitle", {
              number: start.parent.number,
            })
          : t("production:orders.create.title")
      }
      description={
        start?.task
          ? t("production:orders.create.taskDescription", {
              key: start.task.key,
            })
          : t("production:orders.create.description")
      }
      submitLabel={
        count && count > 1
          ? t("production:orders.create.submitSeries", { count })
          : t("production:orders.create.submit")
      }
      submitDisabled={!ready}
      pending={create.isPending || createSeries.isPending}
      error={error}
      onSubmit={submit}
    >
      <FormField
        id={`${baseId}-item`}
        label={t("production:orders.fields.item")}
      >
        <OrderItemPicker
          id={`${baseId}-item`}
          workspaceId={workspaceId}
          value={item}
          onChange={setItem}
        />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={`${baseId}-quantity`}
          label={
            series
              ? t("production:orders.create.total")
              : t("production:orders.fields.quantity")
          }
        >
          <QuantityInput
            id={`${baseId}-quantity`}
            value={quantity}
            onChange={setQuantity}
            unitCode={item?.unit.code}
          />
        </FormField>
        <FormField
          id={`${baseId}-due`}
          label={
            series
              ? t("production:orders.create.firstDue")
              : t("production:orders.fields.dueDate")
          }
        >
          <Input
            id={`${baseId}-due`}
            type="date"
            min={series ? undefined : startDate || undefined}
            value={dueDate}
            onChange={(event) => setDueDate(event.target.value)}
          />
        </FormField>
      </div>
      {!start?.task && (
        <FormField
          id={`${baseId}-project`}
          label={t("production:orders.fields.project")}
          hint={t("production:orders.create.projectHint")}
        >
          <OptionSelect
            id={`${baseId}-project`}
            value={chosenProject}
            onChange={setProjectId}
            // It stays in the list: taking the chosen entry away while the
            // list closes would undo the choice.
            noneLabel={
              usualProject
                ? undefined
                : t("production:orders.create.chooseProject")
            }
            options={allowed.map((project) => ({
              value: project.id,
              label: project.name,
            }))}
          />
        </FormField>
      )}
      {live.length > 1 && (
        <FormField
          id={`${baseId}-site`}
          label={t("production:orders.fields.site")}
          hint={
            siteId || usualSite
              ? undefined
              : t("production:orders.create.siteHint")
          }
        >
          <SitePicker
            id={`${baseId}-site`}
            workspaceId={workspaceId}
            value={siteId ?? usualSite}
            onChange={setSiteId}
          />
        </FormField>
      )}
      {!start?.task && !start?.parent && (
        <div className="space-y-3 rounded-lg border p-3">
          <label
            htmlFor={`${baseId}-series`}
            className="flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-11"
          >
            <Switch
              id={`${baseId}-series`}
              checked={series}
              onCheckedChange={(checked) => setSeries(Boolean(checked))}
            />
            {t("production:orders.create.series")}
          </label>
          {series && (
            <>
              <div className="grid gap-4 sm:grid-cols-3 sm:items-end">
                <FormField
                  id={`${baseId}-size`}
                  label={t("production:orders.create.size")}
                >
                  <QuantityInput
                    id={`${baseId}-size`}
                    value={size}
                    onChange={setSize}
                    unitCode={item?.unit.code}
                  />
                </FormField>
                <FormField
                  id={`${baseId}-every`}
                  label={t("production:orders.create.everyDays")}
                >
                  <Input
                    id={`${baseId}-every`}
                    inputMode="numeric"
                    maxLength={3}
                    value={everyDays}
                    aria-invalid={!days(everyDays) || undefined}
                    onChange={(event) => setEveryDays(event.target.value)}
                  />
                </FormField>
                <FormField
                  id={`${baseId}-lead`}
                  label={t("production:orders.create.leadDays")}
                >
                  <Input
                    id={`${baseId}-lead`}
                    inputMode="numeric"
                    maxLength={3}
                    value={leadDays}
                    aria-invalid={(leadDays && !days(leadDays)) || undefined}
                    onChange={(event) => setLeadDays(event.target.value)}
                  />
                </FormField>
              </div>
              {count !== null && (
                <p
                  role="status"
                  className={cn(
                    "text-muted-foreground text-xs",
                    tooMany && "text-destructive-foreground",
                  )}
                >
                  {tooMany
                    ? t("production:orders.create.tooMany", { max: MAX_SERIES })
                    : uneven && last
                      ? t("production:orders.create.seriesUneven", {
                          count,
                          last: format(last, item?.unit.code),
                        })
                      : t("production:orders.create.seriesEven", { count })}
                </p>
              )}
            </>
          )}
        </div>
      )}
      <div className="space-y-4">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-ms-2"
          aria-expanded={more}
          onClick={() => setMore(!more)}
        >
          <ChevronRight
            aria-hidden
            className={cn("transition-transform", more && "rotate-90")}
          />
          {t("production:orders.create.more")}
        </Button>
        {more && (
          <div className="grid gap-4 sm:grid-cols-2">
            {!series && (
              <>
                <FormField
                  id={`${baseId}-start`}
                  label={t("production:orders.fields.startDate")}
                >
                  <Input
                    id={`${baseId}-start`}
                    type="date"
                    max={dueDate || undefined}
                    value={startDate}
                    onChange={(event) => setStartDate(event.target.value)}
                  />
                </FormField>
                <FormField
                  id={`${baseId}-allowance`}
                  label={t("production:orders.fields.allowance")}
                >
                  <QuantityInput
                    id={`${baseId}-allowance`}
                    value={allowance}
                    onChange={setAllowance}
                    unitCode={item?.unit.code}
                  />
                </FormField>
              </>
            )}
            <FormField
              id={`${baseId}-priority`}
              label={t("production:orders.fields.priority")}
            >
              <OptionSelect
                id={`${baseId}-priority`}
                value={priority}
                onChange={(value) =>
                  setPriority((value ?? "normal") as WorkOrderPriority)
                }
                options={PRIORITIES.map((value) => ({
                  value,
                  label: priorities[value],
                }))}
              />
            </FormField>
            <FormField
              id={`${baseId}-customer`}
              label={t("production:orders.fields.customer")}
            >
              <Input
                id={`${baseId}-customer`}
                maxLength={200}
                value={customerName}
                onChange={(event) => setCustomerName(event.target.value)}
              />
            </FormField>
            <FormField
              id={`${baseId}-reference`}
              label={t("production:orders.fields.reference")}
            >
              <Input
                id={`${baseId}-reference`}
                maxLength={200}
                value={reference}
                onChange={(event) => setReference(event.target.value)}
              />
            </FormField>
            <FormField
              id={`${baseId}-notes`}
              label={t("production:orders.fields.notes")}
              className="sm:col-span-2"
            >
              <Textarea
                id={`${baseId}-notes`}
                rows={3}
                maxLength={2000}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
              />
            </FormField>
          </div>
        )}
      </div>
    </FormDialog>
  );
}
