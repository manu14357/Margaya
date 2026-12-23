import { Link } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowUp,
  CircleSlash,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { useTaxRows } from "@/components/finance/tax-totals";
import {
  MetaLine,
  RecordSection,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import type { Order, OrderLine } from "@/fetchers/purchasing/orders";
import type { OrderMutations } from "@/hooks/mutations/purchasing/use-order-mutations";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { OrderLineDialog } from "./order-line-dialog";
import { ReasonDialog } from "./order-step-dialogs";
import {
  can,
  DueDay,
  lineTitle,
  useLineQuantity,
  useOrderError,
} from "./order-ui";
import { Money } from "./price";
import { ConfirmStep, trimZeros } from "./quote-ui";
import { TEXT_LINK } from "./supplier-ui";

// Lines and their amounts line up in columns when the section has room, and
// stack under the line's name when it doesn't.
const COLUMNS =
  "@2xl/lines:grid-cols-[minmax(0,1fr)_7.5rem_7rem_7rem_2rem] @2xl/lines:gap-x-4";

/** The lines of an order with the API's totals under them. */
export function OrderLinesSection({
  workspaceId,
  order,
  mutations,
}: {
  workspaceId: string;
  order: Order;
  mutations: OrderMutations;
}) {
  const { t } = useTranslation();
  const explain = useOrderError();
  const editable = can(order, "edit");
  const closable = can(order, "short_close");
  const [form, setForm] = useState<{ line: OrderLine | null } | null>(null);
  const [removing, setRemoving] = useState<OrderLine | null>(null);
  const [closing, setClosing] = useState<OrderLine | null>(null);
  const failed = (caught: unknown) => toast.error(explain(caught));

  const move = (index: number, by: -1 | 1) => {
    const ids = order.lines.map((line) => line.id);
    const [moved] = ids.splice(index, 1);
    if (!moved) return;
    ids.splice(index + by, 0, moved);
    mutations.sortLines.mutate(ids, { onError: failed });
  };
  const reopenLine = (line: OrderLine) =>
    mutations.shortClose.mutate(
      { lineId: line.id, shortClosed: false },
      {
        onSuccess: () => toast.success(t("purchasing:orders.toast.lineOpened")),
        onError: failed,
      },
    );

  return (
    <RecordSection
      id="order-lines-heading"
      title={t("purchasing:orders.lines.title")}
      actions={
        editable && (
          <Button
            size="xs"
            variant="outline"
            onClick={() => setForm({ line: null })}
          >
            <Plus aria-hidden />
            {t("purchasing:orders.lines.add")}
          </Button>
        )
      }
    >
      {order.lines.length === 0 ? (
        <SectionEmpty>
          {editable
            ? t("purchasing:orders.lines.emptyEditable")
            : t("purchasing:orders.lines.empty")}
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
            <span>{t("purchasing:orders.lines.item")}</span>
            <span className="text-end">
              {t("purchasing:orders.lines.quantity")}
            </span>
            <span className="text-end">
              {t("purchasing:orders.lines.unitPrice")}
            </span>
            <span className="text-end">
              {t("purchasing:orders.lines.amount")}
            </span>
            <span />
          </div>
          <ol className="divide-y divide-border/60">
            {order.lines.map((line, index) => (
              <LineRow
                key={line.id}
                workspaceId={workspaceId}
                order={order}
                line={line}
                menu={[
                  ...(editable
                    ? [
                        {
                          id: "edit",
                          icon: Pencil,
                          label: t("purchasing:orders.lines.edit"),
                          onSelect: () => setForm({ line }),
                        },
                        ...(index > 0
                          ? [
                              {
                                id: "up",
                                icon: ArrowUp,
                                label: t("purchasing:orders.lines.up"),
                                onSelect: () => move(index, -1),
                              },
                            ]
                          : []),
                        ...(index < order.lines.length - 1
                          ? [
                              {
                                id: "down",
                                icon: ArrowDown,
                                label: t("purchasing:orders.lines.down"),
                                onSelect: () => move(index, 1),
                              },
                            ]
                          : []),
                      ]
                    : []),
                  ...(closable && !line.complete
                    ? [
                        {
                          id: "short",
                          icon: CircleSlash,
                          label: t("purchasing:orders.lines.closeShort"),
                          onSelect: () => setClosing(line),
                        },
                      ]
                    : []),
                  ...(closable && line.shortClosedAt
                    ? [
                        {
                          id: "reopen",
                          icon: RotateCcw,
                          label: t("purchasing:orders.lines.open"),
                          onSelect: () => reopenLine(line),
                        },
                      ]
                    : []),
                  ...(editable && Number(line.receivedQuantity) === 0
                    ? [
                        {
                          id: "remove",
                          icon: Trash2,
                          label: t("purchasing:orders.lines.remove"),
                          destructive: true,
                          onSelect: () => setRemoving(line),
                        },
                      ]
                    : []),
                ]}
              />
            ))}
          </ol>
          <OrderTotals order={order} />
        </div>
      )}

      {form && (
        <OrderLineDialog
          key={form.line?.id ?? "new"}
          workspaceId={workspaceId}
          order={order}
          line={form.line}
          mutations={mutations}
          open
          onOpenChange={(open) => !open && setForm(null)}
        />
      )}
      <ConfirmStep
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={t("purchasing:orders.lines.removeTitle")}
        description={removing ? lineTitle(removing) : ""}
        action={t("purchasing:orders.lines.remove")}
        destructive
        pending={mutations.removeLine.isPending}
        onConfirm={() =>
          removing &&
          mutations.removeLine.mutate(removing.id, {
            onSuccess: () => {
              toast.success(t("purchasing:orders.toast.lineRemoved"));
              setRemoving(null);
            },
            onError: failed,
          })
        }
      />
      <ReasonDialog
        open={closing !== null}
        onOpenChange={(open) => !open && setClosing(null)}
        title={t("purchasing:orders.lines.closeShortTitle")}
        description={t("purchasing:orders.lines.closeShortDescription", {
          name: closing ? lineTitle(closing) : "",
        })}
        submitLabel={t("purchasing:orders.lines.closeShort")}
        pending={mutations.shortClose.isPending}
        onSubmit={async (reason) => {
          if (!closing) return;
          await mutations.shortClose.mutateAsync({
            lineId: closing.id,
            shortClosed: true,
            reason,
          });
          toast.success(t("purchasing:orders.toast.lineClosedShort"));
        }}
      />
    </RecordSection>
  );
}

type LineAction = {
  id: string;
  icon: typeof Pencil;
  label: string;
  destructive?: boolean;
  onSelect: () => void;
};

function LineRow({
  workspaceId,
  order,
  line,
  menu,
}: {
  workspaceId: string;
  order: Order;
  line: OrderLine;
  menu: readonly LineAction[];
}) {
  const { t } = useTranslation();
  const quantity = useLineQuantity();
  const { canReadItems } = useWorkspacePermission();
  const name = lineTitle(line);
  const released = order.revision > 0;
  const closed = order.status === "closed" || order.status === "cancelled";
  const label = t("purchasing:orders.lines.actionsFor", { name });
  const plain = menu.filter((action) => !action.destructive);
  const destructive = menu.filter((action) => action.destructive);
  const entry = (action: LineAction) => (
    <MenuItem
      key={action.id}
      variant={action.destructive ? "destructive" : "default"}
      onClick={action.onSelect}
    >
      <action.icon aria-hidden />
      {action.label}
    </MenuItem>
  );
  const arrived = (
    <span className="text-muted-foreground text-xs">
      {t("purchasing:orders.lines.received", {
        quantity: quantity(line.receivedQuantity, null),
      })}
    </span>
  );

  return (
    <li
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 px-3 py-2.5",
        COLUMNS,
      )}
    >
      <div className="min-w-0 space-y-0.5">
        <p className="break-words font-medium text-sm">{name}</p>
        <MetaLine
          parts={[
            line.item ? (
              canReadItems() ? (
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
              )
            ) : null,
            line.supplierPartNumber
              ? t("purchasing:orders.lines.part", {
                  number: line.supplierPartNumber,
                })
              : null,
            line.taxCode
              ? t("sales:taxes.row", {
                  code: line.taxCode,
                  rate: trimZeros(line.taxRate),
                })
              : null,
            line.item &&
            line.unitCode &&
            line.unitCode !== line.item.unitCode ? (
              <span key="factor">
                {t("purchasing:orders.lines.factor", {
                  unit: line.unitCode,
                  quantity: quantity(line.conversionFactor, line.item.unitCode),
                })}
              </span>
            ) : null,
            closed || line.complete || !line.dueDate ? null : (
              <DueDay key="due" dueDate={line.dueDate} late={line.late} />
            ),
            line.task ? (
              <Link
                key="task"
                to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
                params={{
                  workspaceId,
                  projectId: line.task.projectId,
                  taskId: line.task.id,
                }}
                className={TEXT_LINK}
              >
                {line.task.key}
              </Link>
            ) : null,
          ]}
        />
        {line.note && (
          <p className="whitespace-pre-line break-words text-muted-foreground text-xs">
            {line.note}
          </p>
        )}
        {line.shortClosedAt && (
          <Badge variant="secondary">
            {t("purchasing:orders.lines.closedShort")}
          </Badge>
        )}
      </div>

      {/* One line under the name on narrow screens. */}
      <div className="col-span-2 flex flex-wrap items-baseline justify-between gap-x-3 text-sm @2xl/lines:hidden">
        <span className="text-muted-foreground tabular-nums">
          {quantity(line.quantity, line.unitCode)}
          {" × "}
          <Money
            value={line.unitPrice}
            currency={order.currency}
            decimals={6}
          />
          {line.setupPrice !== null && Number(line.setupPrice) > 0 && (
            <>
              {" · "}
              {t("purchasing:orders.lines.setup")}{" "}
              <Money value={line.setupPrice} currency={order.currency} />
            </>
          )}
          {released && <> · {arrived}</>}
        </span>
        <Money
          value={line.amount}
          currency={order.currency}
          className="ms-auto font-medium"
        />
      </div>

      <div className="hidden text-end text-sm tabular-nums @2xl/lines:block">
        {quantity(line.quantity, line.unitCode)}
        {released && <div>{arrived}</div>}
      </div>
      <div className="hidden text-end text-sm @2xl/lines:block">
        <Money value={line.unitPrice} currency={order.currency} decimals={6} />
        {line.setupPrice !== null && Number(line.setupPrice) > 0 && (
          <div className="text-muted-foreground text-xs">
            {t("purchasing:orders.lines.setup")}{" "}
            <Money value={line.setupPrice} currency={order.currency} />
          </div>
        )}
      </div>
      <div className="hidden text-end font-medium text-sm @2xl/lines:block">
        <Money value={line.amount} currency={order.currency} />
      </div>

      <div className="col-start-2 row-start-1 @2xl/lines:col-start-5">
        {menu.length > 0 && (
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
            <MenuPopup align="end">
              {plain.map(entry)}
              {plain.length > 0 && destructive.length > 0 && <MenuSeparator />}
              {destructive.map(entry)}
            </MenuPopup>
          </Menu>
        )}
      </div>
    </li>
  );
}

