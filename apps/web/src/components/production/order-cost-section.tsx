import { addDecimal, compareDecimal } from "@margaya/apps";
import { Plus, TriangleAlert, Undo2 } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  errorText,
  LoadError,
  MetaLine,
  RecordSection,
  SectionEmpty,
  SectionList,
  useFormatMinutes,
} from "@/components/maintenance/maintenance-common";
import { formatAmount, PriceInput } from "@/components/purchasing/price";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { OrderCost } from "@/fetchers/production/costs";
import {
  useCostMutations,
  useOrderCost,
} from "@/hooks/queries/production/use-costs";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";

const isZero = (value: string) => compareDecimal(value, "0") === 0;
/** The amounts the API takes: at most 4 decimals, a minus for a credit. */
const isAmount = (value: string) =>
  /^-?\d{1,12}(\.\d{1,4})?$/.test(value) && /[1-9]/.test(value);

/**
 * "Costs" of a work order: what it should cost and what it did. Only for
 * people with cost:read; nobody else asks the API for it.
 */
export function OrderCostSection({
  workspaceId,
  order,
}: {
  workspaceId: string;
  order: { id: string; status: string };
}) {
  const { canReadCosts } = useWorkspacePermission();
  if (!canReadCosts()) return null;
  return <Costs workspaceId={workspaceId} order={order} />;
}

function Costs({
  workspaceId,
  order,
}: {
  workspaceId: string;
  order: { id: string; status: string };
}) {
  const { t } = useTranslation();
  const query = useOrderCost(workspaceId, order.id);
  const { canUpdateWorkOrders } = useWorkspacePermission();
  const [adding, setAdding] = useState(false);
  const settled = order.status === "closed" || order.status === "cancelled";
  const edits = canUpdateWorkOrders() && !settled;
  const { data } = query;

  return (
    <RecordSection
      id="order-costs"
      title={t("production:costs.title")}
      actions={
        edits &&
        data && (
          <Button variant="ghost" size="xs" onClick={() => setAdding(true)}>
            <Plus aria-hidden />
            {t("production:costs.add")}
          </Button>
        )
      }
    >
      {query.isPending ? (
        <Skeleton className="h-48 w-full" />
      ) : query.isError ? (
        <LoadError onRetry={() => void query.refetch()} />
      ) : (
        <CostBody
          workspaceId={workspaceId}
          orderId={order.id}
          data={query.data}
          edits={edits}
          prices={canUpdateWorkOrders()}
        />
      )}
      {data && (
        <AddCostDialog
          workspaceId={workspaceId}
          orderId={order.id}
          currency={data.currency}
          open={adding}
          onOpenChange={setAdding}
        />
      )}
    </RecordSection>
  );
}

function Notice({
  children,
  action,
}: {
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-warning/40 bg-warning/8 px-3 py-2 text-sm">
      <TriangleAlert
        aria-hidden
        className="size-4 shrink-0 text-warning-foreground"
      />
      <span className="min-w-0 flex-1 basis-52">{children}</span>
      {action}
    </div>
  );
}

