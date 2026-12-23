import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  LoadError,
  MetaLine,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { trimZeros, useDay } from "@/components/purchasing/quote-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import type { Quote, QuoteComparison } from "@/fetchers/sales/quotes";
import { useQuoteComparison } from "@/hooks/queries/sales/use-quotes";
import { formatDateMedium } from "@/lib/format";
import { SalesMoney } from "./money";
import { quoteLink, useQuoteFieldNames, useQuoteName } from "./quote-ui";
import { QuoteStatusBadge } from "./status";

/** Every revision of the quote, newest first, and what changed between two. */
export function QuoteRevisions({
  workspaceId,
  quote,
}: {
  workspaceId: string;
  quote: Quote;
}) {
  const { t, i18n } = useTranslation();
  const nameOf = useQuoteName();
  const [other, setOther] = useState<string | null>(null);
  const revisions = [...quote.revisions].sort(
    (a, b) => b.revision - a.revision,
  );
  return (
    <>
      <SectionList>
        {revisions.map((entry) => {
          const name = nameOf({
            number: quote.number,
            revision: entry.revision,
          });
          const here = entry.id === quote.id;
          return (
            <li
              key={entry.id}
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2.5"
            >
              <span className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="font-medium font-mono text-sm [&_a]:rounded-sm [&_a]:underline-offset-4 [&_a]:focus-visible:outline-none [&_a]:focus-visible:ring-2 [&_a]:focus-visible:ring-ring hover:[&_a]:underline">
                  {here ? name : quoteLink(workspaceId, entry.id, name)}
                </span>
                <QuoteStatusBadge status={entry.status} />
              </span>
              <MetaLine
                parts={[
                  entry.sentAt
                    ? t("sales:quotes.revisions.sent", {
                        date: formatDateMedium(entry.sentAt, i18n.language),
                      })
                    : t("sales:quotes.revisions.created", {
                        date: formatDateMedium(entry.createdAt, i18n.language),
                      }),
                ]}
              />
              {here ? (
                <span className="text-muted-foreground text-xs">
                  {t("sales:quotes.revisions.here")}
                </span>
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("sales:quotes.revisions.compareWith", {
                    quote: name,
                  })}
                  onClick={() => setOther(entry.id)}
                >
                  {t("sales:quotes.revisions.compare")}
                </Button>
              )}
            </li>
          );
        })}
      </SectionList>
      <CompareDialog
        workspaceId={workspaceId}
        quote={quote}
        otherId={other}
        onClose={() => setOther(null)}
      />
    </>
  );
}

