import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, CircleCheck, FileDown, Lock } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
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
import { orNull } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  answerPublicEstimate,
  getPublicEstimate,
  getPublicEstimatePdf,
  type PublicEstimate,
} from "@/fetchers/service/public-service";
import { cn } from "@/lib/cn";
import { formatDateTime } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { saveFile } from "@/lib/save-file";
import { toast } from "@/lib/toast";

type Answer = "approved" | "declined";
const KEY = ["public-service-estimate"];

/**
 * The estimate a customer approves or declines from a link, once. It shows
 * what was sent and nothing else of the company.
 */
export function PublicEstimatePage({ token }: { token: string }) {
  const { t } = useTranslation();
  const estimate = useQuery({
    // No token in the key: a key can end up in a saved cache or an error
    // report. One page shows one link, and leaves nothing cached behind.
    queryKey: KEY,
    queryFn: () => getPublicEstimate(token),
    gcTime: 0,
    retry: (count, error) =>
      count < 2 && !(error instanceof HttpError && error.status < 500),
    meta: { persist: false },
  });
  return (
    <SupplierFrame
      title={
        estimate.data
          ? t("publicService:estimate.title", { number: estimate.data.number })
          : undefined
      }
      query={{
        isPending: estimate.isPending,
        error: estimate.error,
        hasData: Boolean(estimate.data),
        refetch: () => void estimate.refetch(),
      }}
    >
      {estimate.data && (
        <EstimateDocument
          token={token}
          estimate={estimate.data}
          reload={() => estimate.refetch()}
        />
      )}
    </SupplierFrame>
  );
}

function useMoney(estimate: PublicEstimate) {
  const { i18n } = useTranslation();
  return (value: string) =>
    formatAmount(
      value,
      estimate.currency,
      i18n.resolvedLanguage,
      estimate.currencyDigits,
    );
}

function EstimateDocument({
  token,
  estimate,
  reload,
}: {
  token: string;
  estimate: PublicEstimate;
  reload: () => Promise<unknown>;
}) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const [answering, setAnswering] = useState<Answer | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const unit = estimate.unit
    ? [estimate.unit.name, estimate.unit.serialNumber]
        .filter(Boolean)
        .join(" · ")
    : null;

  /** Null once the page shows something newer than what was answered. */
  const explain = (caught: unknown): string | null => {
    if (caught instanceof HttpError) {
      if (caught.status === 409 || caught.status === 404) {
        setAnswering(null);
        setNotice(t("publicService:estimate.changed"));
        void reload();
        return null;
      }
      if (caught.status === 429) return t("purchasing:public.tooMany");
    }
    return t("publicService:estimate.failed");
  };
  const download = async () => {
    setDownloading(true);
    try {
      const blob = await getPublicEstimatePdf(token, i18n.language);
      saveFile(blob, `${estimate.number}-estimate.pdf`);
    } catch {
      toast.error(t("publicService:estimate.pdfFailed"));
    } finally {
      setDownloading(false);
    }
  };
  const facts = [
    t("publicService:estimate.date", { date: day(estimate.date) }),
    unit,
    estimate.customerReference &&
      t("publicService:estimate.reference", {
        number: estimate.customerReference,
      }),
  ].filter(Boolean);

  return (
    <>
      <SupplierHeader
        company={estimate.company}
        eyebrow={t("publicService:estimate.eyebrow")}
        title={estimate.number}
        to={
          estimate.contactName
            ? t("publicService:forPerson", {
                customer: estimate.customerName,
                name: estimate.contactName,
              })
            : t("publicService:for", { customer: estimate.customerName })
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
            {t("publicService:estimate.pdf")}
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
      <AnswerNote estimate={estimate} />

      {(estimate.problem || estimate.findings) && (
        <section className="grid gap-6 text-sm sm:grid-cols-2">
          {estimate.problem && (
            <Detail title={t("publicService:estimate.problem")}>
              {estimate.problem}
            </Detail>
          )}
          {estimate.findings && (
            <Detail title={t("publicService:estimate.findings")}>
              {estimate.findings}
            </Detail>
          )}
        </section>
      )}

      <Lines estimate={estimate} />

      {estimate.terms && (
        <Detail title={t("publicService:estimate.terms")}>
          {estimate.terms}
        </Detail>
      )}

      {estimate.canAnswer && (
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button size="lg" onClick={() => setAnswering("approved")}>
            {t("publicService:estimate.approve")}
          </Button>
          <Button
            size="lg"
            variant="outline"
            onClick={() => setAnswering("declined")}
          >
            {t("publicService:estimate.decline")}
          </Button>
        </div>
      )}

      <AnswerDialog
        token={token}
        estimate={estimate}
        answer={answering}
        onClose={() => setAnswering(null)}
        onSettled={() => {
          setAnswering(null);
          setNotice(null);
          window.scrollTo?.({ top: 0 });
        }}
        explain={explain}
      />
    </>
  );
}

function Detail({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <h2 className="font-medium text-muted-foreground text-xs">{title}</h2>
      <p className="whitespace-pre-wrap break-words text-sm">{children}</p>
    </div>
  );
}

