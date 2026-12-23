import { useNavigate } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { CustomerPicker } from "@/components/customers/customer-picker";
import {
  errorText,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type {
  ContractDetail,
  UpdateContractInput,
} from "@/fetchers/service/contracts";
import {
  useContractMutations,
  useCreateContract,
} from "@/hooks/mutations/service/use-contract-mutations";
import { useCustomer } from "@/hooks/queries/customers/use-customers";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useUnitOptions } from "@/hooks/queries/service/use-units";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { useBillingLabels, useFeeFrequencyLabels } from "./contract-ui";
import { today } from "./dispatch-days";

type Billing = ContractDetail["billing"];
type FeeFrequency = NonNullable<ContractDetail["fee"]>["frequency"];
const FEE_FREQUENCIES: readonly FeeFrequency[] = [
  "monthly",
  "quarterly",
  "yearly",
];
type CoverUnit = {
  id: string;
  name: string;
  serialNumber: string | null;
  /** It belongs to another customer now. */
  moved?: boolean;
};

export type ContractDraft = {
  customerId: string | null;
  name: string;
  startsOn: string;
  endsOn: string;
  responseHours: string;
  includedVisits: string;
  includedHours: string;
  billing: Billing;
  contractRate: string;
  /** Empty: no recurring fee. */
  feeAmount: string;
  feeFrequency: FeeFrequency;
  nextBillingOn: string;
  renewalNoticeDays: string;
  projectId: string | null;
  notes: string;
  unitIds: string[];
  customerSiteIds: string[];
};

export const draftOf = (
  contract: ContractDetail | null,
  customerId?: string,
): ContractDraft => ({
  customerId: contract?.customer.id ?? customerId ?? null,
  name: contract?.name ?? "",
  startsOn: contract?.startsOn ?? today(),
  endsOn: contract?.endsOn ?? "",
  responseHours:
    contract?.responseHours == null ? "" : String(contract.responseHours),
  includedVisits:
    contract?.includedVisits == null ? "" : String(contract.includedVisits),
  includedHours: contract?.includedHours ?? "",
  billing: contract?.billing ?? "included",
  contractRate: contract?.contractRate ?? "",
  feeAmount: contract?.fee?.amount ?? "",
  feeFrequency: contract?.fee?.frequency ?? "monthly",
  nextBillingOn: contract?.fee?.nextBillingOn ?? contract?.startsOn ?? today(),
  renewalNoticeDays: String(contract?.renewalNoticeDays ?? 30),
  projectId: contract?.project?.id ?? null,
  notes: contract?.notes ?? "",
  unitIds: contract?.units.map((unit) => unit.id) ?? [],
  customerSiteIds: contract?.sites.map((site) => site.id) ?? [],
});

const whole = (text: string) => (text.trim() === "" ? null : Number(text));
const decimal = (text: string) => typedDecimal(text) || null;

/** The fields a draft sends; only those that changed when editing. */
export function contractChanges(
  draft: ContractDraft,
  before: ContractDraft,
  prices: boolean,
  fees: boolean,
): UpdateContractInput {
  const out: UpdateContractInput = {};
  if (draft.name.trim() !== before.name) out.name = draft.name.trim();
  if (draft.endsOn !== before.endsOn) out.endsOn = draft.endsOn || null;
  for (const key of ["responseHours", "includedVisits"] as const) {
    if (draft[key] !== before[key]) out[key] = whole(draft[key]);
  }
  if (draft.includedHours !== before.includedHours) {
    out.includedHours = decimal(draft.includedHours);
  }
  if (draft.billing !== before.billing) out.billing = draft.billing;
  if (prices && draft.contractRate !== before.contractRate) {
    out.contractRate = decimal(draft.contractRate);
  }
  if (
    fees &&
    (draft.feeAmount !== before.feeAmount ||
      (draft.feeAmount &&
        (draft.feeFrequency !== before.feeFrequency ||
          draft.nextBillingOn !== before.nextBillingOn)))
  ) {
    const amount = decimal(draft.feeAmount);
    out.fee = amount
      ? {
          amount,
          frequency: draft.feeFrequency,
          nextBillingOn: draft.nextBillingOn,
        }
      : null;
  }
  if (draft.renewalNoticeDays !== before.renewalNoticeDays) {
    out.renewalNoticeDays = Number(draft.renewalNoticeDays || 0);
  }
  if (draft.projectId !== before.projectId) out.projectId = draft.projectId;
  if (draft.notes.trim() !== before.notes)
    out.notes = draft.notes.trim() || null;
  const same = (a: string[], b: string[]) =>
    a.length === b.length && a.every((value) => b.includes(value));
  if (
    !same(draft.unitIds, before.unitIds) ||
    !same(draft.customerSiteIds, before.customerSiteIds)
  ) {
    out.unitIds = draft.unitIds;
    out.customerSiteIds = draft.customerSiteIds;
  }
  return out;
}

