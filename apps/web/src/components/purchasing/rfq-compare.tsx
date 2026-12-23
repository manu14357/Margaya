import { addDecimal } from "@margaya/apps";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { AiWords } from "@/components/ai-commercial/ai-words";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import { isQuantity, useFormatQuantity } from "@/components/inventory/quantity";
import {
  LoadError,
  MetaLine,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Radio, RadioGroup } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  ComparedCell,
  ComparedLine,
  ComparedQuote,
  Comparison,
  CreatedOrders,
  Rfq,
} from "@/fetchers/purchasing/rfqs";
import {
  useRfqComparison,
  useRfqMutations,
  useSetExchangeRate,
} from "@/hooks/queries/purchasing/use-rfqs";
import { useMediaQuery } from "@/hooks/use-media-query";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { Money } from "./price";
import {
  QuoteStatusBadge,
  quoteLink,
  useDay,
  useQuoteError,
  useQuoteProblem,
} from "./quote-ui";
import { TEXT_LINK, useGuardedSave } from "./supplier-ui";

const NONE = "none";

/** Every answer side by side: choose one price per line, then order. */
export function RfqCompare({
  workspaceId,
  rfq,
  onOrdered,
}: {
  workspaceId: string;
  rfq: Rfq;
  onOrdered: (orders: CreatedOrders["orders"]) => void;
}) {
  const { t } = useTranslation();
  const explain = useQuoteError();
  const asked = rfq.status !== "draft";
  const comparison = useRfqComparison(workspaceId, rfq.id, asked);
  const { choose } = useRfqMutations(workspaceId, rfq.id);
  // Side by side needs room for two suppliers beside the line.
  const wide = useMediaQuery("(min-width: 900px)");

  if (!asked) {
    return (
      <SectionEmpty>{t("purchasing:quotes.compare.notSent")}</SectionEmpty>
    );
  }
  if (comparison.isPending) return <Skeleton className="h-48 w-full" />;
  if (comparison.isError) {
    return <LoadError onRetry={() => void comparison.refetch()} />;
  }
  const data = comparison.data;
  if (data.pricesHidden) {
    return <SectionEmpty>{t("purchasing:quotes.compare.hidden")}</SectionEmpty>;
  }
  if (!data.quotes.some((quote) => quote.answered)) {
    return (
      <SectionEmpty>{t("purchasing:quotes.compare.waiting")}</SectionEmpty>
    );
  }

  const pick = (line: ComparedLine, priceId: string | null) =>
    choose.mutate([{ rfqLineId: line.id, priceId }], {
      onError: (caught) => toast.error(explain(caught)),
    });
  const props = {
    workspaceId,
    data,
    onPick: data.canChoose ? pick : undefined,
    // The click shows at once; the answer replaces it.
    pending: choose.isPending ? choose.variables[0] : undefined,
  };

  return (
    <div className="flex flex-col gap-5">
      {wide ? <CompareTable {...props} /> : <CompareCards {...props} />}
      <AiWords
        workspaceId={workspaceId}
        app="purchasing"
        topic={{ kind: "rfq_compare", rfqId: rfq.id }}
        label={t("ai:commercial.compare")}
        copy
      />
      {(data.canOrder || data.canChoose) && (
        <OrderBar
          workspaceId={workspaceId}
          rfq={rfq}
          data={data}
          onOrdered={onOrdered}
        />
      )}
    </div>
  );
}

type CompareProps = {
  workspaceId: string;
  data: Comparison;
  onPick?: (line: ComparedLine, priceId: string | null) => void;
  pending?: { rfqLineId: string; priceId: string | null };
};

/** The line's chosen price: what was just clicked, or what is saved. */
function chosenOf(line: ComparedLine, pending: CompareProps["pending"]) {
  if (pending?.rfqLineId === line.id) return pending.priceId ?? NONE;
  return line.cells.find((cell) => cell.selected)?.priceId ?? NONE;
}

