import type { PageDocument } from "@margaya/editor-schema";

/** One node of a page document, as the editor stores it. */
export type JSONContent = NonNullable<PageDocument["content"]>[number];
