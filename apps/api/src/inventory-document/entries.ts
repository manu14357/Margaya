import type { InventoryReasonKind } from "../database/schema";
import type { StockEntry } from "../inventory/ledger";
import {
  type DocumentRow,
  effectiveQuantity,
  isSiteTransfer,
  type LineRow,
} from "./lines";

// Which ledger rows a document line writes. Pure: the same table decides a
// posting, a pick, a correction and an arrival.

type EntryDocument = Pick<DocumentRow, "id" | "kind" | "siteId" | "toSiteId">;
type EntryLine = Pick<
  LineRow,
  | "id"
  | "itemId"
  | "quantity"
  | "correctedQuantity"
  | "direction"
  | "fromBinId"
  | "toBinId"
  | "reasonId"
  | "note"
>;

/**
 * The rows of one line for `quantity` (its own when left out). A transfer
 * between sites writes only the leaving half here; the arrival is
 * `arrivalEntry`. Lines without an item, and zero quantities, write nothing.
 */
export function lineEntries(
  document: EntryDocument,
  line: EntryLine,
  reasonKinds: ReadonlyMap<string, InventoryReasonKind>,
  quantity: string = effectiveQuantity(line),
): StockEntry[] {
  if (!line.itemId || !document.siteId || Number(quantity) === 0) return [];
  const base = {
    itemId: line.itemId,
    siteId: document.siteId,
    documentId: document.id,
    documentLineId: line.id,
    comment: line.note,
  };
  const out = `-${quantity}`;
  switch (document.kind) {
    case "receipt":
      return [{ ...base, binId: line.toBinId, quantity, entryType: "receipt" }];
    case "shipment":
      return [
        {
          ...base,
          binId: line.fromBinId,
          quantity: out,
          entryType: "shipment",
        },
      ];
    case "adjustment":
      return line.direction === "in"
        ? [
            {
              ...base,
              binId: line.toBinId,
              quantity,
              entryType: "adjust_in",
              reasonId: line.reasonId,
            },
          ]
        : [
            {
              ...base,
              binId: line.fromBinId,
              quantity: out,
              entryType:
                line.reasonId && reasonKinds.get(line.reasonId) === "scrap"
                  ? "scrap"
                  : "adjust_out",
              reasonId: line.reasonId,
            },
          ];
    case "transfer": {
      const leaving: StockEntry = {
        ...base,
        binId: line.fromBinId,
        quantity: out,
        entryType: "move_out",
      };
      return isSiteTransfer(document)
        ? [leaving]
        : [
            leaving,
            { ...base, binId: line.toBinId, quantity, entryType: "move_in" },
          ];
    }
  }
}

/** Stock of a site-to-site transfer arriving at `siteId`. */
export function arrivalEntry(
  document: EntryDocument,
  line: EntryLine,
  quantity: string,
  place: { siteId: string; binId: string | null; comment?: string | null },
): StockEntry[] {
  if (!line.itemId || Number(quantity) === 0) return [];
  return [
    {
      itemId: line.itemId,
      siteId: place.siteId,
      binId: place.binId,
      quantity,
      entryType: "move_in",
      documentId: document.id,
      documentLineId: line.id,
      comment: place.comment ?? line.note,
    },
  ];
}
