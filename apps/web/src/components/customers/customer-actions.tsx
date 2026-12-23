import { useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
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
import { Textarea } from "@/components/ui/textarea";
import type { CustomerDetail } from "@/fetchers/customers/customers";
import {
  useCustomerStatus,
  useDeleteCustomer,
} from "@/hooks/mutations/customers/use-customer-mutations";
import { toast } from "@/lib/toast";
import type { CustomerApp } from "./customer-parts";
import { useCustomerError } from "./customer-ui";

/**
 * Putting a customer on hold or turning it off: what it stops, and room for
 * a reason that stays in the history.
 */
export function CustomerStopDialog({
  workspaceId,
  customer,
  status,
  onClose,
}: {
  workspaceId: string;
  customer: CustomerDetail;
  status: "on_hold" | "inactive" | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const noteId = useId();
  const move = useCustomerStatus(workspaceId, customer.id);
  const explain = useCustomerError();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  // The words stay while the dialog closes.
  const [shown, setShown] = useState<"on_hold" | "inactive">("on_hold");
  useEffect(() => {
    if (!status) return;
    setShown(status);
    setNote("");
    setError(null);
  }, [status]);
  const holding = shown === "on_hold";

  const submit = () => {
    setError(null);
    move.mutate(
      { status: shown, note: orNull(note) },
      {
        onSuccess: () => {
          toast.success(
            holding
              ? t("customers:actions.held", { name: customer.name })
              : t("customers:actions.turnedOff", { name: customer.name }),
          );
          onClose();
        },
        onError: (caught) => setError(explain(caught)),
      },
    );
  };

  return (
    <FormDialog
      open={status !== null}
      onOpenChange={(open) => !open && onClose()}
      title={
        holding
          ? t("customers:actions.holdTitle", { name: customer.name })
          : t("customers:actions.turnOffTitle", { name: customer.name })
      }
      description={
        holding
          ? t("customers:actions.holdHint")
          : t("customers:actions.turnOffHint")
      }
      submitLabel={
        holding ? t("customers:actions.hold") : t("customers:actions.turnOff")
      }
      pending={move.isPending}
      error={error}
      onSubmit={submit}
      className="sm:max-w-md"
    >
      <FormField id={noteId} label={t("customers:status.reason")}>
        <Textarea
          id={noteId}
          value={note}
          rows={3}
          maxLength={500}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/**
 * Deletes a customer nothing refers to. One with documents stays for the
 * record: the dialog says so and offers to turn it off.
 */
export function DeleteCustomerDialog({
  workspaceId,
  customer,
  app,
  open,
  onOpenChange,
  onTurnOff,
}: {
  workspaceId: string;
  customer: CustomerDetail;
  app: CustomerApp;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onTurnOff?: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const remove = useDeleteCustomer(workspaceId, customer.id);
  const explain = useCustomerError();

  // Awaited, not a mutate callback: the page shows "not found" as soon as the
  // customer is gone, and takes this dialog with it.
  const submit = async () => {
    try {
      await remove.mutateAsync();
      toast.success(t("customers:delete.done", { name: customer.name }));
      void navigate({
        to:
          app === "sales"
            ? "/dashboard/workspace/$workspaceId/sales"
            : "/dashboard/workspace/$workspaceId/service",
        params: { workspaceId },
        search: { tab: "customers" },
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
            {customer.canDelete
              ? t("customers:delete.title", { name: customer.name })
              : t("customers:delete.usedTitle", { name: customer.name })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {customer.canDelete
              ? t("customers:delete.description")
              : t("customers:delete.usedDescription")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="ghost" />}>
            {t("common:actions.cancel")}
          </AlertDialogClose>
          {customer.canDelete ? (
            <Button
              variant="destructive"
              loading={remove.isPending}
              onClick={() => void submit()}
            >
              {t("common:actions.delete")}
            </Button>
          ) : (
            onTurnOff && (
              <Button
                onClick={() => {
                  onOpenChange(false);
                  onTurnOff();
                }}
              >
                {t("customers:actions.turnOff")}
              </Button>
            )
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
