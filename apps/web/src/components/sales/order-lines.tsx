import { Link } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowUp,
  CircleSlash,
  Hammer,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { CompanyTotal } from "@/components/finance/company-total";
import { useTaxRows } from "@/components/finance/tax-totals";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  MetaLine,
  RecordSection,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import { WorkOrderStatusBadge } from "@/components/production/status";
import { ReasonDialog } from "@/components/purchasing/order-step-dialogs";
import {
  ConfirmStep,
  trimZeros,
  useDay,
} from "@/components/purchasing/quote-ui";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import type {
  SalesOrder,
  SalesOrderLine,
  SalesOrderWork,
} from "@/fetchers/sales/orders";
import type { SalesOrderMutations } from "@/hooks/mutations/sales/use-sales-order-mutations";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { SalesMoney } from "./money";
import { SalesOrderLineDialog } from "./order-line-dialog";
import { SalesOrderMakeDialog } from "./order-make-dialog";
import { can, lineName, PromisedDay, useSalesOrderError } from "./order-ui";
import { PriceTraceNote } from "./price-trace";

// Lines and their amounts line up in columns when the section has room, and
// stack under the line's name when it doesn't.
const COLUMNS =
  "@2xl/lines:grid-cols-[minmax(0,1fr)_7.5rem_8rem_7rem_2rem] @2xl/lines:gap-x-4";

const some = (value: string) => Number(value) > 0;

/** Whether work can be started for a line, as the API decides it. */
export const canMake = (
  order: Pick<SalesOrder, "allowedActions">,
  line: Pick<SalesOrderLine, "kind" | "shipped">,
) => can(order, "make") && line.kind === "item" && !line.shipped;

type Asked = {
  step: "make" | "remove" | "short" | "unshort";
  line: SalesOrderLine;
};

