import { Link } from "@tanstack/react-router";
import {
  ChevronDown,
  CircleCheck,
  CircleDashed,
  Copy,
  Sparkles,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAiLocale } from "@/components/editor/ai/use-ai-locale";
import { LoadError } from "@/components/maintenance/maintenance-common";
import { useQuantity } from "@/components/material-planning/planning-words";
import { Money } from "@/components/purchasing/price";
import { QuoteStatusBadge } from "@/components/sales/status";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type {
  QuoteChecklist,
  RequestTopics,
  SimilarQuotes,
} from "@/fetchers/ai/commercial";
import type { Quote } from "@/fetchers/sales/quotes";
import { useAiAvailability } from "@/hooks/queries/ai/use-ai";
import {
  useQuoteChecklist,
  useRequestCheck,
  useSimilarQuotes,
} from "@/hooks/queries/ai/use-commercial";
import { aiErrorKey } from "@/lib/ai/format";
import { cn } from "@/lib/cn";
import { copyToClipboard } from "@/lib/copy-to-clipboard";
import { formatDateMedium } from "@/lib/format";
import { toast } from "@/lib/toast";

// Two closed sections under a quote: what it still leaves open, and earlier
// quotes like it. Both are worked out by code and work with AI off.

function HelpSection({
  title,
  hint,
  children,
}: {
  title: string;
  hint: string;
  /** Drawn, and so loaded, only once the section is open. */
  children: () => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="rounded-lg border border-border"
    >
      <CollapsibleTrigger className="flex w-full min-w-0 items-center gap-3 rounded-lg px-3 py-2.5 text-start outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring">
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-sm">{title}</span>
          <span className="block text-muted-foreground text-xs">{hint}</span>
        </span>
        <ChevronDown
          aria-hidden
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-180",
          )}
        />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="border-border/60 border-t px-3 py-3">
          {open && children()}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

const Loading = () => (
  <div className="space-y-2" aria-busy="true">
    <Skeleton className="h-4 w-48" />
    <Skeleton className="h-4 w-64" />
    <Skeleton className="h-4 w-40" />
  </div>
);

export function QuoteHelp({
  workspaceId,
  quote,
  mayUpdate,
}: {
  workspaceId: string;
  quote: Quote;
  mayUpdate: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {quote.status === "draft" && mayUpdate && (
        <HelpSection
          title={t("ai:commercial.checklist.title")}
          hint={t("ai:commercial.checklist.hint")}
        >
          {() => <Checklist workspaceId={workspaceId} quote={quote} />}
        </HelpSection>
      )}
      <HelpSection
        title={t("ai:commercial.similar.title")}
        hint={t("ai:commercial.similar.hint")}
      >
        {() => <Similar workspaceId={workspaceId} quoteId={quote.id} />}
      </HelpSection>
    </div>
  );
}

type Check = QuoteChecklist["checks"][number]["check"];

function useCheckText() {
  const { t } = useTranslation();
  return (check: Check, ok: boolean, count: number): string => {
    switch (check) {
      case "lines":
        return ok
          ? t("ai:commercial.checklist.lines")
          : t("ai:commercial.checklist.noLines");
      case "quantities":
        return ok
          ? t("ai:commercial.checklist.quantities")
          : t("ai:commercial.checklist.noQuantities", { count });
      case "prices":
        return ok
          ? t("ai:commercial.checklist.prices")
          : t("ai:commercial.checklist.noPrices", { count });
      case "lead_times":
        return ok
          ? t("ai:commercial.checklist.leadTimes")
          : t("ai:commercial.checklist.noLeadTimes", { count });
      case "contact":
        return ok
          ? t("ai:commercial.checklist.contact")
          : t("ai:commercial.checklist.noContact");
      case "ship_to":
        return ok
          ? t("ai:commercial.checklist.shipTo")
          : t("ai:commercial.checklist.noShipTo");
      case "reference":
        return ok
          ? t("ai:commercial.checklist.reference")
          : t("ai:commercial.checklist.noReference");
      case "valid_until":
        return ok
          ? t("ai:commercial.checklist.validUntil")
          : t("ai:commercial.checklist.expired");
      case "terms":
        return ok
          ? t("ai:commercial.checklist.terms")
          : t("ai:commercial.checklist.noTerms");
    }
  };
}

