import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  confirmPublicOrder,
  declinePublicQuote,
  getPublicOrder,
  getPublicQuote,
  type OrderConfirmation,
  type QuoteAnswer,
  submitPublicQuote,
} from "@/fetchers/purchasing/public-supplier";
import { HttpError } from "@/lib/http-error";

// The keys hold no token: a key can end up in a saved cache or an error
// report. One page shows one link, and leaves nothing cached behind.
const QUOTE = ["public-supplier", "quote"] as const;
const ORDER = ["public-supplier", "order"] as const;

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
  return useMutation({
    mutationFn: (answer: QuoteAnswer) => submitPublicQuote(token, answer),
    onSuccess: (quote) => queryClient.setQueryData(QUOTE, quote),
  });
}

export function useDeclineQuote(token: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; reason: string | null }) =>
      declinePublicQuote(token, input),
    onSuccess: (quote) => queryClient.setQueryData(QUOTE, quote),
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
  return useMutation({
    mutationFn: (confirmation: OrderConfirmation) =>
      confirmPublicOrder(token, confirmation),
    onSuccess: (order) => queryClient.setQueryData(ORDER, order),
  });
}