function LineTitle({ line }: { line: ComparedLine }) {
  return (
    <span className="block min-w-0">
      <span className="block break-words font-medium text-sm">
        {line.description}
      </span>
      {line.item && (
        <span className="block font-mono text-[11px] text-muted-foreground">
          {line.item.number}
        </span>
      )}
    </span>
  );
}

/** A supplier's name, state, valid-until, shipping and rate. */
function QuoteHead({
  workspaceId,
  quote,
  companyCurrency,
  canEdit,
}: {
  workspaceId: string;
  quote: ComparedQuote;
  companyCurrency: string;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const day = useDay();
  return (
    <div className="flex min-w-0 flex-col items-start gap-1 font-normal">
      {quoteLink(
        workspaceId,
        quote.id,
        <span className={cn(TEXT_LINK, "font-medium text-foreground text-sm")}>
          {quote.supplier.name}
        </span>,
      )}
      <QuoteStatusBadge status={quote.status} />
      {quote.answered && (
        <MetaLine
          parts={[
            quote.validUntil &&
              (quote.expired ? (
                <span className="text-destructive-foreground">
                  {t("purchasing:quotes.list.expired", {
                    date: day(quote.validUntil),
                  })}
                </span>
              ) : (
                t("purchasing:quotes.list.validUntil", {
                  date: day(quote.validUntil),
                })
              )),
            quote.shippingCost !== null && /[1-9]/.test(quote.shippingCost) && (
              <span className="inline-flex gap-1">
                {t("purchasing:quotes.form.shippingCost")}
                <Money value={quote.shippingCost} currency={quote.currency} />
              </span>
            ),
          ]}
        />
      )}
      {quote.answered && quote.currency !== companyCurrency && canEdit && (
        <RateField
          workspaceId={workspaceId}
          quote={quote}
          companyCurrency={companyCurrency}
        />
      )}
    </div>
  );
}

/** What one unit of the quote's currency is worth, saved on Enter or blur. */
function RateField({
  workspaceId,
  quote,
  companyCurrency,
}: {
  workspaceId: string;
  quote: ComparedQuote;
  companyCurrency: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const explain = useQuoteError();
  const setRate = useSetExchangeRate(workspaceId);
  const saved = quote.rateMissing
    ? ""
    : (quote.exchangeRate ?? "")
        .replace(/(\.\d*?)0+$/, "$1")
        .replace(/\.$/, "");
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? saved;

  const save = () => {
    if (draft === null) return;
    const rate = typedDecimal(draft);
    if (rate === saved || rate === "") {
      setDraft(null);
      return;
    }
    if (!isQuantity(rate)) {
      toast.error(t("purchasing:quotes.compare.rateInvalid"));
      return;
    }
    setRate.mutate(
      { quoteId: quote.id, exchangeRate: rate },
      {
        onError: (caught) => toast.error(explain(caught)),
        onSettled: () => setDraft(null),
      },
    );
  };

  return (
    <div className="w-full max-w-56 space-y-1">
      <label htmlFor={id} className="text-muted-foreground text-xs">
        {t("purchasing:quotes.compare.rate", { currency: quote.currency })}
      </label>
      <Input
        id={id}
        size="sm"
        inputMode="decimal"
        autoComplete="off"
        maxLength={24}
        value={value}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          event.currentTarget.blur();
        }}
      />
      {quote.rateMissing && (
        <p className="text-warning-foreground text-xs">
          {t("purchasing:quotes.compare.rateHint", {
            currency: quote.currency,
            company: companyCurrency,
          })}
        </p>
      )}
    </div>
  );
}

