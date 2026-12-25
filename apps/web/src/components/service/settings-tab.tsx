import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  LoadError,
  OptionSelect,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import { SavedInput } from "@/components/purchasing/settings-tab";
import {
  SettingsGroup,
  SettingsRow,
  SettingsSaveFooter,
  SettingsSection,
} from "@/components/settings-layout";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type {
  ServiceSettings,
  ServiceSettingsPatch,
} from "@/fetchers/service/jobs";
import { useSaveServiceSettings } from "@/hooks/mutations/service/use-job-mutations";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useServiceSettings } from "@/hooks/queries/service/use-jobs";
import useActiveWorkspace from "@/hooks/queries/workspace/use-active-workspace";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { useJobError } from "./job-ui";
import { ReturnSettingsSection } from "./return-settings";
import { ReturnLimitsSection, VansSection } from "./settings-field";

const months = (text: string) => /^\d{1,3}$/.test(text) && Number(text) <= 600;
const days = (text: string) =>
  /^\d{1,3}$/.test(text) && Number(text) >= 1 && Number(text) <= 365;
const rate = (text: string) =>
  text === "" || /^\d{1,12}(\.\d{1,6})?$/.test(text);

/** Service → Settings. Saving needs workspace:manage_settings. */
export function SettingsTab({ workspaceId }: ModuleTabProps) {
  const settings = useServiceSettings(workspaceId);
  if (settings.isPending) return <RowsSkeleton rows={4} />;
  if (settings.isError) {
    return <LoadError onRetry={() => void settings.refetch()} />;
  }
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 p-4 pb-12 sm:p-6">
      <Sections workspaceId={workspaceId} settings={settings.data} />
    </div>
  );
}