function CheckRow({ ok, children }: { ok: boolean; children: ReactNode }) {
  const { t } = useTranslation();
  const Icon = ok ? CircleCheck : CircleDashed;
  return (
    <li className="flex min-w-0 items-start gap-2 text-sm">
      <Icon
        aria-hidden
        className={cn(
          "mt-0.5 size-4 shrink-0",
          ok ? "text-success-foreground" : "text-warning-foreground",
        )}
      />
      <span
        className={cn("min-w-0 break-words", ok && "text-muted-foreground")}
      >
        <span className="sr-only">
          {ok
            ? t("ai:commercial.checklist.there")
            : t("ai:commercial.checklist.missing")}{" "}
        </span>
        {children}
      </span>
    </li>
  );
}

function Checklist({
  workspaceId,
  quote,
}: {
  workspaceId: string;
  quote: Quote;
}) {
  const textOf = useCheckText();
  const { available } = useAiAvailability(null, "sales");
  const list = useQuoteChecklist(
    workspaceId,
    quote.id,
    String(quote.updatedAt),
    true,
  );
  if (list.isPending) return <Loading />;
  if (list.isError) return <LoadError onRetry={() => void list.refetch()} />;
  // What is missing first: the rest is only for reassurance.
  const checks = [...list.data.checks].sort(
    (a, b) => Number(a.ok) - Number(b.ok),
  );
  return (
    <div className="space-y-4">
      <ul className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
        {checks.map(({ check, ok, count }) => (
          <CheckRow key={check} ok={ok}>
            {textOf(check, ok, count)}
          </CheckRow>
        ))}
      </ul>
      {available && (
        <RequestCheck
          workspaceId={workspaceId}
          quoteId={quote.id}
          requestTask={list.data.requestTask}
        />
      )}
    </div>
  );
}

type Topic = RequestTopics["topics"][number]["topic"];

function useTopicText(): Record<Topic, string> {
  const { t } = useTranslation();
  return {
    quantity: t("ai:commercial.request.topics.quantity"),
    material: t("ai:commercial.request.topics.material"),
    drawing: t("ai:commercial.request.topics.drawing"),
    dimensions: t("ai:commercial.request.topics.dimensions"),
    finish: t("ai:commercial.request.topics.finish"),
    delivery_date: t("ai:commercial.request.topics.deliveryDate"),
    delivery_place: t("ai:commercial.request.topics.deliveryPlace"),
    certificates: t("ai:commercial.request.topics.certificates"),
    packaging: t("ai:commercial.request.topics.packaging"),
    repeat_orders: t("ai:commercial.request.topics.repeatOrders"),
  };
}

