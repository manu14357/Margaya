import type {
  InventoryDocumentKind,
  InventorySourceType,
} from "../database/schema";
import type { PostingContext } from "../utils/posting";

// What a source record (a purchase order) must do when one of its documents
// is voided or corrected. The contract is described in post-source.ts.

export type ReversedLine = {
  /** The document's own line, for what it knows besides. */
  lineId: string;
  sourceLineId: string;
  quantity: string;
  /** Batch and serial items: how much of which lot is taken back. */
  lots: { lotId: string; quantity: string }[];
};

export type DocumentSourceHandler = {
  /**
   * A document of the source was voided, or one of its lines corrected down.
   * Runs in that transaction, before the stock moves back, and may throw to
   * refuse. Quantities are in the item's own unit, above zero; two document
   * lines of one source line arrive as two entries.
   */
  onReversed(
    context: PostingContext,
    input: {
      workspaceId: string;
      userId: string;
      documentId: string;
      sourceId: string;
      kind: InventoryDocumentKind;
      lines: ReversedLine[];
    },
  ): Promise<void>;
  /** What reading the source needs; a document names it to nobody else. */
  read: Record<string, string[]>;
  /**
   * The source's number, for the document page; its id gives the path. With a
   * project, only people who see that project are told.
   */
  label(
    workspaceId: string,
    sourceIds: string[],
  ): Promise<Map<string, { number: string; projectId: string | null }>>;
};

const handlers = new Map<InventorySourceType, DocumentSourceHandler>();

/** Called once per source type, from a module its router imports. */
export function registerDocumentSource(
  type: InventorySourceType,
  handler: DocumentSourceHandler,
): void {
  handlers.set(type, handler);
}

export function documentSource(
  type: InventorySourceType,
): DocumentSourceHandler | undefined {
  return handlers.get(type);
}
