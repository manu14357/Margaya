import { Ban, CircleCheck, Lock, Plus } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type {
  PublicQuote,
  PublicQuoteLine,
} from "@/fetchers/purchasing/public-supplier";
import {
  useAnswerQuote,
  useDeclineQuote,
  usePublicQuote,
} from "@/hooks/queries/purchasing/use-public-supplier";
import { cn } from "@/lib/cn";
import { formatDateTime } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { formatAmount, PriceInput } from "./price";
import {
  answerOf,
  clearDraft,
  type DraftProblem,
  draftOf,
  type LineDraft,
  loadDraft,
  type PriceDraft,
  priceTotal,
  type QuoteDraft,
  saveDraft,
} from "./public-quote-draft";
import {
  StateNote,
  SupplierField,
  SupplierFrame,
  SupplierHeader,
} from "./public-supplier-frame";
import { useDay } from "./quote-ui";
import { FormError } from "./supplier-ui";

/**
 * The page a supplier fills in from a link: what is asked, a price per
 * quantity, and Send or Decline. Nobody signs in, and it shows nothing but
 * this supplier's own request.
 */
export function PublicQuotePage({ token }: { token: string }) {
  const { t } = useTranslation();
  const quote = usePublicQuote(token);
  return (
    <SupplierFrame
      title={
        quote.data &&
        `${t("purchasing:public.quote.eyebrow")} ${quote.data.number}`
      }
      query={{
        isPending: quote.isPending,
        error: quote.error,
        hasData: Boolean(quote.data),
        refetch: () => void quote.refetch(),
      }}
    >
      {quote.data && (
        <QuoteDocument
          token={token}
          quote={quote.data}
          reload={() => quote.refetch()}
        />
      )}
    </SupplierFrame>
  );
}

export function QuoteDocument({
  token,
  quote,
  reload,
}: {
  token: string;
  quote: PublicQuote;
  reload: () => Promise<unknown>;
}) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  // After an answer the page rests; "Change prices" opens the form again.
  const [changing, setChanging] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const editing = quote.canAnswer && (quote.status === "open" || changing);

  const settled = () => {
    setChanging(false);
    setNotice(null);
    window.scrollTo?.({ top: 0 });
  };
  const stale = async () => {
    await reload();
    setChanging(false);
    setNotice(t("purchasing:public.quote.changed"));
  };

  const facts = [
    quote.dueDate &&
      t("purchasing:public.quote.dueDate", { date: day(quote.dueDate) }),
    quote.requiredDate &&
      t("purchasing:public.quote.requiredDate", {
        date: day(quote.requiredDate),
      }),
    t("purchasing:public.quote.currency", { currency: quote.currency }),
    quote.buyerName &&
      t("purchasing:public.quote.buyer", { name: quote.buyerName }),
  ].filter(Boolean);
  const submittedBy =
    quote.answer.submittedAt &&
    t("purchasing:public.quote.submittedBy", {
      name: quote.answer.name ?? "",
      date: formatDateTime(quote.answer.submittedAt, i18n.language),
    });

  return (
    <>
      <SupplierHeader
        company={quote.company}
        eyebrow={`${t("purchasing:public.quote.eyebrow")} ${quote.number}`}
        title={quote.title || quote.number}
        to={t("purchasing:public.quote.to", { supplier: quote.supplierName })}
      >
        <p className="text-sm">{facts.join(" · ")}</p>
        {quote.note && (
          <p className="whitespace-pre-wrap break-words pt-2 text-sm">
            {quote.note}
          </p>
        )}
      </SupplierHeader>

      {notice && (
        <p
          role="alert"
          className="rounded-lg border border-border bg-muted px-4 py-3 text-sm"
        >
          {notice}
        </p>
      )}
      {!editing && quote.status === "submitted" && (
        <StateNote
          tone="success"
          icon={<CircleCheck />}
          title={t("purchasing:public.quote.submittedTitle")}
          action={
            quote.canAnswer && (
              <Button variant="outline" onClick={() => setChanging(true)}>
                {t("purchasing:public.quote.change")}
              </Button>
            )
          }
        >
          <p>{submittedBy}</p>
          <p>
            {quote.canAnswer
              ? t("purchasing:public.quote.submittedDescription")
              : t("purchasing:public.quote.closedDescription")}
          </p>
        </StateNote>
      )}
      {!editing && quote.status === "declined" && (
        <StateNote
          icon={<Ban />}
          title={t("purchasing:public.quote.declinedTitle")}
          action={
            quote.canAnswer && (
              <Button variant="outline" onClick={() => setChanging(true)}>
                {t("purchasing:public.quote.quoteAnyway")}
              </Button>
            )
          }
        >
          {quote.canAnswer && t("purchasing:public.quote.declinedDescription")}
        </StateNote>
      )}
      {quote.status === "closed" && (
        <StateNote
          icon={<Lock />}
          title={t("purchasing:public.quote.closedTitle")}
        >
          <p>{t("purchasing:public.quote.closedDescription")}</p>
          {submittedBy && <p>{submittedBy}</p>}
        </StateNote>
      )}

      {editing ? (
        <QuoteForm
          // A reloaded request starts from what it says now; prices typed in
          // another currency don't carry over.
          key={[quote.currency, ...quote.lines.map((line) => line.id)].join()}
          token={token}
          quote={quote}
          onSettled={settled}
          onStale={() => void stale()}
          onCancel={
            quote.status === "open" ? undefined : () => setChanging(false)
          }
        />
      ) : (
        <QuoteAnswerView quote={quote} />
      )}
    </>
  );
}