/** Whether the numbers typed are numbers the API takes. */
export function draftProblems(draft: ContractDraft): string[] {
  const problems: string[] = [];
  if (!draft.customerId) problems.push("customerId");
  if (!draft.name.trim()) problems.push("name");
  if (!draft.startsOn) problems.push("startsOn");
  if (draft.endsOn && draft.endsOn < draft.startsOn) problems.push("endsOn");
  for (const key of ["responseHours", "includedVisits"] as const) {
    if (draft[key] && !/^\d{1,6}$/.test(draft[key])) problems.push(key);
  }
  if (draft.responseHours === "0") problems.push("responseHours");
  if (
    draft.includedHours &&
    !/^\d{1,8}(\.\d{1,2})?$/.test(typedDecimal(draft.includedHours))
  ) {
    problems.push("includedHours");
  }
  if (
    draft.contractRate &&
    !/^\d{1,12}(\.\d{1,6})?$/.test(typedDecimal(draft.contractRate))
  ) {
    problems.push("contractRate");
  }
  if (draft.feeAmount) {
    const amount = typedDecimal(draft.feeAmount);
    if (!/^\d{1,12}(\.\d{1,6})?$/.test(amount) || Number(amount) <= 0) {
      problems.push("feeAmount");
    }
    if (!draft.nextBillingOn) problems.push("nextBillingOn");
  }
  if (
    !/^\d{1,3}$/.test(draft.renewalNoticeDays) ||
    Number(draft.renewalNoticeDays) > 365
  ) {
    problems.push("renewalNoticeDays");
  }
  return problems;
}

