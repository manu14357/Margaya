import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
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
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type {
  CreateSupplierInput,
  SupplierDetail,
} from "@/fetchers/purchasing/suppliers";
import {
  useCreateSupplier,
  useUpdateSupplier,
} from "@/hooks/mutations/purchasing/use-supplier-mutations";
import { useCompanyProfile } from "@/hooks/queries/company-profile/use-company-profile";
import { usePurchasingSettings } from "@/hooks/queries/purchasing/use-purchase-requests";
import { toast } from "@/lib/toast";
import { type Incoterm, IncotermSelect } from "./shipping-terms";
import {
  FormError,
  FormField,
  orNull,
  readDays,
  useGuardedSave,
  usePurchasingError,
  useSupplierProblem,
} from "./supplier-ui";

const TEXT_FIELDS = [
  "name",
  "currency",
  "email",
  "phone",
  "website",
  "paymentTerms",
  "shippingMethod",
  "carrier",
  "accountNumber",
  "taxId",
  "externalRef",
  "notes",
] as const;
type TextField = (typeof TEXT_FIELDS)[number];
type Draft = Record<TextField, string> & {
  stage: string | null;
  incoterm: Incoterm | null;
  leadTimeDays: string;
};

function draftOf(supplier: SupplierDetail | undefined): Draft {
  const text = Object.fromEntries(
    TEXT_FIELDS.map((field) => [field, supplier?.[field] ?? ""]),
  ) as Record<TextField, string>;
  return {
    ...text,
    stage: supplier?.stage ?? null,
    incoterm: supplier?.incoterm ?? null,
    leadTimeDays: supplier?.leadTimeDays?.toString() ?? "",
  };
}

/**
 * Creates a supplier, or changes one. Another supplier with the same name,
 * tax ID, web address or email is shown before anything is saved, and so is
 * an approval the change would remove.
 */