/** The lines of an order: what was ordered, what left and what is made. */
export function SalesOrderLinesSection({
  workspaceId,
  order,
  mutations,
}: {
  workspaceId: string;
  order: SalesOrder;
  mutations: SalesOrderMutations;
}) {
  const { t } = useTranslation();
  const explain = useSalesOrderError();
  const editable = can(order, "edit");
  const [form, setForm] = useState<{ line: SalesOrderLine | null } | null>(
    null,
  );
  const [asked, setAsked] = useState<Asked | null>(null);
  const failed = (caught: unknown) => toast.error(explain(caught));
  const line = asked?.line;
  const step = (name: Asked["step"]) => ({
    open: asked?.step === name,
    onOpenChange: (open: boolean) => !open && setAsked(null),
  });

  const move = (index: number, by: -1 | 1) => {
    const ids = order.lines.map((entry) => entry.id);
    const [id] = ids.splice(index, 1);
    if (!id) return;
    ids.splice(index + by, 0, id);
    mutations.sortLines.mutate(ids, { onError: failed });
  };

  return (
    <RecordSection
      id="sales-order-lines-heading"
      title={t("sales:orders.lines.title")}
      actions={
        can(order, "add_lines") && (
          <Button
            size="xs"
            variant="outline"
            onClick={() => setForm({ line: null })}
          >
            <Plus aria-hidden />
            {t("sales:orders.lines.add")}
          </Button>
        )
      }
    >
      {order.lines.length === 0 ? (
        <SectionEmpty>
          {editable
            ? t("sales:orders.lines.emptyEditable")
            : t("sales:orders.lines.empty")}
        </SectionEmpty>
      ) : (
        <div className="@container/lines overflow-hidden rounded-md border border-border bg-card">
          <div
            aria-hidden
            className={cn(
              "hidden border-border/60 border-b bg-muted/40 px-3 py-1.5 font-medium text-muted-foreground text-xs @2xl/lines:grid",
              COLUMNS,
            )}
          >
            <span>{t("sales:orders.lines.description")}</span>
            <span className="text-end">{t("sales:orders.lines.quantity")}</span>
            <span className="text-end">
              {t("sales:orders.lines.unitPrice")}
            </span>
            <span className="text-end">{t("sales:orders.lines.amount")}</span>
            <span />
          </div>
          <ol className="divide-y divide-border/60">
            {order.lines.map((entry, index) => {
              const actions: ReactNode[] = [];
              const add = (
                key: string,
                icon: ReactNode,
                label: string,
                onClick: () => void,
                destructive = false,
              ) =>
                actions.push(
                  <MenuItem
                    key={key}
                    variant={destructive ? "destructive" : "default"}
                    onClick={onClick}
                  >
                    {icon}
                    {label}
                  </MenuItem>,
                );
              if (editable || can(order, "set_dates")) {
                add(
                  "edit",
                  <Pencil aria-hidden />,
                  editable
                    ? t("sales:orders.lines.edit")
                    : t("sales:orders.lines.editDates"),
                  () => setForm({ line: entry }),
                );
              }
              if (canMake(order, entry)) {
                add(
                  "make",
                  <Hammer aria-hidden />,
                  t("sales:orders.make.action"),
                  () => setAsked({ step: "make", line: entry }),
                );
              }
              if (editable && index > 0) {
                add(
                  "up",
                  <ArrowUp aria-hidden />,
                  t("sales:orders.lines.moveUp"),
                  () => move(index, -1),
                );
              }
              if (editable && index < order.lines.length - 1) {
                add(
                  "down",
                  <ArrowDown aria-hidden />,
                  t("sales:orders.lines.moveDown"),
                  () => move(index, 1),
                );
              }
              if (can(order, "short_close") && entry.kind === "item") {
                if (entry.closedShortAt) {
                  add(
                    "unshort",
                    <RotateCcw aria-hidden />,
                    t("sales:orders.short.open"),
                    () => setAsked({ step: "unshort", line: entry }),
                  );
                } else if (!entry.shipped) {
                  add(
                    "short",
                    <CircleSlash aria-hidden />,
                    t("sales:orders.short.close"),
                    () => setAsked({ step: "short", line: entry }),
                  );
                }
              }
              if (editable) {
                actions.push(<MenuSeparator key="line" />);
                add(
                  "remove",
                  <Trash2 aria-hidden />,
                  t("sales:orders.lines.remove"),
                  () => setAsked({ step: "remove", line: entry }),
                  true,
                );
              }
              return (
                <LineRow
                  key={entry.id}
                  workspaceId={workspaceId}
                  order={order}
                  line={entry}
                  actions={actions}
                />
              );
            })}
          </ol>
          <OrderTotals order={order} />
        </div>
      )}

      {form && (
        <SalesOrderLineDialog
          key={form.line?.id ?? "new"}
          workspaceId={workspaceId}
          order={order}
          line={form.line}
          mutations={mutations}
          open
          onOpenChange={(open) => !open && setForm(null)}
        />
      )}
      {asked?.step === "make" && (
        <SalesOrderMakeDialog
          key={asked.line.id}
          workspaceId={workspaceId}
          order={order}
          line={asked.line}
          make={mutations.make}
          {...step("make")}
        />
      )}
      <ConfirmStep
        {...step("remove")}
        title={t("sales:orders.lines.removeTitle")}
        description={line ? lineName(line) : ""}
        action={t("sales:orders.lines.remove")}
        destructive
        pending={mutations.removeLine.isPending}
        onConfirm={() =>
          line &&
          mutations.removeLine.mutate(line.id, {
            onSuccess: () => {
              toast.success(t("sales:orders.toast.lineRemoved"));
              setAsked(null);
            },
            onError: failed,
          })
        }
      />
      <ConfirmStep
        {...step("unshort")}
        title={t("sales:orders.short.openTitle")}
        description={t("sales:orders.short.openDescription")}
        action={t("sales:orders.short.open")}
        pending={mutations.closeShort.isPending}
        onConfirm={() =>
          line &&
          mutations.closeShort.mutate(
            { lineId: line.id, closedShort: false },
            {
              onSuccess: () => {
                toast.success(t("sales:orders.toast.lineOpened"));
                setAsked(null);
              },
              onError: failed,
            },
          )
        }
      />
      <ReasonDialog
        {...step("short")}
        title={t("sales:orders.short.closeTitle", {
          name: line ? lineName(line) : "",
        })}
        description={t("sales:orders.short.closeDescription")}
        submitLabel={t("sales:orders.short.close")}
        pending={mutations.closeShort.isPending}
        onSubmit={async (reason) => {
          if (!line) return;
          await mutations.closeShort.mutateAsync({
            lineId: line.id,
            closedShort: true,
            reason,
          });
          toast.success(t("sales:orders.toast.lineClosedShort"));
        }}
      />
    </RecordSection>
  );
}

