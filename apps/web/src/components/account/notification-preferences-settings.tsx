import type { AppKey } from "@margaya/apps";
import { CheckCircle, Trash2, TriangleAlert } from "lucide-react";
import React from "react";
import { useTranslation } from "react-i18next";
import { EmailDigestSettings } from "@/components/account/email-digest-settings";
import { ModuleNoticeSwitches } from "@/components/account/module-notice-switches";
import { PushNotificationCard } from "@/components/account/push-notification-card";
import MyBriefEmailSetting from "@/components/insight/my-brief-email-setting";
import {
  SettingsSaveFooter,
  SettingsSection,
} from "@/components/settings-layout";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "@/components/ui/number-field";
import { Radio, RadioGroup } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import {
  useDeleteNotificationWorkspaceRule,
  useUpdateNotificationPreferences,
  useUpsertNotificationWorkspaceRule,
} from "@/hooks/mutations/notification-preferences/use-notification-preferences";
import useGetNotificationPreferences from "@/hooks/queries/notification-preferences/use-get-notification-preferences";
import useGetPushStatus from "@/hooks/queries/notification-preferences/use-get-push-status";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import useGetWorkspaces from "@/hooks/queries/workspace/use-get-workspaces";
import { useAppsOfWorkspaces } from "@/hooks/queries/workspace-app/use-workspace-apps";

type WorkspaceSummary = {
  id: string;
  name: string;
};

type WorkspaceRuleState = {
  isActive: boolean;
  emailEnabled: boolean;
  ntfyEnabled: boolean;
  gotifyEnabled: boolean;
  webhookEnabled: boolean;
  pushEnabled: boolean;
  projectMode: "all" | "selected";
  selectedProjectIds: string[];
};

type GlobalChannelPrefsState = {
  emailEnabled: boolean;
  ntfy: { enabled: boolean; serverUrl: string; topic: string; token: string };
  gotify: { enabled: boolean; serverUrl: string; token: string };
  webhook: { enabled: boolean; url: string; secret: string };
};

type NotificationEventPrefsState = {
  taskAssignmentEnabled: boolean;
  taskCommentEnabled: boolean;
  taskStatusChangeEnabled: boolean;
  taskUpdateEnabled: boolean;
  dueDateReminderEnabled: boolean;
  dueDateReminderLeadAmount: number;
  dueDateReminderLeadUnit: "hours" | "days";
  mutedModules: AppKey[];
};

function createWorkspaceRuleState(input: {
  hasEmailChannel: boolean;
  hasGotifyChannel: boolean;
  hasNtfyChannel: boolean;
  hasPushChannel: boolean;
  hasWebhookChannel: boolean;
  rule?: WorkspaceRuleState;
}): WorkspaceRuleState {
  if (input.rule) {
    return {
      isActive: input.rule.isActive,
      emailEnabled: input.rule.emailEnabled,
      ntfyEnabled: input.rule.ntfyEnabled,
      gotifyEnabled: input.rule.gotifyEnabled,
      webhookEnabled: input.rule.webhookEnabled,
      pushEnabled: input.rule.pushEnabled,
      projectMode: input.rule.projectMode,
      selectedProjectIds: input.rule.selectedProjectIds,
    };
  }

  return {
    isActive: false,
    emailEnabled: input.hasEmailChannel,
    ntfyEnabled: input.hasNtfyChannel,
    gotifyEnabled: input.hasGotifyChannel,
    webhookEnabled: input.hasWebhookChannel,
    pushEnabled: true,
    projectMode: "all",
    selectedProjectIds: [],
  };
}

function createDefaultGlobalChannelPrefs(): GlobalChannelPrefsState {
  return {
    emailEnabled: false,
    ntfy: { enabled: false, serverUrl: "", topic: "", token: "" },
    gotify: { enabled: false, serverUrl: "", token: "" },
    webhook: { enabled: false, url: "", secret: "" },
  };
}

function ChannelCard({
  actions,
  channel,
  children,
  description,
  expanded = true,
  headerRight,
  title,
}: {
  channel: "email" | "gotify" | "ntfy" | "webhook";
  title: React.ReactNode;
  description: React.ReactNode;
  /** Off and never set up: only the header, so the page stays short. */
  expanded?: boolean;
  headerRight: React.ReactNode;
  children?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div
      className="flex flex-col rounded-lg border bg-card"
      data-channel={channel}
    >
      <div className="flex items-start justify-between gap-4 px-4 py-3">
        <div className="min-w-0 space-y-0.5">
          <h3 className="font-medium text-sm">{title}</h3>
          <p className="text-muted-foreground text-xs">{description}</p>
        </div>
        {headerRight}
      </div>
      {expanded && children ? (
        <div className="space-y-4 border-t px-4 py-4">{children}</div>
      ) : null}
      {expanded && actions ? (
        <div className="flex justify-end border-t px-4 py-2.5">{actions}</div>
      ) : null}
    </div>
  );
}

function ChannelToggle({
  checked,
  disabled,
  hint,
  label,
  onCheckedChange,
}: {
  checked: boolean;
  disabled?: boolean;
  hint?: string;
  label: string;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = React.useId();

  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0 space-y-0.5">
        <Label className="text-sm font-medium" htmlFor={id}>
          {label}
        </Label>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      <Switch
        checked={checked}
        disabled={disabled}
        id={id}
        onCheckedChange={onCheckedChange}
      />
    </div>
  );
}

