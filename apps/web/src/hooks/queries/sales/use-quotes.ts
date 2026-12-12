import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  compareQuotes,
  getQuote,
  getQuoteEmailDraft,
  listQuotes,
  listSalesReasons,
  type QuoteListQuery,
} from "@/fetchers/sales/quotes";

// Keys start with ["sales", workspaceId], so the SALES_CHANGED hint refetches
// whatever is open.
export const quoteKeys = {
  all: (workspaceId: string) => ["sales", workspaceId, "quotes"],
  list: (workspaceId: string, query: QuoteListQuery) => [
    ...quoteKeys.all(workspaceId),
    "list",
    query,
  ],
  one: (workspaceId: string, quoteId: string) => [
    ...quoteKeys.all(workspaceId),
    "one",
    quoteId,
  ],
};

export function useQuotes(
  workspaceId: string,
  query: QuoteListQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: quoteKeys.list(workspaceId, query),
    queryFn: () => listQuotes(workspaceId, query),
    placeholderData: keepPreviousData,
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useQuote(workspaceId: string, quoteId: string) {
  return useQuery({
    queryKey: quoteKeys.one(workspaceId, quoteId),
    queryFn: () => getQuote({ workspaceId, quoteId }),
    enabled: Boolean(workspaceId && quoteId),
    // The customer's answer and the order also change it from outside.
    refetchOnMount: "always",
  });
}

export function useQuoteEmailDraft(
  workspaceId: string,
  quoteId: string,
  locale: string,
  enabled: boolean,
) {
  return useQuery({
    // Beside the quote, not under it: a refetched quote must not write over
    // the text someone is typing.
    queryKey: ["sales-quote-email", workspaceId, quoteId, locale],
    queryFn: () => getQuoteEmailDraft({ workspaceId, quoteId }, locale),
    enabled,
    gcTime: 0,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export function useQuoteComparison(
  workspaceId: string,
  quoteId: string,
  otherId: string | null,
) {
  return useQuery({
    queryKey: [...quoteKeys.one(workspaceId, quoteId), "compare", otherId],
    queryFn: () => compareQuotes({ workspaceId, quoteId }, otherId as string),
    enabled: otherId !== null,
  });
}

/** Reasons of one kind that are in use. */
export function useSalesReasonOptions(
  workspaceId: string,
  kind: "no_quote" | "lost",
  enabled = true,
) {
  return useQuery({
    queryKey: ["sales", workspaceId, "reasons"],
    queryFn: () => listSalesReasons(workspaceId),
    enabled,
    select: ({ reasons }) =>
      reasons
        .filter((reason) => reason.kind === kind && reason.active)
        .map((reason) => ({ value: reason.id, label: reason.name })),
  });
}
