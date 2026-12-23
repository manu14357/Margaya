import { MonitorSmartphone, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FloorOperatorsSection } from "@/components/floor-operator/floor-operators-section";
import {
  SettingsEmptyState,
  SettingsGroup,
  SettingsGroupMessage,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  type SharedDevice,
  type SharedDeviceSettings,
  type SharedDeviceSetupLink,
  sharedDeviceErrorMessage,
} from "@/fetchers/shared-device/shared-devices";
import {
  useCreateSharedDeviceSetupLink,
  useRevokeSharedDevice,
  useUpdateSharedDeviceSettings,
} from "@/hooks/mutations/shared-device/use-shared-device-mutations";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useSharedDevices } from "@/hooks/queries/shared-device/use-shared-devices";
import { formatRelativeTime } from "@/lib/format";
import { toast } from "@/lib/toast";
import { SharedDeviceDialog } from "./shared-device-dialog";
import { SharedDeviceSetupLinkDialog } from "./shared-device-setup-link-dialog";

const IDLE_CHOICES = [1, 2, 5, 10, 15, 30, 60] as const;

function errorText(error: unknown, fallback: string) {
  return sharedDeviceErrorMessage(error) ?? fallback;
}

/**
 * Workspace settings → Shared devices: turning the feature on, the PIN and
 * idle-lock rules, and the enrolled devices with their setup links.
 */
