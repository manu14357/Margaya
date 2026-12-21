import { registerSequence } from "../numbering/definitions";

// Inspection plans and lots: names shared by inspection-plan/ and
// inspection-lot/. Events carry ids, numbers and outcomes only; never a
// reading, a note or a price.

export const INSPECTION_PLAN_RECORD_TYPE = "inspection_plan" as const;
export const INSPECTION_LOT_RECORD_TYPE = "inspection_lot" as const;

registerSequence({
  key: INSPECTION_PLAN_RECORD_TYPE,
  appKey: "quality",
  prefix: "IP-",
  padding: 4,
});
registerSequence({
  key: INSPECTION_LOT_RECORD_TYPE,
  appKey: "quality",
  prefix: "IL-",
  padding: 5,
});

export const INSPECTION_EVENTS = {
  /** A plan was made, edited, activated, revised, archived or deleted. */
  planChanged: "quality.inspection_plan_changed",
  /** A lot opened (from a receipt, an operation, a finished order or by hand). */
  lotOpened: "quality.inspection_lot_opened",
  /** Readings, gauges or the status of a lot changed. */
  lotChanged: "quality.inspection_lot_changed",
  /** Readings were saved; ids only, for the SPC screens. */
  measurementRecorded: "quality.measurement_recorded",
  /** A lot was accepted or rejected (or sent for review). */
  lotDecided: "quality.inspection_lot_decided",
  /** A second person approved a lot's decision, or sent it back. */
  lotReviewed: "quality.inspection_lot_reviewed",
  /** A lot was cancelled (by hand, or its receipt was voided). */
  lotCancelled: "quality.inspection_lot_cancelled",
} as const;

export type InspectionPlanEvent = {
  workspaceId: string;
  userId: string | null;
  planId: string;
  familyId: string;
  number: string;
  revision: number;
  status: string;
  change:
    | "created"
    | "updated"
    | "activated"
    | "revised"
    | "archived"
    | "deleted";
};

export type InspectionLotEvent = {
  workspaceId: string;
  userId: string | null;
  lotId: string;
  number: string;
  planId: string;
  status: string;
  source: string;
  itemId: string | null;
  supplierId: string | null;
  workOrderId: string | null;
  operationId: string | null;
  documentId: string | null;
  /** lotDecided / lotReviewed: what was decided. */
  result?: "accepted" | "rejected" | null;
  /** lotReviewed: approved, or sent back. */
  review?: "approved" | "sent_back";
  /** measurementRecorded: the characteristics whose readings changed. */
  characteristicIds?: string[];
};
