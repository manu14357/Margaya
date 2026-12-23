import {
  APP_DEFINITIONS,
  APP_GROUP_OF,
  APP_GROUPS,
  type AppKey,
  enabledDependents,
  missingRequirements,
} from "@margaya/apps";
import { useNavigate } from "@tanstack/react-router";
import { Settings2 } from "lucide-react";
import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { useCustomizeSidebarDialog } from "@/components/common/customize-sidebar-dialog";
import {
  DESTINATION_META,
  isModuleDestination,
} from "@/components/common/shell-destinations";
import { hasModuleSettings } from "@/components/settings/module-settings-registry";
import { moduleSettingsPath } from "@/components/settings/settings-catalog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useWorkspaceAppList } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { APP_GROUP_LABEL_KEYS } from "@/lib/rail-groups";
import {
  APP_DESCRIPTION_KEYS,
  APP_ICONS,
  APP_NAME_KEYS,
} from "@/lib/workspace-apps";
import { appNameList, useAppSwitch } from "./use-app-switch";

type ModulesSectionProps = {
  workspaceId: string;
  /** Modules I may open (on, shipped, readable): these get a sidebar switch. */
  navigable: ReadonlySet<string>;
  isHidden: (key: AppKey) => boolean;
  onShowChange: (key: AppKey, shown: boolean) => void;
};

/**
 * Customize sidebar → Modules: every module this version offers. A module
 * that is on gets a switch for my own sidebar; people who manage workspace
 * settings (workspace:manage_settings, what the API asks for) also turn it
 * on or off for everyone, with the same confirm and dependency checks as
 * everywhere else. Everyone else is told to ask an admin.
 */
export function CustomizeModulesSection({
  workspaceId,
  navigable,
  isHidden,
  onShowChange,
}: ModulesSectionProps) {
  const { t } = useTranslation();
  const list = useWorkspaceAppList(workspaceId);
  const appSwitch = useAppSwitch(workspaceId);
  const { canManageWebhooks, isCheckingPermissions } = useWorkspacePermission();
  const canManage = !isCheckingPermissions && canManageWebhooks();
  const navigate = useNavigate();
  const closeCustomize = useCustomizeSidebarDialog((state) => state.setOpen);
  const enabled = list.data?.enabled ?? [];
  const apps = (list.data?.apps ?? []).filter(
    (app) => APP_DEFINITIONS[app.key]?.available,
  );

  return (
    <section
      className="flex flex-col gap-1.5"
      aria-labelledby="customize-modules"
    >
      <h3
        id="customize-modules"
        className="font-medium text-muted-foreground text-xs uppercase tracking-wide"
      >
        {t("apps:modules.title")}
      </h3>
      <p className="text-muted-foreground text-xs leading-relaxed">
        {t("apps:modules.description")}
      </p>
      {list.isPending ? (
        <div className="flex flex-col gap-2 py-1" aria-busy="true">
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex items-center gap-2.5 px-1.5">
              <Skeleton className="size-8 rounded-md" />
              <Skeleton className="h-4 flex-1" />
            </div>
          ))}
        </div>
      ) : list.isError ? (
        <p role="alert" className="text-destructive-foreground text-sm">
          {t("apps:settings.loadError")}{" "}
          <Button variant="link" size="xs" onClick={() => void list.refetch()}>
            {t("apps:gate.retry")}
          </Button>
        </p>
      ) : apps.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t("apps:settings.emptyDescription")}
        </p>
      ) : (
        // The same groups as the rail (lib/rail-groups.ts).
        APP_GROUPS.map((group) => {
          const inGroup = apps.filter((app) => APP_GROUP_OF[app.key] === group);
          if (inGroup.length === 0) return null;
          return (
            <div
              key={group}
              className="flex flex-col gap-1"
              data-app-group={group}
            >
              <p className="px-0.5 pt-1 font-medium text-[11px] text-muted-foreground">
                {t(APP_GROUP_LABEL_KEYS[group])}
              </p>
              <ul className="flex flex-col divide-y rounded-lg border">
                {inGroup.map((app) => (
                  <ModuleRow
                    key={app.key}
                    appKey={app.key}
                    on={app.enabled}
                    enabled={enabled}
                    canManage={canManage}
                    canOpen={navigable.has(app.key)}
                    hidden={isHidden(app.key)}
                    pending={appSwitch.isPending(app.key)}
                    onShowChange={(shown) => onShowChange(app.key, shown)}
                    onSwitch={(next) => appSwitch.request(app.key, next)}
                    onOpenSettings={() => {
                      // A module's settings live in Settings, like the rest.
                      closeCustomize(false);
                      void navigate({ to: moduleSettingsPath(app.key) });
                    }}
                  />
                ))}
              </ul>
            </div>
          );
        })
      )}
      {appSwitch.dialog}
    </section>
  );
}

