import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type {
  DocumentKind,
  DocumentSummary,
  RevisionStatus,
} from "@/fetchers/quality/documents";

export const DOCUMENT_KINDS: readonly DocumentKind[] = [
  "procedure",
  "work_instruction",
  "form",
  "specification",
  "policy",
  "other",
];

export type DocumentState = DocumentSummary["state"];
export const DOCUMENT_STATES: readonly DocumentState[] = [
  "draft",
  "effective",
  "retired",
];

/** Static keys for the words of controlled documents. */
export function useDocumentLabels() {
  const { t } = useTranslation();
  return {
    kind: {
      procedure: t("quality:documents.kinds.procedure"),
      work_instruction: t("quality:documents.kinds.workInstruction"),
      form: t("quality:documents.kinds.form"),
      specification: t("quality:documents.kinds.specification"),
      policy: t("quality:documents.kinds.policy"),
      other: t("quality:documents.kinds.other"),
    } satisfies Record<DocumentKind, string>,
    state: {
      draft: t("quality:documents.states.draft"),
      effective: t("quality:documents.states.effective"),
      retired: t("quality:documents.states.retired"),
    } satisfies Record<DocumentState, string>,
    status: {
      draft: t("quality:documents.statuses.draft"),
      in_review: t("quality:documents.statuses.inReview"),
      approved: t("quality:documents.statuses.approved"),
      effective: t("quality:documents.statuses.effective"),
      retired: t("quality:documents.statuses.retired"),
    } satisfies Record<RevisionStatus, string>,
  };
}

const STATE_VARIANT = {
  draft: "outline",
  effective: "success",
  retired: "secondary",
} as const;

/** Whether the document is in force, never was, or was withdrawn. */
export function DocumentStateChip({ state }: { state: DocumentState }) {
  const labels = useDocumentLabels();
  return <Badge variant={STATE_VARIANT[state]}>{labels.state[state]}</Badge>;
}

const STATUS_VARIANT = {
  draft: "outline",
  in_review: "info",
  approved: "warning",
  effective: "success",
  retired: "secondary",
} as const;

/** A revision's step: draft, in review, approved (waiting), effective, retired. */
export function RevisionStatusChip({ status }: { status: RevisionStatus }) {
  const labels = useDocumentLabels();
  return (
    <Badge variant={STATUS_VARIANT[status]}>{labels.status[status]}</Badge>
  );
}
