import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import {
  type CustomerListQuery,
  type CustomerSharedFile,
  getCustomer,
  getCustomerDocuments,
  listCustomers,
  listCustomerTypes,
  listItemPartNumbers,
  listPartNumbers,
  listSharedFiles,
  PART_NUMBERS_PAGE,
} from "@/fetchers/customers/customers";

// Every key here starts with ["customers", workspaceId]: the
// CUSTOMERS_CHANGED hint refetches whatever is open under it.

export const customerKeys = {
  all: (workspaceId: string) => ["customers", workspaceId],
  list: (workspaceId: string, query: CustomerListQuery) => [
    ...customerKeys.all(workspaceId),
    "list",
    query,
  ],
  one: (workspaceId: string, customerId: string) => [
    ...customerKeys.all(workspaceId),
    "one",
    customerId,
  ],
  documents: (workspaceId: string, customerId: string) => [
    ...customerKeys.one(workspaceId, customerId),
    "documents",
  ],
  partNumbers: (workspaceId: string, customerId: string, q: string) => [
    ...customerKeys.one(workspaceId, customerId),
    "part-numbers",
    q,
  ],
  itemPartNumbers: (workspaceId: string, itemId: string) => [
    ...customerKeys.all(workspaceId),
    "item-part-numbers",
    itemId,
  ],
  sharedFiles: (workspaceId: string, query: SharedFilesOf) => [
    ...customerKeys.all(workspaceId),
    "shared-files",
    query,
  ],
};

export type SharedFilesOf = {
  customerId: string;
  recordType?: CustomerSharedFile["recordType"];
  recordId?: string;
};

export function useCustomers(workspaceId: string, query: CustomerListQuery) {
  return useInfiniteQuery({
    queryKey: customerKeys.list(workspaceId, query),
    queryFn: ({ pageParam }) =>
      listCustomers(workspaceId, query, { cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    enabled: Boolean(workspaceId),
  });
}

/** The picker's first matches; more typing narrows them. */
export function useCustomerOptions(
  workspaceId: string,
  query: CustomerListQuery,
  enabled: boolean,
) {
  return useQuery({
    queryKey: [...customerKeys.list(workspaceId, query), "options"],
    queryFn: () => listCustomers(workspaceId, query, { limit: 30 }),
    placeholderData: keepPreviousData,
    enabled: enabled && Boolean(workspaceId),
  });
}

/** One customer with its contacts and addresses. */
export function useCustomer(workspaceId: string, customerId: string | null) {
  return useQuery({
    queryKey: customerKeys.one(workspaceId, customerId ?? ""),
    queryFn: () => getCustomer({ workspaceId, customerId: customerId ?? "" }),
    enabled: Boolean(workspaceId && customerId),
  });
}

export function useCustomerTypes(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: [...customerKeys.all(workspaceId), "types"],
    queryFn: () => listCustomerTypes(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useCustomerDocuments(workspaceId: string, customerId: string) {
  return useQuery({
    queryKey: customerKeys.documents(workspaceId, customerId),
    queryFn: () => getCustomerDocuments({ workspaceId, customerId }),
    enabled: Boolean(workspaceId && customerId),
  });
}

export function useCustomerPartNumbers(
  workspaceId: string,
  customerId: string,
  q: string,
) {
  return useInfiniteQuery({
    queryKey: customerKeys.partNumbers(workspaceId, customerId, q),
    queryFn: ({ pageParam }) =>
      listPartNumbers({ workspaceId, customerId }, { q, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce(
        (sum, page) => sum + page.partNumbers.length,
        0,
      );
      return last.partNumbers.length === PART_NUMBERS_PAGE &&
        loaded < last.total
        ? loaded
        : undefined;
    },
    placeholderData: keepPreviousData,
    enabled: Boolean(workspaceId && customerId),
  });
}

/** What each customer calls one item. */
export function useItemPartNumbers(
  workspaceId: string,
  itemId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: customerKeys.itemPartNumbers(workspaceId, itemId),
    queryFn: () => listItemPartNumbers(workspaceId, itemId),
    enabled: enabled && Boolean(workspaceId && itemId),
  });
}

/** The files a customer may see, of everything or of one record. */
export function useCustomerSharedFiles(
  workspaceId: string,
  query: SharedFilesOf,
  enabled = true,
) {
  return useQuery({
    queryKey: customerKeys.sharedFiles(workspaceId, query),
    queryFn: () =>
      listSharedFiles(workspaceId, {
        customerId: query.customerId,
        ...(query.recordType
          ? { recordType: query.recordType as "customer" }
          : {}),
        ...(query.recordId ? { recordId: query.recordId } : {}),
      }),
    enabled: enabled && Boolean(workspaceId && query.customerId),
  });
}