function ModuleRow({
  appKey,
  on,
  enabled,
  canManage,
  canOpen,
  hidden,
  pending,
  onShowChange,
  onSwitch,
  onOpenSettings,
}: {
  appKey: AppKey;
  on: boolean;
  enabled: readonly AppKey[];
  canManage: boolean;
  canOpen: boolean;
  hidden: boolean;
  pending: boolean;
  onShowChange: (shown: boolean) => void;
  onSwitch: (next: boolean) => void;
  onOpenSettings: () => void;
}) {
  const { t, i18n } = useTranslation();
  const name = t(APP_NAME_KEYS[appKey]);
  const Icon = APP_ICONS[appKey];
  const color = isModuleDestination(appKey)
    ? DESTINATION_META[appKey].color
    : "var(--muted-foreground)";
  const names = (keys: readonly AppKey[]) =>
    appNameList(keys, t, i18n.language);
  const missing = missingRequirements(appKey, enabled);
  const dependents = enabledDependents(appKey, enabled);
  // The server refuses these too; the row says why up front.
  const blocked = on ? dependents.length > 0 : missing.length > 0;
  const hasSettings = hasModuleSettings(appKey);
  const showSwitch = on && canOpen && isModuleDestination(appKey);
  const switchId = `customize-module-${appKey}`;

  return (
    <li
      className="flex flex-col gap-2 px-3 py-2.5"
      data-module={appKey}
      style={{ "--module-area": color } as CSSProperties}
    >
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden
          className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border border-[color-mix(in_srgb,var(--module-area)_28%,transparent)] bg-[color-mix(in_srgb,var(--module-area)_14%,var(--card))] text-(--module-area)"
        >
          <Icon className="size-4" strokeWidth={2} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <label
              id={`${switchId}-name`}
              htmlFor={showSwitch ? switchId : undefined}
              className="font-medium text-sm"
            >
              {name}
            </label>
            <Badge variant={on ? "success" : "outline"} size="sm">
              {on ? t("apps:settings.on") : t("apps:settings.off")}
            </Badge>
          </div>
          <p className="mt-0.5 text-muted-foreground text-xs leading-4.5">
            {t(APP_DESCRIPTION_KEYS[appKey])}
          </p>
        </div>
        {showSwitch ? (
          <Switch
            id={switchId}
            className="mt-1.5"
            checked={!hidden}
            onCheckedChange={onShowChange}
            aria-label={t("navigation:customize.show", { name })}
          />
        ) : null}
      </div>

      {blocked ? (
        <p className="ps-10.5 text-warning-foreground text-xs">
          {on
            ? t("apps:settings.requiredBy", {
                apps: names(dependents),
                count: dependents.length,
              })
            : t("apps:settings.requiresFirst", { apps: names(missing) })}
        </p>
      ) : null}

      {canManage ? (
        <div className="flex flex-wrap items-center gap-2 ps-10.5">
          {on ? (
            <>
              {hasSettings ? (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={onOpenSettings}
                  aria-describedby={`${switchId}-name`}
                >
                  <Settings2 aria-hidden />
                  {t("apps:modules.settings")}
                </Button>
              ) : null}
              <Button
                variant="ghost"
                size="xs"
                className="text-muted-foreground hover:text-destructive-foreground"
                disabled={blocked || pending}
                loading={pending}
                onClick={() => onSwitch(false)}
                aria-describedby={`${switchId}-name`}
              >
                {t("apps:settings.turnOff")}
              </Button>
            </>
          ) : (
            <Button
              variant="outline"
              size="xs"
              disabled={blocked || pending}
              loading={pending}
              onClick={() => onSwitch(true)}
              aria-describedby={`${switchId}-name`}
            >
              {t("apps:modules.turnOn")}
            </Button>
          )}
        </div>
      ) : on ? null : (
        <p className="ps-10.5 text-muted-foreground text-xs">
          {t("apps:modules.askAdmin")}
        </p>
      )}
    </li>
  );
}