/** One price: total, price each, setup, days and "Lowest". */
function PriceCell({
  cell,
  line,
  quote,
  companyCurrency,
  selectable,
}: {
  cell: ComparedCell;
  line: ComparedLine;
  quote: ComparedQuote;
  companyCurrency: string;
  selectable: boolean;
}) {
  const { t } = useTranslation();
  const formatQuantity = useFormatQuantity();
  const id = useId();
  const body = (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span className="flex flex-wrap items-center gap-1.5">
        <Money
          value={cell.amount}
          currency={quote.currency}
          className="font-medium text-sm"
        />
        {cell.best && (
          <Badge variant="success" size="sm">
            {t("purchasing:quotes.compare.best")}
          </Badge>
        )}
      </span>
      {quote.currency !== companyCurrency && cell.comparable !== null && (
        <span className="text-muted-foreground text-xs">
          ≈ <Money value={cell.comparable} currency={companyCurrency} />
        </span>
      )}
      <MetaLine
        parts={[
          <span key="unit" className="inline-flex gap-1">
            <Money
              value={cell.unitPrice}
              currency={quote.currency}
              decimals={6}
            />
            {line.unitCode ? `/ ${line.unitCode}` : null}
          </span>,
          cell.setupPrice !== null && /[1-9]/.test(cell.setupPrice) && (
            <span className="inline-flex gap-1">
              + <Money value={cell.setupPrice} currency={quote.currency} />
              {t("purchasing:quotes.compare.setupShort")}
            </span>
          ),
          cell.leadTimeDays !== null &&
            t("purchasing:quotes.lines.days", { count: cell.leadTimeDays }),
        ]}
      />
    </span>
  );
  if (!selectable) {
    return (
      <div className="flex items-start gap-2">
        {body}
        {cell.selected && (
          <Badge variant="info" size="sm">
            {t("purchasing:quotes.lines.chosen")}
          </Badge>
        )}
      </div>
    );
  }
  return (
    <label
      htmlFor={id}
      className="-m-1.5 flex cursor-pointer items-start gap-2 rounded-md p-1.5 hover:bg-accent/60 has-data-checked:bg-accent"
    >
      <Radio
        id={id}
        value={cell.priceId}
        className="mt-0.5"
        aria-label={t("purchasing:quotes.compare.choose", {
          supplier: quote.supplier.name,
          line: line.description,
          quantity: formatQuantity(cell.quantity, line.unitCode),
        })}
      />
      {body}
    </label>
  );
}

const usable = (quote: ComparedQuote) =>
  quote.status === "submitted" || quote.status === "active";

function EmptyCell({
  line,
  quote,
}: {
  line: ComparedLine;
  quote: ComparedQuote;
}) {
  const { t } = useTranslation();
  return (
    <span className="text-muted-foreground text-xs">
      {!quote.answered
        ? t("purchasing:quotes.compare.waitingShort")
        : line.noBidQuoteIds.includes(quote.id) || quote.status === "declined"
          ? t("purchasing:quotes.compare.noOffer")
          : t("purchasing:quotes.compare.noPrice")}
    </span>
  );
}

/** Clears a line's choice; only there once something is chosen. */
function ClearChoice({
  line,
  chosen,
  onPick,
}: {
  line: ComparedLine;
  chosen: string;
  onPick?: CompareProps["onPick"];
}) {
  const { t } = useTranslation();
  if (!onPick || chosen === NONE) return null;
  return (
    <Button variant="ghost" size="xs" onClick={() => onPick(line, null)}>
      {t("purchasing:quotes.compare.clear")}
    </Button>
  );
}