function Sections({
  workspaceId,
  settings,
}: {
  workspaceId: string;
  settings: ServiceSettings;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const explain = useJobError();
  const { canReadSalesPrices, canReadServiceReturns } =
    useWorkspacePermission();
  const { data: projects } = useGetProjects({ workspaceId });
  const update = useSaveServiceSettings(workspaceId);
  const { data: workspace } = useActiveWorkspace();
  const apps = useWorkspaceApps(workspace?.id);
  const inventoryOn = apps.isEnabled("inventory");
  const save = (input: ServiceSettingsPatch) =>
    update.mutate(input, {
      onSuccess: () => toast.success(t("service:settings.saved")),
      onError: (caught) => toast.error(explain(caught)),
    });

  const chosen = settings.jobProject;
  const projectOptions = [
    ...(projects ?? [])
      .filter((project) => !project.archivedAt || project.id === chosen?.id)
      .map((project) => ({ value: project.id, label: project.name })),
  ];
  if (chosen && !projectOptions.some((option) => option.value === chosen.id)) {
    projectOptions.push({ value: chosen.id, label: chosen.name });
  }

  const monthsRow = (
    field: "labourWarrantyMonths" | "partsWarrantyMonths",
    label: string,
  ) => (
    <SettingsRow
      label={label}
      description={t("service:settings.warrantyHint")}
      htmlFor={id(field)}
    >
      <SavedInput
        id={id(field)}
        value={String(settings[field])}
        unit={t("service:settings.months")}
        disabled={update.isPending}
        valid={months}
        error={t("service:settings.monthsRange")}
        onSave={(text) => save({ [field]: Number(text) })}
      />
    </SettingsRow>
  );

  return (
    <>
      <SettingsSection
        title={t("service:settings.jobs.title")}
        description={t("service:settings.jobs.description")}
      >
        <SettingsGroup>
          <SettingsRow
            label={t("service:settings.jobs.project")}
            description={t("service:settings.jobs.projectHint")}
            htmlFor={id("project")}
          >
            <OptionSelect
              id={id("project")}
              className="w-full sm:w-56"
              value={chosen?.id ?? null}
              noneLabel={t("service:settings.jobs.noProject")}
              disabled={update.isPending}
              options={projectOptions}
              onChange={(value) => save({ jobProjectId: value })}
            />
          </SettingsRow>
          {canReadSalesPrices() && (
            <SettingsRow
              label={t("service:settings.jobs.billRate")}
              description={t("service:settings.jobs.billRateHint")}
              htmlFor={id("rate")}
            >
              <SavedInput
                id={id("rate")}
                value={settings.defaultBillRate ?? ""}
                unit={t("service:settings.perHour")}
                disabled={update.isPending}
                valid={rate}
                error={t("service:settings.rateFormat")}
                onSave={(text) => save({ defaultBillRate: text || null })}
              />
            </SettingsRow>
          )}
          <TermsRow
            id={id("terms")}
            value={settings.estimateTerms ?? ""}
            saving={update.isPending}
            onSave={(text) => save({ estimateTerms: text })}
          />
        </SettingsGroup>
      </SettingsSection>

      <SettingsSection
        title={t("service:settings.customers.title")}
        description={t("service:settings.customers.description")}
      >
        <SettingsGroup>
          <SettingsRow
            label={t("service:settings.customers.email")}
            description={t("service:settings.customers.emailHint")}
            htmlFor={id("email")}
          >
            <Switch
              id={id("email")}
              checked={settings.emailCustomers}
              disabled={update.isPending}
              onCheckedChange={(checked) => save({ emailCustomers: checked })}
            />
          </SettingsRow>
          <SettingsRow
            label={t("service:settings.customers.linkDays")}
            description={t("service:settings.customers.linkDaysHint")}
            htmlFor={id("days")}
          >
            <SavedInput
              id={id("days")}
              value={String(settings.shareLinkDays)}
              unit={t("service:settings.days")}
              disabled={update.isPending}
              valid={days}
              error={t("service:settings.daysRange")}
              onSave={(text) => save({ shareLinkDays: Number(text) })}
            />
          </SettingsRow>
        </SettingsGroup>
      </SettingsSection>

      <SettingsSection
        title={t("service:settings.units.title")}
        description={t("service:settings.units.description")}
      >
        <SettingsGroup>
          {monthsRow(
            "labourWarrantyMonths",
            t("service:settings.units.labourWarranty"),
          )}
          {monthsRow(
            "partsWarrantyMonths",
            t("service:settings.units.partsWarranty"),
          )}
          <SettingsRow
            label={t("service:settings.units.fromShipments")}
            description={t("service:settings.units.fromShipmentsHint")}
            htmlFor={id("shipments")}
          >
            <Switch
              id={id("shipments")}
              checked={settings.createUnitsOnShipment}
              disabled={update.isPending}
              onCheckedChange={(checked) =>
                save({ createUnitsOnShipment: checked })
              }
            />
          </SettingsRow>
        </SettingsGroup>
      </SettingsSection>

      <SettingsSection
        title={t("service:settings.parts.title")}
        description={t("service:settings.parts.description")}
      >
        <SettingsGroup>
          <SettingsRow
            label={t("service:settings.parts.issueOn")}
            description={t("service:settings.parts.issueOnHint")}
            htmlFor={id("issue")}
          >
            <OptionSelect
              id={id("issue")}
              className="w-full sm:w-56"
              value={settings.issuePartsOn}
              disabled={update.isPending}
              options={[
                { value: "use", label: t("service:settings.parts.onUse") },
                {
                  value: "complete",
                  label: t("service:settings.parts.onFinish"),
                },
              ]}
              onChange={(value) =>
                value === "use" || value === "complete"
                  ? save({ issuePartsOn: value })
                  : undefined
              }
            />
          </SettingsRow>
        </SettingsGroup>
      </SettingsSection>

      <VansSection workspaceId={workspaceId} inventoryOn={inventoryOn} />
      <ReturnSettingsSection
        settings={settings}
        saving={update.isPending}
        save={save}
      />
      {canReadServiceReturns() && (
        <ReturnLimitsSection workspaceId={workspaceId} />
      )}
    </>
  );
}

/** Printed under every estimate; saved with its own button. */
function TermsRow({
  id,
  value,
  saving,
  onSave,
}: {
  id: string;
  value: string;
  saving: boolean;
  onSave: (terms: string | null) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const dirty = text.trim() !== value.trim();
  return (
    <div>
      <SettingsRow
        stacked
        label={t("service:settings.jobs.terms")}
        description={t("service:settings.jobs.termsHint")}
        htmlFor={id}
      >
        <Textarea
          id={id}
          className="w-full"
          rows={4}
          maxLength={5_000}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </SettingsRow>
      {dirty && (
        <SettingsSaveFooter
          dirty={dirty}
          saving={saving}
          onSave={() => onSave(text.trim() || null)}
        />
      )}
    </div>
  );
}
