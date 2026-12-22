import { useTranslation } from "react-i18next";
import { RecordFiles } from "@/components/record-page/record-files";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";

/** The record type the API keeps receipts under. */
export const EXPENSE_RECORD = "expense";
/** What a receipt can be: a photo or a PDF, as the API takes. */
export const RECEIPT_ACCEPT = "image/*,application/pdf";

export function isReceiptFile(file: Pick<File, "type">): boolean {
  return file.type.startsWith("image/") || file.type === "application/pdf";
}

/**
 * The receipt of one claim: its claimant adds or removes it while the claim
 * waits; approvers open it. The API decides who sees it.
 */
export function ExpenseReceiptDialog({
  workspaceId,
  expense,
  canEdit,
  onClose,
}: {
  workspaceId: string;
  expense: { id: string; description: string } | null;
  canEdit: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={expense !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("costing:receipt.title")}</DialogTitle>
          <DialogDescription className="break-words">
            {expense?.description}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {expense && (
            <RecordFiles
              workspaceId={workspaceId}
              recordType={EXPENSE_RECORD}
              recordId={expense.id}
              canEdit={canEdit}
              title={t("costing:receipt.files")}
              compact
            />
          )}
        </DialogPanel>
      </DialogContent>
    </Dialog>
  );
}
