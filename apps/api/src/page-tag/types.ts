// Page tag vocabulary shared by the schema, validators and controllers.

/** The label palette (the web maps each name to a theme token). */
export const PAGE_TAG_COLORS = [
  "gray",
  "dark-gray",
  "purple",
  "teal",
  "green",
  "yellow",
  "orange",
  "pink",
  "red",
] as const;
export type PageTagColor = (typeof PAGE_TAG_COLORS)[number];

export const PAGE_TAG_LIMITS = {
  nameLength: 50,
  tagsPerWorkspace: 500,
  tagsPerPage: 20,
} as const;
