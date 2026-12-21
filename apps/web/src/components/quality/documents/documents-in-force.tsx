import { Link } from "@tanstack/react-router";
import { FileCheck2 } from "lucide-react";
import { lazy, type ReactNode, Suspense, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFilePreview } from "@/components/file-preview/file-preview-dialog";
import {
  RecordSection,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import type {
  DocumentInForce,
  DocumentsInForceQuery,
} from "@/fetchers/quality/documents";
import { useDocumentsInForce } from "@/hooks/queries/quality/use-documents";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { resolveFileUrl } from "@/lib/file-preview";

// Its renderer is large and most people only see the list.
const ApprovedTextDialog = lazy(async () => ({
  default: (await import("./approved-text-dialog")).ApprovedTextDialog,
}));

const FOCUS =
  "rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The documents in force for an item, a method's operations or a work
 * instruction: one request for all of them. Nothing is asked without the
 * right to read documents or while Quality is off.
 */
export function useLinkedDocuments(
  workspaceId: string,
  query: DocumentsInForceQuery,
): DocumentInForce[] {
  const apps = useWorkspaceApps(workspaceId);
  const { canReadControlledDocuments } = useWorkspacePermission();
  const { data } = useDocumentsInForce(
    workspaceId,
    query,
    apps.isEnabled("quality") && canReadControlledDocuments(),
  );
  return data?.documents ?? [];
}

/** "Documents" on the page of an item or a work instruction. */
export function LinkedDocumentsSection({
  workspaceId,
  query,
}: {
  workspaceId: string;
  query: DocumentsInForceQuery;
}) {
  const { t } = useTranslation();
  const id = useId();
  const documents = useLinkedDocuments(workspaceId, query);
  if (documents.length === 0) return null;
  return (
    <RecordSection id={id} title={t("quality:tabs.documents")}>
      <SectionList>
        {documents.map((document) => (
          <li key={document.id}>
            <Link
              to="/dashboard/workspace/$workspaceId/quality/documents/$documentId"
              params={{ workspaceId, documentId: document.id }}
              className="flex min-h-10 min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-2 text-sm hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="shrink-0 font-mono text-muted-foreground text-xs">
                {document.number}
              </span>
              <span className="min-w-0 flex-1 truncate">{document.title}</span>
              <span className="shrink-0 text-muted-foreground text-xs">
                {t("quality:documents.revisionShort", {
                  revision: document.revision,
                })}
              </span>
            </Link>
          </li>
        ))}
      </SectionList>
    </RecordSection>
  );
}

/** The documents of one operation of a method, under its name. */
export function OperationDocuments({
  workspaceId,
  operationId,
  documents,
}: {
  workspaceId: string;
  operationId: string;
  /** Those of the whole method, loaded once (useLinkedDocuments). */
  documents: readonly DocumentInForce[];
}) {
  const { t } = useTranslation();
  const own = documents.filter(({ operationIds }) =>
    operationIds.includes(operationId),
  );
  if (own.length === 0) return null;
  return (
    <ul
      aria-label={t("quality:tabs.documents")}
      className="flex min-w-0 flex-col gap-0.5 pt-1 text-xs"
    >
      {own.map((document) => (
        <li key={document.id} className="flex min-w-0 items-center gap-1.5">
          <FileCheck2
            aria-hidden
            className="size-3.5 shrink-0 text-muted-foreground"
          />
          <Link
            to="/dashboard/workspace/$workspaceId/quality/documents/$documentId"
            params={{ workspaceId, documentId: document.id }}
            className={`min-w-0 truncate hover:underline ${FOCUS}`}
          >
            {document.number} · {document.title}
          </Link>
          <span className="shrink-0 text-muted-foreground">
            {t("quality:documents.revisionShort", {
              revision: document.revision,
            })}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The documents of the operation at the machine. Its text opens in place: a
 * shared device opens nothing else of the Quality app.
 */
export function FloorDocuments({
  workspaceId,
  documents,
}: {
  workspaceId: string;
  documents: readonly DocumentInForce[];
}) {
  const { t } = useTranslation();
  const preview = useFilePreview();
  const [reading, setReading] = useState<DocumentInForce | null>(null);
  if (documents.length === 0) return null;
  const open = (document: DocumentInForce) => {
    const { file } = document;
    if (!file) return setReading(document);
    const url = resolveFileUrl(
      `/api/workspace/${workspaceId}/record-files/${file.id}`,
    );
    if (url) {
      preview.open([
        { url, name: file.name, mimeType: file.mimeType, size: file.size },
      ]);
    }
  };
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h2 className="font-medium text-base">{t("quality:tabs.documents")}</h2>
      <ul className="divide-y divide-border/60 rounded-lg border border-border bg-card">
        {documents.map((document) => (
          <li key={document.id}>
            <FloorRow
              onOpen={
                document.file || document.hasText
                  ? () => open(document)
                  : undefined
              }
            >
              <FileCheck2
                aria-hidden
                className="size-5 shrink-0 text-muted-foreground"
              />
              <span className="min-w-0 flex-1 break-words font-medium">
                {document.title}
                <span className="block font-normal text-muted-foreground text-sm">
                  {[
                    document.number,
                    t("quality:documents.revisionShort", {
                      revision: document.revision,
                    }),
                  ].join(" · ")}
                </span>
              </span>
            </FloorRow>
          </li>
        ))}
      </ul>
      {reading && (
        <Suspense fallback={null}>
          <ApprovedTextDialog
            workspaceId={workspaceId}
            documentId={reading.id}
            revisionId={reading.revisionId}
            name={`${reading.number} · ${reading.title}`}
            open
            onOpenChange={(next) => !next && setReading(null)}
          />
        </Suspense>
      )}
      {preview.dialog}
    </section>
  );
}

/** A row to tap, or plain text when this person can't open the document. */
function FloorRow({
  onOpen,
  children,
}: {
  onOpen?: () => void;
  children: ReactNode;
}) {
  const className =
    "flex min-h-14 w-full min-w-0 items-center gap-3 px-4 py-3 text-start text-base";
  return onOpen ? (
    <button
      type="button"
      onClick={onOpen}
      className={`${className} hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-ring`}
    >
      {children}
    </button>
  ) : (
    <div className={className}>{children}</div>
  );
}
