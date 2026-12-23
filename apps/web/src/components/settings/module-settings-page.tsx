import { isAppKey } from "@margaya/apps";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, Lock, PanelsLeftRight, SearchX } from "lucide-react";
import { type ReactNode, Suspense } from "react";
import { useTranslation } from "react-i18next";
import { useCustomizeSidebarDialog } from "@/components/common/customize-sidebar-dialog";
import { PageHeader } from "@/components/common/page-header";
import PageTitle from "@/components/page-title";
import { SettingsReadOnlyNotice } from "@/components/settings-layout";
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
import { getAppSettingsSection } from "@/lib/app-settings-registry";
import {
  APP_DESCRIPTION_KEYS,
  APP_ICONS,
  APP_NAME_KEYS,
} from "@/lib/workspace-apps";
import { hasModuleSettings, MODULE_TABS } from "./module-settings-registry";
import { moduleSettingsAccess } from "./use-settings-catalog";

// Settings → Manufacturing → <module>: the very component the module's own
// Settings tab shows, mounted a second time here. One component, two places;
// nothing is copied. People who may read the module but not change its
// settings see it read-only: a disabled <fieldset> turns off every control
// inside it (the API refuses the save anyway).

const NO_SEARCH = {};
const ignore = () => {};

function Loading() {
  return (
    <div
      className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-4 pt-4 md:px-6"
      role="status"
      aria-busy="true"
    >
      <Skeleton className="h-5 w-40" />
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}

function Message({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <Empty className="py-16">
      <EmptyHeader>
        <EmptyMedia variant="icon">{icon}</EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {action && (
        <EmptyContent className="flex-row justify-center">
          {action}
        </EmptyContent>
      )}
    </Empty>
  );
}

export function ModuleSettingsPage({ module }: { module: string }) {
  const { t } = useTranslation();
  const permissions = useWorkspacePermission();
  const { workspace, isCheckingPermissions, isGuest } = permissions;
  const workspaceId = workspace?.id;
  const apps = useWorkspaceApps(workspaceId);
  const openCustomize = useCustomizeSidebarDialog((state) => state.setOpen);
  const appKey = isAppKey(module) ? module : null;
  const access =
    appKey && !isCheckingPermissions
      ? moduleSettingsAccess(permissions)[appKey]
      : null;

  if (!appKey || !hasModuleSettings(appKey)) {
    return (
      <Message
        icon={<SearchX />}
        title={t("navigation:page.settingsNotFoundTitle")}
        description={t("settings:hub.module.unknown")}
        action={
          <Button
            size="sm"
            variant="outline"
            render={<Link to="/dashboard/settings" />}
          >
            {t("settings:hub.overview.open")}
          </Button>
        }
      />
    );
  }
  const name = t(APP_NAME_KEYS[appKey]);
  if (!workspaceId || isCheckingPermissions || apps.isPending) {
    return <Loading />;
  }
  // A failed refresh keeps the page and what is typed in it.
  if (apps.isError && !apps.data) {
    return (
      <Message
        icon={<SearchX />}
        title={t("apps:gate.errorTitle")}
        description={t("apps:gate.errorDescription")}
        action={
          <Button
            size="sm"
            variant="outline"
            onClick={() => void apps.refetch()}
          >
            {t("apps:gate.retry")}
          </Button>
        }
      />
    );
  }
  const Icon = APP_ICONS[appKey];
  if (!apps.isEnabled(appKey)) {
    const canSwitch = permissions.canManageWebhooks();
    return (
      <Message
        icon={<Icon />}
        title={t("settings:hub.module.offTitle", { app: name })}
        description={
          canSwitch
            ? t("settings:hub.module.offDescription")
            : t("apps:modules.askAdmin")
        }
        action={
          canSwitch ? (
            <Button size="sm" onClick={() => openCustomize(true)}>
              <PanelsLeftRight aria-hidden />
              {t("navigation:customize.open")}
            </Button>
          ) : undefined
        }
      />
    );
  }
  if (isGuest || !access?.read) {
    return (
      <Message
        icon={<Lock />}
        title={t("settings:hub.module.noAccessTitle")}
        description={t("settings:hub.module.noAccessDescription", {
          app: name,
        })}
      />
    );
  }

  const Tab = MODULE_TABS[appKey];
  const Section = getAppSettingsSection(appKey);
  const readOnly = !access.edit;
  const appPath = `/dashboard/workspace/${workspaceId}/${appKey}`;

  return (
    <>
      <PageTitle title={t("apps:modules.settingsTitle", { app: name })} />
      <div
        className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 pt-4 md:px-6 md:pt-6"
        data-slot="module-settings-header"
      >
        <PageHeader
          className="pb-0"
          title={t("apps:modules.settingsTitle", { app: name })}
          description={t(APP_DESCRIPTION_KEYS[appKey])}
          actions={
            <Button size="sm" variant="outline" render={<Link to={appPath} />}>
              {t("settings:hub.module.openApp", { app: name })}
              <ArrowUpRight aria-hidden />
            </Button>
          }
        />
        {readOnly && (
          <SettingsReadOnlyNotice>
            {t("settings:hub.readOnly")}
          </SettingsReadOnlyNotice>
        )}
      </div>
      <fieldset
        disabled={readOnly}
        aria-label={t("apps:modules.settingsTitle", { app: name })}
        className="m-0 min-w-0 border-0 p-0"
        data-read-only={readOnly || undefined}
      >
        <Suspense fallback={<Loading />}>
          {Tab ? (
            <Tab
              workspaceId={workspaceId}
              search={NO_SEARCH}
              onSearchChange={ignore}
            />
          ) : Section ? (
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 pt-4 pb-12 md:px-6 md:pt-6">
              <Section
                workspaceId={workspaceId}
                canManage={access.edit}
                showTitle={false}
              />
            </div>
          ) : null}
        </Suspense>
      </fieldset>
    </>
  );
}