function WorkspaceRuleCard({
  hasEmailChannel,
  hasGotifyChannel,
  hasNtfyChannel,
  hasPushChannel,
  hasWebhookChannel,
  onDelete,
  onSave,
  rule,
  workspace,
}: {
  hasEmailChannel: boolean;
  hasGotifyChannel: boolean;
  hasNtfyChannel: boolean;
  hasPushChannel: boolean;
  hasWebhookChannel: boolean;
  onDelete: (workspaceId: string) => Promise<unknown>;
  onSave: (workspaceId: string, rule: WorkspaceRuleState) => Promise<void>;
  rule?: {
    isActive: boolean;
    emailEnabled: boolean;
    ntfyEnabled: boolean;
    gotifyEnabled: boolean;
    webhookEnabled: boolean;
    pushEnabled: boolean;
    projectMode: "all" | "selected";
    selectedProjectIds: string[];
  };
  workspace: WorkspaceSummary;
}) {
  const { t } = useTranslation();
  const [state, setState] = React.useState<WorkspaceRuleState>(() =>
    createWorkspaceRuleState({
      hasEmailChannel,
      hasGotifyChannel,
      hasNtfyChannel,
      hasPushChannel,
      hasWebhookChannel,
      rule,
    }),
  );
  const [isSaving, setIsSaving] = React.useState(false);
  const [isDeleting, setIsDeleting] = React.useState(false);
  const { data: projects } = useGetProjects({
    workspaceId:
      state.projectMode === "selected" ||
      (rule?.projectMode ?? "all") === "selected"
        ? workspace.id
        : "",
  });

  React.useEffect(() => {
    setState(
      createWorkspaceRuleState({
        hasEmailChannel,
        hasGotifyChannel,
        hasNtfyChannel,
        hasPushChannel,
        hasWebhookChannel,
        rule,
      }),
    );
  }, [
    hasEmailChannel,
    hasGotifyChannel,
    hasNtfyChannel,
    hasPushChannel,
    hasWebhookChannel,
    rule,
  ]);

  const isConnected = Boolean(rule);
  const isBusy = isSaving || isDeleting;

  const toggleProject = (projectId: string, checked: boolean) => {
    setState((current) => ({
      ...current,
      selectedProjectIds: checked
        ? [...current.selectedProjectIds, projectId]
        : current.selectedProjectIds.filter((id) => id !== projectId),
    }));
  };

  return (
    <div className="space-y-4 rounded-lg border bg-card p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-medium">{workspace.name}</p>
          <p className="text-xs text-muted-foreground">
            {t("settings:notificationsPage.workspaceCardHint")}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-3">
          {isConnected ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <CheckCircle className="size-4 text-success" />
              <span>
                {state.isActive
                  ? t("settings:notificationsPage.statusConnected")
                  : t("settings:notificationsPage.statusPaused")}
              </span>
            </div>
          ) : null}
          <Switch
            aria-label={t("settings:notificationsPage.workspaceEnabledLabel", {
              workspaceName: workspace.name,
            })}
            checked={state.isActive}
            disabled={isBusy}
            onCheckedChange={(checked) =>
              setState((current) => ({ ...current, isActive: checked }))
            }
          />
        </div>
      </div>

      {isConnected || state.isActive ? (
        <>
          <Separator />

          {/* A channel that can't deliver reads as off; the saved choice is kept
          and applies again once the channel is on. */}
          <div className="space-y-3">
            <ChannelToggle
              checked={hasEmailChannel && state.emailEnabled}
              disabled={!hasEmailChannel || isBusy}
              hint={
                hasEmailChannel
                  ? t("settings:notificationsPage.emailChannelHintEnabled")
                  : t("settings:notificationsPage.emailChannelHintDisabled")
              }
              label={t("settings:notificationsPage.workspaceCardLabelEmail")}
              onCheckedChange={(checked) =>
                setState((current) => ({ ...current, emailEnabled: checked }))
              }
            />
            <ChannelToggle
              checked={hasNtfyChannel && state.ntfyEnabled}
              disabled={!hasNtfyChannel || isBusy}
              hint={
                hasNtfyChannel
                  ? t("settings:notificationsPage.ntfyChannelHintEnabled")
                  : t("settings:notificationsPage.ntfyChannelHintDisabled")
              }
              label={t("settings:notificationsPage.workspaceCardLabelNtfy")}
              onCheckedChange={(checked) =>
                setState((current) => ({ ...current, ntfyEnabled: checked }))
              }
            />
            <ChannelToggle
              checked={hasGotifyChannel && state.gotifyEnabled}
              disabled={!hasGotifyChannel || isBusy}
              hint={
                hasGotifyChannel
                  ? t("settings:notificationsPage.gotifyChannelHintEnabled")
                  : t("settings:notificationsPage.gotifyChannelHintDisabled")
              }
              label={t("settings:notificationsPage.workspaceCardLabelGotify")}
              onCheckedChange={(checked) =>
                setState((current) => ({ ...current, gotifyEnabled: checked }))
              }
            />
            <ChannelToggle
              checked={hasWebhookChannel && state.webhookEnabled}
              disabled={!hasWebhookChannel || isBusy}
              hint={
                hasWebhookChannel
                  ? t("settings:notificationsPage.webhookChannelHintEnabled")
                  : t("settings:notificationsPage.webhookChannelHintDisabled")
              }
              label={t("settings:notificationsPage.workspaceCardLabelWebhook")}
              onCheckedChange={(checked) =>
                setState((current) => ({ ...current, webhookEnabled: checked }))
              }
            />
            <ChannelToggle
              checked={hasPushChannel && state.pushEnabled}
              disabled={!hasPushChannel || isBusy}
              hint={
                hasPushChannel
                  ? t("settings:notificationsPage.pushChannelHintEnabled")
                  : t("settings:notificationsPage.pushChannelHintDisabled")
              }
              label={t("settings:notificationsPage.workspaceCardLabelPush")}
              onCheckedChange={(checked) =>
                setState((current) => ({ ...current, pushEnabled: checked }))
              }
            />
          </div>

          <Separator />

          <div className="space-y-3">
            <div className="space-y-0.5">
              <Label className="text-sm font-medium">
                {t("settings:notificationsPage.projectScope")}
              </Label>
              <p className="text-xs text-muted-foreground">
                {t("settings:notificationsPage.projectScopeDescription")}
              </p>
            </div>

            <RadioGroup
              className="gap-2"
              value={state.projectMode}
              onValueChange={(value) =>
                setState((current) => ({
                  ...current,
                  projectMode: value === "selected" ? "selected" : "all",
                }))
              }
            >
              <label
                className="flex items-start gap-3"
                htmlFor={`${workspace.id}-project-scope-all`}
              >
                <Radio
                  className="mt-0.5"
                  id={`${workspace.id}-project-scope-all`}
                  value="all"
                />
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium">
                    {t("settings:notificationsPage.allProjects")}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t("settings:notificationsPage.allProjectsDescription")}
                  </p>
                </div>
              </label>

              <label
                className="flex items-start gap-3"
                htmlFor={`${workspace.id}-project-scope-selected`}
              >
                <Radio
                  className="mt-0.5"
                  id={`${workspace.id}-project-scope-selected`}
                  value="selected"
                />
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium">
                    {t("settings:notificationsPage.selectedProjects")}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t(
                      "settings:notificationsPage.selectedProjectsDescription",
                    )}
                  </p>
                </div>
              </label>
            </RadioGroup>

            {state.projectMode === "selected" ? (
              <div className="space-y-2 border border-dashed border-border/80 rounded-md px-3 py-3">
                {!projects?.length ? (
                  <p className="text-sm text-muted-foreground">
                    {t("settings:notificationsPage.noProjectsInWorkspace")}
                  </p>
                ) : (
                  projects.map((project) => {
                    const checked = state.selectedProjectIds.includes(
                      project.id,
                    );

                    return (
                      <label
                        key={project.id}
                        className="flex items-center gap-3"
                        htmlFor={`${workspace.id}-project-${project.id}`}
                      >
                        <Checkbox
                          checked={checked}
                          id={`${workspace.id}-project-${project.id}`}
                          onCheckedChange={(value) =>
                            toggleProject(project.id, Boolean(value))
                          }
                        />
                        <span className="text-sm font-medium">
                          {project.name}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
            ) : null}
          </div>

          <Separator />

          <div className="flex flex-wrap gap-2">
            <Button
              disabled={isBusy}
              onClick={async () => {
                setIsSaving(true);
                try {
                  await onSave(workspace.id, state);
                } finally {
                  setIsSaving(false);
                }
              }}
              type="button"
            >
              {isConnected
                ? t("settings:notificationsPage.saveChanges")
                : t("settings:notificationsPage.createRule")}
            </Button>
            {isConnected ? (
              <Button
                disabled={isBusy}
                onClick={async () => {
                  setIsDeleting(true);
                  try {
                    await onDelete(workspace.id);
                  } finally {
                    setIsDeleting(false);
                  }
                }}
                type="button"
                variant="outline"
              >
                <Trash2 className="size-4" />
                {t("settings:notificationsPage.removeRule")}
              </Button>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}

/**
 * A channel that is on sends nothing until a workspace may use it. Says so
 * where the channel was just turned on, instead of leaving it to the rules at
 * the end of the page.
 */
function NoWorkspaceNotice({ onAllow }: { onAllow: () => Promise<unknown> }) {
  const { t } = useTranslation();
  const [pending, setPending] = React.useState(false);
  return (
    <Alert variant="warning">
      <TriangleAlert />
      <AlertDescription>
        {t("settings:notificationsPage.noWorkspaceSends")}
      </AlertDescription>
      <AlertAction>
        <Button
          size="sm"
          variant="outline"
          loading={pending}
          onClick={async () => {
            setPending(true);
            try {
              await onAllow();
            } catch {
              // The mutation already said so in a toast.
            } finally {
              setPending(false);
            }
          }}
        >
          {t("settings:notificationsPage.allowWorkspaces")}
        </Button>
      </AlertAction>
    </Alert>
  );
}

export function NotificationPreferencesSettings({
  sounds,
}: {
  /** The sound settings, placed after the delivery channels. */
  sounds?: React.ReactNode;
} = {}) {
  const { t } = useTranslation();
  const { data: preferences, isLoading } = useGetNotificationPreferences();
  const { data: workspacesData } = useGetWorkspaces();
  const { data: pushStatus } = useGetPushStatus();
  const { mutateAsync: updatePreferences, isPending: isSavingPreferences } =
    useUpdateNotificationPreferences();
  const { mutateAsync: upsertWorkspaceRule } =
    useUpsertNotificationWorkspaceRule();
  const { mutateAsync: deleteWorkspaceRule } =
    useDeleteNotificationWorkspaceRule();

  const workspaces = React.useMemo(
    () =>
      ((workspacesData ?? []) as WorkspaceSummary[]).map((workspace) => ({
        id: workspace.id,
        name: workspace.name,
      })),
    [workspacesData],
  );
  const enabledApps = useAppsOfWorkspaces(workspaces.map(({ id }) => id));

  const [globalPrefs, setGlobalPrefs] = React.useState<GlobalChannelPrefsState>(
    createDefaultGlobalChannelPrefs,
  );
  const [eventPrefs, setEventPrefs] =
    React.useState<NotificationEventPrefsState>({
      taskAssignmentEnabled: true,
      taskCommentEnabled: true,
      taskStatusChangeEnabled: true,
      taskUpdateEnabled: true,
      dueDateReminderEnabled: true,
      dueDateReminderLeadAmount: 1,
      dueDateReminderLeadUnit: "days",
      mutedModules: [],
    });

  React.useEffect(() => {
    if (!preferences) return;
    setGlobalPrefs({
      emailEnabled: preferences.emailEnabled,
      ntfy: {
        enabled: preferences.ntfyEnabled,
        serverUrl: preferences.ntfyServerUrl ?? "",
        topic: preferences.ntfyTopic ?? "",
        token: "",
      },
      gotify: {
        enabled: preferences.gotifyEnabled,
        serverUrl: preferences.gotifyServerUrl ?? "",
        token: "",
      },
      webhook: {
        enabled: preferences.webhookEnabled,
        url: preferences.webhookUrl ?? "",
        secret: "",
      },
    });
    const leadMinutes = preferences.dueDateReminderLeadTimeMinutes;
    setEventPrefs({
      taskAssignmentEnabled: preferences.taskAssignmentEnabled,
      taskCommentEnabled: preferences.taskCommentEnabled,
      taskStatusChangeEnabled: preferences.taskStatusChangeEnabled,
      taskUpdateEnabled: preferences.taskUpdateEnabled ?? true,
      dueDateReminderEnabled: preferences.dueDateReminderEnabled,
      mutedModules: preferences.mutedModules ?? [],
      ...(leadMinutes > 0 && leadMinutes % 1440 === 0
        ? {
            dueDateReminderLeadAmount: leadMinutes / 1440,
            dueDateReminderLeadUnit: "days" as const,
          }
        : {
            dueDateReminderLeadAmount: Math.max(
              1,
              Math.round(leadMinutes / 60),
            ),
            dueDateReminderLeadUnit: "hours" as const,
          }),
    });
  }, [preferences]);

  const savedLeadMinutes = preferences?.dueDateReminderLeadTimeMinutes;
  const modulesDirty =
    [...eventPrefs.mutedModules].sort().join() !==
    [...(preferences?.mutedModules ?? [])].sort().join();
  const eventPrefsDirty = Boolean(
    preferences &&
      (eventPrefs.taskAssignmentEnabled !== preferences.taskAssignmentEnabled ||
        eventPrefs.taskCommentEnabled !== preferences.taskCommentEnabled ||
        eventPrefs.taskStatusChangeEnabled !==
          preferences.taskStatusChangeEnabled ||
        eventPrefs.taskUpdateEnabled !==
          (preferences.taskUpdateEnabled ?? true) ||
        eventPrefs.dueDateReminderEnabled !==
          preferences.dueDateReminderEnabled ||
        modulesDirty ||
        (eventPrefs.dueDateReminderEnabled &&
          eventPrefs.dueDateReminderLeadAmount *
            (eventPrefs.dueDateReminderLeadUnit === "days" ? 1440 : 60) !==
            savedLeadMinutes)),
  );
  const leadTimeMax = eventPrefs.dueDateReminderLeadUnit === "days" ? 30 : 720;
  const leadTimeValid =
    Number.isInteger(eventPrefs.dueDateReminderLeadAmount) &&
    eventPrefs.dueDateReminderLeadAmount >= 1 &&
    eventPrefs.dueDateReminderLeadAmount <= leadTimeMax;

  const workspaceRuleMap = React.useMemo(
    () =>
      new Map(
        (preferences?.workspaces ?? []).map((workspaceRule) => [
          workspaceRule.workspaceId,
          workspaceRule,
        ]),
      ),
    [preferences?.workspaces],
  );

  const channels = {
    emailEnabled: Boolean(preferences?.emailEnabled),
    ntfyEnabled: Boolean(
      preferences?.ntfyEnabled && preferences.ntfyConfigured,
    ),
    gotifyEnabled: Boolean(
      preferences?.gotifyEnabled && preferences.gotifyConfigured,
    ),
    webhookEnabled: Boolean(
      preferences?.webhookEnabled && preferences.webhookConfigured,
    ),
  };
  const anyChannel = Object.values(channels).some(Boolean);
  const anyWorkspaceSends = (preferences?.workspaces ?? []).some(
    (rule) =>
      rule.isActive &&
      ((channels.emailEnabled && rule.emailEnabled) ||
        (channels.ntfyEnabled && rule.ntfyEnabled) ||
        (channels.gotifyEnabled && rule.gotifyEnabled) ||
        (channels.webhookEnabled && rule.webhookEnabled)),
  );
  const allowWorkspaces = async () => {
    for (const { id } of workspaces) {
      const rule = workspaceRuleMap.get(id);
      await upsertWorkspaceRule({
        workspaceId: id,
        json: {
          pushEnabled: rule?.pushEnabled ?? true,
          projectMode: rule?.projectMode ?? "all",
          selectedProjectIds: rule?.selectedProjectIds ?? [],
          ...channels,
          isActive: true,
        },
      });
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="h-24 animate-pulse rounded-md bg-muted" />
        <div className="h-24 animate-pulse rounded-md bg-muted" />
        <div className="h-48 animate-pulse rounded-md bg-muted" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <SettingsSection
        title={t("settings:notificationsPage.eventPreferencesTitle")}
        description={t(
          "settings:notificationsPage.eventPreferencesDescription",
        )}
      >
        <div className="flex flex-col gap-5 rounded-lg border bg-card p-4">
          <div className="flex flex-col gap-4">
            <ChannelToggle
              checked={eventPrefs.taskAssignmentEnabled}
              label={t("settings:notificationsPage.eventTaskAssignments")}
              onCheckedChange={(checked) =>
                setEventPrefs((current) => ({
                  ...current,
                  taskAssignmentEnabled: checked,
                }))
              }
            />
            <ChannelToggle
              checked={eventPrefs.taskCommentEnabled}
              hint={t("settings:notificationsPage.eventCommentsHint")}
              label={t("settings:notificationsPage.eventComments")}
              onCheckedChange={(checked) =>
                setEventPrefs((current) => ({
                  ...current,
                  taskCommentEnabled: checked,
                }))
              }
            />
            <ChannelToggle
              checked={eventPrefs.taskStatusChangeEnabled}
              hint={t("settings:notificationsPage.eventStatusChangesHint")}
              label={t("settings:notificationsPage.eventStatusChanges")}
              onCheckedChange={(checked) =>
                setEventPrefs((current) => ({
                  ...current,
                  taskStatusChangeEnabled: checked,
                }))
              }
            />
            <ChannelToggle
              checked={eventPrefs.taskUpdateEnabled}
              hint={t("settings:notificationsPage.eventTaskUpdatesHint")}
              label={t("settings:notificationsPage.eventTaskUpdates")}
              onCheckedChange={(checked) =>
                setEventPrefs((current) => ({
                  ...current,
                  taskUpdateEnabled: checked,
                }))
              }
            />
            <ChannelToggle
              checked={eventPrefs.dueDateReminderEnabled}
              label={t("settings:notificationsPage.eventDueDateReminders")}
              onCheckedChange={(checked) =>
                setEventPrefs((current) => ({
                  ...current,
                  dueDateReminderEnabled: checked,
                }))
              }
            />
          </div>

          <div className="flex max-w-sm flex-col gap-1">
            <Label htmlFor="due-date-reminder-lead-time">
              {t("settings:notificationsPage.reminderLeadTimeLabel")}
            </Label>
            <div className="flex gap-2">
              <NumberField
                className="w-36"
                disabled={!eventPrefs.dueDateReminderEnabled}
                id="due-date-reminder-lead-time"
                max={leadTimeMax}
                min={1}
                onValueChange={(value) =>
                  setEventPrefs((current) => ({
                    ...current,
                    dueDateReminderLeadAmount: value ?? 0,
                  }))
                }
                step={1}
                value={eventPrefs.dueDateReminderLeadAmount}
              >
                <NumberFieldGroup>
                  <NumberFieldDecrement />
                  <NumberFieldInput />
                  <NumberFieldIncrement />
                </NumberFieldGroup>
              </NumberField>
              <Select
                disabled={!eventPrefs.dueDateReminderEnabled}
                onValueChange={(unit) =>
                  setEventPrefs((current) => ({
                    ...current,
                    dueDateReminderLeadUnit: unit as "hours" | "days",
                  }))
                }
                value={eventPrefs.dueDateReminderLeadUnit}
              >
                <SelectTrigger className="w-32">
                  <SelectValue>
                    {eventPrefs.dueDateReminderLeadUnit === "days"
                      ? t("settings:notificationsPage.reminderLeadTimeUnitDays")
                      : t(
                          "settings:notificationsPage.reminderLeadTimeUnitHours",
                        )}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="hours">
                    {t("settings:notificationsPage.reminderLeadTimeUnitHours")}
                  </SelectItem>
                  <SelectItem value="days">
                    {t("settings:notificationsPage.reminderLeadTimeUnitDays")}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            {eventPrefs.dueDateReminderEnabled && !leadTimeValid ? (
              <p className="text-xs text-destructive">
                {t("settings:notificationsPage.reminderLeadTimeInvalid", {
                  max: leadTimeMax,
                })}
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                {t("settings:notificationsPage.reminderLeadTimeHint")}
              </p>
            )}
          </div>

          <ModuleNoticeSwitches
            enabled={enabledApps}
            muted={eventPrefs.mutedModules}
            onChange={(mutedModules) =>
              setEventPrefs((current) => ({ ...current, mutedModules }))
            }
          />

          <SettingsSaveFooter
            className="-mx-4 -mb-4"
            dirty={eventPrefsDirty}
            saving={isSavingPreferences}
            disabled={eventPrefs.dueDateReminderEnabled && !leadTimeValid}
            saveLabel={t("settings:notificationsPage.saveEventPreferences")}
            onSave={async () => {
              await updatePreferences({
                taskAssignmentEnabled: eventPrefs.taskAssignmentEnabled,
                taskCommentEnabled: eventPrefs.taskCommentEnabled,
                taskStatusChangeEnabled: eventPrefs.taskStatusChangeEnabled,
                taskUpdateEnabled: eventPrefs.taskUpdateEnabled,
                dueDateReminderEnabled: eventPrefs.dueDateReminderEnabled,
                ...(modulesDirty
                  ? { mutedModules: eventPrefs.mutedModules }
                  : {}),
                ...(eventPrefs.dueDateReminderEnabled
                  ? {
                      dueDateReminderLeadTimeMinutes:
                        eventPrefs.dueDateReminderLeadAmount *
                        (eventPrefs.dueDateReminderLeadUnit === "days"
                          ? 1440
                          : 60),
                    }
                  : {}),
              });
            }}
          />
        </div>
      </SettingsSection>

      <SettingsSection
        title={t("settings:notificationsPage.channelsTitle")}
        description={t("settings:notificationsPage.channelsDescription")}
      >
        {anyChannel && !anyWorkspaceSends && workspaces.length > 0 && (
          <NoWorkspaceNotice onAllow={allowWorkspaces} />
        )}
        <PushNotificationCard />

        <ChannelCard
          channel="email"
          description={
            <>
              {t("settings:notificationsPage.emailDescription")}{" "}
              {preferences?.emailAddress
                ? t("settings:notificationsPage.emailSendsTo", {
                    email: preferences.emailAddress,
                  })
                : t("settings:notificationsPage.accountEmailNoAddress")}
            </>
          }
          headerRight={
            <div className="flex items-center gap-3">
              {preferences?.emailEnabled ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <CheckCircle className="size-4 text-success" />
                  <span>{t("settings:notificationsPage.statusConnected")}</span>
                </div>
              ) : null}
              <Switch
                aria-label={t("settings:notificationsPage.emailTitle")}
                checked={globalPrefs.emailEnabled}
                disabled={isSavingPreferences || !preferences?.emailAddress}
                onCheckedChange={(checked) => {
                  setGlobalPrefs((prev) => ({
                    ...prev,
                    emailEnabled: checked,
                  }));
                  void updatePreferences({ emailEnabled: checked }).catch(() =>
                    setGlobalPrefs((prev) => ({
                      ...prev,
                      emailEnabled: !checked,
                    })),
                  );
                }}
              />
            </div>
          }
          title={t("settings:notificationsPage.emailTitle")}
        />

        <ChannelCard
          actions={
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={isSavingPreferences}
                onClick={async () => {
                  await updatePreferences({
                    gotifyEnabled: globalPrefs.gotify.enabled,
                    gotifyServerUrl: globalPrefs.gotify.serverUrl,
                    gotifyToken: globalPrefs.gotify.token.trim()
                      ? globalPrefs.gotify.token
                      : undefined,
                  });
                  setGlobalPrefs((prev) => ({
                    ...prev,
                    gotify: { ...prev.gotify, token: "" },
                  }));
                }}
                type="button"
              >
                {preferences?.gotifyConfigured
                  ? t("settings:notificationsPage.saveChanges")
                  : t("settings:notificationsPage.connectGotify")}
              </Button>
              {preferences?.gotifyConfigured ? (
                <Button
                  disabled={isSavingPreferences}
                  onClick={async () => {
                    await updatePreferences({
                      gotifyEnabled: false,
                      gotifyServerUrl: null,
                      gotifyToken: null,
                    });
                    setGlobalPrefs((prev) => ({
                      ...prev,
                      gotify: {
                        enabled: false,
                        serverUrl: "",
                        token: "",
                      },
                    }));
                  }}
                  type="button"
                  variant="outline"
                >
                  <Trash2 className="size-4" />
                  {t("settings:notificationsPage.disconnect")}
                </Button>
              ) : null}
            </div>
          }
          channel="gotify"
          expanded={
            globalPrefs.gotify.enabled || Boolean(preferences?.gotifyConfigured)
          }
          description={t("settings:notificationsPage.gotifyDescription")}
          headerRight={
            <div className="flex items-center gap-3">
              {preferences?.gotifyConfigured ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <CheckCircle className="size-4 text-success" />
                  <span>
                    {preferences.gotifyEnabled
                      ? t("settings:notificationsPage.statusConnected")
                      : t("settings:notificationsPage.statusPaused")}
                  </span>
                </div>
              ) : null}
              <Switch
                aria-label={t("settings:notificationsPage.gotifyTitle")}
                checked={globalPrefs.gotify.enabled}
                disabled={isSavingPreferences}
                onCheckedChange={(checked) =>
                  setGlobalPrefs((prev) => ({
                    ...prev,
                    gotify: { ...prev.gotify, enabled: checked },
                  }))
                }
              />
            </div>
          }
          title={t("settings:notificationsPage.gotifyTitle")}
        >
          <div className="space-y-4">
            <div className="space-y-1">
              <Label className="text-sm font-medium">
                {t("settings:notificationsPage.serverUrl")}
              </Label>
              <Input
                autoComplete="off"
                placeholder={t(
                  "settings:notificationsPage.gotifyServerPlaceholder",
                )}
                value={globalPrefs.gotify.serverUrl}
                onChange={(event) =>
                  setGlobalPrefs((prev) => ({
                    ...prev,
                    gotify: { ...prev.gotify, serverUrl: event.target.value },
                  }))
                }
              />
            </div>
            <div className="space-y-1">
              <Label className="text-sm font-medium">
                {t("settings:notificationsPage.gotifyTokenLabel")}
              </Label>
              <Input
                autoComplete="off"
                placeholder={t(
                  "settings:notificationsPage.gotifyTokenPlaceholder",
                )}
                type="password"
                value={globalPrefs.gotify.token}
                onChange={(event) =>
                  setGlobalPrefs((prev) => ({
                    ...prev,
                    gotify: { ...prev.gotify, token: event.target.value },
                  }))
                }
              />
              <p className="text-xs text-muted-foreground">
                {preferences?.gotifyTokenConfigured
                  ? t("settings:notificationsPage.gotifyTokenHintConfigured", {
                      masked: preferences.maskedGotifyToken ?? "••••",
                    })
                  : t("settings:notificationsPage.gotifyTokenHintRequired")}
              </p>
            </div>
          </div>
        </ChannelCard>

        <ChannelCard
          actions={
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={isSavingPreferences}
                onClick={async () => {
                  await updatePreferences({
                    ntfyEnabled: globalPrefs.ntfy.enabled,
                    ntfyServerUrl: globalPrefs.ntfy.serverUrl,
                    ntfyTopic: globalPrefs.ntfy.topic,
                    ntfyToken: globalPrefs.ntfy.token.trim()
                      ? globalPrefs.ntfy.token
                      : undefined,
                  });
                  setGlobalPrefs((prev) => ({
                    ...prev,
                    ntfy: { ...prev.ntfy, token: "" },
                  }));
                }}
                type="button"
              >
                {preferences?.ntfyConfigured
                  ? t("settings:notificationsPage.saveChanges")
                  : t("settings:notificationsPage.connectNtfy")}
              </Button>
              {preferences?.ntfyConfigured ? (
                <Button
                  disabled={isSavingPreferences}
                  onClick={async () => {
                    await updatePreferences({
                      ntfyEnabled: false,
                      ntfyServerUrl: null,
                      ntfyTopic: null,
                      ntfyToken: null,
                    });
                    setGlobalPrefs((prev) => ({
                      ...prev,
                      ntfy: {
                        enabled: false,
                        serverUrl: "",
                        topic: "",
                        token: "",
                      },
                    }));
                  }}
                  type="button"
                  variant="outline"
                >
                  <Trash2 className="size-4" />
                  {t("settings:notificationsPage.disconnect")}
                </Button>
              ) : null}
            </div>
          }
          channel="ntfy"
          expanded={
            globalPrefs.ntfy.enabled || Boolean(preferences?.ntfyConfigured)
          }
          description={t("settings:notificationsPage.ntfyDescription")}
          headerRight={
            <div className="flex items-center gap-3">
              {preferences?.ntfyConfigured ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <CheckCircle className="size-4 text-success" />
                  <span>
                    {preferences.ntfyEnabled
                      ? t("settings:notificationsPage.statusConnected")
                      : t("settings:notificationsPage.statusPaused")}
                  </span>
                </div>
              ) : null}
              <Switch
                aria-label={t("settings:notificationsPage.ntfyTitle")}
                checked={globalPrefs.ntfy.enabled}
                disabled={isSavingPreferences}
                onCheckedChange={(checked) =>
                  setGlobalPrefs((prev) => ({
                    ...prev,
                    ntfy: { ...prev.ntfy, enabled: checked },
                  }))
                }
              />
            </div>
          }
          title={t("settings:notificationsPage.ntfyTitle")}
        >
          <div className="space-y-4">
            <div className="space-y-1">
              <Label className="text-sm font-medium">
                {t("settings:notificationsPage.serverUrl")}
              </Label>
              <Input
                autoComplete="off"
                placeholder={t(
                  "settings:notificationsPage.ntfyServerPlaceholder",
                )}
                value={globalPrefs.ntfy.serverUrl}
                onChange={(event) =>
                  setGlobalPrefs((prev) => ({
                    ...prev,
                    ntfy: { ...prev.ntfy, serverUrl: event.target.value },
                  }))
                }
              />
            </div>
            <div className="space-y-1">
              <Label className="text-sm font-medium">
                {t("settings:notificationsPage.topic")}
              </Label>
              <Input
                autoComplete="off"
                placeholder={t(
                  "settings:notificationsPage.ntfyTopicPlaceholder",
                )}
                value={globalPrefs.ntfy.topic}
                onChange={(event) =>
                  setGlobalPrefs((prev) => ({
                    ...prev,
                    ntfy: { ...prev.ntfy, topic: event.target.value },
                  }))
                }
              />
            </div>
            <div className="space-y-1">
              <Label className="text-sm font-medium">
                {t("settings:notificationsPage.token")}
              </Label>
              <Input
                autoComplete="off"
                placeholder={t(
                  "settings:notificationsPage.ntfyTokenPlaceholder",
                )}
                type="password"
                value={globalPrefs.ntfy.token}
                onChange={(event) =>
                  setGlobalPrefs((prev) => ({
                    ...prev,
                    ntfy: { ...prev.ntfy, token: event.target.value },
                  }))
                }
              />
              <p className="text-xs text-muted-foreground">
                {preferences?.ntfyTokenConfigured
                  ? t("settings:notificationsPage.ntfyTokenHintConfigured", {
                      masked: preferences.maskedNtfyToken ?? "••••",
                    })
                  : t("settings:notificationsPage.ntfyTokenHintOptional")}
              </p>
            </div>
          </div>
        </ChannelCard>

        <ChannelCard
          actions={
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={isSavingPreferences}
                onClick={async () => {
                  await updatePreferences({
                    webhookEnabled: globalPrefs.webhook.enabled,
                    webhookUrl: globalPrefs.webhook.url,
                    webhookSecret: globalPrefs.webhook.secret.trim()
                      ? globalPrefs.webhook.secret
                      : undefined,
                  });
                  setGlobalPrefs((prev) => ({
                    ...prev,
                    webhook: { ...prev.webhook, secret: "" },
                  }));
                }}
                type="button"
              >
                {preferences?.webhookConfigured
                  ? t("settings:notificationsPage.saveChanges")
                  : t("settings:notificationsPage.connectWebhook")}
              </Button>
              {preferences?.webhookConfigured ? (
                <Button
                  disabled={isSavingPreferences}
                  onClick={async () => {
                    await updatePreferences({
                      webhookEnabled: false,
                      webhookUrl: null,
                      webhookSecret: null,
                    });
                    setGlobalPrefs((prev) => ({
                      ...prev,
                      webhook: {
                        enabled: false,
                        url: "",
                        secret: "",
                      },
                    }));
                  }}
                  type="button"
                  variant="outline"
                >
                  <Trash2 className="size-4" />
                  {t("settings:notificationsPage.disconnect")}
                </Button>
              ) : null}
            </div>
          }
          channel="webhook"
          expanded={
            globalPrefs.webhook.enabled ||
            Boolean(preferences?.webhookConfigured)
          }
          description={t("settings:notificationsPage.webhookDescription")}
          headerRight={
            <div className="flex items-center gap-3">
              {preferences?.webhookConfigured ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <CheckCircle className="size-4 text-success" />
                  <span>
                    {preferences.webhookEnabled
                      ? t("settings:notificationsPage.statusConnected")
                      : t("settings:notificationsPage.statusPaused")}
                  </span>
                </div>
              ) : null}
              <Switch
                aria-label={t("settings:notificationsPage.webhookTitle")}
                checked={globalPrefs.webhook.enabled}
                disabled={isSavingPreferences}
                onCheckedChange={(checked) =>
                  setGlobalPrefs((prev) => ({
                    ...prev,
                    webhook: { ...prev.webhook, enabled: checked },
                  }))
                }
              />
            </div>
          }
          title={t("settings:notificationsPage.webhookTitle")}
        >
          <div className="space-y-4">
            <div className="space-y-1">
              <Label className="text-sm font-medium">
                {t("settings:notificationsPage.endpointUrl")}
              </Label>
              <Input
                autoComplete="off"
                placeholder={t(
                  "settings:notificationsPage.webhookUrlPlaceholder",
                )}
                type="url"
                value={globalPrefs.webhook.url}
                onChange={(event) =>
                  setGlobalPrefs((prev) => ({
                    ...prev,
                    webhook: { ...prev.webhook, url: event.target.value },
                  }))
                }
              />
            </div>
            <div className="space-y-1">
              <Label className="text-sm font-medium">
                {t("settings:notificationsPage.signingSecret")}
              </Label>
              <Input
                autoComplete="off"
                placeholder={t(
                  "settings:notificationsPage.webhookSecretPlaceholder",
                )}
                type="password"
                value={globalPrefs.webhook.secret}
                onChange={(event) =>
                  setGlobalPrefs((prev) => ({
                    ...prev,
                    webhook: { ...prev.webhook, secret: event.target.value },
                  }))
                }
              />
              <p className="text-xs text-muted-foreground">
                {preferences?.webhookSecretConfigured
                  ? t(
                      "settings:notificationsPage.webhookSecretHintConfigured",
                      {
                        masked: preferences.maskedWebhookSecret ?? "••••",
                      },
                    )
                  : t("settings:notificationsPage.webhookSecretHintOptional")}
              </p>
            </div>
          </div>
        </ChannelCard>
      </SettingsSection>

      <EmailDigestSettings
        isSaving={isSavingPreferences}
        onSave={updatePreferences}
        preferences={preferences}
      />
      <MyBriefEmailSetting />

      {sounds}

      <SettingsSection
        title={t("settings:notificationsPage.workspaceRulesTitle")}
        description={t("settings:notificationsPage.workspaceRulesDescription")}
      >
        <div className="space-y-3">
          {workspaces.map((workspace) => {
            const rule = workspaceRuleMap.get(workspace.id);

            return (
              <WorkspaceRuleCard
                key={workspace.id}
                hasEmailChannel={Boolean(preferences?.emailEnabled)}
                hasGotifyChannel={Boolean(
                  preferences?.gotifyEnabled && preferences?.gotifyConfigured,
                )}
                hasNtfyChannel={Boolean(
                  preferences?.ntfyEnabled && preferences?.ntfyConfigured,
                )}
                hasPushChannel={Boolean(pushStatus?.subscriptions.length)}
                hasWebhookChannel={Boolean(
                  preferences?.webhookEnabled && preferences?.webhookConfigured,
                )}
                onDelete={deleteWorkspaceRule}
                onSave={async (workspaceId, nextRule) => {
                  await upsertWorkspaceRule({
                    workspaceId,
                    json: nextRule,
                  });
                }}
                rule={rule}
                workspace={workspace}
              />
            );
          })}
        </div>
      </SettingsSection>
    </div>
  );
}