/** A new contract with a customer, or a change to one. */
export function ContractFormDialog({
  workspaceId,
  contract,
  customerId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  /** Left out: a new contract. */
  contract?: ContractDetail;
  customerId?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const billingLabels = useBillingLabels();
  const frequencyLabels = useFeeFrequencyLabels();
  const { canReadSalesPrices, canCreateSalesInvoices } =
    useWorkspacePermission();
  const prices = canReadSalesPrices();
  // A fee becomes invoices by itself, so setting one takes that right too.
  const fees = prices && canCreateSalesInvoices();
  const create = useCreateContract(workspaceId);
  const { update } = useContractMutations(workspaceId, contract?.id ?? "");
  const { data: projects } = useGetProjects({ workspaceId });
  const [draft, setDraft] = useState<ContractDraft>(() => draftOf(null));
  // What the form opened with. The contract may be renewed or changed by
  // someone else meanwhile; only what this person changed is sent.
  const [opened, setOpened] = useState(draft);
  // Covered or ticked units, also when the list below doesn't show them.
  const [known, setKnown] = useState<CoverUnit[]>([]);
  const [unitSearch, setUnitSearch] = useState("");
  const unitQuery = useDeferredValue(unitSearch.trim());
  const [error, setError] = useState<string | null>(null);
  const customer = useCustomer(workspaceId, open ? draft.customerId : null);
  const units = useUnitOptions(
    workspaceId,
    {
      customerId: draft.customerId ?? undefined,
      ...(unitQuery ? { q: unitQuery } : {}),
    },
    open && Boolean(draft.customerId),
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens; a refetch must not undo typing
  useEffect(() => {
    if (!open) return;
    const start = draftOf(contract ?? null, customerId);
    setDraft(start);
    setOpened(start);
    setKnown(contract?.units ?? []);
    setUnitSearch("");
    setError(null);
  }, [open]);

  const set = (patch: Partial<ContractDraft>) =>
    setDraft((current) => ({ ...current, ...patch }));
  const toggle = (key: "unitIds" | "customerSiteIds", value: string) =>
    setDraft((current) => ({
      ...current,
      [key]: current[key].includes(value)
        ? current[key].filter((entry) => entry !== value)
        : [...current[key], value],
    }));
  const problems = draftProblems(draft);
  const invalid = (field: string) => problems.includes(field);

  const submit = async () => {
    if (!draft.customerId) return;
    setError(null);
    try {
      if (contract) {
        await update.mutateAsync(contractChanges(draft, opened, prices, fees));
        toast.success(t("service:contracts.toast.saved"));
        onOpenChange(false);
        return;
      }
      const made = await create.mutateAsync({
        idempotencyKey: `contract-${crypto.randomUUID()}`,
        customerId: draft.customerId,
        startsOn: draft.startsOn,
        ...contractChanges(draft, draftOf(null), prices, fees),
        name: draft.name.trim(),
      });
      toast.success(
        t("service:contracts.toast.created", { number: made.number }),
      );
      onOpenChange(false);
      void navigate({
        to: "/dashboard/workspace/$workspaceId/service/contracts/$contractId",
        params: { workspaceId, contractId: made.id },
      });
    } catch (caught) {
      setError(errorText(caught, t("service:contracts.saveError")));
    }
  };

  const projectOptions = (projects ?? [])
    .filter((project) => !project.archivedAt || project.id === draft.projectId)
    .map((project) => ({ value: project.id, label: project.name }));
  const addresses = customer.data?.addresses ?? [];
  const listed = units.data?.units ?? [];
  const unitRows: CoverUnit[] = unitQuery
    ? listed
    : [
        ...known.filter((unit) => !listed.some((row) => row.id === unit.id)),
        ...listed,
      ];
  const searchUnits = Boolean(unitSearch || units.data?.nextCursor);
  const toggleUnit = (unit: CoverUnit) => {
    toggle("unitIds", unit.id);
    setKnown((current) =>
      current.some((row) => row.id === unit.id) ? current : [...current, unit],
    );
  };

  const numberField = (
    field: "responseHours" | "includedVisits" | "includedHours",
    label: string,
    hint?: string,
  ) => (
    <FormField id={id(field)} label={label} hint={hint}>
      <Input
        id={id(field)}
        inputMode="decimal"
        value={draft[field]}
        aria-invalid={invalid(field) || undefined}
        onChange={(event) => set({ [field]: event.target.value })}
      />
    </FormField>
  );

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      className="sm:max-w-2xl"
      title={
        contract
          ? t("service:contracts.form.editTitle")
          : t("service:contracts.form.title")
      }
      description={
        contract ? undefined : t("service:contracts.form.description")
      }
      submitLabel={
        contract
          ? t("service:contracts.form.save")
          : t("service:contracts.form.submit")
      }
      submitDisabled={problems.length > 0}
      pending={create.isPending || update.isPending}
      error={error}
      onSubmit={() => void submit()}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {!contract && (
          <FormField
            id={id("customer")}
            label={t("service:contracts.fields.customer")}
          >
            <CustomerPicker
              id={id("customer")}
              workspaceId={workspaceId}
              value={draft.customerId}
              onChange={(next) => {
                set({ customerId: next, unitIds: [], customerSiteIds: [] });
                setKnown([]);
                setUnitSearch("");
              }}
            />
          </FormField>
        )}
        <FormField
          id={id("name")}
          label={t("service:contracts.fields.name")}
          className={contract ? "sm:col-span-2" : undefined}
        >
          <Input
            id={id("name")}
            value={draft.name}
            maxLength={200}
            autoComplete="off"
            placeholder={t("service:contracts.form.namePlaceholder")}
            onChange={(event) => set({ name: event.target.value })}
          />
        </FormField>
        {!contract && (
          <FormField
            id={id("starts")}
            label={t("service:contracts.fields.startsOn")}
          >
            <Input
              id={id("starts")}
              type="date"
              value={draft.startsOn}
              onChange={(event) => set({ startsOn: event.target.value })}
            />
          </FormField>
        )}
        <FormField
          id={id("ends")}
          label={t("service:contracts.fields.endsOn")}
          hint={t("service:contracts.form.endsHint")}
        >
          <Input
            id={id("ends")}
            type="date"
            value={draft.endsOn}
            aria-invalid={invalid("endsOn") || undefined}
            onChange={(event) => set({ endsOn: event.target.value })}
          />
        </FormField>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {numberField(
          "responseHours",
          t("service:contracts.fields.responseHours"),
          t("service:contracts.form.responseHint"),
        )}
        {numberField(
          "includedVisits",
          t("service:contracts.fields.includedVisits"),
          t("service:contracts.form.allowanceHint"),
        )}
        {numberField(
          "includedHours",
          t("service:contracts.fields.includedHours"),
          t("service:contracts.form.allowanceHint"),
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={id("billing")}
          label={t("service:contracts.fields.billing")}
        >
          <OptionSelect
            id={id("billing")}
            value={draft.billing}
            options={(["included", "contract_rate"] as const).map((value) => ({
              value,
              label: billingLabels[value],
            }))}
            onChange={(value) =>
              set({ billing: (value ?? "included") as Billing })
            }
          />
        </FormField>
        {prices && draft.billing === "contract_rate" && (
          <FormField
            id={id("rate")}
            label={t("service:contracts.fields.contractRate")}
          >
            <Input
              id={id("rate")}
              inputMode="decimal"
              value={draft.contractRate}
              aria-invalid={invalid("contractRate") || undefined}
              onChange={(event) => set({ contractRate: event.target.value })}
            />
          </FormField>
        )}
        {fees && (
          <FormField
            id={id("fee")}
            label={t("service:contracts.fee.amount")}
            hint={t("service:contracts.fee.amountHint")}
          >
            <Input
              id={id("fee")}
              inputMode="decimal"
              value={draft.feeAmount}
              aria-invalid={invalid("feeAmount") || undefined}
              onChange={(event) => set({ feeAmount: event.target.value })}
            />
          </FormField>
        )}
        {fees && draft.feeAmount && (
          <>
            <FormField
              id={id("frequency")}
              label={t("service:contracts.fee.frequency")}
            >
              <OptionSelect
                id={id("frequency")}
                value={draft.feeFrequency}
                options={FEE_FREQUENCIES.map((value) => ({
                  value,
                  label: frequencyLabels[value],
                }))}
                onChange={(value) =>
                  set({ feeFrequency: (value ?? "monthly") as FeeFrequency })
                }
              />
            </FormField>
            <FormField
              id={id("next-billing")}
              label={t("service:contracts.fee.nextBillingOn")}
              hint={t("service:contracts.fee.nextBillingHint")}
            >
              <Input
                id={id("next-billing")}
                type="date"
                value={draft.nextBillingOn}
                aria-invalid={invalid("nextBillingOn") || undefined}
                onChange={(event) => set({ nextBillingOn: event.target.value })}
              />
            </FormField>
          </>
        )}
        <FormField
          id={id("notice")}
          label={t("service:contracts.fields.renewalNoticeDays")}
          hint={t("service:contracts.form.noticeHint")}
        >
          <Input
            id={id("notice")}
            inputMode="numeric"
            value={draft.renewalNoticeDays}
            aria-invalid={invalid("renewalNoticeDays") || undefined}
            onChange={(event) => set({ renewalNoticeDays: event.target.value })}
          />
        </FormField>
        <FormField
          id={id("project")}
          label={t("service:contracts.fields.project")}
          hint={t("service:contracts.form.projectHint")}
        >
          <OptionSelect
            id={id("project")}
            value={draft.projectId}
            noneLabel={t("service:contracts.form.noProject")}
            options={projectOptions}
            onChange={(projectId) => set({ projectId })}
          />
        </FormField>
      </div>
      {draft.customerId && (
        <fieldset className="space-y-2">
          <legend className="font-medium text-sm">
            {t("service:contracts.form.covers")}
          </legend>
          <p className="text-muted-foreground text-xs">
            {t("service:contracts.form.coversHint")}
          </p>
          {searchUnits && (
            <Input
              type="search"
              value={unitSearch}
              aria-label={t("service:contracts.form.searchUnits")}
              placeholder={t("service:contracts.form.searchUnits")}
              onChange={(event) => setUnitSearch(event.target.value)}
              // Enter would save the contract.
              onKeyDown={(event) =>
                event.key === "Enter" && event.preventDefault()
              }
            />
          )}
          {unitRows.length === 0 && addresses.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {unitSearch
                ? t("service:contracts.form.noUnitMatch")
                : t("service:contracts.form.nothingToCover")}
            </p>
          ) : (
            <div className="grid max-h-56 gap-1 overflow-y-auto rounded-md border p-2 sm:grid-cols-2">
              {unitRows.map((unit) => (
                <div key={unit.id} className="flex min-h-9 items-center gap-2">
                  <Checkbox
                    id={id(`unit-${unit.id}`)}
                    checked={draft.unitIds.includes(unit.id)}
                    onCheckedChange={() => toggleUnit(unit)}
                  />
                  <Label
                    htmlFor={id(`unit-${unit.id}`)}
                    className="min-w-0 truncate font-normal"
                  >
                    {unit.serialNumber
                      ? `${unit.name} · ${unit.serialNumber}`
                      : unit.name}
                    {unit.moved && (
                      <span className="text-muted-foreground">
                        {" · "}
                        {t("service:contracts.page.moved")}
                      </span>
                    )}
                  </Label>
                </div>
              ))}
              {addresses.map((address) => (
                <div
                  key={address.id}
                  className="flex min-h-9 items-center gap-2"
                >
                  <Checkbox
                    id={id(`site-${address.id}`)}
                    checked={draft.customerSiteIds.includes(address.id)}
                    onCheckedChange={() =>
                      toggle("customerSiteIds", address.id)
                    }
                  />
                  <Label
                    htmlFor={id(`site-${address.id}`)}
                    className="min-w-0 truncate font-normal"
                  >
                    {t("service:contracts.form.addressOption", {
                      name: address.name,
                    })}
                  </Label>
                </div>
              ))}
            </div>
          )}
        </fieldset>
      )}
      <FormField id={id("notes")} label={t("service:contracts.fields.notes")}>
        <Textarea
          id={id("notes")}
          rows={3}
          maxLength={5_000}
          value={draft.notes}
          onChange={(event) => set({ notes: event.target.value })}
        />
      </FormField>
    </FormDialog>
  );
}
