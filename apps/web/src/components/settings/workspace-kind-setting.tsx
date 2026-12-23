import type { AppKey, WorkspaceKind } from "@margaya/apps";
import { useQuery } from "@tanstack/react-query";
import { CircleAlert, EyeOff, Lock, Power } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  WORKSPACE_KIND_META,
  WorkspaceKindCards,
} from "@/components/create-workspace/workspace-kind-cards";
import { SettingsSection } from "@/components/settings-layout";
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
import { Skeleton } from "@/components/ui/skeleton";
import { previewWorkspaceKind } from "@/fetchers/workspace/workspace-kind";
import { useSwitchWorkspaceKind } from "@/hooks/mutations/workspace/use-switch-workspace-kind";
import { useWorkspaceKind } from "@/hooks/use-workspace-kind";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { APP_ICONS, APP_NAME_KEYS } from "@/lib/workspace-apps";

/**
 * Settings → General → Workspace type. Choosing another type opens a
 * preview of what turns on, what is hidden and what must stay on; nothing
 * changes until the person confirms, and nothing is ever deleted. Needs
 * workspace:update and workspace:manage_settings, like the API.
 */
export function WorkspaceKindSetting({
  workspaceId,
  canEdit,
}: {
  workspaceId: string;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const { kind, isLoading } = useWorkspaceKind();
  const { canManageWebhooks, isCheckingPermissions } = useWorkspacePermission();
  // workspace:manage_settings; canEdit already carries workspace:update.
  const allowed = canEdit && !isCheckingPermissions && canManageWebhooks();
  const [target, setTarget] = useState<WorkspaceKind | null>(null);

  return (
    <SettingsSection
      title={t("workspaceKind:setting.title")}
      description={t("workspaceKind:setting.description")}
    >
      <div
        className="rounded-xl border bg-card p-4"
        data-slot="workspace-kind-setting"
      >
        {isLoading ? (
          <Skeleton className="h-24 rounded-lg" />
        ) : (
          <WorkspaceKindCards
            value={kind}
            hideLegend
            disabled={!allowed}
            onChange={(next) => next !== kind && setTarget(next)}
          />
        )}
        {!isCheckingPermissions && !allowed && (
          <p className="mt-3 flex items-center gap-1.5 text-muted-foreground text-xs">
            <Lock aria-hidden className="size-3.5" />
            {t("workspaceKind:setting.onlyAdmins")}
          </p>
        )}
      </div>
      <KindSwitchDialog
        workspaceId={workspaceId}
        from={kind}
        to={target}
        onClose={() => setTarget(null)}
      />
    </SettingsSection>
  );
}

function AppList({
  icon,
  title,
  note,
  apps,
  reasons,
}: {
  icon: ReactNode;
  title: string;
  note?: string;
  apps: readonly AppKey[];
  reasons?: Partial<Record<AppKey, string>>;
}) {
  const { t } = useTranslation();
  if (apps.length === 0) return null;
  return (
    <section className="space-y-1.5">
      <h3 className="flex items-center gap-1.5 font-medium text-sm">
        {icon}
        {title}
      </h3>
      {note && <p className="text-muted-foreground text-xs">{note}</p>}
      <ul className="flex flex-wrap gap-1.5">
        {apps.map((key) => {
          const Icon = APP_ICONS[key];
          return (
            <li
              key={key}
              className="inline-flex max-w-full items-center gap-1.5 rounded-md border bg-muted/40 px-2 py-1 text-xs"
              title={reasons?.[key]}
            >
              <Icon aria-hidden className="size-3.5 shrink-0" />
              <span className="truncate">{t(APP_NAME_KEYS[key])}</span>
            </li>
          );
        })}
      </ul>
      {reasons && (
        <ul className="space-y-1 text-muted-foreground text-xs">
          {apps.map((key) =>
            reasons[key] ? (
              <li key={key}>
                <span className="font-medium text-foreground">
                  {t(APP_NAME_KEYS[key])}:
                </span>{" "}
                {reasons[key]}
              </li>
            ) : null,
          )}
        </ul>
      )}
    </section>
  );
}

function KindSwitchDialog({
  workspaceId,
  from,
  to,
  onClose,
}: {
  workspaceId: string;
  from: WorkspaceKind;
  to: WorkspaceKind | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const preview = useQuery({
    queryKey: ["workspace-kind-preview", workspaceId, to],
    queryFn: () => previewWorkspaceKind(workspaceId, to as WorkspaceKind),
    enabled: to !== null,
    staleTime: 0,
    gcTime: 0,
  });
  const switchKind = useSwitchWorkspaceKind(workspaceId);
  const toName = to ? t(WORKSPACE_KIND_META[to].titleKey) : "";

  const confirm = () => {
    if (!to) return;
    switchKind.mutate(to, {
      onSuccess: () => {
        toast.success(t("workspaceKind:switch.done", { kind: toName }));
        onClose();
      },
      onError: (error) =>
        toast.error(
          error instanceof Error && error.message
            ? error.message
            : t("workspaceKind:switch.error"),
        ),
    });
  };

  const data = preview.data;
  const noAppChange =
    data &&
    data.turnOn.length === 0 &&
    data.turnOff.length === 0 &&
    data.kept.length === 0;
  const homeKey =
    to === "manufacturing"
      ? "workspaceKind:switch.homePlant"
      : from === "manufacturing"
        ? "workspaceKind:switch.homeWork"
        : null;

  return (
    <Dialog open={to !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {t("workspaceKind:switch.title", { kind: toName })}
          </DialogTitle>
          <DialogDescription>
            {t("workspaceKind:switch.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-4" data-slot="kind-switch-preview">
          {preview.isPending ? (
            <div className="space-y-2" aria-busy="true">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : preview.isError ? (
            <p
              role="alert"
              className="flex flex-wrap items-center gap-2 text-sm"
            >
              <CircleAlert
                aria-hidden
                className="size-4 text-destructive-foreground"
              />
              {t("workspaceKind:switch.previewError")}
              <Button
                variant="outline"
                size="xs"
                onClick={() => void preview.refetch()}
              >
                {t("common:states.error.tryAgain")}
              </Button>
            </p>
          ) : data ? (
            <>
              <AppList
                icon={<Power aria-hidden className="size-4 text-success" />}
                title={t("workspaceKind:switch.turnOn")}
                apps={data.turnOn}
              />
              <AppList
                icon={
                  <EyeOff
                    aria-hidden
                    className="size-4 text-muted-foreground"
                  />
                }
                title={t("workspaceKind:switch.turnOff")}
                note={t("workspaceKind:switch.turnOffNote")}
                apps={data.turnOff}
              />
              <AppList
                icon={
                  <Lock
                    aria-hidden
                    className="size-4 text-warning-foreground"
                  />
                }
                title={t("workspaceKind:switch.kept")}
                apps={data.kept.map((entry) => entry.key)}
                reasons={Object.fromEntries(
                  data.kept.map((entry) => [
                    entry.key,
                    entry.reason ??
                      (entry.neededBy
                        ? t("workspaceKind:switch.neededBy", {
                            app: t(APP_NAME_KEYS[entry.neededBy]),
                          })
                        : undefined),
                  ]),
                )}
              />
              {noAppChange && (
                <p className="text-muted-foreground text-sm">
                  {t("workspaceKind:switch.noAppChange")}
                </p>
              )}
              {homeKey && <p className="text-sm">{t(homeKey)}</p>}
            </>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("common:actions.cancel")}
          </Button>
          <Button
            onClick={confirm}
            disabled={!data}
            loading={switchKind.isPending}
          >
            {t("workspaceKind:switch.confirm", { kind: toName })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default WorkspaceKindSetting;
