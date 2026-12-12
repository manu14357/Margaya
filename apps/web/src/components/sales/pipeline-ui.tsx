import { Link } from "@tanstack/react-router";
import {
  ArrowRightLeft,
  CalendarClock,
  CircleCheck,
  CircleX,
  FilePlus2,
  MoreHorizontal,
  Pencil,
  RotateCcw,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useCustomerError } from "@/components/customers/customer-ui";
import { useDay } from "@/components/purchasing/quote-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "@/components/ui/menu";
import type {
  Opportunity,
  OpportunityOutcome,
  PipelineStage,
} from "@/fetchers/sales/pipeline";
import {
  useDecideOpportunity,
  useMoveOpportunity,
} from "@/hooks/mutations/sales/use-pipeline-mutations";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { LostDialog, OpportunityDialog } from "./opportunity-dialogs";
import { QuoteCreateDialog } from "./quote-create-dialog";

const OUTCOME_DOT: Record<OpportunityOutcome, string> = {
  open: "bg-(--status-started)",
  won: "bg-(--status-completed)",
  lost: "bg-(--status-cancelled)",
};

export function useOutcomeLabels(): Record<OpportunityOutcome, string> {
  const { t } = useTranslation();
  return {
    open: t("sales:pipeline.outcome.open"),
    won: t("sales:pipeline.outcome.won"),
    lost: t("sales:pipeline.outcome.lost"),
  };
}

export function OpportunityOutcomeBadge({
  outcome,
}: {
  outcome: OpportunityOutcome;
}) {
  const labels = useOutcomeLabels();
  return (
    <Badge variant="outline" className="gap-1.5 font-medium">
      <span
        aria-hidden
        className={cn("size-1.5 rounded-full", OUTCOME_DOT[outcome])}
      />
      {labels[outcome]}
    </Badge>
  );
}

/** Today as the reader's calendar has it, YYYY-MM-DD. */
export function localToday(now = new Date()) {
  const two = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** When the deal should close; red with an icon once that day has passed. */
export function CloseDay({
  deal,
}: {
  deal: Pick<Opportunity, "expectedCloseOn" | "outcome">;
}) {
  const { t } = useTranslation();
  const day = useDay();
  if (!deal.expectedCloseOn || deal.outcome !== "open") return null;
  const late = deal.expectedCloseOn < localToday();
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1",
        late && "text-destructive-foreground",
      )}
    >
      {late && <CalendarClock aria-hidden className="size-3.5" />}
      {late
        ? t("sales:pipeline.closeLate", { date: day(deal.expectedCloseOn) })
        : t("sales:pipeline.closeBy", { date: day(deal.expectedCloseOn) })}
    </span>
  );
}

/** The quotes made for a deal, as links for a MetaLine. */
export const dealQuoteLinks = (workspaceId: string, deal: Opportunity) =>
  deal.quotes.map((quote) => (
    <Link
      key={quote.id}
      to="/dashboard/workspace/$workspaceId/sales/quotes/$quoteId"
      params={{ workspaceId, quoteId: quote.id }}
      draggable={false}
      className="rounded-sm tabular-nums underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {quote.revision > 0 ? `${quote.number} r${quote.revision}` : quote.number}
    </Link>
  ));

/** Changing a deal means changing its task too. */
export function useMayChangeDeals() {
  const { canUpdateSalesQuotes, canUpdateTasks } = useWorkspacePermission();
  return canUpdateSalesQuotes() && canUpdateTasks();
}

/** Winning, losing and moving a deal, with the dialog a lost one asks. */
export function useDealMoves(workspaceId: string, deal: Opportunity | null) {
  const { t } = useTranslation();
  const explain = useCustomerError();
  const decide = useDecideOpportunity(workspaceId, deal?.taskId ?? "");
  const move = useMoveOpportunity(workspaceId);
  const onError = (caught: unknown) =>
    toast.error(explain(caught, t("sales:pipeline.moveFailed")));
  return {
    pending: decide.isPending || move.isPending,
    decide: (outcome: "open" | "won") =>
      decide.mutate(
        { outcome },
        {
          onSuccess: () =>
            toast.success(
              outcome === "won"
                ? t("sales:pipeline.markedWon")
                : t("sales:pipeline.reopened"),
            ),
          onError,
        },
      ),
    toStage: (one: Opportunity, stage: string) =>
      move.mutate({ deal: one, stage }, { onError }),
  };
}