function LineRow({
  workspaceId,
  order,
  line,
  actions,
}: {
  workspaceId: string;
  order: SalesOrder;
  line: SalesOrderLine;
  actions: ReactNode[];
}) {
  const { t } = useTranslation();
  const day = useDay();
  const quantity = useFormatQuantity();
  const { canReadItems } = useWorkspacePermission();
  const label = t("sales:orders.lines.actionsFor", { name: lineName(line) });
  const discount =
    line.discountPercent !== null && Number(line.discountPercent) > 0
      ? t("sales:orders.lines.lessPercent", {
          percent: trimZeros(line.discountPercent),
        })
      : null;
  const waiting = line.kind === "item" && !line.shipped;
  const fulfilments = {
    stock: null,
    make: t("sales:orders.lines.fulfilments.make"),
    buy: t("sales:orders.lines.fulfilments.buy"),
  };
  const progress = [
    line.closedShortAt &&
      (line.closedShortReason
        ? t("sales:orders.lines.closedShortWhy", {
            reason: line.closedShortReason,
          })
        : t("sales:orders.lines.closedShort")),
    some(line.shippedQuantity) &&
      t("sales:orders.lines.shippedOf", {
        shipped: quantity(line.shippedQuantity, null),
        ordered: quantity(line.quantity, line.unitCode),
      }),
    some(line.invoicedQuantity) &&
      t("sales:orders.lines.invoiced", {
        quantity: quantity(line.invoicedQuantity, line.unitCode),
      }),
    waiting &&
      line.availableQuantity !== null &&
      t("sales:orders.lines.available", {
        quantity: quantity(line.availableQuantity, line.unitCode),
      }),
  ].filter(Boolean);

  return (
    <li
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 px-3 py-2.5",
        COLUMNS,
      )}
    >
      <div className="min-w-0 space-y-0.5">
        <p className="break-words font-medium text-sm">{lineName(line)}</p>
        <MetaLine
          className="flex"
          parts={[
            line.item &&
              (canReadItems() ? (
                <Link
                  key="item"
                  to="/dashboard/workspace/$workspaceId/items/item/$itemId"
                  params={{ workspaceId, itemId: line.item.id }}
                  className={cn("font-mono", TEXT_LINK)}
                >
                  {line.item.number}
                </Link>
              ) : (
                <span key="item" className="font-mono">
                  {line.item.number}
                </span>
              )),
            line.customerPartNumber &&
              t("sales:orders.lines.part", { number: line.customerPartNumber }),
            line.taxCode &&
              t("sales:taxes.row", {
                code: line.taxCode,
                rate: trimZeros(line.taxRate),
              }),
            line.kind === "charge"
              ? t("sales:orders.lines.charge")
              : fulfilments[line.fulfilment],
            waiting && line.dueDate && (
              <PromisedDay key="due" date={line.dueDate} late={line.late} />
            ),
            !waiting &&
              line.promisedDate &&
              t("sales:orders.promisedFor", { date: day(line.promisedDate) }),
          ]}
        />
        {progress.length > 0 && <MetaLine parts={progress} className="flex" />}
        {line.note && (
          <p className="whitespace-pre-line break-words text-muted-foreground text-xs">
            {line.note}
          </p>
        )}
        <PriceTraceNote
          trace={line.priceTrace}
          className="block break-words text-muted-foreground text-xs"
        />
        {line.work.map((work) => (
          <WorkLine
            key={work.id}
            workspaceId={workspaceId}
            work={work}
            unitCode={line.unitCode}
          />
        ))}
      </div>

      {/* One line under the name on narrow screens. */}
      <div className="col-span-2 flex flex-wrap items-baseline justify-between gap-x-3 text-sm @2xl/lines:hidden">
        <span className="text-muted-foreground tabular-nums">
          {quantity(line.quantity, line.unitCode)}
          {" × "}
          <SalesMoney
            value={line.unitPrice}
            currency={order.currency}
            decimals={6}
          />
          {discount && ` · ${discount}`}
        </span>
        <SalesMoney
          value={line.amount}
          currency={order.currency}
          className="ms-auto font-medium"
        />
      </div>

      <div className="hidden text-end text-sm tabular-nums @2xl/lines:block">
        {quantity(line.quantity, line.unitCode)}
      </div>
      <div className="hidden text-end text-sm @2xl/lines:block">
        <SalesMoney
          value={line.unitPrice}
          currency={order.currency}
          decimals={6}
        />
        {discount && (
          <div className="text-muted-foreground text-xs">{discount}</div>
        )}
      </div>
      <div className="hidden text-end font-medium text-sm @2xl/lines:block">
        <SalesMoney value={line.amount} currency={order.currency} />
      </div>

      <div className="col-start-2 row-start-1 @2xl/lines:col-start-5">
        {actions.length > 0 && (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={label}
                  title={label}
                />
              }
            >
              <MoreHorizontal aria-hidden />
            </MenuTrigger>
            <MenuPopup align="end">{actions}</MenuPopup>
          </Menu>
        )}
      </div>
    </li>
  );
}

