import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { PriceInput } from "@/components/purchasing/price";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { trimZeros } from "@/components/purchasing/quote-ui";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import type { QuoteCostResult } from "@/fetchers/finance/pricing";
import type { Quote, QuoteBreak, QuoteLine } from "@/fetchers/sales/quotes";
import { useRollUpQuoteCost } from "@/hooks/mutations/finance/use-pricing-mutations";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { SalesMoney } from "./money";
import { can, lineName, useQuoteError } from "./quote-ui";

// The cost of a quote line at each quantity, worked out by the API from how
// the item is made. Costs only ever reach people with cost:read: for others
// the API sends null and none of this shows.

/** Whether the reader may roll up costs on this quote. */
export const canRollUp = (
  quote: Pick<Quote, "allowedActions" | "costsHidden">,
) => can(quote, "edit") && !quote.costsHidden;

export const hasRollUp = (line: Pick<QuoteLine, "item" | "noQuote">) =>
  line.item !== null && !line.noQuote;

const isPercent = (text: string) =>
  /^\d+(\.\d+)?$/.test(text) && Number(text) < 10_000;

const PARTS = ["material", "operations", "outside"] as const;
type Part = (typeof PARTS)[number];
const NO_MARKUPS: Record<Part, string> = {
  material: "",
  operations: "",
  outside: "",
};

/**
 * "Roll up cost": one line, or every line of goods. A markup is optional:
 * one on the whole cost, or one each on material, operations and outside
 * work.
 */
export function QuoteCostDialog({
  workspaceId,
  quote,
  line,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  quote: Quote;
  /** Null: every line. */
  line: QuoteLine | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const explain = useQuoteError();
  const rollUp = useRollUpQuoteCost(workspaceId, quote.id);
  const [pricing, setPricing] = useState(false);
  const [byPart, setByPart] = useState(false);
  const [markup, setMarkup] = useState("");
  const [markups, setMarkups] = useState(NO_MARKUPS);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<QuoteCostResult | null>(null);
  const percent = typedDecimal(markup);
  const percents = {
    material: typedDecimal(markups.material),
    operations: typedDecimal(markups.operations),
    outside: typedDecimal(markups.outside),
  };
  const partLabel: Record<Part, string> = {
    material: t("sales:quotes.costRollup.markupFor.material"),
    operations: t("sales:quotes.costRollup.markupFor.operations"),
    outside: t("sales:quotes.costRollup.markupFor.outside"),
  };
  const ready = !pricing
    ? true
    : byPart
      ? PARTS.every((part) => isPercent(percents[part]))
      : isPercent(percent);

  const submit = () => {
    setError(null);
    rollUp.mutate(
      {
        ...(line ? { lineId: line.id } : {}),
        ...(pricing
          ? byPart
            ? { markups: percents }
            : { markupPercent: percent }
          : {}),
      },
      {
        onSuccess: (made) => {
          const missing = made.missingCosts.length + made.missingRates.length;
          if (made.updated > 0) {
            toast.success(
              t("sales:quotes.costRollup.done", { count: made.updated }),
            );
          }
          if (missing === 0 && made.updated > 0) onOpenChange(false);
          else setResult(made);
        },
        onError: (caught) => setError(explain(caught)),
      },
    );
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        line
          ? t("sales:quotes.costRollup.titleLine", { name: lineName(line) })
          : t("sales:quotes.costRollup.title")
      }
      description={t("sales:quotes.costRollup.hint")}
      submitLabel={
        result
          ? t("sales:quotes.costRollup.again")
          : t("sales:quotes.costRollup.action")
      }
      dismissLabel={result ? t("sales:quotes.costRollup.close") : undefined}
      submitDisabled={!ready}
      pending={rollUp.isPending}
      error={error}
      onSubmit={submit}
    >
      {!quote.pricesHidden && (
        <div className="space-y-3">
          <div className="flex items-start gap-2">
            <Checkbox
              id={`${id}-pricing`}
              className="mt-0.5"
              checked={pricing}
              onCheckedChange={(checked) => setPricing(checked === true)}
            />
            <Label htmlFor={`${id}-pricing`} className="font-normal leading-5">
              {t("sales:quotes.costRollup.priceFromCost")}
            </Label>
          </div>
          {pricing && (
            <div className="flex items-start gap-2">
              <Checkbox
                id={`${id}-by-part`}
                className="mt-0.5"
                checked={byPart}
                onCheckedChange={(checked) => setByPart(checked === true)}
              />
              <Label
                htmlFor={`${id}-by-part`}
                className="font-normal leading-5"
              >
                {t("sales:quotes.costRollup.byPart")}
              </Label>
            </div>
          )}
          {pricing && !byPart && (
            <FormField
              id={`${id}-markup`}
              className="sm:max-w-60"
              label={t("sales:quotes.costRollup.markup")}
              hint={t("sales:quotes.costRollup.markupHint")}
            >
              <PriceInput
                id={`${id}-markup`}
                value={markup}
                currency="%"
                placeholder="35"
                onChange={setMarkup}
              />
            </FormField>
          )}
          {pricing && byPart && (
            <fieldset className="space-y-2">
              <legend className="sr-only">
                {t("sales:quotes.costRollup.byPart")}
              </legend>
              <div className="grid gap-3 sm:grid-cols-3">
                {PARTS.map((part) => (
                  <FormField
                    key={part}
                    id={`${id}-markup-${part}`}
                    label={partLabel[part]}
                  >
                    <PriceInput
                      id={`${id}-markup-${part}`}
                      value={markups[part]}
                      currency="%"
                      placeholder="35"
                      onChange={(value) =>
                        setMarkups((current) => ({ ...current, [part]: value }))
                      }
                    />
                  </FormField>
                ))}
              </div>
              <p className="text-muted-foreground text-xs">
                {t("sales:quotes.costRollup.byPartHint")}
              </p>
            </fieldset>
          )}
        </div>
      )}
      {result && <RollUpGaps result={result} />}
    </FormDialog>
  );
}

