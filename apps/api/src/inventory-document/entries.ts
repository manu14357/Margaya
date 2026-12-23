import type { InventoryReasonKind } from "../database/schema";
import type { StockEntry } from "../inventory/ledger";
import { lotQuantity } from "./line-lots";
import {
  type DocumentRow,
  effectiveQuantity,
  isSiteTransfer,
  type LineRow,
} from "./lines";

// Which ledger rows a document line writes. Pure: the same table decides a
// posting, a pick, a correction and an arrival.

type EntryDocument = Pick<
  DocumentRow,
  "id" | "kind" | "siteId" | "toSiteId" | "sourceType"
>;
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
  | "lots"
>;

type Part = Pick<StockEntry, "lotId" | "newLot" | "overrideReason"> & {
  quantity: string;
};

/** One part per lot; a line without lots is one part. */
const partsOf = (line: EntryLine): Part[] =>
  line.lots.length === 0
    ? [{ quantity: effectiveQuantity(line) }]
    : line.lots.map((lot) => ({
        lotId: lot.lotId,
        newLot: lot.lotId ? null : lot.lotNumber,
        overrideReason: lot.overrideReason,
        quantity: lotQuantity(lot),
      }));

/**
 * The rows of one line, per lot. A transfer between sites writes only the
 * leaving half here; the arrival is `arrivalEntry`. Lines without an item,
 * and zero quantities, write nothing.
 */
export function lineEntries(
  document: EntryDocument,
  line: EntryLine,
  reasonKinds: ReadonlyMap<string, InventoryReasonKind>,
): StockEntry[] {
  const { itemId } = line;
  const { siteId } = document;
  if (!itemId || !siteId) return [];
  return partsOf(line).flatMap((part) =>
    Number(part.quantity) === 0
      ? []
      : partEntries(document, line, reasonKinds, { itemId, siteId }, part),
  );
}

function partEntries(
  document: EntryDocument,
  line: EntryLine,
  reasonKinds: ReadonlyMap<string, InventoryReasonKind>,
  place: { itemId: string; siteId: string },
  { quantity, ...lot }: Part,
): StockEntry[] {
  const base = {
    ...place,
    ...lot,
    documentId: document.id,
    documentLineId: line.id,
    comment: line.note,
  };
  const out = `-${quantity}`;
  switch (document.kind) {
    case "receipt":
      return [
        {
          ...base,
          binId: line.toBinId,
          quantity,
          // What a work order made is told apart from what was bought.
          entryType:
            document.sourceType === "work_order" ? "output" : "receipt",
        },
      ];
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
    case "issue":
      return line.direction === "in"
        ? [
            {
              ...base,
              binId: line.toBinId,
              quantity,
              entryType: "issue_return",
            },
          ]
        : [
            {
              ...base,
              binId: line.fromBinId,
              quantity: out,
              entryType: "issue",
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

/** Stock of a site-to-site transfer arriving at `siteId`, per lot. */
export function arrivalEntries(
  document: EntryDocument,
  line: EntryLine,
  parts: readonly { lotId?: string | null; quantity: string }[],
  place: { siteId: string; binId: string | null; comment?: string | null },
): StockEntry[] {
  const { itemId } = line;
  if (!itemId) return [];
  return parts
    .filter((part) => Number(part.quantity) !== 0)
    .map((part) => ({
      itemId,
      siteId: place.siteId,
      binId: place.binId,
      lotId: part.lotId ?? null,
      quantity: part.quantity,
      entryType: "move_in",
      documentId: document.id,
      documentLineId: line.id,
      comment: place.comment ?? line.note,
    }));
}