function CostBody({
  workspaceId,
  orderId,
  data,
  edits,
  prices,
}: {
  workspaceId: string;
  orderId: string;
  data: OrderCost;
  /** Costs may be added and taken back: the order isn't settled. */
  edits: boolean;
  prices: boolean;
}) {
  const { t, i18n } = useTranslation();
  const minutes = useFormatMinutes();
  const quantity = useFormatQuantity();
  const { price } = useCostMutations(workspaceId, orderId);
  const { currency, totals, estimate, unpriced } = data;
  const money = (value: string) =>
    formatAmount(value, currency, i18n.resolvedLanguage);

  // Time that can never get a cost here already has its own notice.
  const waitingTime = data.timePricing === "on" ? unpriced.seconds : 0;
  const missing = waitingTime > 0 || unpriced.items.length > 0;
  // What can't be priced now is only told; the button would do nothing.
  const canPrice =
    prices && (data.timePricing === "on" || unpriced.items.length > 0);
  const addMissing = () =>
    price.mutate(undefined, {
      onSuccess: ({ unpriced: left }) =>
        left.seconds > 0 || left.items.length > 0
          ? toast.warning(t("production:costs.stillUnpriced"))
          : toast.success(t("production:costs.priced")),
      onError: (caught) =>
        toast.error(errorText(caught, t("production:costs.priceError"))),
    });

  const outcome = [
    { label: t("production:costs.toStock"), value: totals.received },
    { label: t("production:costs.variance"), value: totals.variance },
    { label: t("production:costs.writtenOff"), value: totals.writtenOff },
  ].filter((row) => !isZero(row.value));

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {data.timePricing === "other_currency" && (
        <Notice>
          {t("production:costs.otherCurrency", {
            rates: data.ratesCurrency,
            currency,
          })}
        </Notice>
      )}
      {data.timePricing === "costing_off" && (
        <Notice>{t("production:costs.costingOff")}</Notice>
      )}
      {missing && (
        <Notice
          action={
            canPrice && (
              <Button
                variant="outline"
                size="xs"
                loading={price.isPending}
                onClick={addMissing}
              >
                {t("production:costs.price")}
              </Button>
            )
          }
        >
          {[
            waitingTime > 0 &&
              t("production:costs.unpricedTime", {
                time: minutes(Math.max(1, waitingTime / 60)),
              }),
            unpriced.items.length > 0 &&
              t("production:costs.unpricedItems", {
                count: unpriced.items.length,
                items: new Intl.ListFormat(i18n.resolvedLanguage).format(
                  unpriced.items.map((item) =>
                    [item.number, item.revision].filter(Boolean).join(" "),
                  ),
                ),
              }),
          ]
            .filter(Boolean)
            .join(" ")}
        </Notice>
      )}

      <div className="overflow-hidden rounded-md border border-border bg-card">
        <KindTable data={data} />
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-border border-t px-3 py-2.5 sm:grid-cols-4">
          <Figure
            label={t("production:costs.inProgress")}
            value={money(totals.inProgress)}
          />
          {outcome.map((row) => (
            <Figure
              key={row.label}
              label={row.label}
              value={money(row.value)}
            />
          ))}
          {data.unitCost !== null && (
            <Figure
              label={t("production:costs.perPiece")}
              value={formatAmount(
                data.unitCost,
                currency,
                i18n.resolvedLanguage,
                4,
              )}
            />
          )}
        </dl>
      </div>
      {!estimate ? (
        <p className="text-muted-foreground text-xs">
          {t("production:costs.noEstimate")}
        </p>
      ) : (
        estimate.incomplete && (
          <p className="text-muted-foreground text-xs">
            {t("production:costs.incomplete")}
          </p>
        )
      )}

      {data.operations.length > 0 && (
        <Lines title={t("production:costs.operations")}>
          {data.operations.map((operation) => (
            <CostLine
              key={operation.id}
              title={operation.name}
              parts={[
                operation.plannedMinutes !== null &&
                  t("production:costs.planned", {
                    value: minutes(Number(operation.plannedMinutes)),
                  }),
                operation.labourSeconds > 0 &&
                  t("production:costs.worked", {
                    value: minutes(Math.max(1, operation.labourSeconds / 60)),
                  }),
                operation.machineSeconds > 0 &&
                  t("production:costs.machineRan", {
                    value: minutes(Math.max(1, operation.machineSeconds / 60)),
                  }),
                operation.labourSeconds + operation.machineSeconds === 0 &&
                  t("production:costs.noWork"),
                operation.unpricedSeconds > 0 &&
                  !isZero(operation.amount) &&
                  t("production:costs.partUnpriced", {
                    value: minutes(Math.max(1, operation.unpricedSeconds / 60)),
                  }),
              ]}
              amount={
                operation.unpricedSeconds > 0 && isZero(operation.amount)
                  ? null
                  : money(operation.amount)
              }
              planned={
                operation.plannedAmount === null
                  ? null
                  : money(operation.plannedAmount)
              }
            />
          ))}
        </Lines>
      )}
      {data.materials.length > 0 && (
        <Lines title={t("production:costs.materials")}>
          {data.materials.map((line) => (
            <CostLine
              key={line.itemId}
              title={line.name}
              number={[line.number, line.revision].filter(Boolean).join(" ")}
              parts={[
                line.plannedQuantity !== null &&
                  t("production:costs.planned", {
                    value: quantity(line.plannedQuantity, line.unit),
                  }),
                t("production:costs.used", {
                  value: quantity(line.quantity, line.unit),
                }),
                !isZero(line.unpricedQuantity) &&
                  !isZero(line.amount) &&
                  t("production:costs.partUnpriced", {
                    value: quantity(line.unpricedQuantity, line.unit),
                  }),
              ]}
              amount={
                !isZero(line.unpricedQuantity) && isZero(line.amount)
                  ? null
                  : money(line.amount)
              }
              planned={
                line.plannedAmount === null ? null : money(line.plannedAmount)
              }
            />
          ))}
        </Lines>
      )}
      <ManualCosts
        workspaceId={workspaceId}
        orderId={orderId}
        data={data}
        edits={edits}
      />
      <p className="text-muted-foreground text-xs">
        {t("production:costs.projectNote")}
      </p>
    </div>
  );
}

