// Manual membership of a page collection: pages added by hand always count,
// pages left out never do, and the last action on a page wins.

type ManualLists = { includedPageIds: string[]; excludedPageIds: string[] };

/** Whether the page is added to the collection by hand. */
export function isManuallyIncluded(
  collection: Pick<ManualLists, "includedPageIds">,
  pageId: string,
) {
  return collection.includedPageIds.includes(pageId);
}

/** The manual lists after adding or removing a page by hand. */
export function withManualPage(
  collection: ManualLists,
  pageId: string,
  include: boolean,
): ManualLists {
  const included = collection.includedPageIds.filter((id) => id !== pageId);
  return {
    includedPageIds: include ? [...included, pageId] : included,
    excludedPageIds: collection.excludedPageIds.filter((id) => id !== pageId),
  };
}

/** Leaving a page out: off the manual list, or onto the left-out list. */
export function withoutPage(
  collection: ManualLists,
  pageId: string,
): Partial<ManualLists> {
  if (collection.includedPageIds.includes(pageId)) {
    return withManualPage(collection, pageId, false);
  }
  return {
    excludedPageIds: [
      ...collection.excludedPageIds.filter((id) => id !== pageId),
      pageId,
    ],
  };
}