/** What the roll-up had no number for; the cost is too low without it. */
function RollUpGaps({ result }: { result: QuoteCostResult }) {
  const { t } = useTranslation();
  const list = (title: string, names: readonly string[]) =>
    names.length > 0 && (
      <div>
        <p className="font-medium">{title}</p>
        <p className="break-words text-muted-foreground">{names.join(", ")}</p>
      </div>
    );
  return (
    <div
      role="status"
      className="space-y-2 rounded-md border border-border bg-muted/40 p-3 text-sm"
    >
      {result.updated === 0 && <p>{t("sales:quotes.costRollup.nothing")}</p>}
      {list(t("sales:quotes.costRollup.missingCosts"), result.missingCosts)}
      {list(t("sales:quotes.costRollup.missingRates"), result.missingRates)}
    </div>
  );
}

/**
 * Under a quantity: what one costs there, the parts of it, and the markup
 * that made the price. Nothing without a roll-up or without cost:read.
 */
export function BreakCost({
  quote,
  entry,
  className,
}: {
  quote: Quote;
  entry: QuoteBreak;
  className?: string;
}) {
  const { t } = useTranslation();
  if (quote.costsHidden || entry.unitCost === null) return null;
  const money = (value: string) => (
    <SalesMoney value={value} currency={quote.currency} decimals={4} />
  );
  const parts = entry.costBreakdown;
  const part = (label: string, value: string) =>
    Number(value) !== 0 && (
      <span className="whitespace-nowrap">
        {label} {money(value)}
      </span>
    );
  const byPart = entry.priceSource === "markup" ? entry.markups : null;
  const markup = byPart
    ? t("sales:quotes.costRollup.markupsOf", {
        material: trimZeros(byPart.material),
        operations: trimZeros(byPart.operations),
        outside: trimZeros(byPart.outside),
      })
    : entry.priceSource === "markup" && entry.markupPercent !== null
      ? t("sales:quotes.costRollup.markupOf", {
          percent: trimZeros(entry.markupPercent),
        })
      : null;
  return (
    <div
      className={cn(
        "flex flex-wrap gap-x-3 gap-y-0.5 text-muted-foreground text-xs",
        className,
      )}
    >
      <span className="whitespace-nowrap">
        {t("sales:quotes.costRollup.unitCost")} {money(entry.unitCost)}
      </span>
      {parts && (
        <>
          {part(t("sales:quotes.costRollup.material"), parts.material)}
          {part(t("sales:quotes.costRollup.operations"), parts.operations)}
          {part(t("sales:quotes.costRollup.outside"), parts.outside)}
        </>
      )}
      {markup && <span className="whitespace-nowrap">{markup}</span>}
    </div>
  );
}
