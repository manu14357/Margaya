// Names shared by the handling unit files.

export const HANDLING_UNIT_RECORD_TYPE = "handling_unit" as const;
export const HANDLING_UNIT_NOT_FOUND = "Handling unit not found";
export const HANDLING_UNITS_HINT = "HANDLING_UNITS_CHANGED" as const;

export const HANDLING_UNIT_EVENTS = [
  "handling_unit.created",
  "handling_unit.contents_changed",
  "handling_unit.closed",
  "handling_unit.reopened",
  "handling_unit.moved",
  "handling_unit.shipment_changed",
  "handling_unit.deleted",
  "handling_unit.settings_changed",
] as const;
export type HandlingUnitEvent = (typeof HANDLING_UNIT_EVENTS)[number];

/** Ids, the number and statuses: never a quantity. */
export type HandlingUnitEventData = {
  workspaceId: string;
  unitId: string;
  number: string;
  siteId: string;
  status: string;
  shipmentDocumentId: string | null;
  userId: string | null;
};

/** Nesting deeper than this is refused (a pallet of boxes of cartons...). */
export const MAX_DEPTH = 5;
export const MAX_CONTENT_LINES = 200;
