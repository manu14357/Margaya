// The list toolkit's plain logic: which columns a person hides on a list,
// and how a saved view maps to and from the list's address values.
//
// Hidden columns are kept per person, workspace and list in this browser,
// like other display choices of a page (lib/module/display.ts): reading them
// costs no request when a list opens. A saved view carries its own columns
// for anyone who applies it, on any device.

export type ListAddress = Readonly<Record<string, string | undefined>>;

/** The address values that are not a view's: the page number. */
const NOT_SAVED = new Set(["page", "cursor"]);

export function hiddenColumnsKey(
  workspaceId: string,
  list: string,
  userId: string | null | undefined,
) {
  return `margaya:list-columns:${workspaceId}:${list}:${userId ?? "anon"}`;
}

/** The stored hidden columns, keeping only columns the list still has. */
export function readHiddenColumns(
  storage: Pick<Storage, "getItem"> | null,
  key: string,
  known: readonly string[],
): string[] | null {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.filter(
      (id): id is string => typeof id === "string" && known.includes(id),
    );
  } catch {
    return null;
  }
}

export function writeHiddenColumns(
  storage: Pick<Storage, "setItem" | "removeItem"> | null,
  key: string,
  hidden: readonly string[] | null,
) {
  try {
    if (hidden === null) storage?.removeItem(key);
    else storage?.setItem(key, JSON.stringify(hidden));
  } catch {
    // Private mode or a full store: the choice lasts until reload.
  }
}

export function toggleColumn(hidden: readonly string[], id: string) {
  return hidden.includes(id)
    ? hidden.filter((entry) => entry !== id)
    : [...hidden, id];
}

/** What a view saves: the list's non-empty address values, no page. */
export function viewFiltersOf(
  address: ListAddress,
  keys: readonly string[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of keys) {
    const value = address[key];
    if (!NOT_SAVED.has(key) && typeof value === "string" && value !== "") {
      out[key] = value;
    }
  }
  return out;
}

/**
 * The address patch that applies a view: every key of the list gets the
 * view's value or is cleared (""), and the list starts at its first page.
 */
export function applyViewPatch(
  filters: Readonly<Record<string, string>>,
  keys: readonly string[],
): Record<string, string> {
  const patch: Record<string, string> = {};
  for (const key of keys) {
    patch[key] = NOT_SAVED.has(key) ? "" : (filters[key] ?? "");
  }
  return patch;
}

/** Whether the address shows exactly this view's filters. */
export function isViewShown(
  filters: Readonly<Record<string, string>>,
  address: ListAddress,
  keys: readonly string[],
) {
  const shown = viewFiltersOf(address, keys);
  const wanted = viewFiltersOf(filters, keys);
  const names = new Set([...Object.keys(shown), ...Object.keys(wanted)]);
  return [...names].every((name) => shown[name] === wanted[name]);
}
