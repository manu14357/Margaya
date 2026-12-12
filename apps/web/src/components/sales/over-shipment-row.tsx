import { useId } from "react";
import { useTranslation } from "react-i18next";
import { SavedInput } from "@/components/purchasing/settings-tab";
import { SettingsRow } from "@/components/settings-layout";
import { Skeleton } from "@/components/ui/skeleton";
import { useInventorySettingsActions } from "@/hooks/mutations/inventory/use-document-mutations";
import { useInventorySettings } from "@/hooks/queries/inventory/use-documents";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { toast } from "@/lib/toast";

/**
 * "Over-shipment tolerance" in Sales → Settings → Orders. Shipping checks the
 * Inventory setting, so this row reads and writes that one value: the same
 * number shows in both places. Nothing ships while Inventory is off, so the
 * row stays away then.
 */
export function OverShipmentRow({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const id = useId();
  const ships = useWorkspaceApps(workspaceId).isEnabled("inventory");
  const settings = useInventorySettings(ships ? workspaceId : "");
  const { update } = useInventorySettingsActions(workspaceId);
  if (!ships) return null;
  return (
    <SettingsRow
      label={t("sales:settings.orders.overShipment")}
      description={t("sales:settings.orders.overShipmentHint")}
      htmlFor={id}
    >
      {settings.data ? (
        <SavedInput
          id={id}
          value={settings.data.overShipmentTolerancePct}
          unit="%"
          disabled={update.isPending}
          valid={(text) =>
            /^\d{1,3}(\.\d{1,4})?$/.test(text) && Number(text) <= 100
          }
          error={t("inventory:settings.toleranceInvalid")}
          onSave={(text) =>
            update.mutate(
              { overShipmentTolerancePct: text },
              {
                onSuccess: () => toast.success(t("sales:settings.saved")),
                onError: () => toast.error(t("sales:settings.saveError")),
              },
            )
          }
        />
      ) : settings.isError ? (
        <span className="text-muted-foreground text-sm">
          {t("sales:settings.orders.overShipmentUnavailable")}
        </span>
      ) : (
        <Skeleton className="h-9 w-24" />
      )}
    </SettingsRow>
  );
}
