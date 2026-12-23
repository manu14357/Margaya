import type { AppKey } from "@margaya/apps";
import { useState } from "react";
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
import { useSetWorkspaceApp } from "@/hooks/mutations/workspace-app/use-workspace-app-mutations";
import { toast } from "@/lib/toast";
import { appSwitchRefusal } from "@/lib/workspace-app-errors";
import { APP_NAME_KEYS } from "@/lib/workspace-apps";

/** "Quality, Inventory and Production", in the reader's language. */
export function appNameList(
  keys: readonly AppKey[],
  t: (key: string) => string,
  language: string,
) {
  const names = keys.map((key) => t(APP_NAME_KEYS[key]));
  try {
    return new Intl.ListFormat(language, { type: "conjunction" }).format(names);
  } catch {
    return names.join(", ");
  }
}

/**
 * One switch flow for every place an app is turned on or off: turning off
 * asks first (the data stays), and a refusal says which apps stand in the way.
 */
export function useAppSwitch(workspaceId: string) {
  const { t, i18n } = useTranslation();
  const setApp = useSetWorkspaceApp(workspaceId);
  const [confirmOff, setConfirmOff] = useState<AppKey | null>(null);
  const names = (keys: readonly AppKey[]) =>
    appNameList(keys, t, i18n.language);

  const toggle = (appKey: AppKey, next: boolean) =>
    setApp.mutate(
      { appKey, enabled: next },
      {
        onSuccess: () => {
          setConfirmOff(null);
          toast.success(
            next ? t("apps:settings.turnedOn") : t("apps:settings.turnedOff"),
            { description: t(APP_NAME_KEYS[appKey]) },
          );
        },
        onError: (error) => {
          setConfirmOff(null);
          const refusal = appSwitchRefusal(error);
          if (refusal?.code === "APP_REQUIRES") {
            toast.error(
              t("apps:settings.requiresFirst", { apps: names(refusal.apps) }),
            );
          } else if (refusal?.code === "APP_REQUIRED_BY") {
            toast.error(
              t("apps:settings.requiredBy", {
                apps: names(refusal.apps),
                count: refusal.apps.length,
              }),
            );
          } else if (refusal?.code === "APP_IN_USE") {
            toast.error(t("apps:settings.inUse"), {
              description: refusal.message,
            });
          } else {
            toast.error(t("apps:settings.switchFailed"));
          }
        },
      },
    );

  const dialog = (
    <AlertDialog
      open={confirmOff !== null}
      onOpenChange={(open) => {
        if (!open) setConfirmOff(null);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {confirmOff
              ? t("apps:settings.offConfirmTitle", {
                  app: t(APP_NAME_KEYS[confirmOff]),
                })
              : null}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("apps:settings.offConfirmDescription")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button variant="outline" onClick={() => setConfirmOff(null)}>
            {t("apps:settings.cancel")}
          </Button>
          <Button
            variant="destructive"
            loading={setApp.isPending}
            onClick={() => confirmOff && toggle(confirmOff, false)}
          >
            {t("apps:settings.turnOff")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return {
    request: (appKey: AppKey, next: boolean) =>
      next ? toggle(appKey, true) : setConfirmOff(appKey),
    isPending: (appKey: AppKey) =>
      setApp.isPending && setApp.variables?.appKey === appKey,
    dialog,
  };
}