/** Lines, shipping and tax, then the total, as the API adds them up. */
function OrderTotals({ order }: { order: Order }) {
  const { t } = useTranslation();
  const perCode = useTaxRows(order.taxes);
  const some = (value: string | null) => value === null || Number(value) !== 0;
  const extra = some(order.shippingCost) || some(order.taxAmount);
  const row = (label: string, value: string | null, strong = false) => (
    <div className="flex items-baseline justify-between gap-6">
      <dt className={strong ? "font-medium" : "text-muted-foreground"}>
        {label}
      </dt>
      <dd className={strong ? "font-semibold" : undefined}>
        <Money value={value} currency={order.currency} />
      </dd>
    </div>
  );
  return (
    <dl className="ms-auto w-full max-w-xs space-y-1 border-border/60 border-t px-3 py-2.5 text-sm @2xl/lines:pe-[3.75rem]">
      {extra && !order.pricesHidden && (
        <>
          {row(t("purchasing:orders.totals.subtotal"), order.subtotal)}
          {some(order.shippingCost) &&
            row(t("purchasing:orders.totals.shipping"), order.shippingCost)}
          {perCode
            ? perCode.map((entry) => (
                <Fragment key={entry.key}>
                  {row(entry.label, entry.tax)}
                </Fragment>
              ))
            : some(order.taxAmount) &&
              row(t("purchasing:orders.totals.tax"), order.taxAmount)}
        </>
      )}
      {row(t("purchasing:orders.totals.total"), order.total, true)}
    </dl>
  );
}
