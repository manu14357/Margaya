import { registerSequence } from "../numbering/definitions";

// Controlled documents: names shared by the routes, the
// subscribers and the daily job. Events carry ids, numbers, revision
// numbers and statuses only; never a body, a note or who read what.

export const CONTROLLED_DOCUMENT_RECORD_TYPE = "controlled_document" as const;

registerSequence({
  key: CONTROLLED_DOCUMENT_RECORD_TYPE,
  appKey: "quality",
  prefix: "DOC-",
  padding: 4,
});

export const CONTROLLED_DOCUMENT_EVENTS = {
  created: "quality.document_created",
  /** Title, kind, owner, readers or links changed (names in `changed`). */
  updated: "quality.document_updated",
  deleted: "quality.document_deleted",
  /** A new draft revision, or a draft's body or summary changed. */
  revisionChanged: "quality.document_revision_changed",
  submitted: "quality.document_revision_submitted",
  sentBack: "quality.document_revision_sent_back",
  approved: "quality.document_revision_approved",
  effective: "quality.document_revision_effective",
  retired: "quality.document_retired",
  acknowledged: "quality.document_acknowledged",
} as const;

export type ControlledDocumentEvent = {
  workspaceId: string;
  userId: string | null;
  documentId: string;
  number: string;
  revisionId?: string | null;
  revision?: number | null;
  status?: string | null;
  changed?: string[];
  /** Readers just added: only the notice subscriber reads it. */
  addedUserIds?: string[];
};

/** The inbox notice that asks an assigned person to read a revision. */
export const DOCUMENT_TO_READ_TYPE = "document_to_read";