/** Estimate against actual, by kind of cost. */
function KindTable({ data }: { data: OrderCost }) {
  const { t, i18n } = useTranslation();
  const { currency, totals, estimate, unpriced } = data;
  const money = (value: string) =>
    formatAmount(value, currency, i18n.resolvedLanguage);
  const untimed = unpriced.seconds > 0;
  const worked = (kind: "labourSeconds" | "machineSeconds") =>
    data.operations.some((operation) => operation[kind] > 0);
  /** "+$12.00" over the estimate, "−$3.00" under it. */
  const difference = (actual: string, planned: string | null) => {
    if (planned === null) return t("production:costs.none");
    const value = addDecimal(actual, `-${planned}`, 4);
    if (isZero(value)) return money("0");
    return value.startsWith("-")
      ? `−${money(value.slice(1))}`
      : `+${money(value)}`;
  };
  const rows = [
    {
      label: t("production:costs.kinds.labour"),
      planned: estimate?.labour ?? null,
      actual: totals.labour,
      missing: untimed && worked("labourSeconds"),
    },
    {
      label: t("production:costs.kinds.machine"),
      planned: estimate?.machine ?? null,
      actual: totals.machine,
      missing: untimed && worked("machineSeconds"),
    },
    {
      label: t("production:costs.kinds.overhead"),
      planned: estimate?.overhead ?? null,
      actual: totals.overhead,
      // With a rate missing there may be no overhead at all; with time not
      // priced it is left out like the rest.
      missing: untimed && data.timePricing !== "on",
    },
    {
      label: t("production:costs.kinds.material"),
      planned: estimate?.material ?? null,
      actual: totals.material,
      missing: unpriced.items.length > 0,
    },
    // Charged by supplier receipts; left out until there is one.
    ...(isZero(totals.outside)
      ? []
      : [
          {
            label: t("production:costs.kinds.outside"),
            planned: null,
            actual: totals.outside,
            missing: false,
          },
        ]),
    // Never estimated; left out until there is one.
    ...(isZero(totals.other)
      ? []
      : [
          {
            label: t("production:costs.kinds.other"),
            planned: null,
            actual: totals.other,
            missing: false,
          },
        ]),
  ];
  const cell = "px-3 py-1.5 text-right tabular-nums";
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-border border-b text-muted-foreground text-xs">
          <th scope="col" className="px-3 py-1.5 text-left font-medium">
            {t("production:costs.cost")}
          </th>
          <th scope="col" className={cn(cell, "font-medium")}>
            {t("production:costs.estimate")}
          </th>
          <th scope="col" className={cn(cell, "font-medium")}>
            {t("production:costs.actual")}
          </th>
          <th
            scope="col"
            className={cn(cell, "hidden font-medium sm:table-cell")}
          >
            {t("production:costs.difference")}
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          // A zero would read as "cost nothing".
          const none = row.missing && isZero(row.actual);
          return (
            <tr key={row.label}>
              <th scope="row" className="px-3 py-1.5 text-left font-normal">
                {row.label}
              </th>
              <td className={cn(cell, "text-muted-foreground")}>
                {row.planned === null
                  ? t("production:costs.none")
                  : money(row.planned)}
              </td>
              <td className={cn(cell, none && "text-muted-foreground")}>
                {none ? t("production:costs.noCost") : money(row.actual)}
              </td>
              <td
                className={cn(
                  cell,
                  "hidden text-muted-foreground sm:table-cell",
                )}
              >
                {none
                  ? t("production:costs.none")
                  : difference(row.actual, row.planned)}
              </td>
            </tr>
          );
        })}
      </tbody>
      <tfoot>
        <tr className="border-border border-t font-medium">
          <th scope="row" className="px-3 py-2 text-left font-medium">
            {untimed || unpriced.items.length > 0
              ? t("production:costs.totalSoFar")
              : t("production:costs.total")}
          </th>
          <td className={cell}>
            {estimate ? money(estimate.total) : t("production:costs.none")}
          </td>
          <td className={cell}>{money(totals.charged)}</td>
          <td className={cn(cell, "hidden sm:table-cell")}>
            {difference(totals.charged, estimate?.total ?? null)}
          </td>
        </tr>
      </tfoot>
    </table>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="break-words text-muted-foreground text-xs">{label}</dt>
      <dd className="font-medium text-sm tabular-nums">{value}</dd>
    </div>
  );
}

