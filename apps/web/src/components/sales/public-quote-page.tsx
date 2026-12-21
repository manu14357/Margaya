import { Ban, Check, CircleCheck, Clock, FileDown, Lock } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { formatAmount } from "@/components/purchasing/price";
import {
  StateNote,
  SupplierField,
  SupplierFrame,
  SupplierHeader,
} from "@/components/purchasing/public-supplier-frame";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { trimZeros, useDay } from "@/components/purchasing/quote-ui";
import { FormError, orNull } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Radio, RadioGroup } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import {
  downloadPublicQuotePdf,
  type PublicQuote,
  type PublicQuoteLine,
} from "@/fetchers/sales/public-quote";
import {
  useAcceptQuote,
  useDeclineQuote,
  usePublicQuote,
} from "@/hooks/queries/sales/use-public-quote";
import { cn } from "@/lib/cn";
import { formatDateTime } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { saveFile } from "@/lib/save-file";
import { toast } from "@/lib/toast";
import {
  type Choices,
  chosenLines,
  chosenTotals,
  firstChoices,
  isGoods,
  taxPerLine,
  undecided,
} from "./public-quote-choice";

/**
 * The page a customer opens from a quote's link: what is offered, and Accept
 * or Decline. Nobody signs in, and it shows the quote as it was sent.
 */
