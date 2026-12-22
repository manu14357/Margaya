import { Link } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowUp,
  Calculator,
  Check,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { CompanyTotal } from "@/components/finance/company-total";
import { useTaxRows } from "@/components/finance/tax-totals";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { ItemThumb } from "@/components/items/item-thumb";
import {
  MetaLine,
  RecordSection,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import { ConfirmStep, trimZeros } from "@/components/purchasing/quote-ui";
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
import type { Quote, QuoteBreak, QuoteLine } from "@/fetchers/sales/quotes";
import type { QuoteMutations } from "@/hooks/mutations/sales/use-quote-mutations";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { SalesMoney } from "./money";
import { PriceTraceNote } from "./price-trace";
import {
  BreakCost,
  canRollUp,
  hasRollUp,
  QuoteCostDialog,
} from "./quote-cost-rollup";
import { QuoteLineDialog } from "./quote-line-dialog";
import { can, isWon, lineName, useQuoteError } from "./quote-ui";

// A line's quantities line up in columns when the section has room, and stack
// under the line's name when it doesn't.
const ROW =
  "@2xl/lines:grid-cols-[minmax(0,1fr)_23rem_2rem] @2xl/lines:gap-x-4";
const PRICES = "@2xl/lines:grid @2xl/lines:grid-cols-[7rem_8rem_8rem]";

type LineAction = {
  id: string;
  icon: typeof Pencil;
  label: string;
  destructive?: boolean;
  onSelect: () => void;
};

/** What is offered: each line with its quantities, and the totals. */
export function QuoteLinesSection({
  workspaceId,
  quote,
  mutations,
}: {
  workspaceId: string;
  quote: Quote;
  mutations: QuoteMutations;
}) {
  const { t } = useTranslation();
  const explain = useQuoteError();
  const editable = can(quote, "edit");
  const [form, setForm] = useState<{ line: QuoteLine | null } | null>(null);
  const [removing, setRemoving] = useState<QuoteLine | null>(null);
  const [costing, setCosting] = useState<{ line: QuoteLine | null } | null>(
    null,
  );
  const costs = canRollUp(quote);
  const failed = (caught: unknown) => toast.error(explain(caught));

  const move = (index: number, by: -1 | 1) => {
    const ids = quote.lines.map((line) => line.id);
    const [moved] = ids.splice(index, 1);
    if (!moved) return;
    ids.splice(index + by, 0, moved);
    mutations.sortLines.mutate(ids, { onError: failed });
  };
  const reprice = () =>
    mutations.reprice.mutate(undefined, {
      onSuccess: ({ changed }) =>
        toast.success(
          changed === 0
            ? t("sales:quotes.toast.pricesSame")
            : t("sales:quotes.toast.repriced", { count: changed }),
        ),
      onError: failed,
    });
  const actionsOf = (line: QuoteLine, index: number): LineAction[] => {
    if (!editable) return [];
    const actions: (LineAction | false)[] = [
      {
        id: "edit",
        icon: Pencil,
        label: t("sales:quotes.lines.edit"),
        onSelect: () => setForm({ line }),
      },
      costs &&
        hasRollUp(line) && {
          id: "cost",
          icon: Calculator,
          label: t("sales:quotes.costRollup.action"),
          onSelect: () => setCosting({ line }),
        },
      index > 0 && {
        id: "up",
        icon: ArrowUp,
        label: t("sales:quotes.lines.up"),
        onSelect: () => move(index, -1),
      },
      index < quote.lines.length - 1 && {
        id: "down",
        icon: ArrowDown,
        label: t("sales:quotes.lines.down"),
        onSelect: () => move(index, 1),
      },
      {
        id: "remove",
        icon: Trash2,
        label: t("sales:quotes.lines.remove"),
        destructive: true,
        onSelect: () => setRemoving(line),
      },
    ];
    return actions.filter((action) => action !== false);
  };
  const listed = quote.lines.some((line) => line.item && !line.noQuote);

  return (
    <RecordSection
      id="quote-lines-heading"
      title={t("sales:quotes.lines.title")}
      actions={
        editable && (
          <>
            {listed && !quote.pricesHidden && (
              <Button
                size="xs"
                variant="ghost"
                title={t("sales:quotes.lines.repriceHint")}
                loading={mutations.reprice.isPending}
                onClick={reprice}
              >
                <RefreshCw aria-hidden />
                {t("sales:quotes.lines.reprice")}
              </Button>
            )}
            {listed && costs && (
              <Button
                size="xs"
                variant="ghost"
                title={t("sales:quotes.costRollup.hint")}
                onClick={() => setCosting({ line: null })}
              >
                <Calculator aria-hidden />
                {t("sales:quotes.costRollup.action")}
              </Button>
            )}
            <Button
              size="xs"
              variant="outline"
              onClick={() => setForm({ line: null })}
            >
              <Plus aria-hidden />
              {t("sales:quotes.lines.add")}
            </Button>
          </>
        )
      }
    >
      {quote.lines.length === 0 ? (
        <SectionEmpty>
          {editable
            ? t("sales:quotes.lines.emptyEditable")
            : t("sales:quotes.lines.empty")}
        </SectionEmpty>
      ) : (
        <div className="@container/lines overflow-hidden rounded-md border border-border bg-card">
          <div
            aria-hidden
            className={cn(
              "hidden border-border/60 border-b bg-muted/40 px-3 py-1.5 font-medium text-muted-foreground text-xs @2xl/lines:grid",
              ROW,
            )}
          >
            <span>{t("sales:quotes.lines.item")}</span>
            <span className={cn("text-end", PRICES)}>
              <span>{t("sales:quotes.lines.quantity")}</span>
              <span>{t("sales:quotes.lines.unitPrice")}</span>
              <span>{t("sales:quotes.lines.amount")}</span>
            </span>
            <span />
          </div>
          <ol className="divide-y divide-border/60">
            {quote.lines.map((line, index) => (
              <LineRow
                key={line.id}
                workspaceId={workspaceId}
                quote={quote}
                line={line}
                menu={actionsOf(line, index)}
              />
            ))}
          </ol>
          <QuoteTotals quote={quote} />
        </div>
      )}

      {form && (
        <QuoteLineDialog
          key={form.line?.id ?? "new"}
          workspaceId={workspaceId}
          quote={quote}
          line={form.line}
          mutations={mutations}
          open
          onOpenChange={(open) => !open && setForm(null)}
        />
      )}
      {costing && (
        <QuoteCostDialog
          key={costing.line?.id ?? "all"}
          workspaceId={workspaceId}
          quote={quote}
          line={costing.line}
          open
          onOpenChange={(open) => !open && setCosting(null)}
        />
      )}
      <ConfirmStep
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={t("sales:quotes.lines.removeTitle")}
        description={removing ? lineName(removing) : ""}
        action={t("sales:quotes.lines.remove")}
        destructive
        pending={mutations.removeLine.isPending}
        onConfirm={() =>
          removing &&
          mutations.removeLine.mutate(removing.id, {
            onSuccess: () => {
              toast.success(t("sales:quotes.toast.lineRemoved"));
              setRemoving(null);
            },
            onError: failed,
          })
        }
      />
    </RecordSection>
  );
}

function LineRow({
  workspaceId,
  quote,
  line,
  menu,
}: {
  workspaceId: string;
  quote: Quote;
  line: QuoteLine;
  menu: readonly LineAction[];
}) {
  const { t } = useTranslation();
  const { canReadItems } = useWorkspacePermission();
  const name = lineName(line);
  const label = t("sales:quotes.lines.actionsFor", { name });
  const won = isWon(quote.status);
  const left = won && !line.noQuote && line.acceptedBreakId === null;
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
  return (
    <li
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1.5 px-3 py-2.5",
        ROW,
      )}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <ItemThumb workspaceId={workspaceId} picture={line.item?.picture} />
        <div className="min-w-0 flex-1 space-y-0.5">
          <p
            className={cn(
              "break-words font-medium text-sm",
              left && "text-muted-foreground",
            )}
          >
            {name}
          </p>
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
              line.kind === "charge" ? t("sales:quotes.lines.charge") : null,
              line.customerPartNumber
                ? t("sales:quotes.lines.part", {
                    number: line.customerPartNumber,
                  })
                : null,
              line.taxCode
                ? t("sales:taxes.row", {
                    code: line.taxCode,
                    rate: trimZeros(line.taxRate),
                  })
                : null,
            ]}
          />
          {line.note && (
            <p className="whitespace-pre-line break-words text-muted-foreground text-xs">
              {line.note}
            </p>
          )}
          {line.internalNote && (
            <p className="whitespace-pre-line break-words text-muted-foreground text-xs italic">
              {t("sales:quotes.lines.internalNote", {
                note: line.internalNote,
              })}
            </p>
          )}
          {left && (
            <Badge variant="secondary">
              {t("sales:quotes.lines.notTaken")}
            </Badge>
          )}
        </div>
      </div>

      {line.noQuote ? (
        <p className="col-span-2 text-muted-foreground text-sm @2xl/lines:col-span-1 @2xl/lines:text-end">
          {t("sales:quotes.lines.noQuote")}
          {line.noQuoteReason && (
            <span className="block text-xs">{line.noQuoteReason.name}</span>
          )}
        </p>
      ) : (
        <ul className="col-span-2 space-y-1.5 @2xl/lines:col-span-1">
          {line.breaks.map((entry) => (
            <BreakRow
              key={entry.id}
              quote={quote}
              line={line}
              entry={entry}
              taken={won && line.acceptedBreakId === entry.id}
              left={won && line.acceptedBreakId !== entry.id}
            />
          ))}
        </ul>
      )}

      <div className="col-start-2 row-start-1 @2xl/lines:col-start-3">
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
              {menu.filter((action) => !action.destructive).map(entry)}
              <MenuSeparator />
              {menu.filter((action) => action.destructive).map(entry)}
            </MenuPopup>
          </Menu>
        )}
      </div>
    </li>
  );
}

