import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import {
  answerPortalQuote,
  confirmPortalOrder,
  declinePortalQuote,
  forgetPortalToken,
  getPortalHome,
  getPortalInvite,
  getPortalOrder,
  getPortalQuote,
  listPortalCorrectiveActions,
  listPortalDocuments,
  listPortalOrders,
  listPortalQuotes,
  onPortalSignedOut,
  portalToken,
  signOutOfPortal,
} from "@/fetchers/purchasing/supplier-portal-public";
import { HttpError } from "@/lib/http-error";
import type { PublicSupplierSource } from "./use-public-supplier";

// The supplier portal's server state. Keys hold record ids, never a token,
// and nothing is persisted: the next person at this computer starts empty.

const ROOT = ["supplier-portal"] as const;
export const portalKeys = {
  home: [...ROOT, "home"] as const,
  orders: [...ROOT, "orders"] as const,
  quotes: [...ROOT, "quotes"] as const,
  documents: [...ROOT, "documents"] as const,
  correctiveActions: [...ROOT, "corrective-actions"] as const,
  order: (orderId: string) => [...ROOT, "order", orderId] as const,
  quote: (quoteId: string) => [...ROOT, "quote", quoteId] as const,
};

const options = {
  retry: (count: number, error: unknown) =>
    count < 2 && !(error instanceof HttpError && error.status < 500),
  meta: { persist: false },
};

/** Whether this browser holds a session; false again on sign-out or a 401. */
export function usePortalSignedIn() {
  const queryClient = useQueryClient();
  const [signedIn, setSignedIn] = useState(() => Boolean(portalToken()));
  useEffect(
    () =>
      onPortalSignedOut(() => {
        setSignedIn(false);
        queryClient.removeQueries({ queryKey: ROOT });
      }),
    [queryClient],
  );
  return {
    signedIn,
    signedInNow: () => setSignedIn(true),
  };
}

export function usePortalSignOut() {
  return useMutation({
    mutationFn: signOutOfPortal,
    // Signed out here even when the server can't be reached.
    onError: () => forgetPortalToken(),
  });
}

export function usePortalInvite(inviteToken: string | null) {
  return useQuery({
    queryKey: [...ROOT, "invite"],
    queryFn: () => getPortalInvite(inviteToken ?? ""),
    enabled: Boolean(inviteToken),
    gcTime: 0,
    refetchOnWindowFocus: false,
    ...options,
  });
}

export function usePortalHome(enabled = true) {
  return useQuery({
    queryKey: portalKeys.home,
    queryFn: getPortalHome,
    enabled,
    ...options,
  });
}

export function usePortalOrders(enabled = true) {
  return useQuery({
    queryKey: portalKeys.orders,
    queryFn: listPortalOrders,
    enabled,
    ...options,
  });
}

export function usePortalQuotes(enabled = true) {
  return useQuery({
    queryKey: portalKeys.quotes,
    queryFn: listPortalQuotes,
    enabled,
    ...options,
  });
}

export function usePortalDocuments(enabled = true) {
  return useQuery({
    queryKey: portalKeys.documents,
    queryFn: listPortalDocuments,
    enabled,
    ...options,
  });
}

export function usePortalCorrectiveActions(enabled = true) {
  return useQuery({
    queryKey: portalKeys.correctiveActions,
    queryFn: listPortalCorrectiveActions,
    enabled,
    ...options,
  });
}

export function usePortalOrder(orderId: string) {
  return useQuery({
    queryKey: portalKeys.order(orderId),
    queryFn: () => getPortalOrder(orderId),
    // Someone is typing a date: a refetch on focus would fight them.
    refetchOnWindowFocus: false,
    ...options,
  });
}

export function usePortalQuote(quoteId: string) {
  return useQuery({
    queryKey: portalKeys.quote(quoteId),
    queryFn: () => getPortalQuote(quoteId),
    refetchOnWindowFocus: false,
    ...options,
  });
}

/**
 * Sends the order and quote documents' answers through the portal; after
 * one, the lists refetch so their status matches.
 */
export function usePortalSource(record: {
  orderId?: string;
  quoteId?: string;
}): PublicSupplierSource {
  const queryClient = useQueryClient();
  const { orderId = "", quoteId = "" } = record;
  return useMemo(() => {
    const refreshLists = <T>(value: T) => {
      void queryClient.invalidateQueries({ queryKey: portalKeys.orders });
      void queryClient.invalidateQueries({ queryKey: portalKeys.quotes });
      return value;
    };
    return {
      orderKey: portalKeys.order(orderId),
      quoteKey: portalKeys.quote(quoteId),
      confirmOrder: (confirmation) =>
        confirmPortalOrder(orderId, confirmation).then(refreshLists),
      answerQuote: (answer) =>
        answerPortalQuote(quoteId, answer).then(refreshLists),
      declineQuote: (input) =>
        declinePortalQuote(quoteId, input).then(refreshLists),
    };
  }, [queryClient, orderId, quoteId]);
}