/** The lines as they were answered, or only asked, without fields. */
function QuoteAnswerView({ quote }: { quote: PublicQuote }) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const formatQuantity = useFormatQuantity();
  const money = (value: string, decimals?: number) =>
    formatAmount(value, quote.currency, i18n.resolvedLanguage, decimals);
  const details = [
    quote.answer.reference &&
      `${t("purchasing:public.quote.reference")}: ${quote.answer.reference}`,
    quote.answer.validUntil &&
      `${t("purchasing:public.quote.validUntil")}: ${day(quote.answer.validUntil)}`,
    /[1-9]/.test(quote.answer.shippingCost) &&
      `${t("purchasing:public.quote.shippingCost")}: ${money(quote.answer.shippingCost)}`,
  ].filter(Boolean);
  return (
    <section aria-labelledby="supplier-lines" className="space-y-3">
      <h2 id="supplier-lines" className="font-semibold text-base">
        {t("purchasing:public.quote.lines")}
      </h2>
      <ul className="flex flex-col gap-3">
        {quote.lines.map((line) => (
          <li
            key={line.id}
            className="rounded-lg border border-border bg-card px-4 py-3"
          >
            <LineHeading line={line} />
            {line.noBid ? (
              <p className="mt-2 text-muted-foreground text-sm">
                {t("purchasing:public.quote.noBid")}
              </p>
            ) : (
              <ul className="mt-2 flex flex-col gap-1.5 text-sm">
                {line.prices.map((price) => {
                  const setup = /[1-9]/.test(price.setupPrice);
                  return (
                    <li
                      key={price.quantity}
                      className="flex flex-wrap items-baseline justify-between gap-x-4 tabular-nums"
                    >
                      <span>
                        {formatQuantity(price.quantity, line.unitCode)}
                      </span>
                      {price.unitPrice !== null && (
                        <span className="text-muted-foreground">
                          {[
                            money(price.unitPrice, 6),
                            setup &&
                              `${t("purchasing:public.quote.setupPrice")} ${money(price.setupPrice)}`,
                            price.leadTimeDays !== null &&
                              t("purchasing:quotes.lines.days", {
                                count: price.leadTimeDays,
                              }),
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {line.supplierNote && (
              <p className="mt-2 whitespace-pre-wrap break-words text-muted-foreground text-sm">
                {line.supplierNote}
              </p>
            )}
          </li>
        ))}
      </ul>
      {(details.length > 0 || quote.answer.note) && (
        <div className="space-y-1 text-muted-foreground text-sm">
          {details.length > 0 && <p>{details.join(" · ")}</p>}
          {quote.answer.note && (
            <p className="whitespace-pre-wrap break-words">
              {quote.answer.note}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function LineHeading({ line }: { line: PublicQuoteLine }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <h3 className="break-words font-medium text-sm">{line.description}</h3>
      {line.itemNumber && (
        <p className="font-mono text-muted-foreground text-xs">
          {line.itemNumber}
        </p>
      )}
      {line.note && (
        <p className="whitespace-pre-wrap break-words text-muted-foreground text-sm">
          {line.note}
        </p>
      )}
    </div>
  );
}

function QuoteForm({
  token,
  quote,
  onSettled,
  onStale,
  onCancel,
}: {
  token: string;
  quote: PublicQuote;
  onSettled: () => void;
  onStale: () => void;
  onCancel?: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const answer = useAnswerQuote(token);
  const [kept] = useState(() => loadDraft(quote));
  const [draft, setDraft] = useState<QuoteDraft>(() => kept ?? draftOf(quote));
  const [problem, setProblem] = useState<DraftProblem | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [declining, setDeclining] = useState(false);
  const touched = useRef(false);
  const today = new Date().toLocaleDateString("en-CA");

  // Typing is kept a moment after it stops.
  useEffect(() => {
    if (!touched.current) return;
    const timer = setTimeout(() => {
      // Sent in the meantime: nothing left to keep.
      if (touched.current) saveDraft(quote, draft);
    }, 400);
    return () => clearTimeout(timer);
  }, [quote, draft]);

  const change = (patch: Partial<QuoteDraft>) => {
    touched.current = true;
    setProblem(null);
    setFailed(null);
    setDraft((current) => ({ ...current, ...patch }));
  };
  const forget = () => {
    touched.current = false;
    clearDraft(quote);
  };
  const changeLine = (lineId: string, patch: Partial<LineDraft>) => {
    const line = draft.lines[lineId];
    if (line) {
      change({ lines: { ...draft.lines, [lineId]: { ...line, ...patch } } });
    }
  };

  const explain = (caught: unknown): string | null => {
    if (caught instanceof HttpError) {
      if (caught.status === 409) {
        // The lines changed or the request closed: a kept draft that no
        // longer fits is dropped when the form opens again.
        onStale();
        return null;
      }
      if (caught.status === 404) {
        onStale();
        return null;
      }
      if (caught.status === 429) return t("purchasing:public.tooMany");
    }
    return t("purchasing:public.quote.failed");
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (answer.isPending) return;
    const read = answerOf(quote, draft);
    if ("problem" in read) {
      setProblem(read.problem);
      const target =
        "lineId" in read.problem
          ? `${id}-${read.problem.lineId}`
          : read.problem.code === "name"
            ? `${id}-name`
            : read.problem.code === "shipping"
              ? `${id}-shipping`
              : null;
      if (target) {
        const element = document.getElementById(target);
        element?.scrollIntoView({ block: "center" });
        element?.focus();
      }
      return;
    }
    setFailed(null);
    answer.mutate(read.answer, {
      onSuccess: () => {
        forget();
        onSettled();
      },
      onError: (caught) => setFailed(explain(caught)),
    });
  };

  const problemText = (() => {
    switch (problem?.code) {
      case "price":
        return t("purchasing:public.quote.invalidPrice");
      case "days":
        return t("purchasing:public.quote.invalidDays");
      case "shipping":
        return t("purchasing:public.quote.invalidAmount", {
          count: quote.currencyDigits,
        });
      case "name":
        return t("purchasing:public.nameRequired");
      case "empty":
        return t("purchasing:public.quote.missingPrice");
      default:
        return failed;
    }
  })();

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-8">
      {kept && !touched.current && (
        <p role="status" className="text-muted-foreground text-sm">
          {t("purchasing:public.quote.draft")}
        </p>
      )}
      <section aria-labelledby={`${id}-lines`} className="space-y-3">
        <h2 id={`${id}-lines`} className="font-semibold text-base">
          {t("purchasing:public.quote.lines")}
        </h2>
        <ul className="flex flex-col gap-3">
          {quote.lines.map((line) => {
            const typed = draft.lines[line.id];
            return (
              typed && (
                <LineFields
                  key={line.id}
                  id={`${id}-${line.id}`}
                  quote={quote}
                  line={line}
                  draft={typed}
                  invalid={
                    problem !== null &&
                    "lineId" in problem &&
                    problem.lineId === line.id
                      ? problemText
                      : null
                  }
                  onChange={(patch) => changeLine(line.id, patch)}
                />
              )
            );
          })}
        </ul>
      </section>

      <section
        aria-labelledby={`${id}-details`}
        className="space-y-4 rounded-lg border border-border bg-card px-4 py-4"
      >
        <h2 id={`${id}-details`} className="font-semibold text-base">
          {t("purchasing:public.quote.details")}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <SupplierField
            id={`${id}-name`}
            label={t("purchasing:public.name")}
            error={problem?.code === "name" && problemText}
          >
            <Input
              id={`${id}-name`}
              value={draft.name}
              maxLength={200}
              required
              autoComplete="name"
              aria-invalid={problem?.code === "name" || undefined}
              onChange={(event) => change({ name: event.target.value })}
            />
          </SupplierField>
          <SupplierField
            id={`${id}-reference`}
            label={t("purchasing:public.quote.reference")}
          >
            <Input
              id={`${id}-reference`}
              value={draft.reference}
              maxLength={200}
              autoComplete="off"
              onChange={(event) => change({ reference: event.target.value })}
            />
          </SupplierField>
          <SupplierField
            id={`${id}-valid`}
            label={t("purchasing:public.quote.validUntil")}
          >
            <Input
              id={`${id}-valid`}
              type="date"
              min={today}
              value={draft.validUntil}
              onChange={(event) => change({ validUntil: event.target.value })}
            />
          </SupplierField>
          <SupplierField
            id={`${id}-shipping`}
            label={t("purchasing:public.quote.shippingCost")}
            error={problem?.code === "shipping" && problemText}
          >
            <PriceInput
              id={`${id}-shipping`}
              value={draft.shippingCost}
              currency={quote.currency}
              invalid={problem?.code === "shipping"}
              onChange={(shippingCost) => change({ shippingCost })}
            />
          </SupplierField>
        </div>
        <SupplierField
          id={`${id}-note`}
          label={t("purchasing:public.quote.note")}
        >
          <Textarea
            id={`${id}-note`}
            rows={3}
            maxLength={2_000}
            value={draft.note}
            onChange={(event) => change({ note: event.target.value })}
          />
        </SupplierField>
      </section>

      <div className="flex flex-col gap-3">
        {/* What is wrong with one field shows at that field. */}
        {(!problem || problem.code === "empty") && (
          <FormError>{problemText}</FormError>
        )}
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="submit" size="lg" loading={answer.isPending}>
            {quote.status === "submitted"
              ? t("purchasing:public.quote.sendAgain")
              : t("purchasing:public.quote.send")}
          </Button>
          {quote.status !== "declined" && (
            <Button
              type="button"
              size="lg"
              variant="outline"
              onClick={() => setDeclining(true)}
            >
              {t("purchasing:public.quote.decline")}
            </Button>
          )}
          {onCancel && (
            <Button type="button" size="lg" variant="ghost" onClick={onCancel}>
              {t("purchasing:public.quote.back")}
            </Button>
          )}
        </div>
      </div>
      <DeclineDialog
        token={token}
        name={draft.name}
        open={declining}
        onOpenChange={setDeclining}
        onDeclined={() => {
          forget();
          onSettled();
        }}
        explain={explain}
      />
    </form>
  );
}

function LineFields({
  id,
  quote,
  line,
  draft,
  invalid,
  onChange,
}: {
  id: string;
  quote: PublicQuote;
  line: PublicQuoteLine;
  draft: LineDraft;
  invalid: string | null;
  onChange: (patch: Partial<LineDraft>) => void;
}) {
  const { t } = useTranslation();
  const [details, setDetails] = useState(
    Boolean(draft.partNumber || draft.note),
  );
  const changePrice = (index: number, patch: Partial<PriceDraft>) =>
    onChange({
      prices: draft.prices.map((price, position) =>
        position === index ? { ...price, ...patch } : price,
      ),
    });
  return (
    <li
      id={id}
      tabIndex={-1}
      className={cn(
        "flex flex-col gap-3 rounded-lg border bg-card px-4 py-3 outline-none",
        invalid ? "border-destructive" : "border-border",
      )}
    >
      <LineHeading line={line} />
      {!draft.noBid && (
        <ul className="flex flex-col gap-4">
          {draft.prices.map((price, index) => (
            <PriceFields
              key={price.quantity}
              quote={quote}
              line={line}
              price={price}
              onChange={(patch) => changePrice(index, patch)}
            />
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label
          htmlFor={`${id}-nobid`}
          className="flex items-center gap-2 text-sm pointer-coarse:min-h-11"
        >
          <Checkbox
            id={`${id}-nobid`}
            checked={draft.noBid}
            onCheckedChange={(checked) => onChange({ noBid: checked === true })}
          />
          {t("purchasing:public.quote.noBid")}
        </label>
        {!details && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setDetails(true)}
          >
            <Plus aria-hidden />
            {t("purchasing:public.quote.addDetails")}
          </Button>
        )}
      </div>
      {details && (
        <div className="grid gap-4 sm:grid-cols-2">
          <SupplierField
            id={`${id}-part`}
            label={t("purchasing:public.quote.partNumber")}
          >
            <Input
              id={`${id}-part`}
              value={draft.partNumber}
              maxLength={200}
              autoComplete="off"
              onChange={(event) => onChange({ partNumber: event.target.value })}
            />
          </SupplierField>
          <SupplierField
            id={`${id}-note`}
            label={t("purchasing:public.quote.lineNote")}
          >
            <Input
              id={`${id}-note`}
              value={draft.note}
              maxLength={1_000}
              autoComplete="off"
              onChange={(event) => onChange({ note: event.target.value })}
            />
          </SupplierField>
        </div>
      )}
      {invalid && <FormError>{invalid}</FormError>}
    </li>
  );
}

/** One quantity: its price, setup charge and days, and what that adds up to. */
function PriceFields({
  quote,
  line,
  price,
  onChange,
}: {
  quote: PublicQuote;
  line: PublicQuoteLine;
  price: PriceDraft;
  onChange: (patch: Partial<PriceDraft>) => void;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const formatQuantity = useFormatQuantity();
  const total = priceTotal(price, quote.currencyDigits);
  return (
    <li>
      <fieldset className="min-w-0 space-y-2">
        <legend className="flex w-full flex-wrap items-baseline justify-between gap-x-3 text-sm">
          <span className="font-medium tabular-nums">
            {formatQuantity(price.quantity, line.unitCode)}
          </span>
          {total !== null && (
            <span className="text-muted-foreground tabular-nums">
              {t("purchasing:public.quote.total")}{" "}
              {formatAmount(total, quote.currency, i18n.resolvedLanguage)}
            </span>
          )}
        </legend>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <SupplierField
            id={`${id}-unit`}
            label={t("purchasing:public.quote.unitPrice")}
            className="max-sm:col-span-2"
          >
            <PriceInput
              id={`${id}-unit`}
              value={price.unitPrice}
              currency={quote.currency}
              onChange={(unitPrice) => onChange({ unitPrice })}
            />
          </SupplierField>
          <SupplierField
            id={`${id}-setup`}
            label={t("purchasing:public.quote.setupPrice")}
          >
            <PriceInput
              id={`${id}-setup`}
              value={price.setupPrice}
              currency={quote.currency}
              placeholder={t("purchasing:public.quote.optional")}
              onChange={(setupPrice) => onChange({ setupPrice })}
            />
          </SupplierField>
          <SupplierField
            id={`${id}-days`}
            label={t("purchasing:public.quote.leadTime")}
          >
            <Input
              id={`${id}-days`}
              inputMode="numeric"
              maxLength={4}
              autoComplete="off"
              placeholder={t("purchasing:public.quote.optional")}
              value={price.leadTimeDays}
              onChange={(event) =>
                onChange({ leadTimeDays: event.target.value })
              }
            />
          </SupplierField>
        </div>
      </fieldset>
    </li>
  );
}

function DeclineDialog({
  token,
  name: typedName,
  open,
  onOpenChange,
  onDeclined,
  explain,
}: {
  token: string;
  name: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeclined: () => void;
  explain: (caught: unknown) => string | null;
}) {
  const { t } = useTranslation();
  const id = useId();
  const decline = useDeclineQuote(token);
  const [name, setName] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the name typed on the form is only where this one starts
  useEffect(() => {
    if (!open) return;
    setName(typedName);
    setError(null);
  }, [open]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    // This dialog sits inside the quote's own form.
    event.stopPropagation();
    if (!name.trim()) {
      setError(t("purchasing:public.nameRequired"));
      return;
    }
    setError(null);
    decline.mutate(
      { name: name.trim(), reason: reason.trim() || null },
      {
        onSuccess: () => {
          onOpenChange(false);
          onDeclined();
        },
        onError: (caught) => setError(explain(caught)),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} noValidate className="contents">
          <DialogHeader>
            <DialogTitle>
              {t("purchasing:public.quote.declineTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("purchasing:public.quote.declineDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <SupplierField
              id={`${id}-name`}
              label={t("purchasing:public.name")}
            >
              <Input
                id={`${id}-name`}
                value={name}
                maxLength={200}
                autoComplete="name"
                onChange={(event) => setName(event.target.value)}
              />
            </SupplierField>
            <SupplierField
              id={`${id}-reason`}
              label={t("purchasing:public.quote.declineReason")}
            >
              <Textarea
                id={`${id}-reason`}
                rows={3}
                maxLength={2_000}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </SupplierField>
            <FormError>{error}</FormError>
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("purchasing:public.quote.back")}
            </Button>
            <Button type="submit" loading={decline.isPending}>
              {t("purchasing:public.quote.declineConfirm")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
