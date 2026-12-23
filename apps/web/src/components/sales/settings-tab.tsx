import { type ReactNode, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  CUSTOMER_RECORD,
  useCustomerError,
} from "@/components/customers/customer-ui";
import { TaxCodesSection } from "@/components/finance/tax-codes-section";
import {
  LoadError,
  OptionSelect,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import { SavedInput } from "@/components/purchasing/settings-tab";
import { RecordFieldSettings } from "@/components/record-page";
import { CompanyDetailsLink } from "@/components/settings/workspace-general-extras";
import {
  SettingsGroup,
  SettingsRow,
  SettingsSaveFooter,
  SettingsSection,
} from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type {
  SalesSettings,
  UpdateSalesSettingsInput,
} from "@/fetchers/sales/setup";
import { useSetUpPipeline } from "@/hooks/mutations/sales/use-pipeline-mutations";
import { useUpdateSalesSettings } from "@/hooks/mutations/sales/use-sales-setup-mutations";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useSalesSettings } from "@/hooks/queries/sales/use-sales-setup";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { OverShipmentRow } from "./over-shipment-row";
import { SalesReasonsEditor } from "./sales-reasons-editor";
import { SalesRulesEditor } from "./sales-rules-editor";

const days = (min: number) => (text: string) =>
  /^\d{1,3}$/.test(text) && Number(text) >= min && Number(text) <= 365;

/** Sales → Settings. Saving needs workspace:manage_settings. */
export function SettingsTab({ workspaceId }: ModuleTabProps) {
  const { t } = useTranslation();
  const settings = useSalesSettings(workspaceId);
  if (settings.isPending) return <RowsSkeleton rows={4} />;
  if (settings.isError) {
    return <LoadError onRetry={() => void settings.refetch()} />;
  }
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 p-4 pb-12 sm:p-6">
      <SettingsSections workspaceId={workspaceId} settings={settings.data} />
      <SettingsSection
        title={t("sales:settings.rules.title")}
        description={t("sales:settings.rules.description")}
      >
        <SettingsGroup>
          <SettingsRow stacked label={t("sales:settings.rules.label")}>
            <SalesRulesEditor workspaceId={workspaceId} />
          </SettingsRow>
        </SettingsGroup>
      </SettingsSection>
      <TaxCodesSection workspaceId={workspaceId} />
      <CompanyDetailsLink />
      <RecordFieldSettings
        workspaceId={workspaceId}
        recordType={CUSTOMER_RECORD}
        title={t("sales:settings.customerFields.title")}
        description={t("sales:settings.customerFields.description")}
      />
    </div>
  );
}

