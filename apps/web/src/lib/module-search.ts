// The filters of a module's list pages, kept in the address so a list can be
// linked, reloaded and reached with Back. One flat set of short text values
// shared by every tab; each tab reads the ones it knows.

export const MODULE_SEARCH_KEYS = [
  "q",
  "status",
  "kind",
  "view",
  "sort",
  "siteId",
  "binId",
  "itemId",
  "supplierId",
  "categoryId",
  "projectId",
  "customerId",
  "userId",
  "departmentId",
  "workCenterId",
  "skillId",
  "from",
  "to",
  "page",
] as const;
export type ModuleSearchKey = (typeof MODULE_SEARCH_KEYS)[number];
export type ModuleSearch = Partial<Record<ModuleSearchKey, string>>;

const MAX_VALUE = 200;

export function readModuleSearch(
  search: Record<string, unknown>,
): ModuleSearch {
  const out: ModuleSearch = {};
  for (const key of MODULE_SEARCH_KEYS) {
    const value = search[key];
    // The router parses ?page=2 and ?q=100 as numbers.
    const text =
      typeof value === "number" && Number.isFinite(value)
        ? String(value)
        : value;
    if (typeof text === "string" && text.length > 0) {
      out[key] = text.slice(0, MAX_VALUE);
    }
  }
  return out;
}

/** The search with `patch` applied; "" and undefined remove a filter. */
export function patchModuleSearch(
  search: ModuleSearch,
  patch: ModuleSearch,
): ModuleSearch {
  return readModuleSearch({ ...search, ...patch });
}

/** What a module page hands its open tab. */
export type ModuleTabProps = {
  workspaceId: string;
  /** The filters in the address. */
  search: ModuleSearch;
  /** Changes filters; "" removes one. */
  onSearchChange: (patch: ModuleSearch) => void;
};
