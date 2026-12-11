import { useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import type { SupplierDetail } from "@/fetchers/purchasing/suppliers";
import {
  useDeleteSupplier,
  useSupplierStatus,
} from "@/hooks/mutations/purchasing/use-supplier-mutations";
import { toast } from "@/lib/toast";
import {
  FormError,
  FormField,
  orNull,
  usePurchasingError,
} from "./supplier-ui";

/**
 * Rejecting or turning a supplier off: what it means, and room for a reason
 * that stays in the history.
 */
export function SupplierActionDialog({
  workspaceId,
  supplier,
  action,
  onClose,
}: {
  workspaceId: string;
  supplier: SupplierDetail;
  action: "reject" | "deactivate" | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const noteId = useId();
  const move = useSupplierStatus(workspaceId, supplier.id);
  const explain = usePurchasingError();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!action) return;
    setNote("");
    setError(null);
  }, [action]);

  // The words stay while the dialog closes.
  const [shown, setShown] = useState<"reject" | "deactivate">("deactivate");
  useEffect(() => {
    if (action) setShown(action);
  }, [action]);
  const rejecting = shown === "reject";

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    move.mutate(
      { action: shown, note: orNull(note) },
      {
        onSuccess: () => {
          toast.success(
            rejecting
              ? t("purchasing:suppliers.actions.rejected")
              : t("purchasing:suppliers.actions.deactivated"),
          );
          onClose();
        },
        onError: (caught) => setError(explain(caught)),
      },
    );
  };

  return (
    <Dialog open={action !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {rejecting
                ? t("purchasing:suppliers.actions.rejectTitle", {
                    name: supplier.name,
                  })
                : t("purchasing:suppliers.actions.deactivateTitle", {
                    name: supplier.name,
                  })}
            </DialogTitle>
            <DialogDescription>
              {rejecting
                ? t("purchasing:suppliers.actions.rejectHint")
                : t("purchasing:suppliers.actions.deactivateHint")}
              {supplier.approval.approved &&
                ` ${t("purchasing:suppliers.actions.losesApproval")}`}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <FormField
              id={noteId}
              label={t("purchasing:suppliers.approval.note")}
            >
              <Textarea
                id={noteId}
                value={note}
                rows={3}
                maxLength={500}
                onChange={(event) => setNote(event.target.value)}
              />
            </FormField>
            <FormError>{error}</FormError>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common:actions.cancel")}
            </Button>
            <Button
              type="submit"
              variant={rejecting ? "destructive" : "default"}
              loading={move.isPending}
            >
              {rejecting
                ? t("purchasing:suppliers.actions.reject")
                : t("purchasing:suppliers.actions.deactivate")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Deletes a supplier nothing refers to. One that is on an order or a quote
 * stays for the record: the dialog says so and offers to turn it off.
 */
export function DeleteSupplierDialog({
  workspaceId,
  supplier,
  open,
  onOpenChange,
  onDeactivate,
}: {
  workspaceId: string;
  supplier: SupplierDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeactivate?: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const remove = useDeleteSupplier(workspaceId, supplier.id);
  const explain = usePurchasingError();

  // Awaited, not a mutate callback: the page shows "not found" as soon as the
  // supplier is gone, and takes this dialog with it.
  const submit = async () => {
    try {
      await remove.mutateAsync();
      toast.success(
        t("purchasing:suppliers.delete.done", { name: supplier.name }),
      );
      void navigate({
        to: "/dashboard/workspace/$workspaceId/purchasing",
        params: { workspaceId },
        search: { tab: "suppliers" },
      });
    } catch (caught) {
      toast.error(explain(caught));
    }
    onOpenChange(false);
  };

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {supplier.canDelete
              ? t("purchasing:suppliers.delete.title", { name: supplier.name })
              : t("purchasing:suppliers.delete.usedTitle", {
                  name: supplier.name,
                })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {supplier.canDelete
              ? t("purchasing:suppliers.delete.description")
              : t("purchasing:suppliers.delete.usedDescription")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="ghost" />}>
            {t("common:actions.cancel")}
          </AlertDialogClose>
          {supplier.canDelete ? (
            <Button
              variant="destructive"
              loading={remove.isPending}
              onClick={() => void submit()}
            >
              {t("common:actions.delete")}
            </Button>
          ) : (
            onDeactivate && (
              <Button
                onClick={() => {
                  onOpenChange(false);
                  onDeactivate();
                }}
              >
                {t("purchasing:suppliers.actions.deactivate")}
              </Button>
            )
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
