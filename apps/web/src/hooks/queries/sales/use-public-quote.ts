import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  acceptPublicQuote,
  declinePublicQuote,
  getPublicQuote,
  type PublicQuote,
  type QuoteAcceptance,
  type QuoteRefusal,
} from "@/fetchers/sales/public-quote";
import { HttpError } from "@/lib/http-error";

// The key holds no token: a key can end up in a saved cache or an error
// report. One page shows one link, and leaves nothing cached behind.
const QUOTE = ["public-customer", "quote"] as const;

export function usePublicQuote(token: string) {
  return useQuery({
    queryKey: QUOTE,
    queryFn: () => getPublicQuote(token),
    gcTime: 0,
    retry: (count: number, error: unknown) =>
      count < 2 && !(error instanceof HttpError && error.status < 500),
    // Someone is choosing lines: a refetch on focus would fight them.
    refetchOnWindowFocus: false,
    meta: { persist: false },
  });
}

function useAnswer<Input>(send: (input: Input) => Promise<PublicQuote>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: (quote) => queryClient.setQueryData(QUOTE, quote),
  });
}

export function useAcceptQuote(token: string) {
  return useAnswer((input: QuoteAcceptance) => acceptPublicQuote(token, input));
}

export function useDeclineQuote(token: string) {
  return useAnswer((input: QuoteRefusal) => declinePublicQuote(token, input));
}
