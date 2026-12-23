import type {
  ItemKind,
  ItemRevisionStatus,
  ItemSupply,
} from "@/fetchers/item/item";
import { ITEM_KINDS, ITEM_SUPPLIES, REVISION_STATUSES } from "./item-labels";

// The item list's search and filters live in the address, so they survive
// opening an item and coming back, a reload, and a shared link.

export type ItemListFilters = {
  q?: string;
  kind?: ItemKind;
  category?: string;
  supply?: ItemSupply;
  status?: ItemRevisionStatus;
  /** Left out for active items, the usual view. */
  active?: "inactive" | "all";
};

const oneOf = <T extends string>(values: readonly T[], value: unknown) =>
  values.find((entry) => entry === value);
const text = (value: unknown, max: number) => {
  // The router reads a search such as ?q=1234 as a number.
  const string = typeof value === "number" ? String(value) : value;
  return typeof string === "string" && string.trim()
    ? string.slice(0, max)
    : undefined;
};

/** The filters in an address, with anything unknown left out. */
export function readItemListFilters(
  search: Record<string, unknown>,
): ItemListFilters {
  return {
    q: text(search.q, 200),
    kind: oneOf(ITEM_KINDS, search.kind),
    category: text(search.category, 64),
    supply: oneOf(ITEM_SUPPLIES, search.supply),
    status: oneOf(REVISION_STATUSES, search.status),
    active: oneOf(["inactive", "all"] as const, search.active),
  };
}

export const hasItemListFilters = (filters: ItemListFilters) =>
  Object.values(filters).some(Boolean);

// What "Back to items" returns to: the list as it was last shown in this tab.
const lastShown = new Map<string, ItemListFilters>();

export function rememberItemListFilters(
  workspaceId: string,
  filters: ItemListFilters,
) {
  lastShown.set(workspaceId, filters);
}

export function lastItemListFilters(workspaceId: string): ItemListFilters {
  return lastShown.get(workspaceId) ?? {};
}
