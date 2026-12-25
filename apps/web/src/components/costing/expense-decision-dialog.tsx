import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/**
 * Confirms rejecting a claim or voiding an approved one, with an optional
 * note the claimant sees; or approving one's own, when nobody else may.
 */
export function ExpenseDecisionDialog({
  decision,
  own = false,
  description,
  pending,
  onConfirm,
  onClose,
}: {
  decision: "approve" | "reject" | "void" | null;
  /** The person's own claim, which nobody else may decide. */
  own?: boolean;
  description: string;
  pending: boolean;
  onConfirm: (note: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const noteId = useId();
  const [note, setNote] = useState("");
  const [shown, setShown] = useState(decision);
  if (decision !== shown) {
    setShown(decision);
    setNote("");
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onConfirm(note.trim());
  };

  return (
    <AlertDialog
      open={decision !== null}
      onOpenChange={(open) => !open && !pending && onClose()}
    >
      <AlertDialogContent>
        <form onSubmit={submit} className="contents">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {decision === "approve"
                ? t("costing:expenses.approveOwnTitle")
                : decision === "void"
                  ? t("costing:expenses.voidTitle", { description })
                  : t("costing:expenses.rejectTitle", { description })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {decision === "approve"
                ? t("costing:expenses.approveOwnDescription")
                : decision === "void"
                  ? own
                    ? t("costing:expenses.voidOwnDescription")
                    : t("costing:expenses.voidDescription")
                  : t("costing:expenses.rejectDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1.5 px-6 pb-2">
            <Label htmlFor={noteId}>{t("costing:expenses.note")}</Label>
            <Textarea
              id={noteId}
              maxLength={500}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <AlertDialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={onClose}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button
              type="submit"
              size="sm"
              variant={decision === "approve" ? "default" : "destructive"}
              loading={pending}
            >
              {decision === "approve"
                ? t("costing:expenses.approve")
                : decision === "void"
                  ? t("costing:expenses.void")
                  : t("costing:expenses.reject")}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
