import { registerSequence } from "../numbering/definitions";

// Supplier quality: supplier corrective action requests
// (SCARs) on supplier NCRs, the supplier scorecard and the quality
// certificates. SCARs belong to the Quality app and name a Purchasing
// supplier, so both apps must be on.

export const SCAR_RECORD_TYPE = "supplier_car" as const;
export const SCAR_SEQUENCE = "supplier_car" as const;

registerSequence({
  key: SCAR_SEQUENCE,
  appKey: "quality",
  prefix: "SCAR-",
  padding: 4,
});

/** Ids, numbers and states only: never the request, answers or notes. */
export const SCAR_EVENTS = {
  created: "quality.scar_created",
  updated: "quality.scar_updated",
  sent: "quality.scar_sent",
  responded: "quality.scar_responded",
  accepted: "quality.scar_accepted",
  rejected: "quality.scar_rejected",
  closed: "quality.scar_closed",
  deleted: "quality.scar_deleted",
} as const;
export type ScarEventName = (typeof SCAR_EVENTS)[keyof typeof SCAR_EVENTS];

export type ScarEvent = {
  workspaceId: string;
  scarId: string;
  number: string;
  issueId: string;
  issueNumber: string | null;
  supplierId: string;
  status: string;
  /** The NCR task's project: who can't see it hears nothing. */
  projectId: string | null;
  userId: string | null;
};

/** Published after any change to an NCR's supplier (ids only). */
export const ISSUE_SUPPLIER_EVENT = "quality.issue_supplier_set" as const;

export const SCAR_ANSWERED_TYPE = "scar_answered" as const;

/** The longest answer per section, and the longest request. */
export const SCAR_TEXT_MAX = 8000;