/** One quantity with its price; the one the customer took has a tick. */
function BreakRow({
  quote,
  line,
  entry,
  taken,
  left,
}: {
  quote: Quote;
  line: QuoteLine;
  entry: QuoteBreak;
  taken: boolean;
  left: boolean;
}) {
  const { t } = useTranslation();
  const formatQuantity = useFormatQuantity();
  const charge = line.kind === "charge";
  const quantity = charge
    ? null
    : formatQuantity(entry.quantity, line.unitCode);
  const unpriced = !entry.priced && !quote.pricesHidden;
  const price = unpriced ? (
    <span className="text-warning-foreground">
      {t("sales:quotes.lines.unpriced")}
    </span>
  ) : (
    <SalesMoney
      value={entry.unitPrice}
      currency={quote.currency}
      decimals={6}
    />
  );
  const discount = entry.discountPercent &&
    Number(entry.discountPercent) > 0 && (
      <span className="text-muted-foreground text-xs">
        {t("sales:quotes.lines.discount", {
          percent: trimZeros(entry.discountPercent),
        })}
      </span>
    );
  const days =
    entry.leadTimeDays === null
      ? null
      : t("sales:quotes.lines.days", { count: entry.leadTimeDays });
  const margin =
    entry.marginPercent === null
      ? null
      : t("sales:quotes.lines.margin", {
          percent: trimZeros(entry.marginPercent),
        });
  const tick = taken && (
    <Check
      role="img"
      aria-label={t("sales:quotes.lines.taken")}
      className="me-1 inline size-3.5 text-(--status-completed)"
    />
  );
  const amount = unpriced ? null : (
    <SalesMoney
      value={entry.amount}
      currency={quote.currency}
      className={left ? undefined : "font-medium"}
    />
  );
  return (
    <li className={cn("text-sm tabular-nums", left && "text-muted-foreground")}>
      <div className="@2xl/lines:hidden">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="text-muted-foreground">
            {tick}
            {quantity}
            {quantity && " × "}
            {(!charge || unpriced) && price} {discount}
          </span>
          <span className="ms-auto">{amount}</span>
        </div>
        {(days || margin) && (
          <p className="text-muted-foreground text-xs">
            {[days, margin].filter(Boolean).join(" · ")}
          </p>
        )}
      </div>
      <div className={cn("hidden text-end", PRICES)}>
        <div>
          {tick}
          {quantity}
          {days && <div className="text-muted-foreground text-xs">{days}</div>}
        </div>
        <div>
          {(!charge || unpriced) && price}
          {discount && <div>{discount}</div>}
        </div>
        <div>
          {amount}
          {margin && (
            <div className="text-muted-foreground text-xs">{margin}</div>
          )}
        </div>
      </div>
      <PriceTraceNote
        trace={entry.priceTrace}
        className="block break-words text-muted-foreground text-xs @2xl/lines:text-end"
      />
      <BreakCost
        quote={quote}
        entry={entry}
        className="@2xl/lines:justify-end"
      />
    </li>
  );
}

