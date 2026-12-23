import { Lock } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import {
  SettingsGroup,
  SettingsGroupMessage,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  useSupplierPortalSettings,
  useUpdateSupplierPortalSettings,
} from "@/hooks/queries/purchasing/use-supplier-portal";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { usePortalError } from "./supplier-portal-section";

/**
 * Purchasing → Settings → Supplier portal. Off in a new workspace; only
 * admins (workspace:manage_settings) turn it on or off. Turning it off signs
 * every supplier out at once; their accounts stay for when it comes back.
 */
export function SupplierPortalSettings({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { canManageWebhooks, isCheckingPermissions } = useWorkspacePermission();
  const allowed = !isCheckingPermissions && canManageWebhooks();
  const settings = useSupplierPortalSettings(workspaceId);
  const update = useUpdateSupplierPortalSettings(workspaceId);
  const explain = usePortalError();

  const change = (enabled: boolean) =>
    update.mutate(
      { enabled },
      {
        onSuccess: () =>
          toast.success(
            enabled
              ? t("purchasing:portal.settings.turnedOn")
              : t("purchasing:portal.settings.turnedOff"),
          ),
        onError: (caught) => toast.error(explain(caught)),
      },
    );

  return (
    <SettingsSection
      title={t("purchasing:portal.settings.title")}
      description={t("purchasing:portal.settings.description")}
    >
      <SettingsGroup>
        {settings.isPending ? (
          <div className="p-4">
            <Skeleton className="h-8 w-full" />
          </div>
        ) : settings.isError ? (
          <SettingsGroupMessage tone="error">
            {t("purchasing:portal.settings.loadError")}
          </SettingsGroupMessage>
        ) : (
          <SettingsRow
            label={t("purchasing:portal.settings.label")}
            description={
              settings.data.enabled
                ? t("purchasing:portal.settings.counts", {
                    active: settings.data.accounts.active,
                    invited: settings.data.accounts.invited,
                  })
                : t("purchasing:portal.settings.hint")
            }
            htmlFor={id}
          >
            <Switch
              id={id}
              checked={settings.data.enabled}
              disabled={!allowed || update.isPending}
              onCheckedChange={change}
            />
          </SettingsRow>
        )}
      </SettingsGroup>
      {!isCheckingPermissions && !allowed && (
        <p className="mt-3 flex items-center gap-1.5 text-muted-foreground text-xs">
          <Lock aria-hidden className="size-3.5" />
          {t("purchasing:portal.settings.onlyAdmins")}
        </p>
      )}
    </SettingsSection>
  );
}
