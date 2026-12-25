import { Link } from "@tanstack/react-router";
import { PackagePlus, Pencil, Plus, Trash2, TriangleAlert } from "lucide-react";
import { Fragment, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useEditConflict } from "@/components/app-record/edit-conflict";
import { formatQuantity } from "@/components/inventory/quantity";
import {
  LoadError,
  OptionSelect,
  RecordSection,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { Bill, BillLine } from "@/fetchers/finance/bills";
import { getBill } from "@/fetchers/finance/bills";
import type { BillMutations } from "@/hooks/mutations/finance/use-bill-mutations";
import {
  useBill,
  useBillableOrders,
  useBillReceipts,
  usePurchaseTaxCodes,
} from "@/hooks/queries/finance/use-bills";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { Money } from "../price";
import { FormDialog } from "../quote-forms";
import { trimZeros } from "../quote-ui";
import { FormField, orNull, TEXT_LINK } from "../supplier-ui";
import { openLines } from "./bill-create-dialog";
import { useBillError, useBillProblem, useCreditReasonLabels } from "./bill-ui";

type CreditReason = NonNullable<BillLine["creditReason"]>;
const CREDIT_REASONS: CreditReason[] = [
  "returned",
  "not_received",
  "price",
  "fee",
];
const DECIMAL = /^\d{1,12}(\.\d{1,6})?$/;

/** The bill's lines with their match problems and price variance, and totals. */
export function BillLinesSection({
  workspaceId,
  bill,
  editable,
  mutations,
}: {
  workspaceId: string;
  bill: Bill;
  editable: boolean;
  mutations: BillMutations;
}) {
  const { t } = useTranslation();
  const explain = useBillError();
  const { canReadPurchaseOrders } = useWorkspacePermission();
  const [editing, setEditing] = useState<BillLine | "new" | null>(null);
  const [fromOrders, setFromOrders] = useState(false);

  return (
    <RecordSection
      id="bill-lines-heading"
      title={t("purchasing:bills.lines.title")}
      actions={
        editable && (
          <>
            {bill.kind === "bill" && canReadPurchaseOrders() && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setFromOrders(true)}
              >
                <PackagePlus aria-hidden />
                {t("purchasing:bills.lines.fromOrders")}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setEditing("new")}
            >
              <Plus aria-hidden />
              {t("purchasing:bills.lines.add")}
            </Button>
          </>
        )
      }
    >
      {bill.lines.length === 0 ? (
        <SectionEmpty>
          {bill.kind === "credit"
            ? t("purchasing:bills.credit.noLines")
            : t("purchasing:bills.lines.empty")}
        </SectionEmpty>
      ) : (
        <div className="@container/bill overflow-hidden rounded-md border border-border bg-card">
          <div
            aria-hidden
            className="hidden grid-cols-[minmax(0,1fr)_5rem_7rem_7rem_4.5rem] gap-3 border-border/60 border-b px-3 py-2 font-medium text-muted-foreground text-xs @2xl/bill:grid"
          >
            <span>{t("purchasing:bills.lines.line")}</span>
            <span className="text-end">
              {t("purchasing:bills.lines.quantity")}
            </span>
            <span className="text-end">
              {t("purchasing:bills.lines.unitPrice")}
            </span>
            <span className="text-end">
              {t("purchasing:bills.lines.amount")}
            </span>
            <span />
          </div>
          <ol className="divide-y divide-border/60">
            {bill.lines.map((line) => (
              <LineRow
                key={line.id}
                workspaceId={workspaceId}
                bill={bill}
                line={line}
                editable={editable}
                onEdit={() => setEditing(line)}
                onDelete={() =>
                  mutations.deleteLine.mutate(line.id, {
                    onError: (caught) => toast.error(explain(caught)),
                  })
                }
              />
            ))}
          </ol>
          <BillTotals bill={bill} />
        </div>
      )}
      <LineDialog
        workspaceId={workspaceId}
        bill={bill}
        line={editing === "new" ? null : editing}
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        mutations={mutations}
      />
      <FromOrdersDialog
        workspaceId={workspaceId}
        bill={bill}
        open={fromOrders}
        onOpenChange={setFromOrders}
        mutations={mutations}
      />
    </RecordSection>
  );
}

