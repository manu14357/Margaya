import { useNavigate } from "@tanstack/react-router";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "@/components/maintenance/maintenance-common";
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
import { Checkbox } from "@/components/ui/checkbox";
import type { LocationDetail } from "@/fetchers/inventory/stock";
import { useDeleteLocation } from "@/hooks/mutations/inventory/use-stock-mutations";
import { toast } from "@/lib/toast";

/** Says why a location must stay, or asks before deleting it. */
export function DeleteLocationDialog({
  workspaceId,
  location,
  open,
  onOpenChange,
  onTurnOff,
}: {
  workspaceId: string;
  location: LocationDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onTurnOff: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const keepId = useId();
  const remove = useDeleteLocation(workspaceId);
  const [keep, setKeep] = useState(false);
  const blocked = location.deleteBlockedBy;
  const reasons = {
    stock: t("inventory:locations.delete.blocked.stock"),
    history: t("inventory:locations.delete.blocked.history"),
    cards: t("inventory:locations.delete.blocked.cards"),
    children: t("inventory:locations.delete.blocked.children"),
  };
  const run = () =>
    remove.mutate(
      { binId: location.id, keepInRegister: keep },
      {
        onSuccess: () => {
          toast.success(
            t("inventory:locations.delete.done", { code: location.code }),
          );
          void navigate({
            to: "/dashboard/workspace/$workspaceId/inventory",
            params: { workspaceId },
            search: { tab: "locations" },
          });
        },
        onError: (caught) => {
          onOpenChange(false);
          toast.error(
            errorText(caught, t("inventory:locations.delete.failed")),
          );
        },
      },
    );
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {blocked
              ? t("inventory:locations.delete.blockedTitle", {
                  code: location.code,
                })
              : t("inventory:locations.delete.title", { code: location.code })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {blocked
              ? reasons[blocked]
              : t("inventory:locations.delete.description")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {!blocked && (
          <div className="flex items-start gap-2 px-6 pb-4">
            <Checkbox
              id={keepId}
              className="mt-0.5"
              checked={keep}
              onCheckedChange={(checked) => setKeep(checked === true)}
            />
            <label htmlFor={keepId} className="text-sm">
              {t("inventory:locations.delete.keep")}
            </label>
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="ghost" />}>
            {blocked ? t("common:actions.close") : t("common:actions.cancel")}
          </AlertDialogClose>
          {blocked ? (
            location.active && (
              <Button variant="outline" onClick={onTurnOff}>
                {t("inventory:locations.turnOff")}
              </Button>
            )
          ) : (
            <Button
              variant="destructive"
              loading={remove.isPending}
              onClick={run}
            >
              {t("inventory:locations.delete.action")}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
