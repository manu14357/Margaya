import { registerSequence } from "../numbering/definitions";

// The risk register and FMEA: names shared by the routes,
// the subscribers and the daily job. Events carry ids, numbers, statuses
// and scores only; never a description or a note.

export const RISK_RECORD_TYPE = "risk" as const;
export const FMEA_RECORD_TYPE = "fmea" as const;

registerSequence({
  key: RISK_RECORD_TYPE,
  appKey: "quality",
  prefix: "RSK-",
  padding: 4,
});
registerSequence({
  key: FMEA_RECORD_TYPE,
  appKey: "quality",
  prefix: "FMEA-",
  padding: 4,
});

export const RISK_EVENTS = {
  created: "quality.risk_created",
  updated: "quality.risk_updated",
  deleted: "quality.risk_deleted",
  /** The daily job: a risk's review date came. */
  reviewDue: "quality.risk_review_due",
} as const;

export type RiskEvent = {
  workspaceId: string;
  userId: string | null;
  riskId: string;
  number: string;
  status?: string | null;
  score?: number | null;
  /** The risk's project: who can't see it hears nothing. */
  projectId?: string | null;
  changed?: string[];
};

export const FMEA_EVENTS = {
  created: "quality.fmea_created",
  /** Header or rows changed (names in `changed`). */
  updated: "quality.fmea_updated",
  deleted: "quality.fmea_deleted",
} as const;

export type FmeaEvent = {
  workspaceId: string;
  userId: string | null;
  fmeaId: string;
  number: string;
  changed?: string[];
};

export const RISK_REVIEW_DUE_TYPE = "risk_review_due";