function LineRow({
  workspaceId,
  bill,
  line,
  editable,
  onEdit,
  onDelete,
}: {
  workspaceId: string;
  bill: Bill;
  line: BillLine;
  editable: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { t, i18n } = useTranslation();
  const describe = useBillProblem();
  const reasons = useCreditReasonLabels();
  const quantity = formatQuantity(line.quantity, i18n.language);
  const amount = line.creditReason === "fee" ? `-${line.amount}` : line.amount;
  const problems = line.matchProblems ?? [];
  const variance = line.priceVariance ? Number(line.priceVariance) : 0;
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 px-3 py-2.5 @2xl/bill:grid-cols-[minmax(0,1fr)_5rem_7rem_7rem_4.5rem] @2xl/bill:items-start">
      <div className="min-w-0 space-y-0.5">
        <p className="break-words font-medium text-sm">{line.description}</p>
        <p className="flex flex-wrap gap-x-3 text-muted-foreground text-xs">
          {line.creditReason && (
            <span className="font-medium">{reasons[line.creditReason]}</span>
          )}
          {line.orderId && line.orderNumber && (
            <Link
              to="/dashboard/workspace/$workspaceId/purchasing/orders/$orderId"
              params={{ workspaceId, orderId: line.orderId }}
              className={cn("font-mono", TEXT_LINK)}
            >
              {line.orderNumber}
            </Link>
          )}
          {line.receiptNumber && (
            <span className="font-mono">{line.receiptNumber}</span>
          )}
          {line.itemNumber && (
            <span className="font-mono">{line.itemNumber}</span>
          )}
          {line.taxCode && (
            <span>
              {t("purchasing:bills.lines.tax", {
                code: line.taxCode,
                rate: trimZeros(line.taxRate),
              })}
            </span>
          )}
        </p>
        {line.receiptPrice !== null && line.creditReason !== "not_received" && (
          <p className="text-muted-foreground text-xs">
            {t("purchasing:bills.lines.receiptPrice")}{" "}
            <Money
              value={line.receiptPrice}
              currency={bill.currency}
              decimals={6}
            />
            {variance !== 0 && line.priceVariance && (
              <>
                {" · "}
                {t("purchasing:bills.lines.variance")}{" "}
                <Money
                  value={line.priceVariance}
                  currency={bill.currency}
                  className={
                    variance > 0
                      ? "text-warning-foreground"
                      : "text-success-foreground"
                  }
                />
              </>
            )}
          </p>
        )}
        {problems.length > 0 && (
          <ul className="space-y-0.5">
            {problems.map((problem) => (
              <li
                key={problem.code}
                className="flex items-start gap-1.5 text-warning-foreground text-xs"
              >
                <TriangleAlert
                  aria-hidden
                  className="mt-px size-3.5 shrink-0"
                />
                {describe(problem, bill.currency)}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="col-start-1 flex flex-wrap items-baseline justify-between gap-x-3 text-sm @2xl/bill:hidden">
        <span className="text-muted-foreground tabular-nums">
          {quantity} ×{" "}
          <Money value={line.unitPrice} currency={bill.currency} decimals={6} />
        </span>
        <Money
          value={amount}
          currency={bill.currency}
          className="ms-auto font-medium"
        />
      </div>
      <div className="hidden text-end text-sm tabular-nums @2xl/bill:block">
        {quantity}
      </div>
      <div className="hidden text-end text-sm @2xl/bill:block">
        <Money value={line.unitPrice} currency={bill.currency} decimals={6} />
      </div>
      <div className="hidden text-end font-medium text-sm @2xl/bill:block">
        <Money value={amount} currency={bill.currency} />
      </div>
      <div className="col-start-2 row-start-1 @2xl/bill:col-start-5">
        {editable && (
          <div className="flex items-center justify-end">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("purchasing:bills.lines.editLine", {
                line: line.description,
              })}
              title={t("purchasing:bills.lines.edit")}
              onClick={onEdit}
            >
              <Pencil aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("purchasing:bills.lines.deleteLine", {
                line: line.description,
              })}
              title={t("purchasing:bills.lines.delete")}
              onClick={onDelete}
            >
              <Trash2 aria-hidden />
            </Button>
          </div>
        )}
      </div>
    </li>
  );
}

function BillTotals({ bill }: { bill: Bill }) {
  const { t } = useTranslation();
  const credits = bill.credits.filter((one) => one.status === "approved");
  const row = (label: string, value: string, strong = false) => (
    <div className="flex items-baseline justify-between gap-6">
      <dt className={strong ? "font-medium" : "text-muted-foreground"}>
        {label}
      </dt>
      <dd className={strong ? "font-semibold" : undefined}>
        <Money value={value} currency={bill.currency} />
      </dd>
    </div>
  );
  return (
    <dl className="ms-auto w-full max-w-xs space-y-1 border-border/60 border-t px-3 py-2.5 text-sm">
      {row(t("purchasing:bills.totals.subtotal"), bill.subtotal)}
      {bill.taxes.map((tax) => (
        <div
          key={`${tax.taxCodeId}-${tax.taxRate}`}
          className="flex items-baseline justify-between gap-6"
        >
          <dt className="text-muted-foreground">
            {t("purchasing:bills.totals.tax", {
              code: tax.code ?? "",
              rate: trimZeros(tax.taxRate),
            })}
          </dt>
          <dd>
            <Money value={tax.tax} currency={bill.currency} />
          </dd>
        </div>
      ))}
      {row(
        bill.kind === "credit"
          ? t("purchasing:bills.credit.total")
          : t("purchasing:bills.totals.total"),
        bill.total,
        true,
      )}
      {credits.map((credit) => (
        <Fragment key={credit.id}>
          {row(
            t("purchasing:bills.credit.less", { number: credit.number }),
            `-${credit.total}`,
          )}
        </Fragment>
      ))}
      {Number(bill.otherCredits) !== 0 &&
        row(t("purchasing:bills.credit.otherCredits"), `-${bill.otherCredits}`)}
      {(credits.length > 0 || Number(bill.otherCredits) !== 0) &&
        row(t("purchasing:bills.credit.toPay"), bill.toPay, true)}
      {Number(bill.priceVariance) !== 0 &&
        row(t("purchasing:bills.totals.variance"), bill.priceVariance)}
    </dl>
  );
}

/** Adds a line by hand, or changes one. */
/** What the line's form holds. */
const lineDraft = (line: BillLine | null) => ({
  description: line?.description ?? "",
  quantity: line ? trimZeros(line.quantity) : "",
  price: line ? trimZeros(line.unitPrice) : "",
  taxCodeId: line?.taxCodeId ?? null,
  receiptId: line?.receiptId ?? null,
  reason: line?.creditReason ?? ("price" as CreditReason),
});
type LineDraft = ReturnType<typeof lineDraft>;

function LineDialog({
  workspaceId,
  bill,
  line,
  open,
  onOpenChange,
  mutations,
}: {
  workspaceId: string;
  bill: Bill;
  line: BillLine | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mutations: BillMutations;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const explain = useBillError();
  const codes = usePurchaseTaxCodes(workspaceId, open);
  const receipts = useBillReceipts(
    workspaceId,
    bill.id,
    open && Boolean(line?.orderId),
  );
  const [description, setDescription] = useState("");
  const [quantity, setQuantity] = useState("");
  const [price, setPrice] = useState("");
  const [taxCodeId, setTaxCodeId] = useState<string | null>(null);
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const [reason, setReason] = useState<CreditReason>("price");
  const [orderLineId, setOrderLineId] = useState<string | null>(null);
  const reasons = useCreditReasonLabels();
  // A new line of a credit can name the line of the bill it takes off.
  const credited = useBill(
    workspaceId,
    open && !line ? (bill.creditedBill?.id ?? "") : "",
  );
  const billLines = (credited.data?.lines ?? []).filter(
    (one) => one.orderLineId,
  );
  const [error, setError] = useState<string | null>(null);

  const [opened, setOpened] = useState(() => lineDraft(line));
  const others = useEditConflict();
  const fill = (draft: LineDraft) => {
    setDescription(draft.description);
    setQuantity(draft.quantity);
    setPrice(draft.price);
    setTaxCodeId(draft.taxCodeId);
    setReceiptId(draft.receiptId);
    setReason(draft.reason);
  };

  // Filled in when it opens; what loads again meanwhile leaves the typing.
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      const fresh = lineDraft(line);
      setOpened(fresh);
      fill(fresh);
      setOrderLineId(null);
      setError(null);
    }
  }

  const credit = bill.kind === "credit";
  const typedQuantity = typedDecimal(quantity);
  const typedPrice = typedDecimal(price);
  const badQuantity =
    !DECIMAL.test(typedQuantity) || Number(typedQuantity) <= 0;
  const badPrice = !DECIMAL.test(typedPrice);
  const pending =
    others.checking ||
    mutations.addLines.isPending ||
    mutations.updateLine.isPending;
  const orderReceipts = (receipts.data?.receipts ?? []).filter(
    (receipt) => receipt.orderId === line?.orderId,
  );

  const taxOptions = (codes.data ?? []).map((code) => ({
    value: code.id,
    label: `${code.code} · ${trimZeros(code.ratePercent)} %`,
  }));
  // A code turned off since stays shown on the line that has it.
  if (
    line?.taxCodeId &&
    !taxOptions.some((option) => option.value === line.taxCodeId)
  ) {
    taxOptions.push({
      value: line.taxCodeId,
      label: `${line.taxCode ?? ""} · ${trimZeros(line.taxRate)} %`,
    });
  }

  const submit = async () => {
    setError(null);
    if (line) {
      const met = await others.check(
        opened,
        { description, quantity, price, taxCodeId, receiptId, reason },
        async () => {
          const now = await getBill(workspaceId, bill.id);
          const saved = now.lines.find((one) => one.id === line.id);
          return saved
            ? { form: lineDraft(saved), updatedAt: now.updatedAt }
            : null;
        },
      );
      if (met) {
        setOpened(met.latest);
        fill(met.draft);
        setError(met.message);
        return;
      }
    }
    const done = {
      onSuccess: () => onOpenChange(false),
      onError: (caught: unknown) => {
        if (others.late(caught, () => void submit())) return;
        setError(explain(caught));
      },
    };
    if (line) {
      mutations.updateLine.mutate(
        {
          lineId: line.id,
          input: {
            description: orNull(description),
            quantity: typedQuantity,
            unitPrice: typedPrice,
            taxCodeId,
            receiptId,
            ...(credit ? { creditReason: reason } : {}),
            readAt: others.readAt(),
          },
        },
        done,
      );
    } else {
      mutations.addLines.mutate(
        {
          lines: [
            {
              description: orNull(description),
              quantity: typedQuantity,
              unitPrice: typedPrice,
              taxCodeId,
              ...(credit
                ? {
                    creditReason: reason,
                    orderLineId: reason === "fee" ? null : orderLineId,
                  }
                : {}),
            },
          ],
        },
        done,
      );
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        line
          ? t("purchasing:bills.lines.editTitle")
          : t("purchasing:bills.lines.addTitle")
      }
      description={
        line?.orderId && !credit
          ? t("purchasing:bills.lines.editHint")
          : undefined
      }
      submitLabel={t("purchasing:bills.lines.save")}
      submitDisabled={badQuantity || badPrice || (!line && !description.trim())}
      pending={pending}
      error={error}
      onSubmit={() => void submit()}
    >
      {credit && (
        <FormField
          id={id("reason")}
          label={t("purchasing:bills.credit.reason")}
          hint={
            reason === "fee"
              ? t("purchasing:bills.credit.feeHint")
              : reason === "price"
                ? t("purchasing:bills.credit.priceHint")
                : undefined
          }
        >
          <OptionSelect
            id={id("reason")}
            value={reason}
            onChange={(next) => next && setReason(next as CreditReason)}
            options={CREDIT_REASONS.filter(
              // A line of an order's goods can't become a fee.
              (value) => value !== "fee" || !line?.orderLineId,
            ).map((value) => ({ value, label: reasons[value] }))}
          />
        </FormField>
      )}
      {credit && !line && reason !== "fee" && billLines.length > 0 && (
        <FormField
          id={id("bill-line")}
          label={t("purchasing:bills.credit.billLine")}
          hint={t("purchasing:bills.credit.billLineHint")}
        >
          <OptionSelect
            id={id("bill-line")}
            value={orderLineId}
            noneLabel={t("purchasing:bills.credit.noBillLine")}
            onChange={(next) => {
              setOrderLineId(next);
              const found = billLines.find((one) => one.orderLineId === next);
              if (!found) return;
              setDescription(found.description);
              setQuantity(trimZeros(found.quantity));
              if (reason !== "price") setPrice(trimZeros(found.unitPrice));
              setTaxCodeId(found.taxCodeId);
            }}
            options={billLines.map((one) => ({
              value: one.orderLineId as string,
              label: one.description,
            }))}
          />
        </FormField>
      )}
      <FormField
        id={id("description")}
        label={t("purchasing:bills.lines.line")}
      >
        <Input
          id={id("description")}
          maxLength={500}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={id("quantity")}
          label={t("purchasing:bills.lines.quantity")}
        >
          <Input
            id={id("quantity")}
            inputMode="decimal"
            value={quantity}
            aria-invalid={(quantity !== "" && badQuantity) || undefined}
            onChange={(event) => setQuantity(event.target.value)}
          />
        </FormField>
        <FormField
          id={id("price")}
          label={t("purchasing:bills.lines.unitPriceIn", {
            currency: bill.currency,
          })}
        >
          <Input
            id={id("price")}
            inputMode="decimal"
            value={price}
            aria-invalid={(price !== "" && badPrice) || undefined}
            onChange={(event) => setPrice(event.target.value)}
          />
        </FormField>
      </div>
      <FormField id={id("tax")} label={t("purchasing:bills.lines.taxCode")}>
        <OptionSelect
          id={id("tax")}
          value={taxCodeId}
          noneLabel={t("purchasing:bills.lines.noTax")}
          disabled={codes.isPending}
          onChange={setTaxCodeId}
          options={taxOptions}
        />
      </FormField>
      {line?.orderId && !credit && (
        <FormField
          id={id("receipt")}
          label={t("purchasing:bills.lines.receipt")}
          hint={t("purchasing:bills.lines.receiptHint")}
        >
          <OptionSelect
            id={id("receipt")}
            value={receiptId}
            noneLabel={t("purchasing:bills.lines.anyReceipt")}
            disabled={receipts.isPending}
            onChange={setReceiptId}
            options={orderReceipts.map((receipt) => ({
              value: receipt.id,
              label: receipt.number,
            }))}
          />
        </FormField>
      )}
    </FormDialog>
  );
}

/** Adds what chosen orders received and no bill counts yet. */
function FromOrdersDialog({
  workspaceId,
  bill,
  open,
  onOpenChange,
  mutations,
}: {
  workspaceId: string;
  bill: Bill;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mutations: BillMutations;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const explain = useBillError();
  const orders = useBillableOrders(workspaceId, open ? bill.supplierId : null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setChosen([]);
    setError(null);
  }, [open]);
  const list = (orders.data?.orders ?? []).filter(
    (order) => order.currency === bill.currency && openLines(order).length > 0,
  );
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("purchasing:bills.lines.fromOrdersTitle")}
      description={t("purchasing:bills.lines.fromOrdersHint")}
      submitLabel={t("purchasing:bills.lines.fromOrdersSubmit")}
      submitDisabled={chosen.length === 0}
      pending={mutations.addLines.isPending}
      error={error}
      onSubmit={() =>
        mutations.addLines.mutate(
          { fromOrderIds: chosen },
          {
            onSuccess: () => onOpenChange(false),
            onError: (caught) => setError(explain(caught)),
          },
        )
      }
    >
      {orders.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : orders.isError ? (
        <LoadError onRetry={() => void orders.refetch()} />
      ) : list.length === 0 ? (
        <SectionEmpty>{t("purchasing:bills.lines.nothingToAdd")}</SectionEmpty>
      ) : (
        <ul className="flex max-h-72 flex-col divide-y divide-border/60 overflow-y-auto rounded-md border border-border">
          {list.map((order) => (
            <li key={order.id}>
              <label
                htmlFor={`${baseId}-${order.id}`}
                className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-accent/40"
              >
                <Checkbox
                  id={`${baseId}-${order.id}`}
                  checked={chosen.includes(order.id)}
                  onCheckedChange={(checked) =>
                    setChosen((ids) =>
                      checked === true
                        ? [...ids, order.id]
                        : ids.filter((other) => other !== order.id),
                    )
                  }
                />
                <span className="font-mono">{order.number}</span>
                <span className="text-muted-foreground text-xs">
                  {t("purchasing:bills.create.linesToBill", {
                    count: openLines(order).length,
                    quantity: openLines(order)
                      .map(
                        (line) =>
                          `${trimZeros(line.toBill)} × ${line.description}`,
                      )
                      .slice(0, 2)
                      .join(", "),
                  })}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </FormDialog>
  );
}