function Lines({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-medium text-muted-foreground text-xs">{title}</h3>
        {action}
      </div>
      {children && <SectionList>{children}</SectionList>}
    </div>
  );
}

/** What it is and how much of it on the left, its cost on the right. */
function CostLine({
  title,
  number,
  parts,
  amount,
  planned,
  action,
}: {
  title: string;
  number?: string;
  parts: ReactNode[];
  /** Null: there is something to pay for, but no cost for it yet. */
  amount: string | null;
  planned: string | null;
  action?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <li className="flex min-h-12 items-center gap-3 px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="break-words font-medium text-[13px]">
          {number && (
            <span className="me-2 font-mono font-normal text-[11px] text-muted-foreground">
              {number}
            </span>
          )}
          {title}
        </p>
        <MetaLine parts={parts} />
      </div>
      <div className="shrink-0 text-right">
        {amount === null ? (
          <p className="text-[13px] text-muted-foreground">
            {t("production:costs.noCost")}
          </p>
        ) : (
          <p className="font-medium text-[13px] tabular-nums">{amount}</p>
        )}
        {planned !== null && (
          <p className="text-muted-foreground text-xs tabular-nums">
            {t("production:costs.ofEstimate", { amount: planned })}
          </p>
        )}
      </div>
      {action}
    </li>
  );
}

type ManualCost = OrderCost["manual"][number];

