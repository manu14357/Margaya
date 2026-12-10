import type { AppKey } from "@margaya/apps";
import { useTranslation } from "react-i18next";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { getAppSettingsSection } from "@/lib/app-settings-registry";
import { APP_NAME_KEYS } from "@/lib/workspace-apps";

/**
 * A module's own workspace options (Costing's currency and lock date, ...),
 * opened from its row in Customize sidebar. The section comes from the
 * module's registrations (lib/app-settings-registry) and saves itself.
 */
export function ModuleSettingsDialog({
  workspaceId,
  appKey,
  canManage,
  onClose,
}: {
  workspaceId: string;
  appKey: AppKey | null;
  canManage: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const Section = appKey ? getAppSettingsSection(appKey) : null;
  const name = appKey ? t(APP_NAME_KEYS[appKey]) : "";

  return (
    <Dialog
      open={appKey !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {t("apps:modules.settingsTitle", { app: name })}
          </DialogTitle>
          <DialogDescription>
            {canManage
              ? t("apps:modules.settingsDescription")
              : t("apps:settings.readOnly")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="flex flex-col gap-6">
          {Section ? (
            <Section
              workspaceId={workspaceId}
              canManage={canManage}
              showTitle={false}
            />
          ) : null}
        </DialogPanel>
      </DialogContent>
    </Dialog>
  );
}