function CompareTable({ workspaceId, data, onPick, pending }: CompareProps) {
  const { t } = useTranslation();
  const formatQuantity = useFormatQuantity();
  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-card">
      <table className="w-full border-collapse text-left align-top">
        <caption className="sr-only">
          {t("purchasing:quotes.compare.caption")}
        </caption>
        <thead>
          <tr className="border-border border-b align-top">
            <th
              scope="col"
              className="sticky left-0 z-10 w-56 min-w-48 bg-card px-3 py-2.5 font-medium text-muted-foreground text-xs"
            >
              {t("purchasing:quotes.compare.line")}
            </th>
            {data.quotes.map((quote) => (
              <th
                key={quote.id}
                scope="col"
                className="min-w-52 border-border/60 border-l px-3 py-2.5"
              >
                <QuoteHead
                  workspaceId={workspaceId}
                  quote={quote}
                  companyCurrency={data.currency}
                  canEdit={Boolean(onPick)}
                />
              </th>
            ))}
          </tr>
        </thead>
        {data.lines.map((line) => {
          const chosen = chosenOf(line, pending);
          return (
            <RadioGroup
              key={line.id}
              value={chosen}
              aria-label={line.description}
              onValueChange={(value) => onPick?.(line, String(value))}
              render={<tbody />}
              className="table-row-group border-border border-b last:border-b-0"
            >
              {line.quantities.map((quantity, index) => (
                <tr
                  key={quantity}
                  className={cn(
                    "align-top",
                    index > 0 && "border-border/50 border-t",
                  )}
                >
                  <th
                    scope="row"
                    className="sticky left-0 z-10 bg-card px-3 py-2.5 font-normal"
                  >
                    <span className="flex flex-col items-start gap-1">
                      {index === 0 && <LineTitle line={line} />}
                      <span className="text-muted-foreground text-xs tabular-nums">
                        {formatQuantity(quantity, line.unitCode)}
                      </span>
                      {index === line.quantities.length - 1 && (
                        <ClearChoice
                          line={line}
                          chosen={chosen}
                          onPick={onPick}
                        />
                      )}
                    </span>
                  </th>
                  {data.quotes.map((quote) => {
                    const cell = line.cells.find(
                      (candidate) =>
                        candidate.quoteId === quote.id &&
                        candidate.quantity === quantity,
                    );
                    return (
                      <td
                        key={quote.id}
                        className="border-border/60 border-l px-3 py-2.5"
                      >
                        {cell && cell.unitPrice !== null ? (
                          <PriceCell
                            cell={cell}
                            line={line}
                            quote={quote}
                            companyCurrency={data.currency}
                            selectable={Boolean(onPick) && usable(quote)}
                          />
                        ) : (
                          <EmptyCell line={line} quote={quote} />
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </RadioGroup>
          );
        })}
      </table>
    </div>
  );
}

/** The same on phones: the suppliers first, then a card per line. */
function CompareCards({ workspaceId, data, onPick, pending }: CompareProps) {
  const formatQuantity = useFormatQuantity();
  return (
    <div className="flex flex-col gap-4">
      <ul className="grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-2">
        {data.quotes.map((quote) => (
          <li
            key={quote.id}
            className="min-w-0 bg-card px-3 py-2.5 sm:last:odd:col-span-2"
          >
            <QuoteHead
              workspaceId={workspaceId}
              quote={quote}
              companyCurrency={data.currency}
              canEdit={Boolean(onPick)}
            />
          </li>
        ))}
      </ul>
      {data.lines.map((line) => {
        const chosen = chosenOf(line, pending);
        return (
          <section
            key={line.id}
            aria-label={line.description}
            className="rounded-lg border border-border bg-card"
          >
            <div className="flex items-start justify-between gap-2 px-3 py-2.5">
              <LineTitle line={line} />
              <ClearChoice line={line} chosen={chosen} onPick={onPick} />
            </div>
            <RadioGroup
              value={chosen}
              aria-label={line.description}
              onValueChange={(value) => onPick?.(line, String(value))}
              className="gap-0"
            >
              {line.quantities.map((quantity) => (
                <div
                  key={quantity}
                  className="border-border/60 border-t px-3 py-2.5"
                >
                  <p className="mb-1.5 font-medium text-muted-foreground text-xs tabular-nums">
                    {formatQuantity(quantity, line.unitCode)}
                  </p>
                  <ul className="flex flex-col gap-3">
                    {data.quotes.map((quote) => {
                      const cell = line.cells.find(
                        (candidate) =>
                          candidate.quoteId === quote.id &&
                          candidate.quantity === quantity,
                      );
                      return (
                        <li key={quote.id} className="min-w-0 space-y-1">
                          <p className="text-muted-foreground text-xs">
                            {quote.supplier.name}
                          </p>
                          {cell && cell.unitPrice !== null ? (
                            <PriceCell
                              cell={cell}
                              line={line}
                              quote={quote}
                              companyCurrency={data.currency}
                              selectable={Boolean(onPick) && usable(quote)}
                            />
                          ) : (
                            <EmptyCell line={line} quote={quote} />
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </RadioGroup>
          </section>
        );
      })}
    </div>
  );
}

/** What each supplier would get, and the button that makes the orders. */
function OrderBar({
  workspaceId,
  rfq,
  data,
  onOrdered,
}: {
  workspaceId: string;
  rfq: Rfq;
  data: Comparison;
  onOrdered: (orders: CreatedOrders["orders"]) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const explain = useQuoteError();
  const describe = useQuoteProblem();
  const { order } = useRfqMutations(workspaceId, rfq.id);
  const guarded = useGuardedSave<CreatedOrders>((caught) =>
    toast.error(explain(caught)),
  );
  const [savePrices, setSavePrices] = useState(data.canSavePrices);
  // A double click, or a lost answer, gets the first answer again.
  const submission = useSubmissionKey();
  const chosen = data.quotes.flatMap((quote) => {
    const lines = data.lines.filter((line) =>
      line.cells.some((cell) => cell.selected && cell.quoteId === quote.id),
    );
    if (lines.length === 0) return [];
    const total = lines
      .flatMap((line) =>
        line.cells.filter((cell) => cell.selected && cell.quoteId === quote.id),
      )
      .reduce(
        (sum, cell) => addDecimal(sum, cell.amount ?? "0", 4),
        quote.shippingCost ?? "0",
      );
    return [{ quote, lines: lines.length, total }];
  });

  const submit = () => {
    const what = {
      savePrices: data.canSavePrices && savePrices,
      chosen: data.lines.flatMap((line) =>
        line.cells.flatMap((cell) => (cell.selected ? [cell.priceId] : [])),
      ),
    };
    return guarded.save(async (acknowledgedWarnings) => {
      const created = await order.mutateAsync({
        savePrices: what.savePrices,
        acknowledgedWarnings,
        idempotencyKey: submission.keyFor(JSON.stringify(what)),
      });
      toast.success(
        t("purchasing:quotes.compare.created", {
          count: created.orders.length,
        }),
      );
      onOrdered(created.orders);
      return created;
    });
  };

  return (
    <section
      aria-label={t("purchasing:quotes.compare.selectedTitle")}
      className="flex flex-col gap-3 rounded-lg border border-border bg-card px-3 py-3 sm:px-4"
    >
      <h2 className="font-semibold text-sm">
        {t("purchasing:quotes.compare.selectedTitle")}
      </h2>
      {chosen.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t("purchasing:quotes.compare.nothingChosen")}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {chosen.map(({ quote, lines, total }) => (
            <li
              key={quote.id}
              className="flex items-baseline justify-between gap-x-3 text-sm"
            >
              <span className="min-w-0">
                <span className="block break-words">{quote.supplier.name}</span>
                <span className="block text-muted-foreground text-xs">
                  {t("purchasing:quotes.compare.subtotal", { count: lines })}
                  {" · "}
                  {t("purchasing:quotes.compare.total")}
                </span>
              </span>
              <Money
                value={total}
                currency={quote.currency}
                className="shrink-0 font-medium"
              />
            </li>
          ))}
        </ul>
      )}
      {data.canOrder && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {data.canSavePrices ? (
            <label
              htmlFor={id}
              className="flex min-w-0 items-center gap-2 text-sm"
            >
              <Checkbox
                id={id}
                checked={savePrices}
                onCheckedChange={(checked) => setSavePrices(checked === true)}
              />
              {t("purchasing:quotes.compare.savePrices")}
            </label>
          ) : (
            <span />
          )}
          <Button
            className="max-sm:w-full"
            disabled={chosen.length === 0}
            loading={order.isPending}
            onClick={() => void submit()}
          >
            {t("purchasing:quotes.compare.createOrders", {
              count: Math.max(1, chosen.length),
            })}
          </Button>
        </div>
      )}
      <PreflightDialog {...guarded.dialogProps} describe={describe} />
    </section>
  );
}