/** A task or work order that makes or buys a line, with its state. */
function WorkLine({
  workspaceId,
  work,
  unitCode,
}: {
  workspaceId: string;
  work: SalesOrderWork;
  unitCode: string | null;
}) {
  const { t } = useTranslation();
  const quantity = useFormatQuantity();
  const { canReadWorkOrders } = useWorkspacePermission();
  const { task, workOrder } = work;
  return (
    <div
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 pt-0.5 text-muted-foreground text-xs",
        work.cancelled && "line-through",
      )}
    >
      <Hammer aria-hidden className="size-3.5 shrink-0" />
      <span className="tabular-nums">{quantity(work.quantity, unitCode)}</span>
      {workOrder &&
        (canReadWorkOrders() ? (
          <Link
            to="/dashboard/workspace/$workspaceId/production/orders/$orderId"
            params={{ workspaceId, orderId: workOrder.id }}
            className={cn("font-mono", TEXT_LINK)}
          >
            {workOrder.number}
          </Link>
        ) : (
          <span className="font-mono">{workOrder.number}</span>
        ))}
      {!workOrder && task && (
        <Link
          to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
          params={{ workspaceId, projectId: task.projectId, taskId: task.id }}
          className={cn("min-w-0 break-words", TEXT_LINK)}
        >
          <span className="font-mono">{task.key}</span> {task.title}
        </Link>
      )}
      {!workOrder && !task && <span>{t("sales:orders.lines.hiddenTask")}</span>}
      {workOrder ? (
        <WorkOrderStatusBadge
          status={
            workOrder.status as Parameters<
              typeof WorkOrderStatusBadge
            >[0]["status"]
          }
        />
      ) : (
        work.done && (
          <Badge variant="success">{t("sales:orders.lines.workDone")}</Badge>
        )
      )}
    </div>
  );
}

/** The lines, the tax, then the total, as the API adds them up. */
function OrderTotals({ order }: { order: SalesOrder }) {
  const { t } = useTranslation();
  const perCode = useTaxRows(order.taxes);
  const row = (label: string, value: string | null, strong = false) => (
    <div className="flex items-baseline justify-between gap-6">
      <dt className={strong ? "font-medium" : "text-muted-foreground"}>
        {label}
      </dt>
      <dd className={strong ? "font-semibold" : undefined}>
        <SalesMoney value={value} currency={order.currency} />
      </dd>
    </div>
  );
  return (
    <dl className="ms-auto w-full max-w-xs space-y-1 border-border/60 border-t px-3 py-2.5 text-sm @2xl/lines:pe-[3.75rem]">
      {!order.pricesHidden && (perCode || Number(order.taxPercent) > 0) && (
        <>
          {row(t("sales:orders.totals.subtotal"), order.subtotal)}
          {perCode
            ? perCode.map((entry) => (
                <Fragment key={entry.key}>
                  {row(entry.label, entry.tax)}
                </Fragment>
              ))
            : row(
                t("sales:orders.totals.tax", {
                  percent: trimZeros(order.taxPercent),
                }),
                order.tax,
              )}
        </>
      )}
      {row(t("sales:orders.totals.total"), order.total, true)}
      <CompanyTotal document={order} />
    </dl>
  );
}