function ManualCosts({
  workspaceId,
  orderId,
  data,
  edits,
}: {
  workspaceId: string;
  orderId: string;
  data: OrderCost;
  edits: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { remove } = useCostMutations(workspaceId, orderId);
  // Kept while the dialog closes, so its words don't change on the way out.
  const [chosen, setChosen] = useState<ManualCost | null>(null);
  const [asking, setAsking] = useState(false);
  const day = (value: string) =>
    new Intl.DateTimeFormat(i18n.resolvedLanguage, {
      dateStyle: "medium",
      timeZone: "UTC",
    }).format(new Date(`${value}T00:00:00Z`));
  if (data.manual.length === 0 && !edits) return null;

  const takeBack = () => {
    if (!chosen) return;
    remove.mutate(chosen.id, {
      onSuccess: () => {
        toast.success(t("production:costs.removed"));
        setAsking(false);
      },
      onError: (caught) => {
        toast.error(errorText(caught, t("production:costs.removeError")));
        setAsking(false);
      },
    });
  };
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <h3 className="font-medium text-muted-foreground text-xs">
        {t("production:costs.manual")}
      </h3>
      {data.manual.length === 0 ? (
        <SectionEmpty>{t("production:costs.manualNone")}</SectionEmpty>
      ) : (
        <SectionList>
          {data.manual.map((row) => (
            <CostLine
              key={row.id}
              title={row.note ?? ""}
              parts={[day(row.entryDate), row.createdByName]}
              amount={formatAmount(
                row.amount,
                data.currency,
                i18n.resolvedLanguage,
                4,
              )}
              planned={null}
              action={
                edits && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t("production:costs.remove", {
                      note: row.note,
                    })}
                    title={t("production:costs.removeConfirm")}
                    onClick={() => {
                      setChosen(row);
                      setAsking(true);
                    }}
                  >
                    <Undo2 aria-hidden />
                  </Button>
                )
              }
            />
          ))}
        </SectionList>
      )}
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("production:costs.removeTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("production:costs.removeDescription", { note: chosen?.note })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>
              {t("production:costs.cancel")}
            </AlertDialogClose>
            <Button
              variant="destructive"
              loading={remove.isPending}
              onClick={takeBack}
            >
              {t("production:costs.removeConfirm")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function AddCostDialog({
  workspaceId,
  orderId,
  currency,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  orderId: string;
  currency: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { add } = useCostMutations(workspaceId, orderId);
  const submission = useSubmissionKey();
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  // Empty: the workspace's today, which only the server knows for sure.
  const [entryDate, setEntryDate] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setAmount("");
    setNote("");
    setEntryDate("");
    setError(null);
  }, [open]);

  const submit = () => {
    const value = typedDecimal(amount).replace("−", "-");
    if (!isAmount(value)) {
      setError(t("production:costs.amountError"));
      return;
    }
    setError(null);
    const body = {
      amount: value,
      note: note.trim(),
      ...(entryDate ? { entryDate } : {}),
    };
    add.mutate(
      { ...body, idempotencyKey: submission.keyFor(JSON.stringify(body)) },
      {
        onSuccess: () => {
          submission.settle();
          toast.success(t("production:costs.added"));
          onOpenChange(false);
        },
        onError: (caught) => {
          submission.settle(caught);
          setError(errorText(caught, t("production:costs.addError")));
        },
      },
    );
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("production:costs.addTitle")}
      description={t("production:costs.addDescription")}
      submitLabel={t("production:costs.save")}
      dismissLabel={t("production:costs.cancel")}
      submitDisabled={!amount.trim() || !note.trim()}
      pending={add.isPending}
      error={error}
      onSubmit={submit}
      className="sm:max-w-md"
    >
      <FormField id={`${id}-note`} label={t("production:costs.note")}>
        <Input
          id={`${id}-note`}
          value={note}
          maxLength={500}
          placeholder={t("production:costs.notePlaceholder")}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id={`${id}-amount`} label={t("production:costs.amount")}>
          <PriceInput
            id={`${id}-amount`}
            value={amount}
            currency={currency}
            invalid={error !== null}
            onChange={setAmount}
          />
        </FormField>
        <FormField
          id={`${id}-date`}
          label={t("production:costs.date")}
          hint={t("production:costs.dateHint")}
        >
          <Input
            id={`${id}-date`}
            type="date"
            value={entryDate}
            onChange={(event) => setEntryDate(event.target.value)}
          />
        </FormField>
      </div>
    </FormDialog>
  );
}