export function PublicQuotePage({ token }: { token: string }) {
  const { t } = useTranslation();
  const quote = usePublicQuote(token);
  return (
    <SupplierFrame
      title={
        quote.data
          ? `${t("publicQuote:title")} ${quote.data.number}`
          : t("publicQuote:title")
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

function useMoney(quote: PublicQuote) {
  const { i18n } = useTranslation();
  return (value: string, decimals?: number) =>
    formatAmount(value, quote.currency, i18n.resolvedLanguage, decimals);
}

function QuoteDocument({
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
  const [choices, setChoices] = useState<Choices>(() => firstChoices(quote));
  const [missing, setMissing] = useState<string | null>(null);
  const [answering, setAnswering] = useState<"accept" | "decline" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const open = quote.status === "open";
  const choosing = open && quote.canAnswer;
  const goods = quote.lines.some(isGoods);
  // Every line left out on purpose: there is nothing to accept.
  const nothing =
    goods &&
    quote.lines.every((line) => !isGoods(line) || choices[line.key] === null);

  const settled = () => {
    setAnswering(null);
    setNotice(null);
    window.scrollTo?.({ top: 0 });
  };
  /** Null once the page shows something newer than what was answered. */
  const explain = (caught: unknown): string | null => {
    if (caught instanceof HttpError) {
      if (caught.status === 409 || caught.status === 404) {
        setAnswering(null);
        setNotice(t("publicQuote:changed"));
        void reload();
        return null;
      }
      if (caught.status === 429) return t("purchasing:public.tooMany");
    }
    return t("publicQuote:failed");
  };
  const accept = () => {
    const waiting = undecided(quote, choices);
    if (waiting) {
      setMissing(waiting.key);
      document
        .getElementById(`line-${waiting.key}`)
        ?.scrollIntoView({ block: "center" });
      return;
    }
    setAnswering("accept");
  };
  const download = async () => {
    setDownloading(true);
    try {
      const file = await downloadPublicQuotePdf(token, i18n.language);
      saveFile(file.blob, file.fileName);
    } catch {
      toast.error(t("publicQuote:pdfFailed"));
    } finally {
      setDownloading(false);
    }
  };

  const facts = [
    t("publicQuote:date", { date: day(quote.quoteDate) }),
    quote.expiresOn &&
      open &&
      t("publicQuote:validUntil", { date: day(quote.expiresOn) }),
    quote.reference && t("publicQuote:reference", { number: quote.reference }),
  ].filter(Boolean);

  return (
    <>
      <SupplierHeader
        company={quote.company}
        eyebrow={t("publicQuote:title")}
        title={
          quote.revision === 0
            ? quote.number
            : t("sales:quotes.numberRevision", {
                number: quote.number,
                revision: quote.revision,
              })
        }
        to={
          quote.contactName
            ? t("publicQuote:forPerson", {
                customer: quote.customerName,
                name: quote.contactName,
              })
            : t("publicQuote:for", { customer: quote.customerName })
        }
      >
        <p className="text-sm">{facts.join(" · ")}</p>
        <div className="pt-2">
          <Button
            variant="outline"
            size="sm"
            loading={downloading}
            onClick={() => void download()}
          >
            <FileDown aria-hidden />
            {t("publicQuote:pdf")}
          </Button>
        </div>
      </SupplierHeader>

      {notice && (
        <p
          role="alert"
          className="rounded-lg border border-border bg-muted px-4 py-3 text-sm"
        >
          {notice}
        </p>
      )}
      <AnswerNote quote={quote} />
      {quote.notes && (
        <p className="whitespace-pre-wrap break-words text-sm">{quote.notes}</p>
      )}

      <section aria-labelledby="quote-lines" className="space-y-3">
        <div className="space-y-1">
          <h2 id="quote-lines" className="font-semibold text-base">
            {t("publicQuote:lines")}
          </h2>
          {choosing && goods && (
            <p className="text-muted-foreground text-sm">
              {t("publicQuote:choose")}
            </p>
          )}
        </div>
        <ul className="flex flex-col gap-3">
          {quote.lines.map((line) => (
            <LineCard
              key={line.key}
              quote={quote}
              line={line}
              choosing={choosing}
              value={choices[line.key]}
              missing={missing === line.key}
              onChange={(value) => {
                setMissing(null);
                setChoices((current) => ({ ...current, [line.key]: value }));
              }}
            />
          ))}
        </ul>
      </section>

      <Totals quote={quote} choices={choosing ? choices : null} />

      {(quote.terms || quote.shipTo.length > 0 || quote.billTo.length > 0) && (
        <section className="grid gap-6 text-sm sm:grid-cols-2">
          {quote.shipTo.length > 0 && (
            <Detail title={t("publicQuote:shipTo")}>
              {quote.shipTo.join("\n")}
            </Detail>
          )}
          {quote.billTo.length > 0 && (
            <Detail title={t("publicQuote:billTo")}>
              {quote.billTo.join("\n")}
            </Detail>
          )}
          {quote.terms && (
            <Detail title={t("publicQuote:terms")} wide>
              {quote.terms}
            </Detail>
          )}
        </section>
      )}

      {choosing && (
        <div className="flex flex-col gap-3">
          {missing && <FormError>{t("publicQuote:chooseQuantity")}</FormError>}
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button size="lg" disabled={nothing} onClick={accept}>
              {t("publicQuote:accept")}
            </Button>
            <Button
              size="lg"
              variant="outline"
              onClick={() => setAnswering("decline")}
            >
              {t("publicQuote:decline")}
            </Button>
          </div>
        </div>
      )}
      {quote.ownerName && (
        <p className="text-muted-foreground text-sm">
          {t("publicQuote:questions", { name: quote.ownerName })}{" "}
          {quote.ownerEmail && (
            <a
              href={`mailto:${quote.ownerEmail}`}
              className="break-all text-foreground underline underline-offset-4"
            >
              {quote.ownerEmail}
            </a>
          )}
        </p>
      )}

      <AcceptDialog
        token={token}
        quote={quote}
        choices={choices}
        open={answering === "accept"}
        onOpenChange={(next) => setAnswering(next ? "accept" : null)}
        onSettled={settled}
        explain={explain}
      />
      <DeclineDialog
        token={token}
        quote={quote}
        open={answering === "decline"}
        onOpenChange={(next) => setAnswering(next ? "decline" : null)}
        onSettled={settled}
        explain={explain}
      />
    </>
  );
}

function Detail({
  title,
  wide = false,
  children,
}: {
  title: string;
  wide?: boolean;
  children: string;
}) {
  return (
    <div className={cn("min-w-0 space-y-1", wide && "sm:col-span-2")}>
      <h2 className="font-medium">{title}</h2>
      <p className="whitespace-pre-line break-words text-muted-foreground">
        {children}
      </p>
    </div>
  );
}

/** Where the quote stands once it can't be answered any more. */
function AnswerNote({ quote }: { quote: PublicQuote }) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const { answer } = quote;
  const when =
    answer?.answeredAt &&
    (answer.name
      ? t("publicQuote:answeredBy", {
          name: answer.name,
          date: formatDateTime(answer.answeredAt, i18n.language),
        })
      : t("publicQuote:answered", {
          date: formatDateTime(answer.answeredAt, i18n.language),
        }));
  switch (quote.status) {
    case "accepted":
    case "partly_accepted":
      return (
        <StateNote
          tone="success"
          icon={<CircleCheck />}
          title={t("publicQuote:acceptedTitle")}
        >
          {when && <p>{when}</p>}
          {answer?.customerPo && (
            <p>{t("publicQuote:yourOrder", { number: answer.customerPo })}</p>
          )}
          {answer?.note && <p className="whitespace-pre-line">{answer.note}</p>}
          <p>{t("publicQuote:acceptedDescription")}</p>
        </StateNote>
      );
    case "declined":
      return (
        <StateNote icon={<Ban />} title={t("publicQuote:declinedTitle")}>
          {when && <p>{when}</p>}
          {answer?.note && <p className="whitespace-pre-line">{answer.note}</p>}
        </StateNote>
      );
    case "expired":
      return (
        <StateNote icon={<Clock />} title={t("publicQuote:expiredTitle")}>
          <p>
            {quote.expiresOn
              ? t("publicQuote:expiredOn", { date: day(quote.expiresOn) })
              : t("publicQuote:closedDescription")}
          </p>
        </StateNote>
      );
    case "closed":
      return (
        <StateNote icon={<Lock />} title={t("publicQuote:closedTitle")}>
          <p>{t("publicQuote:closedDescription")}</p>
        </StateNote>
      );
    default:
      return quote.canAnswer ? null : (
        <StateNote icon={<Lock />} title={t("publicQuote:readOnlyTitle")}>
          <p>{t("publicQuote:readOnlyDescription")}</p>
        </StateNote>
      );
  }
}

function LineCard({
  quote,
  line,
  choosing,
  value,
  missing,
  onChange,
}: {
  quote: PublicQuote;
  line: PublicQuoteLine;
  choosing: boolean;
  value: string | null | undefined;
  missing: boolean;
  onChange: (value: string | null) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const pick = choosing && isGoods(line);
  const several = line.breaks.length > 1;
  const won = quote.status === "accepted" || quote.status === "partly_accepted";
  const left = won && isGoods(line) && line.acceptedBreakKey === null;
  const [only] = line.breaks;
  return (
    <li
      id={`line-${line.key}`}
      className={cn(
        "space-y-3 rounded-lg border bg-card px-4 py-3",
        missing ? "border-destructive" : "border-border",
      )}
    >
      <div className="flex items-start gap-3">
        {pick && !several && (
          <Checkbox
            id={id}
            className="mt-0.5"
            checked={Boolean(value)}
            onCheckedChange={(checked) =>
              onChange(checked === true ? (only?.key ?? null) : null)
            }
          />
        )}
        <div className="min-w-0 flex-1 space-y-0.5">
          <h3
            className={cn(
              "break-words font-medium text-sm",
              left && "text-muted-foreground",
            )}
          >
            {pick && !several ? (
              <label htmlFor={id} className="cursor-pointer">
                {line.description}
              </label>
            ) : (
              line.description
            )}
          </h3>
          {(line.itemNumber || line.customerPartNumber) && (
            <p className="text-muted-foreground text-xs">
              {[
                line.itemNumber,
                line.customerPartNumber &&
                  t("publicQuote:yourPart", {
                    number: line.customerPartNumber,
                  }),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
          {line.note && (
            <p className="whitespace-pre-wrap break-words text-muted-foreground text-sm">
              {line.note}
            </p>
          )}
          {!several && !line.noQuote && only && (
            <Offer quote={quote} line={line} entry={only} />
          )}
        </div>
      </div>
      {line.noQuote ? (
        <p className="text-muted-foreground text-sm">
          {t("publicQuote:notQuoted")}
        </p>
      ) : (
        several &&
        (pick ? (
          <RadioGroup
            aria-label={t("publicQuote:quantityOf", {
              name: line.description,
            })}
            className="gap-0 divide-y divide-border/60"
            value={value === undefined ? "" : (value ?? "none")}
            onValueChange={(next) =>
              onChange(next === "none" ? null : String(next))
            }
          >
            {line.breaks.map((entry) => (
              // biome-ignore lint/a11y/noLabelWithoutControl: the radio is inside
              <label
                key={entry.key}
                className="flex cursor-pointer items-start gap-3 py-2 pointer-coarse:min-h-11"
              >
                <Radio value={entry.key} className="mt-0.5" />
                <Offer quote={quote} line={line} entry={entry} />
              </label>
            ))}
            {/* biome-ignore lint/a11y/noLabelWithoutControl: the radio is inside */}
            <label className="flex cursor-pointer items-center gap-3 py-2 text-muted-foreground text-sm pointer-coarse:min-h-11">
              <Radio value="none" />
              {t("publicQuote:leaveOut")}
            </label>
          </RadioGroup>
        ) : (
          <ul className="divide-y divide-border/60">
            {line.breaks.map((entry) => (
              <li key={entry.key} className="flex items-start gap-3 py-2">
                {line.acceptedBreakKey === entry.key && (
                  <Check
                    role="img"
                    aria-label={t("publicQuote:taken")}
                    className="mt-0.5 size-4 shrink-0 text-(--status-completed)"
                  />
                )}
                <Offer
                  quote={quote}
                  line={line}
                  entry={entry}
                  muted={won && line.acceptedBreakKey !== entry.key}
                />
              </li>
            ))}
          </ul>
        ))
      )}
      {left && (
        <p className="text-muted-foreground text-xs">
          {t("publicQuote:notTaken")}
        </p>
      )}
    </li>
  );
}

/** "100 pcs × $4.20" with the amount at the end, and the days under it. */
function Offer({
  quote,
  line,
  entry,
  muted = false,
}: {
  quote: PublicQuote;
  line: PublicQuoteLine;
  entry: PublicQuoteLine["breaks"][number];
  muted?: boolean;
}) {
  const { t } = useTranslation();
  const money = useMoney(quote);
  const formatQuantity = useFormatQuantity();
  const discount = Number(entry.discountPercent) > 0;
  return (
    <span
      className={cn(
        "block min-w-0 flex-1 text-sm tabular-nums",
        muted && "text-muted-foreground",
      )}
    >
      <span className="flex flex-wrap items-baseline justify-between gap-x-4">
        <span className="text-muted-foreground">
          {line.kind === "charge" && t("publicQuote:always")}
          {line.kind === "item" && (
            <>
              <span className={muted ? undefined : "text-foreground"}>
                {formatQuantity(entry.quantity, line.unitCode)}
              </span>
              {" × "}
              {money(entry.unitPrice, 6)}
            </>
          )}
          {discount &&
            ` ${t("publicQuote:discount", { percent: trimZeros(entry.discountPercent) })}`}
        </span>
        <span className={cn("ms-auto", !muted && "font-medium")}>
          {money(entry.amount)}
        </span>
      </span>
      {entry.leadTimeDays !== null && (
        <span className="block text-muted-foreground text-xs">
          {t("publicQuote:days", { count: entry.leadTimeDays })}
        </span>
      )}
    </span>
  );
}

/** What is chosen while choosing; what was accepted afterwards. */
function Totals({
  quote,
  choices,
}: {
  quote: PublicQuote;
  choices: Choices | null;
}) {
  const { t } = useTranslation();
  const money = useMoney(quote);
  const single = quote.lines.every((line) => line.breaks.length <= 1);
  const totals =
    choices !== null
      ? chosenTotals(quote, choices)
      : quote.status === "accepted" || quote.status === "partly_accepted"
        ? quote.answer
        : single
          ? chosenTotals(quote, firstChoices(quote))
          : null;
  if (!totals) return null;
  const row = (label: string, value: string, strong = false) => (
    <div
      className={cn(
        "flex items-baseline justify-between gap-6",
        strong && "font-semibold text-base",
      )}
    >
      <dt className={strong ? undefined : "text-muted-foreground"}>{label}</dt>
      <dd className="tabular-nums">{money(value)}</dd>
    </div>
  );
  return (
    <dl
      aria-live="polite"
      className="ms-auto w-full max-w-xs space-y-1 px-4 text-sm"
    >
      {(taxPerLine(quote) || Number(quote.taxPercent) !== 0) && (
        <>
          {row(t("publicQuote:subtotal"), totals.subtotal)}
          {row(
            taxPerLine(quote)
              ? t("publicQuote:taxAll")
              : t("publicQuote:tax", { percent: trimZeros(quote.taxPercent) }),
            totals.taxAmount,
          )}
        </>
      )}
      {row(t("publicQuote:total"), totals.total, true)}
    </dl>
  );
}

type AnswerDialogProps = {
  token: string;
  quote: PublicQuote;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSettled: () => void;
  explain: (caught: unknown) => string | null;
};

function AcceptDialog({
  token,
  quote,
  choices,
  open,
  onOpenChange,
  onSettled,
  explain,
}: AnswerDialogProps & { choices: Choices }) {
  const { t } = useTranslation();
  const id = useId();
  const money = useMoney(quote);
  const accept = useAcceptQuote(token);
  const [name, setName] = useState(quote.contactName ?? "");
  const [customerPo, setCustomerPo] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) setError(null);
  }, [open]);
  const taken = chosenLines(quote, choices);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("publicQuote:acceptTitle", { number: quote.number })}
      description={t("publicQuote:acceptSummary", {
        count: taken.length,
        total: money(chosenTotals(quote, choices).total),
      })}
      submitLabel={t("publicQuote:accept")}
      submitDisabled={!name.trim()}
      pending={accept.isPending}
      error={error}
      onSubmit={() => {
        setError(null);
        accept.mutate(
          {
            name: name.trim(),
            customerPo: orNull(customerPo),
            note: orNull(note),
            revision: quote.revision,
            lines: taken,
          },
          {
            onSuccess: onSettled,
            onError: (caught) => setError(explain(caught)),
          },
        );
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <SupplierField id={`${id}-name`} label={t("purchasing:public.name")}>
          <Input
            id={`${id}-name`}
            value={name}
            maxLength={200}
            required
            autoComplete="name"
            onChange={(event) => setName(event.target.value)}
          />
        </SupplierField>
        <SupplierField id={`${id}-po`} label={t("publicQuote:yourOrderNumber")}>
          <Input
            id={`${id}-po`}
            value={customerPo}
            maxLength={200}
            autoComplete="off"
            onChange={(event) => setCustomerPo(event.target.value)}
          />
        </SupplierField>
      </div>
      <SupplierField id={`${id}-note`} label={t("publicQuote:note")}>
        <Textarea
          id={`${id}-note`}
          rows={3}
          maxLength={2_000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </SupplierField>
      <p className="text-muted-foreground text-xs">
        {t("publicQuote:finalHint")}
      </p>
    </FormDialog>
  );
}

function DeclineDialog({
  token,
  quote,
  open,
  onOpenChange,
  onSettled,
  explain,
}: AnswerDialogProps) {
  const { t } = useTranslation();
  const id = useId();
  const decline = useDeclineQuote(token);
  const [name, setName] = useState(quote.contactName ?? "");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) setError(null);
  }, [open]);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("publicQuote:declineTitle", { number: quote.number })}
      description={t("publicQuote:declineDescription")}
      submitLabel={t("publicQuote:decline")}
      submitDisabled={!name.trim()}
      pending={decline.isPending}
      error={error}
      onSubmit={() => {
        setError(null);
        decline.mutate(
          {
            name: name.trim(),
            note: orNull(note),
            revision: quote.revision,
          },
          {
            onSuccess: onSettled,
            onError: (caught) => setError(explain(caught)),
          },
        );
      }}
    >
      <SupplierField id={`${id}-name`} label={t("purchasing:public.name")}>
        <Input
          id={`${id}-name`}
          value={name}
          maxLength={200}
          required
          autoComplete="name"
          onChange={(event) => setName(event.target.value)}
        />
      </SupplierField>
      <SupplierField id={`${id}-note`} label={t("publicQuote:declineReason")}>
        <Textarea
          id={`${id}-note`}
          rows={3}
          maxLength={2_000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </SupplierField>
    </FormDialog>
  );
}
