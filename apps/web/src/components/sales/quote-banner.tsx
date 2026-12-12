import { Link } from "@tanstack/react-router";
import {
  Ban,
  CalendarClock,
  CircleCheck,
  GitBranchPlus,
  MessageSquareText,
} from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useDay } from "@/components/purchasing/quote-ui";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { Quote } from "@/fetchers/sales/quotes";
import { cn } from "@/lib/cn";
import { formatDateMedium } from "@/lib/format";
import { can, quoteLink, useQuoteName } from "./quote-ui";

const LINK = cn("font-medium underline", TEXT_LINK);

/** How the quote ended, or what it stands for right now. */
export function QuoteBanner({
  workspaceId,
  quote,
  onRevise,
}: {
  workspaceId: string;
  quote: Quote;
  onRevise: () => void;
}) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const nameOf = useQuoteName();
  const { answer } = quote;
  const revise = can(quote, "revise") && (
    <AlertAction>
      <Button variant="outline" size="xs" onClick={onRevise}>
        {t("sales:quotes.actions.revise")}
      </Button>
    </AlertAction>
  );
  const at = answer ? formatDateMedium(answer.answeredAt, i18n.language) : "";
  const recorded =
    answer && !answer.online
      ? t("sales:quotes.banner.recordedBy", {
          name: answer.recordedBy?.name ?? t("sales:quotes.someone"),
        })
      : answer?.online
        ? t("sales:quotes.banner.online")
        : null;
  const lines = (...parts: ReactNode[]) => {
    const said = parts.filter(Boolean);
    return (
      said.length > 0 && (
        <AlertDescription>
          {said.map((part, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed sentences
            <p key={index} className="whitespace-pre-line break-words">
              {part}
            </p>
          ))}
        </AlertDescription>
      )
    );
  };

  switch (quote.status) {
    case "draft": {
      if (quote.revision === 0) return null;
      const before = quote.revisions.find(
        (entry) => entry.revision === quote.revision - 1,
      );
      return (
        <Alert variant="info">
          <GitBranchPlus aria-hidden />
          <AlertTitle>{t("sales:quotes.banner.revisionTitle")}</AlertTitle>
          {lines(
            <>
              {t("sales:quotes.banner.revision")}{" "}
              {before && (
                <Link
                  to="/dashboard/workspace/$workspaceId/sales/quotes/$quoteId"
                  params={{ workspaceId, quoteId: before.id }}
                  className={LINK}
                >
                  {t("sales:quotes.banner.openBefore")}
                </Link>
              )}
            </>,
          )}
        </Alert>
      );
    }
    case "accepted":
    case "partly_accepted":
      return (
        <Alert variant="success">
          <CircleCheck aria-hidden />
          <AlertTitle>
            {answer?.name
              ? t("sales:quotes.banner.acceptedBy", {
                  name: answer.name,
                  date: at,
                })
              : t("sales:quotes.banner.accepted", { date: at })}
          </AlertTitle>
          {lines(
            quote.status === "partly_accepted" &&
              t("sales:quotes.banner.partly"),
            answer?.customerPo &&
              t("sales:quotes.banner.customerPo", {
                number: answer.customerPo,
              }),
            answer?.note,
            recorded,
            quote.order ? (
              <Link
                to="/dashboard/workspace/$workspaceId/sales/orders/$orderId"
                params={{ workspaceId, orderId: quote.order.id }}
                className={LINK}
              >
                {t("sales:quotes.banner.order", { number: quote.order.number })}
              </Link>
            ) : (
              quote.ordered && t("sales:quotes.banner.ordered")
            ),
          )}
        </Alert>
      );
    case "lost":
      return (
        <Alert>
          <MessageSquareText aria-hidden />
          <AlertTitle>
            {answer?.name
              ? t("sales:quotes.banner.declinedBy", {
                  name: answer.name,
                  date: at,
                })
              : t("sales:quotes.banner.lost", { date: at })}
          </AlertTitle>
          {lines(answer?.lostReason?.name, answer?.note, recorded)}
          {revise}
        </Alert>
      );
    case "expired":
      return (
        <Alert variant="warning">
          <CalendarClock aria-hidden />
          <AlertTitle>
            {t("sales:quotes.banner.expired", {
              date: quote.expiresOn ? day(quote.expiresOn) : "",
            })}
          </AlertTitle>
          {lines(t("sales:quotes.banner.expiredHint"))}
          {revise}
        </Alert>
      );
    case "cancelled":
      return (
        <Alert>
          <Ban aria-hidden />
          <AlertTitle>{t("sales:quotes.banner.cancelled")}</AlertTitle>
          {lines(t("sales:quotes.banner.cancelledHint"))}
        </Alert>
      );
    case "replaced": {
      const latest = quote.revisions.reduce((newest, entry) =>
        entry.revision > newest.revision ? entry : newest,
      );
      return (
        <Alert>
          <GitBranchPlus aria-hidden />
          <AlertTitle>{t("sales:quotes.banner.replaced")}</AlertTitle>
          {lines(
            latest && (
              <span className="[&_a]:font-medium [&_a]:underline [&_a]:underline-offset-4">
                {quoteLink(
                  workspaceId,
                  latest.id,
                  t("sales:quotes.banner.openLatest", {
                    quote: nameOf({
                      number: quote.number,
                      revision: latest.revision,
                    }),
                  }),
                )}
              </span>
            ),
          )}
        </Alert>
      );
    }
    default:
      return null;
  }
}