/** Subtotal, tax and total as the API adds them up; cost and margin for us. */
function QuoteTotals({ quote }: { quote: Quote }) {
  const { t } = useTranslation();
  const perCode = useTaxRows(quote.taxes);
  const taxed = perCode !== null || Number(quote.taxPercent) !== 0;
  const row = (label: string, value: string | null, strong = false) => (
    <div className="flex items-baseline justify-between gap-6">
      <dt className={strong ? "font-medium" : "text-muted-foreground"}>
        {label}
      </dt>
      <dd className={strong ? "font-semibold" : undefined}>
        <SalesMoney value={value} currency={quote.currency} />
      </dd>
    </div>
  );
  return (
    <div className="space-y-2 border-border/60 border-t px-3 py-2.5 text-sm @2xl/lines:pe-[3.75rem]">
      <dl className="ms-auto w-full max-w-xs space-y-1">
        {taxed && !quote.pricesHidden && (
          <>
            {row(t("sales:quotes.totals.subtotal"), quote.subtotal)}
            {perCode
              ? perCode.map((entry) => (
                  <Fragment key={entry.key}>
                    {row(entry.label, entry.tax)}
                  </Fragment>
                ))
              : row(
                  t("sales:quotes.totals.tax", {
                    percent: trimZeros(quote.taxPercent),
                  }),
                  quote.taxAmount,
                )}
          </>
        )}
        {row(
          quote.totalFrom
            ? t("sales:quotes.totals.from")
            : t("sales:quotes.totals.total"),
          quote.total,
          true,
        )}
        <CompanyTotal document={quote} />
      </dl>
      {quote.totalFrom && (
        <p className="ms-auto max-w-xs text-muted-foreground text-xs">
          {t("sales:quotes.totals.fromHint")}
        </p>
      )}
      {!quote.costsHidden && quote.cost !== null && (
        <div className="ms-auto w-full max-w-xs space-y-1 border-border/60 border-t pt-2">
          <dl className="space-y-1">
            {row(t("sales:quotes.totals.cost"), quote.cost)}
            {quote.marginPercent !== null && (
              <div className="flex items-baseline justify-between gap-6">
                <dt className="text-muted-foreground">
                  {t("sales:quotes.totals.margin")}
                </dt>
                <dd className="tabular-nums">
                  {t("sales:quotes.percent", {
                    percent: trimZeros(quote.marginPercent),
                  })}
                </dd>
              </div>
            )}
          </dl>
          <p className="text-muted-foreground text-xs">
            {t("sales:quotes.totals.internal")}
          </p>
        </div>
      )}
    </div>
  );
}
