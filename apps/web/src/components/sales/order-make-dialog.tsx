import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import { useAskedSave } from "@/components/customers/customer-ui";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import { QuantityInput } from "@/components/inventory/pickers";
import { isQuantity } from "@/components/inventory/quantity";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import type {
  MakeSalesOrderLineInput,
  SalesOrder,
  SalesOrderLine,
} from "@/fetchers/sales/orders";
import type { SalesOrderMutations } from "@/hooks/mutations/sales/use-sales-order-mutations";
import { useProductionSettings } from "@/hooks/queries/production/use-work-orders";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useSalesSettings } from "@/hooks/queries/sales/use-sales-setup";
import { useTaskTemplates } from "@/hooks/queries/task-template/use-task-templates";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { lineName, useSalesOrderError, useSalesOrderProblem } from "./order-ui";

type Way = MakeSalesOrderLineInput["as"];

/** The ways a line can be worked on, the likeliest first. */
export function waysToMake(
  order: Pick<SalesOrder, "productionOn" | "purchasingOn">,
  line: Pick<SalesOrderLine, "item" | "fulfilment">,
  /** Whether this person may create work orders at all. */
  workOrders = true,
  /** Whether they may create tasks (a task line needs task:create). */
  tasks = true,
  /** Whether they may read purchase orders (a request needs it). */
  purchases = true,
): Way[] {
  const buys = order.purchasingOn && purchases;
  const ways: Way[] = [
    ...(workOrders && order.productionOn && line.item
      ? (["work_order"] as const)
      : []),
    ...(tasks ? (["task"] as const) : []),
    ...(buys ? (["purchase_request"] as const) : []),
  ];
  return line.fulfilment === "buy" && buys
    ? ["purchase_request", ...ways.filter((way) => way !== "purchase_request")]
    : ways;
}

/** What nobody works on yet, as the first suggestion. */
export function stillToMake(line: SalesOrderLine): string {
  const working = line.work
    .filter((work) => !work.cancelled)
    .reduce((sum, work) => sum + Number(work.quantity), 0);
  const left = Number(line.toShipQuantity) - working;
  // Eight digits hide what binary fractions add.
  return left > 0 ? String(Number(left.toFixed(8))) : "";
}

/** Starts the work for one line: a work order, a task or a request to buy. */
export function SalesOrderMakeDialog({
  workspaceId,
  order,
  line,
  make,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  order: SalesOrder;
  line: SalesOrderLine;
  make: SalesOrderMutations["make"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const describe = useSalesOrderProblem();
  const explain = useSalesOrderError();
  const { canCreateWorkOrders, canCreateTasks, canReadPurchaseOrders } =
    useWorkspacePermission();
  const ways = waysToMake(
    order,
    line,
    canCreateWorkOrders(),
    canCreateTasks(),
    canReadPurchaseOrders(),
  );
  const [as, setAs] = useState<Way>(ways[0] ?? "task");
  const [quantity, setQuantity] = useState("");
  const [projectId, setProjectId] = useState<string | null>(null);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [dueDate, setDueDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const asked = useAskedSave<unknown>((caught) => setError(explain(caught)));
  const submission = useSubmissionKey();

  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens, not when the order refetches under it
  useEffect(() => {
    if (!open) return;
    submission.settle();
    setAs(ways[0] ?? "task");
    setQuantity(stillToMake(line));
    setProjectId(null);
    setTemplateId(null);
    setDueDate(line.dueDate ?? "");
    setError(null);
  }, [open]);

  const { data: projects } = useGetProjects({ workspaceId });
  const templates = useTaskTemplates(workspaceId, projectId ?? "", {
    enabled: open && as === "task",
  });
  const production = useProductionSettings(
    workspaceId,
    open && as === "work_order",
  );
  const sales = useSalesSettings(workspaceId, open && as === "task");
  // The usual project is offered unless the settings are known to have none.
  const mustChoose =
    (as === "work_order" &&
      production.data !== undefined &&
      !production.data.defaultProject) ||
    (as === "task" && sales.data !== undefined && !sales.data.workProjectId);
  const labels: Record<Way, string> = {
    work_order: t("sales:orders.make.workOrder"),
    task: t("sales:orders.make.task"),
    purchase_request: t("sales:orders.make.request"),
  };
  const toasts: Record<Way, string> = {
    work_order: t("sales:orders.toast.workOrderMade"),
    task: t("sales:orders.toast.taskMade"),
    purchase_request: t("sales:orders.toast.requestMade"),
  };

  const submit = () => {
    setError(null);
    const what = {
      as,
      quantity,
      dueDate: dueDate || null,
      ...(as !== "purchase_request" && projectId ? { projectId } : {}),
      ...(as === "task" && projectId && templateId ? { templateId } : {}),
    };
    void asked.save(async (acknowledgedWarnings) => {
      const made = await make.mutateAsync({
        lineId: line.id,
        input: {
          ...what,
          acknowledgedWarnings,
          idempotencyKey: submission.keyFor(JSON.stringify(what)),
        },
      });
      toast.success(toasts[as]);
      onOpenChange(false);
      return made;
    });
  };

  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={onOpenChange}
        title={t("sales:orders.make.title")}
        description={lineName(line)}
        submitLabel={t("sales:orders.make.submit")}
        submitDisabled={!isQuantity(quantity) || (mustChoose && !projectId)}
        pending={make.isPending}
        error={error}
        onSubmit={submit}
      >
        {ways.length > 1 && (
          <FormField id={id("as")} label={t("sales:orders.make.as")}>
            <OptionSelect
              id={id("as")}
              value={as}
              options={ways.map((way) => ({ value: way, label: labels[way] }))}
              onChange={(value) => value && setAs(value as Way)}
            />
          </FormField>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id={id("quantity")}
            label={t("sales:orders.lines.quantity")}
          >
            <QuantityInput
              id={id("quantity")}
              value={quantity}
              unitCode={line.unitCode ?? ""}
              invalid={quantity !== "" && !isQuantity(quantity)}
              onChange={setQuantity}
            />
          </FormField>
          <FormField id={id("due")} label={t("sales:orders.make.due")}>
            <Input
              id={id("due")}
              type="date"
              value={dueDate}
              onChange={(event) => setDueDate(event.target.value)}
            />
          </FormField>
        </div>
        {as !== "purchase_request" && (
          <FormField id={id("project")} label={t("sales:orders.make.project")}>
            <OptionSelect
              id={id("project")}
              value={projectId}
              noneLabel={
                mustChoose
                  ? t("production:orders.create.chooseProject")
                  : t("sales:orders.make.usualProject")
              }
              options={(projects ?? []).map((project) => ({
                value: project.id,
                label: project.name,
              }))}
              onChange={(value) => {
                setProjectId(value);
                setTemplateId(null);
              }}
            />
          </FormField>
        )}
        {as === "task" && (templates.data?.length ?? 0) > 0 && (
          <FormField
            id={id("template")}
            label={t("sales:orders.make.template")}
          >
            <OptionSelect
              id={id("template")}
              value={templateId}
              noneLabel={t("sales:orders.make.noTemplate")}
              options={(templates.data ?? []).map((template) => ({
                value: template.id,
                label: template.name,
              }))}
              onChange={setTemplateId}
            />
          </FormField>
        )}
      </FormDialog>
      <PreflightDialog {...asked.dialogProps} describe={describe} />
    </>
  );
}