function CompareDialog({
  workspaceId,
  quote,
  otherId,
  onClose,
}: {
  workspaceId: string;
  quote: Quote;
  otherId: string | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const nameOf = useQuoteName();
  const comparison = useQuoteComparison(workspaceId, quote.id, otherId);
  const { data } = comparison;
  return (
    <Dialog open={otherId !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("sales:quotes.compare.title")}</DialogTitle>
          <DialogDescription>
            {data
              ? t("sales:quotes.compare.between", {
                  before: nameOf(data.before),
                  after: nameOf(data.after),
                })
              : t("sales:quotes.compare.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-5">
          {comparison.isError ? (
            <LoadError onRetry={() => void comparison.refetch()} />
          ) : data ? (
            <Changes comparison={data} pricesHidden={quote.pricesHidden} />
          ) : (
            <div className="space-y-2" aria-busy="true">
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-16 w-full" />
            </div>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("sales:quotes.done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Offer = QuoteComparison["lines"][number]["breaks"][number]["after"];

function Changes({
  comparison,
  pricesHidden,
}: {
  comparison: QuoteComparison;
  pricesHidden: boolean;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const formatQuantity = useFormatQuantity();
  const fieldName = useQuoteFieldNames();
  const { fields, lines, sameLines, before, after } = comparison;
  if (fields.length === 0 && lines.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        {t("sales:quotes.compare.same")}
      </p>
    );
  }
  const shownValue = (field: string, value: string | null) => {
    if (value === null) {
      return field === "noQuote"
        ? t("sales:quotes.compare.no")
        : t("sales:quotes.compare.empty");
    }
    if (field === "noQuote") return t("sales:quotes.compare.yes");
    if (field === "expiresOn") return day(value);
    if (field === "taxPercent") {
      return t("sales:quotes.percent", { percent: trimZeros(value) });
    }
    return value;
  };
  const change = (entry: {
    field: string;
    before: string | null;
    after: string | null;
  }) => (
    <div key={entry.field} className="min-w-0 space-y-0.5">
      <dt className="text-muted-foreground text-xs">
        {fieldName(entry.field)}
      </dt>
      <dd className="flex flex-wrap items-baseline gap-x-2 text-sm">
        <span className="min-w-0 whitespace-pre-line break-words text-muted-foreground">
          {shownValue(entry.field, entry.before)}
        </span>
        <ArrowRight
          role="img"
          aria-label={t("sales:quotes.compare.becomes")}
          className="size-3.5 shrink-0 self-center text-muted-foreground rtl:rotate-180"
        />
        <span className="min-w-0 whitespace-pre-line break-words">
          {shownValue(entry.field, entry.after)}
        </span>
      </dd>
    </div>
  );
  const offer = (value: Offer, currency: string) =>
    value === null ? (
      <span className="text-muted-foreground">
        {t("sales:quotes.compare.notOffered")}
      </span>
    ) : (
      <span className="tabular-nums">
        {!pricesHidden && (
          <SalesMoney
            value={value.unitPrice}
            currency={currency}
            decimals={6}
          />
        )}
        {[
          value.discountPercent &&
            Number(value.discountPercent) > 0 &&
            t("sales:quotes.lines.discount", {
              percent: trimZeros(value.discountPercent),
            }),
          value.leadTimeDays !== null &&
            t("sales:quotes.lines.days", { count: value.leadTimeDays }),
        ]
          .filter(Boolean)
          .map((part) => ` · ${part}`)
          .join("")}
      </span>
    );
  return (
    <>
      {fields.length > 0 && (
        <dl className="grid gap-3 sm:grid-cols-2">{fields.map(change)}</dl>
      )}
      {lines.length > 0 && (
        <SectionList>
          {lines.map((line, index) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: two lines may read the same
              key={index}
              className="space-y-2 px-3 py-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="min-w-0 break-words font-medium text-sm">
                  {line.description}
                  {line.itemNumber && (
                    <span className="ms-2 font-mono font-normal text-muted-foreground text-xs">
                      {line.itemNumber}
                    </span>
                  )}
                </p>
                <Badge
                  variant={
                    line.change === "added"
                      ? "success"
                      : line.change === "removed"
                        ? "error"
                        : "outline"
                  }
                >
                  {line.change === "added"
                    ? t("sales:quotes.compare.added")
                    : line.change === "removed"
                      ? t("sales:quotes.compare.removed")
                      : t("sales:quotes.compare.changed")}
                </Badge>
              </div>
              {line.fields.length > 0 && (
                <dl className="space-y-2">{line.fields.map(change)}</dl>
              )}
              {line.breaks.length > 0 && (
                <ul className="space-y-1 text-sm">
                  {line.breaks.map((entry) => (
                    <li
                      key={entry.quantity}
                      className="flex flex-wrap items-baseline gap-x-2"
                    >
                      <span className="min-w-16 text-muted-foreground tabular-nums">
                        {formatQuantity(entry.quantity)}
                      </span>
                      {line.change === "changed" ? (
                        <>
                          {offer(entry.before, before.currency)}
                          <ArrowRight
                            role="img"
                            aria-label={t("sales:quotes.compare.becomes")}
                            className="size-3.5 shrink-0 self-center text-muted-foreground rtl:rotate-180"
                          />
                          {offer(entry.after, after.currency)}
                        </>
                      ) : (
                        offer(
                          entry.after ?? entry.before,
                          entry.after ? after.currency : before.currency,
                        )
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </SectionList>
      )}
      {sameLines > 0 && (
        <p className="text-muted-foreground text-xs">
          {t("sales:quotes.compare.sameLines", { count: sameLines })}
        </p>
      )}
    </>
  );
}
