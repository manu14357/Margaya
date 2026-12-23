import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { TaxCodesSection } from "@/components/finance/tax-codes-section";
import {
  LoadError,
  OptionSelect,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import { RecordFieldSettings } from "@/components/record-page";
import { CompanyDetailsLink } from "@/components/settings/workspace-general-extras";
import {
  SettingsGroup,
  SettingsRow,
  SettingsSaveFooter,
  SettingsSection,
} from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type {
  PurchasingSettings,
  UpdatePurchasingSettingsInput,
} from "@/fetchers/purchasing/requests";
import {
  useSetUpPurchaseRequests,
  useUpdatePurchasingSettings,
} from "@/hooks/mutations/purchasing/use-purchase-request-mutations";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { usePurchasingSettings } from "@/hooks/queries/purchasing/use-purchase-requests";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { BillMatchSettings } from "./bills/bill-match-settings";
import { SupplierPortalSettings } from "./supplier-portal-settings";
import { SupplierStagesEditor } from "./supplier-stages-editor";
import { SUPPLIER_RECORD, usePurchasingError } from "./supplier-ui";

/** Purchasing → Settings. Saving needs workspace:manage_settings. */
export function SettingsTab({ workspaceId }: ModuleTabProps) {
  const { t } = useTranslation();
  const settings = usePurchasingSettings(workspaceId);
  if (settings.isPending) return <RowsSkeleton rows={4} />;
  if (settings.isError) {
    return <LoadError onRetry={() => void settings.refetch()} />;
  }
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 p-4 pb-12 sm:p-6">
      <SettingsSections workspaceId={workspaceId} settings={settings.data} />
      <BillMatchSettings workspaceId={workspaceId} />
      <TaxCodesSection workspaceId={workspaceId} />
      <SupplierPortalSettings workspaceId={workspaceId} />
      <CompanyDetailsLink />
      <RecordFieldSettings
        workspaceId={workspaceId}
        recordType={SUPPLIER_RECORD}
        title={t("purchasing:settings.supplierFields.title")}
        description={t("purchasing:settings.supplierFields.description")}
      />
    </div>
  );
}

type Save = (input: UpdatePurchasingSettingsInput) => void;

