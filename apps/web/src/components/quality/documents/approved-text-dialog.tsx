import { useTranslation } from "react-i18next";
import { MarkdownRenderer } from "@/components/public-project/markdown-renderer";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { useRevisionText } from "@/hooks/queries/quality/use-documents";
import { QualityLoadError, QualityRowsSkeleton } from "../quality-states";

/** The text kept when a revision was approved, read-only. */
export function ApprovedTextDialog({
  workspaceId,
  documentId,
  revisionId,
  name,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  documentId: string;
  revisionId: string;
  name: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const text = useRevisionText(workspaceId, documentId, revisionId, open);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="break-words">{name}</DialogTitle>
          <DialogDescription>
            {t("quality:documents.body.approvedCopy")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {text.data ? (
            text.data.markdown.trim() ? (
              <MarkdownRenderer content={text.data.markdown} />
            ) : (
              <p className="text-muted-foreground text-sm">
                {t("quality:documents.body.copyEmpty")}
              </p>
            )
          ) : text.isError ? (
            <QualityLoadError onRetry={() => void text.refetch()} />
          ) : (
            <QualityRowsSkeleton />
          )}
        </DialogPanel>
      </DialogContent>
    </Dialog>
  );
}