/**
 * Everything a deal can do: change it, move it, win or lose it, and quote
 * it. The board's cards, the list and the task page share it.
 */
export function OpportunityMenu({
  workspaceId,
  deal,
  stages,
}: {
  workspaceId: string;
  deal: Opportunity;
  /** Left out where the deal's stage shows beside it already. */
  stages?: readonly PipelineStage[];
}) {
  const { t } = useTranslation();
  const { canCreateSalesQuotes } = useWorkspacePermission();
  const mayChange = useMayChangeDeals();
  const mayQuote = canCreateSalesQuotes() && deal.outcome !== "lost";
  const moves = useDealMoves(workspaceId, deal);
  const [open, setOpen] = useState<"edit" | "lost" | "quote" | null>(null);
  const close = (next: boolean) => !next && setOpen(null);
  if (!mayChange && !mayQuote) return null;
  const label = t("sales:pipeline.actionsFor", { name: deal.title });
  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground"
              aria-label={label}
              title={label}
            />
          }
        >
          <MoreHorizontal aria-hidden />
        </MenuTrigger>
        <MenuPopup align="end" className="min-w-44">
          {mayQuote && (
            <MenuItem onClick={() => setOpen("quote")}>
              <FilePlus2 aria-hidden />
              {t("sales:pipeline.createQuote")}
            </MenuItem>
          )}
          {mayChange && (
            <>
              <MenuItem onClick={() => setOpen("edit")}>
                <Pencil aria-hidden />
                {t("sales:pipeline.edit")}
              </MenuItem>
              {stages && (
                <MenuSub>
                  <MenuSubTrigger>
                    <ArrowRightLeft aria-hidden />
                    {t("sales:pipeline.moveTo")}
                  </MenuSubTrigger>
                  <MenuSubPopup className="max-w-64">
                    <MenuRadioGroup
                      value={deal.stage}
                      onValueChange={(stage) => {
                        if (stage === deal.stage) return;
                        moves.toStage(deal, stage as string);
                      }}
                    >
                      {stages
                        .filter((stage) => stage.outcome === deal.outcome)
                        .map((stage) => (
                          <MenuRadioItem key={stage.slug} value={stage.slug}>
                            {stage.name}
                          </MenuRadioItem>
                        ))}
                    </MenuRadioGroup>
                  </MenuSubPopup>
                </MenuSub>
              )}
              <MenuSeparator />
              {deal.outcome !== "won" && (
                <MenuItem
                  disabled={moves.pending}
                  onClick={() => moves.decide("won")}
                >
                  <CircleCheck aria-hidden />
                  {t("sales:pipeline.markWon")}
                </MenuItem>
              )}
              {deal.outcome !== "lost" && (
                <MenuItem
                  disabled={moves.pending}
                  onClick={() => setOpen("lost")}
                >
                  <CircleX aria-hidden />
                  {t("sales:pipeline.markLost")}
                </MenuItem>
              )}
              {deal.outcome !== "open" && (
                <MenuItem
                  disabled={moves.pending}
                  onClick={() => moves.decide("open")}
                >
                  <RotateCcw aria-hidden />
                  {t("sales:pipeline.reopen")}
                </MenuItem>
              )}
            </>
          )}
        </MenuPopup>
      </Menu>
      {mayChange && (
        <>
          <OpportunityDialog
            workspaceId={workspaceId}
            deal={deal}
            open={open === "edit"}
            onOpenChange={close}
          />
          <LostDialog
            workspaceId={workspaceId}
            deal={deal}
            open={open === "lost"}
            onOpenChange={close}
          />
        </>
      )}
      {mayQuote && (
        <QuoteCreateDialog
          workspaceId={workspaceId}
          customerId={deal.customer?.id}
          opportunityTaskId={deal.taskId}
          open={open === "quote"}
          onOpenChange={close}
        />
      )}
    </>
  );
}