function SettingsSections({
  workspaceId,
  settings,
}: {
  workspaceId: string;
  settings: SalesSettings;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const explain = useCustomerError();
  const { canCreateProjects } = useWorkspacePermission();
  const { data: projects } = useGetProjects({ workspaceId });
  const update = useUpdateSalesSettings(workspaceId);
  const setUp = useSetUpPipeline(workspaceId);

  const save = (input: UpdateSalesSettingsInput) =>
    update.mutate(input, {
      onSuccess: () => toast.success(t("sales:settings.saved")),
      onError: (caught) =>
        toast.error(explain(caught, t("sales:settings.saveError"))),
    });

  const projectOptions = (chosen: string | null) => {
    const options = (projects ?? [])
      .filter((project) => !project.archivedAt || project.id === chosen)
      .map((project) => ({ value: project.id, label: project.name }));
    // Set, but not one this person can open.
    return chosen && !options.some((option) => option.value === chosen)
      ? [
          ...options,
          { value: chosen, label: t("sales:settings.hiddenProject") },
        ]
      : options;
  };

  const project = (
    field: "pipelineProjectId" | "workProjectId" | "approvalProjectId",
    label: string,
    description: string,
    extra?: ReactNode,
  ) => (
    <SettingsRow label={label} description={description} htmlFor={id(field)}>
      <OptionSelect
        id={id(field)}
        className="w-full sm:w-56"
        value={settings[field]}
        noneLabel={t("sales:settings.noProject")}
        disabled={update.isPending}
        options={projectOptions(settings[field])}
        onChange={(value) => save({ [field]: value })}
      />
      {extra}
    </SettingsRow>
  );

  const toggle = (
    field: "onlineAnswers" | "requireCustomerPo" | "requirePromisedDate",
    label: string,
    description: string,
  ) => (
    <SettingsRow label={label} description={description} htmlFor={id(field)}>
      <Switch
        id={id(field)}
        checked={settings[field]}
        disabled={update.isPending}
        onCheckedChange={(checked) => save({ [field]: checked })}
      />
    </SettingsRow>
  );

  const dayCount = (
    field: "quoteValidDays" | "paymentDays" | "shareLinkDays",
    label: string,
    description: string,
    min: number,
  ) => (
    <SettingsRow label={label} description={description} htmlFor={id(field)}>
      <SavedInput
        id={id(field)}
        value={String(settings[field])}
        unit={t("sales:settings.days")}
        disabled={update.isPending}
        valid={days(min)}
        error={t("sales:settings.daysRange", { min })}
        onSave={(text) => save({ [field]: Number(text) })}
      />
    </SettingsRow>
  );

  const terms = (
    field: "quoteTerms" | "orderTerms" | "invoiceTerms",
    label: string,
  ) => (
    <TermsRow
      id={id(field)}
      label={label}
      value={settings[field] ?? ""}
      saving={update.isPending}
      onSave={(text) => save({ [field]: text })}
    />
  );

  return (
    <>
      <SettingsSection
        title={t("sales:tabs.pipeline")}
        description={t("sales:settings.pipeline.description")}
      >
        <SettingsGroup>
          {project(
            "pipelineProjectId",
            t("sales:settings.pipeline.project"),
            t("sales:settings.pipeline.projectHint"),
            !settings.pipelineProjectId && canCreateProjects() && (
              <Button
                variant="outline"
                size="sm"
                loading={setUp.isPending}
                onClick={() =>
                  setUp.mutate(undefined, {
                    onSuccess: (made) =>
                      toast.success(
                        t("sales:pipeline.setUp.done", { name: made.name }),
                      ),
                    onError: (caught) => toast.error(explain(caught)),
                  })
                }
              >
                {t("sales:pipeline.setUp.create")}
              </Button>
            ),
          )}
          <SettingsRow
            stacked
            label={t("sales:settings.reasons.lost")}
            description={t("sales:settings.reasons.lostHint")}
          >
            <SalesReasonsEditor workspaceId={workspaceId} kind="lost" />
          </SettingsRow>
        </SettingsGroup>
      </SettingsSection>

      <SettingsSection
        title={t("sales:tabs.quotes")}
        description={t("sales:settings.quotes.description")}
      >
        <SettingsGroup>
          {dayCount(
            "quoteValidDays",
            t("sales:settings.quotes.validDays"),
            t("sales:settings.quotes.validDaysHint"),
            1,
          )}
          {toggle(
            "onlineAnswers",
            t("sales:settings.quotes.online"),
            t("sales:settings.quotes.onlineHint"),
          )}
          <SettingsRow
            stacked
            label={t("sales:settings.reasons.noQuote")}
            description={t("sales:settings.reasons.noQuoteHint")}
          >
            <SalesReasonsEditor workspaceId={workspaceId} kind="no_quote" />
          </SettingsRow>
          {terms("quoteTerms", t("sales:settings.quotes.terms"))}
        </SettingsGroup>
      </SettingsSection>

      <SettingsSection
        title={t("sales:tabs.orders")}
        description={t("sales:settings.orders.description")}
      >
        <SettingsGroup>
          {toggle(
            "requireCustomerPo",
            t("sales:settings.orders.customerPo"),
            t("sales:settings.orders.customerPoHint"),
          )}
          {toggle(
            "requirePromisedDate",
            t("sales:settings.orders.promisedDate"),
            t("sales:settings.orders.promisedDateHint"),
          )}
          <OverShipmentRow workspaceId={workspaceId} />
          {project(
            "workProjectId",
            t("sales:settings.orders.workProject"),
            t("sales:settings.orders.workProjectHint"),
          )}
          {project(
            "approvalProjectId",
            t("sales:settings.orders.approvalProject"),
            t("sales:settings.orders.approvalProjectHint"),
          )}
          {dayCount(
            "shareLinkDays",
            t("sales:settings.orders.linkDays"),
            t("sales:settings.orders.linkDaysHint"),
            1,
          )}
          {terms("orderTerms", t("sales:settings.orders.terms"))}
        </SettingsGroup>
      </SettingsSection>

      <SettingsSection
        title={t("sales:tabs.invoices")}
        description={t("sales:settings.invoices.description")}
      >
        <SettingsGroup>
          {dayCount(
            "paymentDays",
            t("sales:settings.invoices.paymentDays"),
            t("sales:settings.invoices.paymentDaysHint"),
            0,
          )}
          <SettingsRow
            label={t("sales:settings.invoices.tolerance")}
            description={t("sales:settings.invoices.toleranceHint")}
            htmlFor={id("tolerance")}
          >
            <SavedInput
              id={id("tolerance")}
              value={settings.overInvoiceTolerancePct}
              unit="%"
              disabled={update.isPending}
              valid={(text) =>
                /^\d{1,3}(\.\d{1,2})?$/.test(text) && Number(text) <= 100
              }
              error={t("sales:settings.invoices.toleranceRange")}
              onSave={(text) => save({ overInvoiceTolerancePct: text })}
            />
          </SettingsRow>
          {Number(settings.overInvoiceTolerancePct) > 0 && (
            <SettingsRow
              label={t("sales:settings.invoices.within")}
              description={t("sales:settings.invoices.withinHint")}
              htmlFor={id("within")}
            >
              <OptionSelect
                id={id("within")}
                className="w-full sm:w-56"
                value={settings.overInvoiceWithin}
                disabled={update.isPending}
                onChange={(value) =>
                  value &&
                  save({
                    overInvoiceWithin: value === "silent" ? "silent" : "warn",
                  })
                }
                options={[
                  { value: "warn", label: t("sales:settings.invoices.warn") },
                  {
                    value: "silent",
                    label: t("sales:settings.invoices.silent"),
                  },
                ]}
              />
            </SettingsRow>
          )}
          {terms("invoiceTerms", t("sales:settings.invoices.terms"))}
        </SettingsGroup>
      </SettingsSection>
    </>
  );
}

/** Printed on every document of its kind; saved with its own button. */
function TermsRow({
  id,
  label,
  value,
  saving,
  onSave,
}: {
  id: string;
  label: string;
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
        label={label}
        description={t("sales:settings.termsHint")}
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