function SettingsSections({
  workspaceId,
  settings,
}: {
  workspaceId: string;
  settings: PurchasingSettings;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const explain = usePurchasingError();
  const { canCreateProjects } = useWorkspacePermission();
  const { data: projects } = useGetProjects({ workspaceId });
  const update = useUpdatePurchasingSettings(workspaceId);
  const setUp = useSetUpPurchaseRequests(workspaceId);

  const save: Save = (input) =>
    update.mutate(input, {
      onSuccess: () => toast.success(t("purchasing:settings.saved")),
      onError: (caught) =>
        toast.error(explain(caught, t("purchasing:settings.saveError"))),
    });

  const projectOptions = (chosen: string | null) => {
    const options = (projects ?? [])
      .filter((project) => !project.archivedAt || project.id === chosen)
      .map((project) => ({ value: project.id, label: project.name }));
    // Set, but not one this person can open.
    return chosen && !options.some((option) => option.value === chosen)
      ? [
          ...options,
          { value: chosen, label: t("purchasing:settings.hiddenProject") },
        ]
      : options;
  };

  const toggle = (
    field:
      | "requireApprovedSupplier"
      | "requireSupplierContact"
      | "requirePromisedDate"
      | "requestDoneOnOrder",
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

  return (
    <>
      <SettingsSection
        title={t("purchasing:settings.requests.title")}
        description={t("purchasing:settings.requests.description")}
      >
        <SettingsGroup>
          <SettingsRow
            label={t("purchasing:settings.requests.project")}
            description={t("purchasing:settings.requests.projectHint")}
            htmlFor={id("requestProject")}
          >
            <OptionSelect
              id={id("requestProject")}
              className="w-full sm:w-56"
              value={settings.requestProjectId}
              noneLabel={t("purchasing:settings.noProject")}
              disabled={update.isPending || setUp.isPending}
              options={projectOptions(settings.requestProjectId)}
              onChange={(requestProjectId) => save({ requestProjectId })}
            />
            {!settings.requestProjectId && canCreateProjects() && (
              <Button
                variant="outline"
                size="sm"
                loading={setUp.isPending}
                onClick={() =>
                  setUp.mutate(undefined, {
                    onSuccess: (project) =>
                      toast.success(
                        t("purchasing:requests.setup.done", {
                          project: project.name,
                        }),
                      ),
                    onError: (caught) => toast.error(explain(caught)),
                  })
                }
              >
                {t("purchasing:requests.setup.create")}
              </Button>
            )}
          </SettingsRow>
          {toggle(
            "requestDoneOnOrder",
            t("purchasing:settings.requests.doneOnOrder"),
            t("purchasing:settings.requests.doneOnOrderHint"),
          )}
        </SettingsGroup>
      </SettingsSection>

      <SettingsSection
        title={t("purchasing:tabs.suppliers")}
        description={t("purchasing:settings.suppliers.description")}
      >
        <SettingsGroup>
          {toggle(
            "requireApprovedSupplier",
            t("purchasing:settings.suppliers.approved"),
            t("purchasing:settings.suppliers.approvedHint"),
          )}
          <SettingsRow
            label={t("purchasing:settings.suppliers.approvalProject")}
            description={t("purchasing:settings.suppliers.approvalProjectHint")}
            htmlFor={id("approvalProject")}
          >
            <OptionSelect
              id={id("approvalProject")}
              className="w-full sm:w-56"
              value={settings.approvalProjectId}
              noneLabel={t("purchasing:settings.noProject")}
              disabled={update.isPending}
              options={projectOptions(settings.approvalProjectId)}
              onChange={(approvalProjectId) => save({ approvalProjectId })}
            />
          </SettingsRow>
          {toggle(
            "requireSupplierContact",
            t("purchasing:settings.suppliers.contact"),
            t("purchasing:settings.suppliers.contactHint"),
          )}
          <SettingsRow
            stacked
            label={
              <span className="font-medium text-sm">
                {t("purchasing:settings.stages.title")}
              </span>
            }
            description={t("purchasing:settings.stages.hint")}
          >
            <SupplierStagesEditor
              stages={settings.supplierStages}
              pending={update.isPending}
              onSave={(input) => update.mutateAsync(input)}
            />
          </SettingsRow>
        </SettingsGroup>
      </SettingsSection>

      <SettingsSection
        title={t("purchasing:tabs.orders")}
        description={t("purchasing:settings.orders.description")}
      >
        <SettingsGroup>
          {toggle(
            "requirePromisedDate",
            t("purchasing:settings.orders.promisedDate"),
            t("purchasing:settings.orders.promisedDateHint"),
          )}
          <SettingsRow
            label={t("purchasing:settings.orders.linkDays")}
            description={t("purchasing:settings.orders.linkDaysHint")}
            htmlFor={id("linkDays")}
          >
            <SavedInput
              id={id("linkDays")}
              value={String(settings.shareLinkDays)}
              unit={t("purchasing:settings.days")}
              disabled={update.isPending}
              valid={(text) =>
                /^\d{1,3}$/.test(text) &&
                Number(text) >= 1 &&
                Number(text) <= 365
              }
              error={t("purchasing:settings.orders.linkDaysRange")}
              onSave={(text) => save({ shareLinkDays: Number(text) })}
            />
          </SettingsRow>
          <TermsRow
            id={id("terms")}
            value={settings.defaultTerms ?? ""}
            saving={update.isPending}
            onSave={(defaultTerms) => save({ defaultTerms })}
          />
        </SettingsGroup>
      </SettingsSection>

      <SettingsSection
        title={t("purchasing:settings.receiving.title")}
        description={t("purchasing:settings.receiving.description")}
      >
        <SettingsGroup>
          <SettingsRow
            label={t("purchasing:settings.receiving.tolerance")}
            description={t("purchasing:settings.receiving.toleranceHint")}
            htmlFor={id("tolerance")}
          >
            <SavedInput
              id={id("tolerance")}
              value={settings.overReceiptTolerancePct}
              unit="%"
              disabled={update.isPending}
              valid={(text) =>
                /^\d{1,3}(\.\d{1,2})?$/.test(text) && Number(text) <= 100
              }
              error={t("purchasing:settings.receiving.toleranceRange")}
              onSave={(text) => save({ overReceiptTolerancePct: text })}
            />
          </SettingsRow>
          {Number(settings.overReceiptTolerancePct) > 0 && (
            <SettingsRow
              label={t("purchasing:settings.receiving.within")}
              description={t("purchasing:settings.receiving.withinHint")}
              htmlFor={id("within")}
            >
              <OptionSelect
                id={id("within")}
                className="w-full sm:w-56"
                value={settings.overReceiptWithinTolerance}
                disabled={update.isPending}
                onChange={(value) =>
                  value &&
                  save({
                    overReceiptWithinTolerance:
                      value === "silent" ? "silent" : "warn",
                  })
                }
                options={[
                  {
                    value: "warn",
                    label: t("purchasing:settings.receiving.warn"),
                  },
                  {
                    value: "silent",
                    label: t("purchasing:settings.receiving.silent"),
                  },
                ]}
              />
            </SettingsRow>
          )}
        </SettingsGroup>
      </SettingsSection>
    </>
  );
}

/** A short value that saves when the person leaves the field or hits Enter. */
export function SavedInput({
  id,
  value,
  unit,
  valid,
  error,
  disabled,
  onSave,
}: {
  id: string;
  value: string;
  unit: string;
  valid: (text: string) => boolean;
  error: string;
  disabled: boolean;
  onSave: (text: string) => void;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const typed = typedDecimal(text);
  const wrong = !valid(typed);

  const commit = () => {
    if (wrong || typed === value) return;
    onSave(typed);
  };

  return (
    <div className="flex w-full flex-col gap-1 sm:w-auto sm:items-end">
      <div className="flex items-center gap-2">
        <Input
          id={id}
          className="w-24"
          inputMode="decimal"
          maxLength={6}
          value={text}
          disabled={disabled}
          aria-invalid={wrong || undefined}
          aria-describedby={wrong ? `${id}-error` : undefined}
          onChange={(event) => setText(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => event.key === "Enter" && commit()}
        />
        <span className="text-muted-foreground text-sm">{unit}</span>
      </div>
      {wrong && (
        <p
          id={`${id}-error`}
          role="alert"
          className="text-destructive-foreground text-xs"
        >
          {error}
        </p>
      )}
    </div>
  );
}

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
        label={t("purchasing:settings.orders.terms")}
        description={t("purchasing:settings.orders.termsHint")}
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
