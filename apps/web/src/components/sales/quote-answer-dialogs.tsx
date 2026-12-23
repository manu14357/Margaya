import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { formatAmount } from "@/components/purchasing/price";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { Quote, QuoteLine } from "@/fetchers/sales/quotes";
import type { QuoteMutations } from "@/hooks/mutations/sales/use-quote-mutations";
import { useSalesReasonOptions } from "@/hooks/queries/sales/use-quotes";
import { toast } from "@/lib/toast";
import { lineName, useQuoteError } from "./quote-ui";

type DialogProps = { open: boolean; onOpenChange: (open: boolean) => void };

/** Null: the line isn't taken; else the id of the quantity that is. */
type Choices = Record<string, string | null>;

const offeredLines = (quote: Quote) =>
  quote.lines.filter((line) => line.kind === "item" && !line.noQuote);

/** Writes down a yes that came by phone, by email or on paper. */
export function QuoteAcceptDialog({
  quote,
  accept,
  open,
  onOpenChange,
}: DialogProps & { quote: Quote; accept: QuoteMutations["accept"] }) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const explain = useQuoteError();
  const [choices, setChoices] = useState<Choices>({});
  const [name, setName] = useState("");
  const [customerPo, setCustomerPo] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const offered = offeredLines(quote);
  const charges = quote.lines.filter((line) => line.kind === "charge");

  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens, not when the quote refetches under it
  useEffect(() => {
    if (!open) return;
    setChoices(
      Object.fromEntries(
        offered.map((line) => [line.id, line.breaks[0]?.id ?? null]),
      ),
    );
    setName(quote.contact?.name ?? "");
    setCustomerPo("");
    setNote("");
    setError(null);
  }, [open]);

  const taken = offered.flatMap((line) => {
    const breakId = choices[line.id];
    return breakId ? [{ lineId: line.id, breakId }] : [];
  });

  const submit = () => {
    setError(null);
    accept.mutate(
      {
        lines: taken,
        name: orNull(name),
        customerPo: orNull(customerPo),
        note: orNull(note),
      },
      {
        onSuccess: () => {
          toast.success(t("sales:quotes.toast.accepted"));
          onOpenChange(false);
        },
        onError: (caught) => setError(explain(caught)),
      },
    );
  };

  return (
    <FormDialog
      className="sm:max-w-xl"
      open={open}
      onOpenChange={onOpenChange}
      title={t("sales:quotes.accept.title")}
      description={t("sales:quotes.accept.description")}
      submitLabel={t("sales:quotes.accept.submit")}
      submitDisabled={offered.length > 0 && taken.length === 0}
      pending={accept.isPending}
      error={error}
      onSubmit={submit}
    >
      {offered.length > 0 && (
        <fieldset className="min-w-0 space-y-2">
          <legend className="font-medium text-sm">
            {t("sales:quotes.accept.lines")}
          </legend>
          <ul className="divide-y divide-border/60 rounded-md border border-border">
            {offered.map((line) => (
              <ChoiceRow
                key={line.id}
                quote={quote}
                line={line}
                value={choices[line.id] ?? null}
                onChange={(value) =>
                  setChoices((current) => ({ ...current, [line.id]: value }))
                }
              />
            ))}
          </ul>
          {charges.length > 0 && (
            <p className="text-muted-foreground text-xs">
              {t("sales:quotes.accept.charges", {
                names: charges.map(lineName).join(", "),
              })}
            </p>
          )}
        </fieldset>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id={id("name")} label={t("sales:quotes.accept.name")}>
          <Input
            id={id("name")}
            value={name}
            maxLength={200}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />
        </FormField>
        <FormField id={id("po")} label={t("sales:quotes.fields.customerPo")}>
          <Input
            id={id("po")}
            value={customerPo}
            maxLength={200}
            autoComplete="off"
            onChange={(event) => setCustomerPo(event.target.value)}
          />
        </FormField>
      </div>
      <FormField id={id("note")} label={t("sales:quotes.accept.note")}>
        <Textarea
          id={id("note")}
          rows={2}
          maxLength={5_000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** One line: taken or not, and which of its quantities. */
function ChoiceRow({
  quote,
  line,
  value,
  onChange,
}: {
  quote: Quote;
  line: QuoteLine;
  value: string | null;
  onChange: (breakId: string | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const formatQuantity = useFormatQuantity();
  const name = lineName(line);
  const textOf = (entry: QuoteLine["breaks"][number]) =>
    [
      formatQuantity(entry.quantity, line.unitCode),
      entry.amount !== null &&
        formatAmount(entry.amount, quote.currency, i18n.resolvedLanguage),
    ]
      .filter(Boolean)
      .join(" · ");
  const [first] = line.breaks;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
      <span className="flex min-w-0 flex-1 basis-48 items-start gap-2">
        <Checkbox
          id={id}
          className="mt-0.5"
          checked={value !== null}
          onCheckedChange={(checked) =>
            onChange(checked === true ? (first?.id ?? null) : null)
          }
        />
        <Label htmlFor={id} className="min-w-0 break-words leading-5">
          {name}
        </Label>
      </span>
      {line.breaks.length > 1 ? (
        <OptionSelect
          size="sm"
          className="w-full sm:w-56"
          label={t("sales:quotes.accept.quantityOf", { name })}
          value={value ?? first?.id ?? null}
          disabled={value === null}
          options={line.breaks.map((entry) => ({
            value: entry.id,
            label: textOf(entry),
          }))}
          onChange={(next) => next && onChange(next)}
        />
      ) : (
        first && (
          <span className="text-muted-foreground text-sm tabular-nums">
            {textOf(first)}
          </span>
        )
      )}
    </li>
  );
}

/** Writes down a no, with the reason for the sales figures. */
export function QuoteLoseDialog({
  workspaceId,
  lose,
  open,
  onOpenChange,
}: DialogProps & { workspaceId: string; lose: QuoteMutations["lose"] }) {
  const { t } = useTranslation();
  const baseId = useId();
  const explain = useQuoteError();
  const reasons = useSalesReasonOptions(workspaceId, "lost", open);
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setReasonId(null);
    setNote("");
    setError(null);
  }, [open]);

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("sales:quotes.lose.title")}
      description={t("sales:quotes.lose.description")}
      submitLabel={t("sales:quotes.lose.submit")}
      pending={lose.isPending}
      error={error}
      onSubmit={() => {
        setError(null);
        lose.mutate(
          { reasonId, note: orNull(note) },
          {
            onSuccess: () => {
              toast.success(t("sales:quotes.toast.lost"));
              onOpenChange(false);
            },
            onError: (caught) => setError(explain(caught)),
          },
        );
      }}
    >
      <FormField
        id={`${baseId}-reason`}
        label={t("sales:quotes.lose.reason")}
        hint={
          reasons.data?.length === 0
            ? t("sales:quotes.lose.noReasons")
            : undefined
        }
      >
        <OptionSelect
          id={`${baseId}-reason`}
          value={reasonId}
          noneLabel={t("sales:quotes.noReason")}
          options={reasons.data ?? []}
          onChange={setReasonId}
        />
      </FormField>
      <FormField id={`${baseId}-note`} label={t("sales:quotes.lose.note")}>
        <Textarea
          id={`${baseId}-note`}
          rows={3}
          maxLength={5_000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}