/** AI reads the customer's request and names what it doesn't say. */
function RequestCheck({
  workspaceId,
  quoteId,
  requestTask,
}: {
  workspaceId: string;
  quoteId: string;
  requestTask: QuoteChecklist["requestTask"];
}) {
  const { t } = useTranslation();
  const id = useId();
  const locale = useAiLocale();
  const topics = useTopicText();
  const check = useRequestCheck(workspaceId, quoteId);
  const [text, setText] = useState("");
  const found = check.data?.topics ?? [];
  const open = found.filter((topic) => topic.quote === null);
  const stated = found.filter((topic) => topic.quote !== null);
  const copy = async () => {
    const questions = [
      t("ai:commercial.request.ask"),
      ...open.map(({ topic }) => `- ${topics[topic]}`),
    ].join("\n");
    if (await copyToClipboard(questions)) {
      toast.success(t("ai:commercial.copied"));
    } else toast.error(t("ai:commercial.copyFailed"));
  };
  return (
    <div className="space-y-2 border-border/60 border-t pt-3">
      <Label htmlFor={id}>{t("ai:commercial.request.label")}</Label>
      <Textarea
        id={id}
        rows={3}
        maxLength={12_000}
        value={text}
        placeholder={
          requestTask
            ? t("ai:commercial.request.fromTask", { task: requestTask.key })
            : t("ai:commercial.request.paste")
        }
        onChange={(event) => setText(event.target.value)}
      />
      <Button
        type="button"
        size="xs"
        variant="outline"
        loading={check.isPending}
        disabled={!text.trim() && !requestTask}
        onClick={() =>
          check.mutate({
            ...(text.trim() ? { text: text.trim() } : {}),
            locale,
          })
        }
      >
        <Sparkles aria-hidden className="size-3 text-muted-foreground" />
        {t("ai:commercial.request.check")}
      </Button>
      <div aria-live="polite" className="space-y-2">
        {check.isError && (
          <p role="alert" className="text-destructive-foreground text-sm">
            {t(aiErrorKey(check.error))}
          </p>
        )}
        {check.data && !check.isPending && (
          <>
            <p className="font-medium text-sm">
              {open.length > 0
                ? t("ai:commercial.request.leftOut", { count: open.length })
                : t("ai:commercial.request.complete")}
            </p>
            <ul className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
              {[...open, ...stated].map(({ topic, quote }) => (
                <CheckRow key={topic} ok={quote !== null}>
                  {topics[topic]}
                  {quote && <span className="block text-xs">“{quote}”</span>}
                </CheckRow>
              ))}
            </ul>
            {open.length > 0 && (
              <Button type="button" size="xs" variant="ghost" onClick={copy}>
                <Copy aria-hidden className="size-3.5" />
                {t("ai:commercial.request.copy")}
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

type SimilarQuote = SimilarQuotes["quotes"][number];

function Similar({
  workspaceId,
  quoteId,
}: {
  workspaceId: string;
  quoteId: string;
}) {
  const { t } = useTranslation();
  const similar = useSimilarQuotes(workspaceId, quoteId, true);
  if (similar.isPending) return <Loading />;
  if (similar.isError) {
    return <LoadError onRetry={() => void similar.refetch()} />;
  }
  if (similar.data.quotes.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        {t("ai:commercial.similar.none")}
      </p>
    );
  }
  return (
    <ul className="divide-y divide-border/60">
      {similar.data.quotes.map((quote) => (
        <SimilarRow key={quote.id} workspaceId={workspaceId} quote={quote} />
      ))}
    </ul>
  );
}

function SimilarRow({
  workspaceId,
  quote,
}: {
  workspaceId: string;
  quote: SimilarQuote;
}) {
  const { t, i18n } = useTranslation();
  const quantity = useQuantity();
  const why = {
    item: t("ai:commercial.similar.sameItem"),
    part_number: t("ai:commercial.similar.samePart"),
    words: t("ai:commercial.similar.sameWords"),
  };
  return (
    <li className="space-y-1.5 py-2.5 first:pt-0 last:pb-0">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <Link
          to="/dashboard/workspace/$workspaceId/sales/quotes/$quoteId"
          params={{ workspaceId, quoteId: quote.id }}
          className="font-medium text-sm hover:underline"
        >
          {quote.revision > 0
            ? t("ai:commercial.similar.revision", {
                number: quote.number,
                revision: quote.revision,
              })
            : quote.number}
        </Link>
        <QuoteStatusBadge status={quote.status} />
        <span className="min-w-0 truncate text-sm">{quote.customer.name}</span>
        <span className="text-muted-foreground text-xs">
          {formatDateMedium(quote.createdAt, i18n.language)}
        </span>
      </div>
      {quote.lostReason && (
        <p className="text-muted-foreground text-xs">
          {t("ai:commercial.similar.lost", { reason: quote.lostReason })}
        </p>
      )}
      <ul className="space-y-1">
        {quote.lines.map((line) => (
          <li
            key={line.id}
            className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-xs"
          >
            <span className="min-w-0 break-words">
              {line.item && (
                <span className="font-mono text-muted-foreground">
                  {line.item.number}{" "}
                </span>
              )}
              {line.description}
            </span>
            <span className="text-muted-foreground">{why[line.by]}</span>
            {line.breaks.map((entry) => (
              <span
                key={entry.quantity}
                className={cn(
                  "tabular-nums",
                  entry.accepted ? "font-medium" : "text-muted-foreground",
                )}
              >
                {quantity(entry.quantity)} {line.unitCode}
                {entry.unitPrice !== null && (
                  <>
                    {" × "}
                    <Money
                      value={entry.unitPrice}
                      currency={quote.currency}
                      decimals={6}
                    />
                  </>
                )}
                {entry.leadTimeDays !== null &&
                  ` · ${t("ai:commercial.similar.days", { count: entry.leadTimeDays })}`}
              </span>
            ))}
          </li>
        ))}
      </ul>
      {quote.moreLines > 0 && (
        <p className="text-muted-foreground text-xs">
          {t("ai:commercial.similar.more", { count: quote.moreLines })}
        </p>
      )}
    </li>
  );
}
