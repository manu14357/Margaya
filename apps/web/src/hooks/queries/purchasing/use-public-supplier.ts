import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext } from "react";
import {
  confirmPublicOrder,
  declinePublicQuote,
  getPublicOrder,
  getPublicQuote,
  type OrderConfirmation,
  type PublicOrder,
  type PublicQuote,
  type QuoteAnswer,
  submitPublicQuote,
} from "@/fetchers/purchasing/public-supplier";
import { HttpError } from "@/lib/http-error";

// The keys hold no token: a key can end up in a saved cache or an error
// report. One page shows one link, and leaves nothing cached behind.
const QUOTE = ["public-supplier", "quote"] as const;
const ORDER = ["public-supplier", "order"] as const;

/**
 * Where the order and quote documents send their answers. Unset, it is the
 * link's token; the supplier portal sets its own, signed-in, routes and keys.
 */
export type PublicSupplierSource = {
  quoteKey: readonly unknown[];
  orderKey: readonly unknown[];
  answerQuote: (answer: QuoteAnswer) => Promise<PublicQuote>;
  declineQuote: (input: {
    name: string;
    reason: string | null;
  }) => Promise<PublicQuote>;
  confirmOrder: (confirmation: OrderConfirmation) => Promise<PublicOrder>;
};

const SourceContext = createContext<PublicSupplierSource | null>(null);
export const PublicSupplierSourceProvider = SourceContext.Provider;

function useSource(token: string): PublicSupplierSource {
  return (
    useContext(SourceContext) ?? {
      quoteKey: QUOTE,
      orderKey: ORDER,
      answerQuote: (answer) => submitPublicQuote(token, answer),
      declineQuote: (input) => declinePublicQuote(token, input),
      confirmOrder: (confirmation) => confirmPublicOrder(token, confirmation),
    }
  );
}

const options = {
  gcTime: 0,
  retry: (count: number, error: unknown) =>
    count < 2 && !(error instanceof HttpError && error.status < 500),
  // Someone is typing prices: a refetch on focus would fight them.
  refetchOnWindowFocus: false,
  meta: { persist: false },
};

export function usePublicQuote(token: string) {
  return useQuery({
    queryKey: QUOTE,
    queryFn: () => getPublicQuote(token),
    ...options,
  });
}

export function useAnswerQuote(token: string) {
  const queryClient = useQueryClient();
  const source = useSource(token);
  return useMutation({
    mutationFn: source.answerQuote,
    onSuccess: (quote) => queryClient.setQueryData(source.quoteKey, quote),
  });
}

export function useDeclineQuote(token: string) {
  const queryClient = useQueryClient();
  const source = useSource(token);
  return useMutation({
    mutationFn: source.declineQuote,
    onSuccess: (quote) => queryClient.setQueryData(source.quoteKey, quote),
  });
}

export function usePublicOrder(token: string) {
  return useQuery({
    queryKey: ORDER,
    queryFn: () => getPublicOrder(token),
    ...options,
  });
}

export function useConfirmOrder(token: string) {
  const queryClient = useQueryClient();
  const source = useSource(token);
  return useMutation({
    mutationFn: source.confirmOrder,
    onSuccess: (order) => queryClient.setQueryData(source.orderKey, order),
  });
}