export function SupplierFormDialog({
  workspaceId,
  supplier,
  initialName,
  open,
  onOpenChange,
  onSaved,
}: {
  workspaceId: string;
  /** The supplier to change; a new one without it. */
  supplier?: SupplierDetail;
  initialName?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (supplier: SupplierDetail) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const settings = usePurchasingSettings(workspaceId, open);
  const profile = useCompanyProfile(workspaceId, open && !supplier);
  const create = useCreateSupplier(workspaceId);
  const update = useUpdateSupplier(workspaceId, supplier?.id ?? "");
  const describe = useSupplierProblem();
  const explain = usePurchasingError();
  const [draft, setDraft] = useState<Draft>(() => draftOf(supplier));
  const [error, setError] = useState<string | null>(null);
  const guarded = useGuardedSave<SupplierDetail>((caught) =>
    setError(explain(caught)),
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refilled when the dialog opens, not when the record refetches under it
  useEffect(() => {
    if (!open) return;
    setDraft({
      ...draftOf(supplier),
      name: supplier?.name ?? initialName ?? "",
    });
    setError(null);
  }, [open]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const stages = settings.data?.supplierStages ?? supplier?.stages ?? [];
  const stageOptions = (
    draft.stage && !stages.includes(draft.stage)
      ? [...stages, draft.stage]
      : stages
  ).map((stage) => ({ value: stage, label: stage }));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    // A dialog inside a form's React tree would submit that form too.
    event.stopPropagation();
    setError(null);
    const leadTimeDays = readDays(draft.leadTimeDays);
    if (leadTimeDays === undefined) {
      setError(t("purchasing:suppliers.form.leadTimeInvalid"));
      return;
    }
    const input: CreateSupplierInput = {
      name: draft.name.trim(),
      stage: draft.stage,
      ...(draft.currency.trim()
        ? { currency: draft.currency.trim().toUpperCase() }
        : {}),
      email: orNull(draft.email),
      phone: orNull(draft.phone),
      website: orNull(draft.website),
      paymentTerms: orNull(draft.paymentTerms),
      shippingMethod: orNull(draft.shippingMethod),
      incoterm: draft.incoterm,
      carrier: orNull(draft.carrier),
      accountNumber: orNull(draft.accountNumber),
      taxId: orNull(draft.taxId),
      externalRef: orNull(draft.externalRef),
      notes: orNull(draft.notes),
      leadTimeDays,
    };
    await guarded.save(async (acknowledgedWarnings) => {
      const body = { ...input, acknowledgedWarnings };
      const saved = supplier
        ? await update.mutateAsync(body)
        : await create.mutateAsync(body);
      toast.success(
        supplier
          ? t("purchasing:suppliers.form.saved")
          : t("purchasing:suppliers.form.created", { number: saved.number }),
      );
      onOpenChange(false);
      onSaved?.(saved);
      return saved;
    });
  };

  const text = (
    field: TextField,
    label: string,
    props: React.ComponentProps<typeof Input> = {},
    hint?: string,
  ) => (
    <FormField id={id(field)} label={label} hint={hint}>
      <Input
        id={id(field)}
        value={draft[field]}
        maxLength={200}
        autoComplete="off"
        onChange={(event) => set(field, event.target.value)}
        {...props}
      />
    </FormField>
  );

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-xl">
          <form onSubmit={submit} className="contents">
            <DialogHeader>
              <DialogTitle>
                {supplier
                  ? t("purchasing:suppliers.form.editTitle")
                  : t("purchasing:suppliers.form.newTitle")}
              </DialogTitle>
              <DialogDescription>
                {supplier
                  ? t("purchasing:suppliers.form.editDescription")
                  : t("purchasing:suppliers.form.newDescription")}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel className="space-y-4">
              {text("name", t("purchasing:suppliers.fields.name"), {
                required: true,
                autoFocus: !supplier,
              })}
              <div className="grid gap-4 sm:grid-cols-2">
                {text("email", t("purchasing:suppliers.fields.email"), {
                  type: "email",
                })}
                {text("phone", t("purchasing:suppliers.fields.phone"), {
                  type: "tel",
                  maxLength: 60,
                })}
                {text("website", t("purchasing:suppliers.fields.website"), {
                  inputMode: "url",
                  maxLength: 500,
                })}
                <FormField
                  id={id("stage")}
                  label={t("purchasing:suppliers.fields.stage")}
                >
                  <OptionSelect
                    id={id("stage")}
                    value={draft.stage}
                    noneLabel={t("purchasing:suppliers.form.noStage")}
                    options={stageOptions}
                    onChange={(stage) => set("stage", stage)}
                  />
                </FormField>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                {text("currency", t("purchasing:suppliers.fields.currency"), {
                  maxLength: 3,
                  placeholder: profile.data?.currency,
                  className: "uppercase placeholder:normal-case",
                })}
                {text(
                  "paymentTerms",
                  t("purchasing:suppliers.fields.paymentTerms"),
                  {
                    placeholder: t(
                      "purchasing:suppliers.form.paymentTermsExample",
                    ),
                  },
                )}
                <FormField
                  id={id("lead")}
                  label={t("purchasing:suppliers.fields.leadTimeDays")}
                >
                  <Input
                    id={id("lead")}
                    inputMode="numeric"
                    value={draft.leadTimeDays}
                    maxLength={4}
                    onChange={(event) =>
                      set("leadTimeDays", event.target.value)
                    }
                  />
                </FormField>
                {text("shippingMethod", t("purchasing:shipping.method"), {
                  placeholder: t("purchasing:shipping.methodExample"),
                })}
                <FormField
                  id={id("incoterm")}
                  label={t("purchasing:shipping.incoterm")}
                >
                  <IncotermSelect
                    id={id("incoterm")}
                    value={draft.incoterm}
                    onChange={(incoterm) => set("incoterm", incoterm)}
                  />
                </FormField>
                {text("carrier", t("purchasing:shipping.carrier"))}
                {text(
                  "accountNumber",
                  t("purchasing:suppliers.fields.accountNumber"),
                  { maxLength: 100 },
                )}
                {text("taxId", t("purchasing:suppliers.fields.taxId"), {
                  maxLength: 100,
                })}
                {text(
                  "externalRef",
                  t("purchasing:suppliers.fields.externalRef"),
                )}
              </div>
              <FormField
                id={id("notes")}
                label={t("purchasing:suppliers.fields.notes")}
                hint={t("purchasing:suppliers.form.notesHint")}
              >
                <Textarea
                  id={id("notes")}
                  value={draft.notes}
                  rows={3}
                  maxLength={5_000}
                  onChange={(event) => set("notes", event.target.value)}
                />
              </FormField>
              <FormError>{error}</FormError>
            </DialogPanel>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                {t("common:actions.cancel")}
              </Button>
              <Button
                type="submit"
                loading={create.isPending || update.isPending}
                disabled={!draft.name.trim()}
              >
                {supplier
                  ? t("purchasing:suppliers.form.save")
                  : t("purchasing:suppliers.form.create")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <PreflightDialog {...guarded.dialogProps} describe={describe} />
    </>
  );
}
