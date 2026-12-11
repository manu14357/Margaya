import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { Checkbox } from "@/components/ui/checkbox";
import { Radio, RadioGroup } from "@/components/ui/radio-group";
import type {
  CreatedOrders,
  Quote,
  QuoteLine,
} from "@/fetchers/purchasing/rfqs";
import { useQuoteMutations } from "@/hooks/queries/purchasing/use-rfqs";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { Money } from "./price";
import { FormDialog } from "./quote-forms";
import { useQuoteError, useQuoteProblem } from "./quote-ui";
import { useGuardedSave } from "./supplier-ui";

const SKIP = "skip";

const pricedLines = (quote: Quote) =>
  quote.lines.filter(
    (line) => !line.noBid && line.prices.some((price) => price.priced),
  );

/** What each line starts on: the chosen price, or its only one. */
function startingPrice(line: QuoteLine): string {
  const priced = line.prices.filter((price) => price.priced);
  const chosen = priced.find((price) => price.selected) ?? priced[0];
  return chosen?.id ?? SKIP;
}

/** Orders from one quote: a quantity per line, then one draft order. */
export function QuoteOrderDialog({
  workspaceId,
  quote,
  open,
  onOpenChange,
  onOrdered,
}: {
  workspaceId: string;
  quote: Quote;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOrdered: (orderId: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const explain = useQuoteError();
  const describe = useQuoteProblem();
  const formatQuantity = useFormatQuantity();
  const { canUpdateSuppliers } = useWorkspacePermission();
  const { order } = useQuoteMutations(workspaceId, quote.id);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [savePrices, setSavePrices] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const guarded = useGuardedSave<CreatedOrders>((caught) =>
    setError(explain(caught)),
  );
  // A double click gets the first answer again, not a second order.
  const submission = useSubmissionKey();
  const lines = pricedLines(quote);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refilled when the dialog opens, not when the quote refetches under it
  useEffect(() => {
    if (!open) return;
    setPicks(
      Object.fromEntries(
        pricedLines(quote).map((line) => [line.id, startingPrice(line)]),
      ),
    );
    setSavePrices(true);
    setError(null);
    submission.settle();
  }, [open]);

  const priceIds = Object.values(picks).filter((value) => value !== SKIP);

  const submit = () => {
    setError(null);
    const what = {
      priceIds,
      savePrices: canUpdateSuppliers() && savePrices,
    };
    void guarded.save(async (acknowledgedWarnings) => {
      const created = await order.mutateAsync({
        ...what,
        acknowledgedWarnings,
        idempotencyKey: submission.keyFor(JSON.stringify(what)),
      });
      const [first] = created.orders;
      if (first) {
        toast.success(
          t("purchasing:quotes.order.created", { number: first.number }),
        );
        onOpenChange(false);
        onOrdered(first.id);
      }
      return created;
    });
  };

  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={onOpenChange}
        title={t("purchasing:quotes.order.title", { number: quote.number })}
        description={[
          t("purchasing:quotes.order.description"),
          quote.rfq ? t("purchasing:quotes.order.closesRequest") : "",
        ]
          .join(" ")
          .trim()}
        submitLabel={t("purchasing:quotes.order.create")}
        submitDisabled={priceIds.length === 0}
        pending={order.isPending}
        error={error}
        onSubmit={submit}
      >
        <ul className="flex flex-col gap-4">
          {lines.map((line) => (
            <li key={line.id}>
              <p
                id={`${id}-${line.id}`}
                className="mb-1.5 break-words font-medium text-sm"
              >
                {line.description}
              </p>
              <RadioGroup
                aria-labelledby={`${id}-${line.id}`}
                value={picks[line.id] ?? SKIP}
                onValueChange={(value) =>
                  setPicks((current) => ({
                    ...current,
                    [line.id]: String(value),
                  }))
                }
                className="gap-0 overflow-hidden rounded-lg border border-border"
              >
                {line.prices
                  .filter((price) => price.priced)
                  .map((price) => (
                    <PickRow
                      key={price.id}
                      id={`${id}-${price.id}`}
                      value={price.id}
                    >
                      <span className="tabular-nums">
                        {formatQuantity(price.quantity, line.unitCode)}
                      </span>
                      <Money
                        value={price.amount}
                        currency={quote.currency}
                        className="ms-auto font-medium"
                      />
                    </PickRow>
                  ))}
                <PickRow id={`${id}-${line.id}-skip`} value={SKIP}>
                  <span className="text-muted-foreground">
                    {t("purchasing:quotes.order.skip")}
                  </span>
                </PickRow>
              </RadioGroup>
            </li>
          ))}
        </ul>
        {canUpdateSuppliers() && (
          <label
            htmlFor={`${id}-save`}
            className="flex w-fit items-center gap-2 text-sm"
          >
            <Checkbox
              id={`${id}-save`}
              checked={savePrices}
              onCheckedChange={(checked) => setSavePrices(checked === true)}
            />
            {t("purchasing:quotes.order.savePrices")}
          </label>
        )}
      </FormDialog>
      <PreflightDialog {...guarded.dialogProps} describe={describe} />
    </>
  );
}

function PickRow({
  id,
  value,
  children,
}: {
  id: string;
  value: string;
  children: React.ReactNode;
}) {
  return (
    <label
      htmlFor={id}
      className="flex min-h-9 cursor-pointer items-center gap-2 border-border/60 border-b px-3 py-1.5 text-sm last:border-b-0 hover:bg-accent/60 pointer-coarse:min-h-11 has-data-checked:bg-accent"
    >
      <Radio id={id} value={value} />
      {children}
    </label>
  );
}
