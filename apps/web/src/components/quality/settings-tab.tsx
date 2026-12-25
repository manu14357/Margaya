import { Archive, ArchiveRestore, Plus, Tags } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { NotifyGroupsSection } from "@/components/notify-group/notify-groups-section";
import {
  SettingsEmptyState,
  SettingsGroup,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import type { QualitySettings } from "@/fetchers/quality/quality";
import {
  useCreateIssueType,
  useUpdateIssueType,
  useUpdateQualitySettings,
} from "@/hooks/mutations/quality/use-quality-mutations";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import {
  useIssueTypes,
  useQualitySettings,
} from "@/hooks/queries/quality/use-quality";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { GaugeTypesSettings } from "./gauge-types-settings";
import { IssueTemplatesSettings } from "./issue-templates-settings";
import { type GaugeGate, useQualityLabels } from "./quality-labels";
import { errorText, QualityLoadError } from "./quality-states";

const NO_PROJECT = "none";
const MAX_DUE_SOON = 365;
const ROW_SELECT = "w-full sm:w-64";

function SettingsSkeleton() {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={t("quality:states.loading")}
      className="flex flex-col gap-3"
    >
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-56 w-full rounded-lg" />
    </div>
  );
}

/** The app's workspace settings and its NCR types (workspace admins). */
export function SettingsTab({ workspaceId }: { workspaceId: string }) {
  const settings = useQualitySettings(workspaceId);
  const { canReadGauges } = useWorkspacePermission();
  return (
    <div
      className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 pt-4 pb-12 md:px-6 md:pt-6"
      data-slot="settings-page"
      data-width="narrow"
    >
      {settings.isPending ? (
        <SettingsSkeleton />
      ) : settings.isError || !settings.data ? (
        <QualityLoadError onRetry={() => void settings.refetch()} />
      ) : (
        <SettingsForm workspaceId={workspaceId} settings={settings.data} />
      )}
      <IssueTypes workspaceId={workspaceId} />
      <IssueTemplatesSettings workspaceId={workspaceId} />
      {canReadGauges() && <GaugeTypesSettings workspaceId={workspaceId} />}
      <NotifyGroupsSection workspaceId={workspaceId} topic="calibration_due" />
    </div>
  );
}