export default function SharedDevicesSettings({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const { data, isLoading, isError } = useSharedDevices(workspaceId);
  const { data: projects } = useGetProjects({ workspaceId });
  const updateSettings = useUpdateSharedDeviceSettings();
  const [editing, setEditing] = useState<SharedDevice | "new" | null>(null);
  const [link, setLink] = useState<SharedDeviceSetupLink | null>(null);

  const save = async (changes: Partial<SharedDeviceSettings>) => {
    if (!data) return;
    try {
      await updateSettings.mutateAsync({
        workspaceId,
        settings: { ...data.settings, ...changes },
      });
      toast.success(t("settings:sharedDevices.toast.saved"));
    } catch (error) {
      toast.error(errorText(error, t("settings:sharedDevices.toast.error")));
    }
  };

  const projectNames = new Map(
    (projects ?? []).map((project) => [project.id, project.name]),
  );

  if (isLoading) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-16 w-full" />
      </div>
    );
  }
  if (isError || !data) {
    return (
      <SettingsGroup>
        <SettingsGroupMessage tone="error">
          {t("settings:sharedDevices.loadError")}
        </SettingsGroupMessage>
      </SettingsGroup>
    );
  }

  const { settings, devices } = data;

  return (
    <>
      <SettingsSection
        title={t("settings:sharedDevices.rules.title")}
        description={t("settings:sharedDevices.rules.description")}
      >
        <SettingsGroup>
          <SettingsRow
            label={t("settings:sharedDevices.rules.enabled")}
            description={t("settings:sharedDevices.rules.enabledDescription")}
            htmlFor="shared-devices-enabled"
          >
            <Switch
              id="shared-devices-enabled"
              checked={settings.enabled}
              disabled={updateSettings.isPending}
              onCheckedChange={(enabled) => void save({ enabled })}
            />
          </SettingsRow>
          <SettingsRow
            label={t("settings:sharedDevices.rules.pinRequired")}
            description={t(
              "settings:sharedDevices.rules.pinRequiredDescription",
            )}
            htmlFor="shared-devices-pin-required"
          >
            <Switch
              id="shared-devices-pin-required"
              checked={settings.pinRequired}
              disabled={updateSettings.isPending}
              onCheckedChange={(pinRequired) => void save({ pinRequired })}
            />
          </SettingsRow>
          <SettingsRow
            label={t("settings:sharedDevices.rules.idle")}
            description={t("settings:sharedDevices.rules.idleDescription")}
          >
            <Select
              value={String(settings.idleMinutes)}
              onValueChange={(value) => {
                const idleMinutes = Number(value);
                if (Number.isInteger(idleMinutes)) void save({ idleMinutes });
              }}
              disabled={updateSettings.isPending}
            >
              <SelectTrigger
                size="sm"
                className="w-full sm:w-40"
                aria-label={t("settings:sharedDevices.rules.idle")}
              >
                <SelectValue>
                  {t("settings:sharedDevices.rules.minutes", {
                    count: settings.idleMinutes,
                  })}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(IDLE_CHOICES.includes(
                  settings.idleMinutes as (typeof IDLE_CHOICES)[number],
                )
                  ? IDLE_CHOICES
                  : [...IDLE_CHOICES, settings.idleMinutes].sort(
                      (a, b) => a - b,
                    )
                ).map((minutes) => (
                  <SelectItem key={minutes} value={String(minutes)}>
                    {t("settings:sharedDevices.rules.minutes", {
                      count: minutes,
                    })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingsRow>
        </SettingsGroup>
      </SettingsSection>

      <SettingsSection
        title={t("settings:sharedDevices.devices.title")}
        description={t("settings:sharedDevices.devices.description")}
        actions={
          devices.length > 0 ? (
            <Button size="sm" onClick={() => setEditing("new")}>
              <Plus aria-hidden />
              {t("settings:sharedDevices.devices.add")}
            </Button>
          ) : null
        }
      >
        {devices.length === 0 ? (
          <SettingsEmptyState
            icon={<MonitorSmartphone />}
            title={t("settings:sharedDevices.devices.emptyTitle")}
            description={t("settings:sharedDevices.devices.emptyDescription")}
            action={
              <Button size="sm" onClick={() => setEditing("new")}>
                <Plus aria-hidden />
                {t("settings:sharedDevices.devices.add")}
              </Button>
            }
          />
        ) : (
          <SettingsGroup>
            {devices.map((device) => (
              <DeviceRow
                key={device.id}
                device={device}
                projectNames={projectNames}
                onEdit={() => setEditing(device)}
                onLink={setLink}
              />
            ))}
          </SettingsGroup>
        )}
        {!settings.enabled && devices.length > 0 ? (
          <p className="text-muted-foreground text-xs">
            {t("settings:sharedDevices.devices.offNote")}
          </p>
        ) : null}
      </SettingsSection>

      <FloorOperatorsSection
        workspaceId={workspaceId}
        devicesEnabled={settings.enabled}
      />

      <SharedDeviceDialog
        workspaceId={workspaceId}
        device={editing === "new" ? null : editing}
        open={editing !== null}
        projects={projects ?? []}
        onClose={() => setEditing(null)}
        onEnrolled={(created) => {
          setEditing(null);
          setLink(created);
        }}
      />
      <SharedDeviceSetupLinkDialog link={link} onClose={() => setLink(null)} />
    </>
  );
}

function DeviceRow({
  device,
  projectNames,
  onEdit,
  onLink,
}: {
  device: SharedDevice;
  projectNames: Map<string, string>;
  onEdit: () => void;
  onLink: (link: SharedDeviceSetupLink) => void;
}) {
  const { t } = useTranslation();
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const revoke = useRevokeSharedDevice();
  const setupLink = useCreateSharedDeviceSetupLink();

  const linkOpen =
    !device.enrolled &&
    device.setupExpiresAt !== null &&
    new Date(device.setupExpiresAt).getTime() > Date.now();

  const status = device.enrolled ? (
    <Badge variant="success" size="sm">
      {t("settings:sharedDevices.status.enrolled")}
    </Badge>
  ) : (
    <Badge variant="outline" size="sm">
      {linkOpen
        ? t("settings:sharedDevices.status.waiting")
        : t("settings:sharedDevices.status.notSetUp")}
    </Badge>
  );

  const scope = device.projectIds?.length
    ? t("settings:sharedDevices.devices.projects", {
        names: device.projectIds
          .map(
            (id) =>
              projectNames.get(id) ??
              t("settings:sharedDevices.devices.hiddenProject"),
          )
          .join(", "),
      })
    : t("settings:sharedDevices.devices.allProjects");

  const details = [
    device.location,
    scope,
    device.lastUsedAt
      ? t("settings:sharedDevices.devices.lastUsed", {
          when: formatRelativeTime(new Date(device.lastUsedAt)),
        })
      : t("settings:sharedDevices.devices.neverUsed"),
    device.activeSessions > 0
      ? t("settings:sharedDevices.devices.activeSessions", {
          count: device.activeSessions,
        })
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const newLink = async () => {
    try {
      onLink(await setupLink.mutateAsync(device.id));
    } catch (error) {
      toast.error(errorText(error, t("settings:sharedDevices.toast.error")));
    }
  };

  const runRevoke = async () => {
    try {
      await revoke.mutateAsync(device.id);
      toast.success(t("settings:sharedDevices.toast.revoked"));
    } catch (error) {
      toast.error(errorText(error, t("settings:sharedDevices.toast.error")));
    }
  };

  const busy = revoke.isPending || setupLink.isPending;

  return (
    <SettingsRow label={device.name} badge={status} description={details}>
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        aria-label={t("settings:sharedDevices.actions.linkFor", {
          name: device.name,
        })}
        onClick={() => void newLink()}
      >
        {t("settings:sharedDevices.actions.link")}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        aria-label={t("settings:sharedDevices.actions.editFor", {
          name: device.name,
        })}
        onClick={onEdit}
      >
        {t("settings:sharedDevices.actions.edit")}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        aria-label={t("settings:sharedDevices.actions.revokeFor", {
          name: device.name,
        })}
        onClick={() => setConfirmRevoke(true)}
      >
        {t("settings:sharedDevices.actions.revoke")}
      </Button>

      <AlertDialog open={confirmRevoke} onOpenChange={setConfirmRevoke}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("settings:sharedDevices.revokeConfirm.title", {
                name: device.name,
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("settings:sharedDevices.revokeConfirm.description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" size="sm" />}>
              {t("common:actions.cancel")}
            </AlertDialogClose>
            <AlertDialogClose
              render={
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => void runRevoke()}
                />
              }
            >
              {t("settings:sharedDevices.revokeConfirm.confirm")}
            </AlertDialogClose>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsRow>
  );
}
