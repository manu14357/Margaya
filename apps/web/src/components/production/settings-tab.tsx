import { Plus, Tags, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { SitePicker } from "@/components/inventory/pickers";
import {
  LoadError,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import type {
  ProductionSettings,
  ReasonKind,
  UpdateSettingsInput,
} from "@/fetchers/production/work-orders";
import { useProductionSettingsMutations } from "@/hooks/mutations/production/use-work-order-mutations";
import {
  useProductionReasons,
  useProductionSettings,
  useStatusColumns,
} from "@/hooks/queries/production/use-work-orders";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { plain, useOrderError, WORK_ORDER_STATUSES } from "./order-ui";
import { WorkOrderStatusBadge } from "./status";

const ROW_SELECT = "w-full sm:w-64";

/** Says "Saved", or the server's reason why not. */
function useSaved() {
  const { t } = useTranslation();
  const explain = useOrderError();
  return {
    onSuccess: () => toast.success(t("production:settings.saved")),
    onError: (caught: unknown) => toast.error(explain(caught)),
  };
}

/** How this workspace runs its work orders (admins). */
export function SettingsTab({ workspaceId }: ModuleTabProps) {
  const { t } = useTranslation();
  const settings = useProductionSettings(workspaceId);
  // The column mapping is read through the settings right, so people who
  // only read the page would get a refusal for it.
  const { canManageWorkspace } = useWorkspacePermission();
  return (
    <div
      className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 pt-4 pb-12 md:px-6 md:pt-6"
      data-slot="settings-page"
      data-width="narrow"
    >
      {settings.isPending ? (
        <div
          role="status"
          aria-busy="true"
          aria-label={t("production:settings.loading")}
          className="flex flex-col gap-3"
        >
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-56 w-full rounded-lg" />
        </div>
      ) : !settings.data ? (
        <LoadError onRetry={() => void settings.refetch()} />
      ) : (
        <>
          <Rules workspaceId={workspaceId} settings={settings.data} />
          {canManageWorkspace() && (
            <TaskColumns
              workspaceId={workspaceId}
              usualProjectId={settings.data.defaultProject?.id ?? null}
            />
          )}
        </>
      )}
      <Reasons workspaceId={workspaceId} />
      <NotifyGroupsSection
        workspaceId={workspaceId}
        topic="work_order_completed"
      />
    </div>
  );
}

function useProjectOptions(workspaceId: string, keepId: string | null) {
  const projects = useGetProjects({ workspaceId });
  const all = (projects.data ?? []) as {
    id: string;
    name: string;
    archivedAt?: unknown;
  }[];
  return all
    .filter((project) => !project.archivedAt || project.id === keepId)
    .map((project) => ({ value: project.id, label: project.name }));
}

function Rules({
  workspaceId,
  settings,
}: {
  workspaceId: string;
  settings: ProductionSettings;
}) {
  const { t } = useTranslation();
  const base = useId();
  const { save: saving } = useProductionSettingsMutations(workspaceId);
  const saved = useSaved();
  const tracksLots = useWorkspaceApps(workspaceId).isEnabled("lots");
  const projects = useProjectOptions(
    workspaceId,
    settings.defaultProject?.id ?? null,
  );
  const save = (input: UpdateSettingsInput) => saving.mutate(input, saved);

  const gates = [
    { value: "block", label: t("production:settings.gate.block") },
    { value: "warn", label: t("production:settings.gate.warn") },
  ];
  const within = [
    { value: "warn", label: t("production:settings.within.warn") },
    { value: "silent", label: t("production:settings.within.silent") },
  ];
  const switches = [
    {
      key: "autoFinish",
      label: t("production:settings.autoFinish"),
      description: t("production:settings.autoFinishHint"),
    },
    // Only lots and serial numbers are tracked.
    ...(tracksLots
      ? [
          {
            key: "requireTrackedScan",
            label: t("production:settings.requireTrackedScan"),
            description: t("production:settings.requireTrackedScanHint"),
          } as const,
        ]
      : []),
    {
      key: "requireRecordReview",
      label: t("production:settings.requireRecordReview"),
      description: t("production:settings.requireRecordReviewHint"),
    },
    {
      key: "requireStopReason",
      label: t("production:settings.requireStopReason"),
      description: t("production:settings.requireStopReasonHint"),
    },
    {
      key: "backflushScrap",
      label: t("production:settings.backflushScrap"),
      description: t("production:settings.backflushScrapHint"),
    },
  ] as const;

  return (
    <>
      <SettingsSection
        title={t("production:settings.newOrdersTitle")}
        description={t("production:settings.newOrdersDescription")}
      >
        <SettingsGroup>
          <SettingsRow
            label={t("production:settings.defaultProject")}
            htmlFor={`${base}-project`}
            description={t("production:settings.defaultProjectHint")}
          >
            <OptionSelect
              id={`${base}-project`}
              className={ROW_SELECT}
              value={settings.defaultProject?.id ?? null}
              noneLabel={t("production:settings.askEachTime")}
              options={projects}
              onChange={(defaultProjectId) => save({ defaultProjectId })}
            />
          </SettingsRow>
          <SettingsRow
            label={t("production:settings.defaultSite")}
            htmlFor={`${base}-site`}
            description={t("production:settings.defaultSiteHint")}
          >
            <SitePicker
              id={`${base}-site`}
              className={ROW_SELECT}
              workspaceId={workspaceId}
              value={settings.defaultSite?.id ?? null}
              noneLabel={t("production:settings.askEachTime")}
              onChange={(defaultSiteId) => save({ defaultSiteId })}
            />
          </SettingsRow>
          <SettingsRow
            label={t("production:settings.serialTiming")}
            htmlFor={`${base}-serial`}
            description={t("production:settings.serialTimingHint")}
          >
            <OptionSelect
              id={`${base}-serial`}
              className={ROW_SELECT}
              value={settings.serialTiming}
              options={(["release", "start", "finish"] as const).map(
                (value) => ({
                  value,
                  label: t(`production:settings.serialTimings.${value}`),
                }),
              )}
              onChange={(next) =>
                next &&
                save({ serialTiming: next as "release" | "start" | "finish" })
              }
            />
          </SettingsRow>
        </SettingsGroup>
      </SettingsSection>
      <SettingsSection
        title={t("production:settings.floorTitle")}
        description={t("production:settings.floorDescription")}
      >
        <SettingsGroup>
          <SettingsRow
            label={t("production:settings.startEarly")}
            htmlFor={`${base}-early`}
            description={t("production:settings.startEarlyHint")}
          >
            <OptionSelect
              id={`${base}-early`}
              className={ROW_SELECT}
              value={settings.startEarly}
              options={gates}
              onChange={(next) =>
                next && save({ startEarly: next === "warn" ? "warn" : "block" })
              }
            />
          </SettingsRow>
          <SettingsRow
            label={t("production:settings.finishShort")}
            htmlFor={`${base}-short`}
            description={t("production:settings.finishShortHint")}
          >
            <OptionSelect
              id={`${base}-short`}
              className={ROW_SELECT}
              value={settings.finishShort}
              options={gates}
              onChange={(next) =>
                next &&
                save({ finishShort: next === "warn" ? "warn" : "block" })
              }
            />
          </SettingsRow>
          {switches.map((one) => (
            <SettingsRow
              key={one.key}
              label={one.label}
              htmlFor={`${base}-${one.key}`}
              description={one.description}
            >
              <Switch
                id={`${base}-${one.key}`}
                checked={settings[one.key]}
                onCheckedChange={(next) => save({ [one.key]: next === true })}
              />
            </SettingsRow>
          ))}
        </SettingsGroup>
      </SettingsSection>
      <SettingsSection
        title={t("production:settings.limitsTitle")}
        description={t("production:settings.limitsDescription")}
      >
        <SettingsGroup>
          <PercentRow
            label={t("production:settings.overCompletion")}
            description={t("production:settings.overCompletionHint")}
            value={settings.overCompletionTolerancePct}
            onSave={(next) => save({ overCompletionTolerancePct: next })}
          />
          {Number(settings.overCompletionTolerancePct) > 0 && (
            <SettingsRow
              label={t("production:settings.overCompletionWithin")}
              htmlFor={`${base}-completion-within`}
            >
              <OptionSelect
                id={`${base}-completion-within`}
                className={ROW_SELECT}
                value={settings.overCompletionWithin}
                options={within}
                onChange={(next) =>
                  next &&
                  save({
                    overCompletionWithin: next === "silent" ? "silent" : "warn",
                  })
                }
              />
            </SettingsRow>
          )}
          <PercentRow
            label={t("production:settings.overIssue")}
            description={t("production:settings.overIssueHint")}
            value={settings.overIssueTolerancePct}
            onSave={(next) => save({ overIssueTolerancePct: next })}
          />
          {Number(settings.overIssueTolerancePct) > 0 && (
            <SettingsRow
              label={t("production:settings.overIssueWithin")}
              htmlFor={`${base}-issue-within`}
            >
              <OptionSelect
                id={`${base}-issue-within`}
                className={ROW_SELECT}
                value={settings.overIssueWithin}
                options={within}
                onChange={(next) =>
                  next &&
                  save({
                    overIssueWithin: next === "silent" ? "silent" : "warn",
                  })
                }
              />
            </SettingsRow>
          )}
        </SettingsGroup>
      </SettingsSection>
    </>
  );
}

/** A percentage that saves when you leave the field. */
function PercentRow({
  label,
  description,
  value,
  onSave,
}: {
  label: string;
  description: string;
  value: string;
  onSave: (next: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [typed, setTyped] = useState(plain(value));
  const commit = () => {
    const text = typed.trim().replace(",", ".") || "0";
    if (!/^\d{1,3}(\.\d{1,3})?$/.test(text) || Number(text) > 100) {
      toast.error(t("production:settings.percentInvalid"));
      setTyped(plain(value));
      return;
    }
    if (Number(text) !== Number(value)) onSave(text);
  };
  return (
    <SettingsRow label={label} htmlFor={id} description={description}>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          className="w-24"
          inputMode="decimal"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
        <span className="text-muted-foreground text-sm">%</span>
      </div>
    </SettingsRow>
  );
}

/** Where an order's task goes when the order moves on, per project. */
function TaskColumns({
  workspaceId,
  usualProjectId,
}: {
  workspaceId: string;
  usualProjectId: string | null;
}) {
  const { t } = useTranslation();
  const base = useId();
  const projects = useProjectOptions(workspaceId, null);
  const [picked, setPicked] = useState<string | null>(null);
  const projectId = picked ?? usualProjectId ?? projects[0]?.value ?? null;
  const query = useStatusColumns(workspaceId, projectId);
  const { saveColumns } = useProductionSettingsMutations(workspaceId);
  const saved = useSaved();
  if (!projectId) return null;

  const columns = query.data?.columns ?? [];
  const options = columns
    .filter((column) => !column.requiresApproval)
    .map((column) => ({ value: column.id, label: column.name }));
  const nameOf = (id: string | null) =>
    columns.find((column) => column.id === id)?.name ?? null;

  return (
    <SettingsSection
      title={t("production:settings.columnsTitle")}
      description={t("production:settings.columnsDescription")}
      actions={
        <OptionSelect
          className="w-full sm:w-56"
          label={t("production:settings.columnsProject")}
          value={projectId}
          options={projects}
          onChange={setPicked}
        />
      }
    >
      {query.isPending ? (
        <Skeleton className="h-64 w-full rounded-lg" />
      ) : !query.data ? (
        <LoadError onRetry={() => void query.refetch()} />
      ) : (
        <SettingsGroup>
          {WORK_ORDER_STATUSES.map((status) => {
            const row = query.data.statuses.find(
              (one) => one.status === status,
            );
            const usual = nameOf(row?.usualColumnId ?? null);
            return (
              <SettingsRow
                key={status}
                label={<WorkOrderStatusBadge status={status} />}
                htmlFor={`${base}-${status}`}
              >
                <OptionSelect
                  id={`${base}-${status}`}
                  className={ROW_SELECT}
                  value={row?.columnId ?? null}
                  noneLabel={
                    usual
                      ? t("production:settings.usualColumn", { name: usual })
                      : t("production:settings.staysPut")
                  }
                  options={options}
                  onChange={(columnId) =>
                    saveColumns.mutate(
                      { projectId, columns: { [status]: columnId } },
                      saved,
                    )
                  }
                />
              </SettingsRow>
            );
          })}
        </SettingsGroup>
      )}
    </SettingsSection>
  );
}

/** Why pieces are scrapped or work stops. A used one can only be off. */
function Reasons({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const base = useId();
  const reasons = useProductionReasons(workspaceId);
  const { addReason, updateReason, deleteReason } =
    useProductionSettingsMutations(workspaceId);
  const { onError } = useSaved();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<ReasonKind>("scrap");
  const rows = reasons.data ?? [];
  const kinds: Record<ReasonKind, string> = {
    scrap: t("production:settings.reasonKind.scrap"),
    rework: t("production:settings.reasonKind.rework"),
    stop: t("production:settings.reasonKind.stop"),
  };
  return (
    <SettingsSection
      title={t("production:settings.reasonsTitle")}
      description={t("production:settings.reasonsDescription")}
    >
      {reasons.isPending ? (
        <Skeleton className="h-24 w-full rounded-lg" />
      ) : reasons.isError ? (
        <LoadError onRetry={() => void reasons.refetch()} />
      ) : rows.length === 0 ? (
        <SettingsEmptyState
          icon={<Tags />}
          title={t("production:settings.noReasons")}
        />
      ) : (
        <SettingsGroup>
          {rows.map((reason) => {
            const deleteLabel = t("production:settings.deleteNamed", {
              name: reason.name,
            });
            return (
              <div
                key={reason.id}
                className="flex min-h-12 items-center gap-x-3 px-4 py-2"
              >
                <span
                  className={
                    reason.active
                      ? "min-w-0 flex-1 break-words font-medium text-sm"
                      : "min-w-0 flex-1 break-words text-muted-foreground text-sm"
                  }
                >
                  {reason.name}
                </span>
                <Badge variant="secondary">{kinds[reason.kind]}</Badge>
                <Switch
                  checked={reason.active}
                  aria-label={t("production:settings.reasonActive", {
                    name: reason.name,
                  })}
                  onCheckedChange={(active) =>
                    updateReason.mutate(
                      { id: reason.id, input: { active: active === true } },
                      { onError },
                    )
                  }
                />
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={deleteLabel}
                  title={deleteLabel}
                  onClick={() => deleteReason.mutate(reason.id, { onError })}
                >
                  <Trash2 aria-hidden />
                </Button>
              </div>
            );
          })}
        </SettingsGroup>
      )}
      <form
        className="flex flex-col gap-2 min-[480px]:flex-row min-[480px]:items-center"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) return;
          addReason.mutate(
            { kind, name: name.trim() },
            { onSuccess: () => setName(""), onError },
          );
        }}
      >
        <label htmlFor={`${base}-reason`} className="sr-only">
          {t("production:settings.reasonName")}
        </label>
        <Input
          id={`${base}-reason`}
          required
          maxLength={100}
          value={name}
          placeholder={t("production:settings.reasonPlaceholder")}
          onChange={(event) => setName(event.target.value)}
          className="min-[480px]:max-w-72 min-[480px]:flex-1"
        />
        <OptionSelect
          className="min-[480px]:w-44"
          label={t("production:settings.reasonKindLabel")}
          value={kind}
          options={[
            { value: "scrap", label: kinds.scrap },
            { value: "rework", label: kinds.rework },
            { value: "stop", label: kinds.stop },
          ]}
          onChange={(next) => setKind((next as ReasonKind | null) ?? "scrap")}
        />
        <Button
          type="submit"
          variant="outline"
          loading={addReason.isPending}
          disabled={!name.trim()}
        >
          <Plus aria-hidden />
          {t("production:settings.addReason")}
        </Button>
      </form>
    </SettingsSection>
  );
}
