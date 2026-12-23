import { KeyRound, PenLine } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useRecordSignatures } from "@/hooks/queries/signature/use-signatures";
import { formatDateTime } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { MEANING_KEYS } from "./sign-dialog";

/**
 * The electronic signatures on a record, newest last. Shows nothing while
 * the record has none, so pages of workspaces that don't sign stay as
 * they were.
 */
// What was signed, for records that carry more than one kind of signature
// (an NCR's dispositions and its close).
const KIND_KEYS: Record<string, string> = {
  change_request: "signatures:list.for.change_request",
  work_instruction: "signatures:list.for.work_instruction",
  controlled_document: "signatures:list.for.controlled_document",
  inspection_review: "signatures:list.for.inspection_review",
  supplier_bill: "signatures:list.for.supplier_bill",
  quality_issue_close: "signatures:list.for.quality_issue_close",
  quality_disposition: "signatures:list.for.quality_disposition",
  calibration_record: "signatures:list.for.calibration_record",
  inspection_decision: "signatures:list.for.inspection_decision",
};

export function RecordSignatures({
  workspaceId,
  recordType,
  recordId,
  className,
}: {
  workspaceId: string;
  recordType: string;
  recordId: string;
  className?: string;
}) {
  const { t, i18n } = useTranslation();
  const query = useRecordSignatures(workspaceId, recordType, recordId);

  if (query.isPending) {
    return <Skeleton className="h-10 w-full max-w-md" />;
  }
  if (query.isError) {
    // No access to the record's signatures: nothing to show.
    if (
      query.error instanceof HttpError &&
      (query.error.status === 403 || query.error.status === 404)
    ) {
      return null;
    }
    return (
      <p className="text-destructive text-xs">
        {t("signatures:list.loadFailed")}
      </p>
    );
  }
  const signatures = query.data.signatures;
  if (signatures.length === 0) return null;

  return (
    <section
      className={className}
      aria-label={t("signatures:list.title")}
      data-testid="record-signatures"
    >
      <h3 className="mb-2 flex items-center gap-1.5 font-medium text-muted-foreground text-xs">
        <PenLine className="size-3.5" aria-hidden />
        {t("signatures:list.title")}
      </h3>
      <ul className="divide-y rounded-lg border bg-card">
        {signatures.map((signature) => (
          <li
            key={signature.id}
            className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm"
          >
            <span className="font-medium">{signature.signerName}</span>
            <Badge variant="outline">
              {t(MEANING_KEYS[signature.meaning])}
            </Badge>
            {KIND_KEYS[signature.kind] && (
              <span className="text-muted-foreground text-xs">
                {t(KIND_KEYS[signature.kind] as string)}
              </span>
            )}
            {signature.method === "passkey" && (
              <Badge
                variant="secondary"
                className="gap-1"
                title={t("signatures:list.method", {
                  method: t("signatures:methods.passkey"),
                })}
              >
                <KeyRound aria-hidden className="size-3" />
                {t("signatures:methods.passkey")}
              </Badge>
            )}
            <time
              className="text-muted-foreground text-xs"
              dateTime={signature.signedAt}
            >
              {formatDateTime(signature.signedAt, i18n.language)}
            </time>
            <span
              className="ms-auto font-mono text-muted-foreground text-xs"
              title={t("signatures:list.hashHint", {
                hash: signature.contentHash,
              })}
            >
              {signature.contentHash.slice(0, 12)}
            </span>
            {signature.comment && (
              <p className="w-full text-muted-foreground text-xs">
                {signature.comment}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
