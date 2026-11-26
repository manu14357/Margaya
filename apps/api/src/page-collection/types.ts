// Page collection vocabulary shared by the schema, validators and controllers.

/**
 * A collection's rules. Every rule that is set must match (AND); within a
 * list, any value matches (OR), except tags with `tagMode: "all"`. No rules
 * at all means the collection holds only its manually included pages.
 */
export type PageCollectionRules = {
  tagIds?: string[];
  tagMode?: "any" | "all";
  createdByIds?: string[];
  projectIds?: string[];
  /** Updated within the last N days. */
  updatedWithinDays?: number;
};

export const PAGE_COLLECTION_LIMITS = {
  nameLength: 80,
  collectionsPerUser: 100,
  ruleValues: 50,
  manualPages: 500,
  maxUpdatedWithinDays: 3650,
  /** Pages a collection resolves to at most. */
  pages: 200,
} as const;