/** Where the estimate stands, when it is no longer waiting. */
function AnswerNote({ estimate }: { estimate: PublicEstimate }) {
  const { t, i18n } = useTranslation();
  const { answer } = estimate;
  const by =
    answer?.name && answer.answeredAt
      ? t("publicService:estimate.answeredBy", {
          name: answer.name,
          date: formatDateTime(answer.answeredAt, i18n.language),
        })
      : null;
  if (estimate.status === "approved") {
    return (
      <StateNote
        tone="success"
        icon={<CircleCheck />}
        title={t("publicService:estimate.approvedTitle")}
      >
        {[by, answer?.note].filter(Boolean).join(" · ") ||
          t("publicService:estimate.approvedDescription")}
      </StateNote>
    );
  }
  if (estimate.status === "declined") {
    return (
      <StateNote
        icon={<Ban />}
        title={t("publicService:estimate.declinedTitle")}
      >
        {[by, answer?.note].filter(Boolean).join(" · ") || undefined}
      </StateNote>
    );
  }
  if (estimate.status === "closed" || !estimate.canAnswer) {
    return (
      <StateNote
        icon={<Lock />}
        title={t("publicService:estimate.closedTitle")}
      >
        {t("publicService:estimate.closedDescription")}
      </StateNote>
    );
  }
  return null;
}

function Lines({ estimate }: { estimate: PublicEstimate }) {
  const { t } = useTranslation();
  const money = useMoney(estimate);
  const quantity = useFormatQuantity();
  const id = useId();
  const kinds = {
    labour: t("publicService:estimate.kinds.labour"),
    part: t("publicService:estimate.kinds.part"),
    charge: t("publicService:estimate.kinds.charge"),
  };
  const taxed = Number(estimate.taxPercent) !== 0;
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
    <section aria-labelledby={id} className="space-y-3">
      <div className="space-y-1">
        <h2 id={id} className="font-semibold text-base">
          {t("publicService:estimate.lines")}
        </h2>
        <p className="text-muted-foreground text-sm">
          {estimate.fixedPrice
            ? t("publicService:estimate.fixedNote")
            : t("publicService:estimate.timeNote")}
        </p>
      </div>
      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <ul className="divide-y divide-border">
          {estimate.lines.map((line, index) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: the lines have no id here and never change order
              key={index}
              className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6"
            >
              <div className="min-w-0 space-y-0.5">
                <h3 className="break-words font-medium text-sm">
                  {line.description}
                </h3>
                <p className="text-muted-foreground text-xs">
                  {kinds[line.kind]}
                </p>
              </div>
              <div className="flex shrink-0 items-baseline justify-between gap-4 text-sm tabular-nums sm:flex-col sm:items-end sm:gap-0.5">
                <span className="text-muted-foreground">
                  {t("publicService:estimate.times", {
                    quantity: quantity(trimZeros(line.quantity)),
                    price: money(line.unitPrice),
                  })}
                </span>
                <span className="font-medium">{money(line.amount)}</span>
              </div>
            </li>
          ))}
        </ul>
        <dl className="space-y-1 border-border border-t bg-muted/40 px-4 py-3 text-sm">
          {taxed && (
            <>
              {row(t("publicService:estimate.subtotal"), estimate.subtotal)}
              {row(
                t("publicService:estimate.tax", {
                  percent: trimZeros(estimate.taxPercent),
                }),
                estimate.tax,
              )}
            </>
          )}
          {row(t("publicService:estimate.total"), estimate.total, true)}
        </dl>
      </div>
    </section>
  );
}

function AnswerDialog({
  token,
  estimate,
  answer,
  onClose,
  onSettled,
  explain,
}: {
  token: string;
  estimate: PublicEstimate;
  answer: Answer | null;
  onClose: () => void;
  onSettled: () => void;
  explain: (caught: unknown) => string | null;
}) {
  const { t } = useTranslation();
  const id = useId();
  const queryClient = useQueryClient();
  const send = useMutation({
    mutationFn: (input: {
      answer: Answer;
      name: string;
      note: string | null;
    }) => answerPublicEstimate(token, input),
    onSuccess: (next) => queryClient.setQueryData(KEY, next),
  });
  const [name, setName] = useState(estimate.contactName ?? "");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const open = answer !== null;
  useEffect(() => {
    if (open) setError(null);
  }, [open]);
  const approving = answer === "approved";
  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={
        approving
          ? t("publicService:estimate.approveTitle", {
              number: estimate.number,
            })
          : t("publicService:estimate.declineTitle", {
              number: estimate.number,
            })
      }
      description={
        approving
          ? t("publicService:estimate.approveDescription")
          : t("publicService:estimate.declineDescription")
      }
      submitLabel={
        approving
          ? t("publicService:estimate.approve")
          : t("publicService:estimate.decline")
      }
      submitDisabled={!name.trim()}
      pending={send.isPending}
      error={error}
      onSubmit={() => {
        if (!answer) return;
        setError(null);
        send.mutate(
          { answer, name: name.trim(), note: orNull(note) },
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
      <SupplierField
        id={`${id}-note`}
        label={
          approving
            ? t("publicService:estimate.note")
            : t("publicService:estimate.declineReason")
        }
      >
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