function SettingsForm({
  workspaceId,
  settings,
}: {
  workspaceId: string;
  settings: QualitySettings;
}) {
  const { t } = useTranslation();
  const labels = useQualityLabels();
  const ids = {
    gate: useId(),
    dueSoon: useId(),
    project: useId(),
    verification: useId(),
    reduced: useId(),
  };
  const update = useUpdateQualitySettings(workspaceId);
  const { data: projects } = useGetProjects({ workspaceId });
  const projectList = (
    (projects ?? []) as { id: string; name: string; archivedAt?: unknown }[]
  ).filter(
    (project) =>
      !project.archivedAt || project.id === settings.calibrationProjectId,
  );
  const [dueSoon, setDueSoon] = useState(String(settings.dueSoonDays));

  const save = (body: Parameters<typeof update.mutate>[0]) =>
    update.mutate(body, {
      onSuccess: () => toast.success(t("quality:toast.settingsSaved")),
      onError: (caught) =>
        toast.error(errorText(caught, t("quality:toast.saveError"))),
    });

  const saveDueSoon = () => {
    const days = Number(dueSoon);
    if (!Number.isInteger(days) || days < 0 || days > MAX_DUE_SOON) {
      toast.error(t("quality:settings.dueSoonInvalid"));
      setDueSoon(String(settings.dueSoonDays));
      return;
    }
    if (days !== settings.dueSoonDays) save({ dueSoonDays: days });
  };

  return (
    <>
      <SettingsSection
        title={t("quality:settings.ncrSection")}
        description={t("quality:settings.ncrSectionDescription")}
      >
        <SettingsGroup>
          <SettingsRow
            label={t("quality:settings.requireVerification")}
            htmlFor={ids.verification}
            description={t("quality:settings.requireVerificationHint")}
          >
            <Switch
              id={ids.verification}
              checked={settings.closeRequiresVerification}
              disabled={update.isPending}
              onCheckedChange={(checked) =>
                save({ closeRequiresVerification: checked === true })
              }
            />
          </SettingsRow>
        </SettingsGroup>
      </SettingsSection>

      <SettingsSection
        title={t("quality:settings.inspectionSection")}
        description={t("quality:settings.inspectionSectionDescription")}
      >
        <SettingsGroup>
          <SettingsRow
            label={t("quality:settings.allowReducedInspection")}
            htmlFor={ids.reduced}
            description={t("quality:settings.allowReducedInspectionHint")}
          >
            <Switch
              id={ids.reduced}
              checked={settings.allowReducedInspection}
              disabled={update.isPending}
              onCheckedChange={(checked) =>
                save({ allowReducedInspection: checked === true })
              }
            />
          </SettingsRow>
        </SettingsGroup>
      </SettingsSection>

      <SettingsSection
        title={t("quality:settings.calibrationSection")}
        description={t("quality:settings.calibrationSectionDescription")}
      >
        <SettingsGroup>
          <SettingsRow
            label={t("quality:settings.gaugeGate")}
            htmlFor={ids.gate}
            description={t("quality:settings.gaugeGateHint")}
          >
            <Select
              value={settings.gaugeGate}
              onValueChange={(value) =>
                value && save({ gaugeGate: value as GaugeGate })
              }
            >
              <SelectTrigger id={ids.gate} className={ROW_SELECT}>
                <SelectValue>
                  {labels.gaugeGate[settings.gaugeGate]}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(["block", "warn"] as const).map((value) => (
                  <SelectItem key={value} value={value}>
                    {labels.gaugeGate[value]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingsRow>
          <SettingsRow
            label={t("quality:settings.dueSoonDays")}
            htmlFor={ids.dueSoon}
            description={t("quality:settings.dueSoonHint")}
          >
            <div className="flex items-center gap-2">
              <Input
                id={ids.dueSoon}
                className="w-24"
                inputMode="numeric"
                value={dueSoon}
                onChange={(event) => setDueSoon(event.target.value)}
                onBlur={saveDueSoon}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
              />
              <span className="text-muted-foreground text-sm">
                {t("quality:gauge.days")}
              </span>
            </div>
          </SettingsRow>
          <SettingsRow
            label={t("quality:settings.calibrationProject")}
            htmlFor={ids.project}
            description={t("quality:settings.calibrationProjectHint")}
          >
            <Select
              value={settings.calibrationProjectId ?? NO_PROJECT}
              onValueChange={(value) =>
                save({
                  calibrationProjectId:
                    !value || value === NO_PROJECT ? null : String(value),
                })
              }
            >
              <SelectTrigger id={ids.project} className={ROW_SELECT}>
                <SelectValue>
                  {projectList.find(
                    (project) => project.id === settings.calibrationProjectId,
                  )?.name ?? t("quality:settings.noCalibrationProject")}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_PROJECT}>
                  {t("quality:settings.noCalibrationProject")}
                </SelectItem>
                {projectList.map((project) => (
                  <SelectItem key={project.id} value={project.id}>
                    {project.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingsRow>
        </SettingsGroup>
      </SettingsSection>
    </>
  );
}

function IssueTypes({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const nameId = useId();
  const types = useIssueTypes(workspaceId, true);
  const create = useCreateIssueType(workspaceId);
  const update = useUpdateIssueType(workspaceId);
  const [name, setName] = useState("");
  const rows = types.data?.types ?? [];
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("quality:toast.saveError")));

  const addForm = (
    <form
      className="flex flex-col gap-2 min-[480px]:flex-row min-[480px]:items-center"
      onSubmit={(event) => {
        event.preventDefault();
        create.mutate(name.trim(), {
          onSuccess: () => setName(""),
          onError: failed,
        });
      }}
    >
      <label htmlFor={nameId} className="sr-only">
        {t("quality:types.name")}
      </label>
      <Input
        id={nameId}
        required
        maxLength={100}
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder={t("quality:types.namePlaceholder")}
        className="min-[480px]:max-w-80 min-[480px]:flex-1"
      />
      <Button
        type="submit"
        variant="outline"
        loading={create.isPending}
        disabled={!name.trim()}
      >
        <Plus aria-hidden />
        {t("quality:types.add")}
      </Button>
    </form>
  );

  return (
    <SettingsSection
      title={t("quality:types.title")}
      description={t("quality:types.description")}
    >
      {types.isPending ? (
        <Skeleton className="h-24 w-full rounded-lg" />
      ) : types.isError ? (
        <QualityLoadError onRetry={() => void types.refetch()} />
      ) : rows.length === 0 ? (
        <SettingsEmptyState icon={<Tags />} title={t("quality:types.empty")} />
      ) : (
        <SettingsGroup>
          {rows.map((type) => (
            <div
              key={type.id}
              className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2"
            >
              <span
                className={
                  type.archivedAt
                    ? "min-w-0 flex-1 break-words text-muted-foreground text-sm"
                    : "min-w-0 flex-1 break-words font-medium text-sm"
                }
              >
                {type.name}
              </span>
              {type.archivedAt && (
                <Badge variant="secondary">{t("quality:types.archived")}</Badge>
              )}
              <span className="text-muted-foreground text-xs tabular-nums">
                {t("quality:types.used", { count: type.issueCount })}
              </span>
              <Button
                variant="ghost"
                size="xs"
                className="gap-1"
                aria-label={
                  type.archivedAt
                    ? t("quality:types.restoreNamed", { name: type.name })
                    : t("quality:types.archiveNamed", { name: type.name })
                }
                onClick={() =>
                  update.mutate(
                    { typeId: type.id, archived: !type.archivedAt },
                    { onError: failed },
                  )
                }
              >
                {type.archivedAt ? (
                  <ArchiveRestore aria-hidden className="size-3" />
                ) : (
                  <Archive aria-hidden className="size-3" />
                )}
                {type.archivedAt
                  ? t("quality:types.restore")
                  : t("quality:types.archive")}
              </Button>
            </div>
          ))}
        </SettingsGroup>
      )}
      {addForm}
    </SettingsSection>
  );
}
