import {
  APP_DEFINITIONS,
  type AppKey,
  missingRequirements,
} from "@margaya/apps";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useCustomizeSidebarDialog } from "@/components/common/customize-sidebar-dialog";
import WorkspaceLayout from "@/components/common/workspace-layout";
import PageTitle from "@/components/page-title";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import {
  APP_DESCRIPTION_KEYS,
  APP_ICONS,
  APP_NAME_KEYS,
  APP_PREVIEW_KEYS,
} from "@/lib/workspace-apps";
import { useAppSwitch } from "./use-app-switch";

type AppGateProps = {
  workspaceId: string;
  appKey: AppKey;
  children: ReactNode;
};

/**
 * Wraps every screen of an app. While the app list loads it shows a
 * skeleton; when the app is off it shows the off-app preview instead of a
 * broken screen; when it is on it renders the app. The API refuses the
 * app's routes anyway (403 APP_DISABLED): this is the friendly face of it.
 */
export function AppGate({ workspaceId, appKey, children }: AppGateProps) {
  const { t } = useTranslation();
  const apps = useWorkspaceApps(workspaceId);
  const { permissionsFailed, retryPermissions } = useWorkspacePermission();

  if (apps.isPending) {
    return (
      <WorkspaceLayout title={t(APP_NAME_KEYS[appKey])}>
        <div
          className="flex flex-col gap-3 p-6"
          role="status"
          aria-busy="true"
          aria-label={t("apps:gate.loading")}
        >
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-24 w-full" />
        </div>
      </WorkspaceLayout>
    );
  }
  // Without an answer about rights a page would claim there are none.
  const rightsFailed = !apps.isError && permissionsFailed;
  // A failed refresh keeps the known answer: swapping the page away would
  // drop whatever is typed in it.
  if ((apps.isError && !apps.data) || rightsFailed) {
    return (
      <WorkspaceLayout title={t(APP_NAME_KEYS[appKey])}>
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{t("apps:gate.errorTitle")}</EmptyTitle>
            <EmptyDescription>
              {rightsFailed
                ? t("apps:gate.rightsErrorDescription")
                : t("apps:gate.errorDescription")}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button
              variant="outline"
              onClick={() =>
                rightsFailed ? retryPermissions() : void apps.refetch()
              }
            >
              {t("apps:gate.retry")}
            </Button>
          </EmptyContent>
        </Empty>
      </WorkspaceLayout>
    );
  }
  if (!apps.isEnabled(appKey)) {
    return (
      <>
        {/* The app's own pages set their title only once it is on. */}
        <PageTitle title={t(APP_NAME_KEYS[appKey])} />
        <AppOffPreview
          workspaceId={workspaceId}
          appKey={appKey}
          enabled={apps.enabledKeys}
        />
      </>
    );
  }
  return <>{children}</>;
}

/**
 * The off-module preview: what the module is and adds, what it needs first,
 * and for people who manage workspace settings, a button to switch it on
 * here (the same flow as Customize sidebar → Modules, which the second
 * button opens). Others are told to ask an admin.
 */
export function AppOffPreview({
  workspaceId,
  appKey,
  enabled,
}: {
  workspaceId: string;
  appKey: AppKey;
  enabled: readonly AppKey[];
}) {
  const { t } = useTranslation();
  const openCustomize = useCustomizeSidebarDialog((state) => state.setOpen);
  const { canManageWebhooks, isCheckingPermissions } = useWorkspacePermission();
  const canManage = !isCheckingPermissions && canManageWebhooks();
  const appSwitch = useAppSwitch(workspaceId);
  const definition = APP_DEFINITIONS[appKey];
  const Icon = APP_ICONS[appKey];
  const missing = missingRequirements(appKey, enabled);
  const previews = APP_PREVIEW_KEYS[appKey] ?? [];

  return (
    <WorkspaceLayout title={t(APP_NAME_KEYS[appKey])}>
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Icon aria-hidden />
          </EmptyMedia>
          <EmptyTitle>
            {t("apps:gate.offTitle", { app: t(APP_NAME_KEYS[appKey]) })}
          </EmptyTitle>
          <EmptyDescription>{t(APP_DESCRIPTION_KEYS[appKey])}</EmptyDescription>
        </EmptyHeader>
        {previews.length > 0 && (
          <EmptyContent>
            <p className="font-medium text-sm">{t("apps:gate.whatYouGet")}</p>
            <ul className="list-disc space-y-1 ps-5 text-start text-muted-foreground text-sm">
              {previews.map((key) => (
                <li key={key}>{t(key)}</li>
              ))}
            </ul>
          </EmptyContent>
        )}
        <EmptyContent>
          {!definition.available ? (
            <p className="text-muted-foreground text-sm">
              {t("apps:gate.notAvailable")}
            </p>
          ) : missing.length > 0 ? (
            <p className="text-muted-foreground text-sm">
              {t("apps:gate.requiresFirst", {
                apps: missing.map((key) => t(APP_NAME_KEYS[key])).join(", "),
              })}
            </p>
          ) : canManage ? (
            <div className="flex flex-wrap justify-center gap-2">
              <Button
                loading={appSwitch.isPending(appKey)}
                onClick={() => appSwitch.request(appKey, true)}
              >
                {t("apps:gate.turnOn")}
              </Button>
              <Button variant="outline" onClick={() => openCustomize(true)}>
                {t("navigation:customize.open")}
              </Button>
            </div>
          ) : (
            <p className="text-muted-foreground text-sm">
              {t("apps:gate.askAdmin")}
            </p>
          )}
          <p className="text-muted-foreground text-xs">
            {t("apps:gate.dataKept")}
          </p>
        </EmptyContent>
      </Empty>
      {appSwitch.dialog}
    </WorkspaceLayout>
  );
}
