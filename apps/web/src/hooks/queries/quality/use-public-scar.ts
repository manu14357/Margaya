import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  answerPublicScar,
  getPublicScar,
  type PublicScarAnswer,
} from "@/fetchers/quality/supplier-scar-public";
import { HttpError } from "@/lib/http-error";

// The key holds no token: a key can end up in a saved cache or an error
// report. One page shows one link, and leaves nothing cached behind.
const SCAR = ["public-supplier", "scar"] as const;

export function usePublicScar(token: string) {
  return useQuery({
    queryKey: SCAR,
    queryFn: () => getPublicScar(token),
    gcTime: 0,
    retry: (count, error) =>
      count < 2 && !(error instanceof HttpError && error.status < 500),
    // Someone is typing an answer: a refetch on focus would fight them.
    refetchOnWindowFocus: false,
    meta: { persist: false },
  });
}

export function useAnswerScar(token: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (answer: PublicScarAnswer) => answerPublicScar(token, answer),
    onSuccess: (scar) => queryClient.setQueryData(SCAR, scar),
  });
}
