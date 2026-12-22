import { useNavigate } from "@tanstack/react-router";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import { ContactSelect } from "@/components/customers/customer-parts";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { useAskedSave } from "@/components/customers/customer-ui";
import { QuantityInput, SitePicker } from "@/components/inventory/pickers";
import { isQuantity } from "@/components/inventory/quantity";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { trimZeros } from "@/components/purchasing/quote-ui";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type {
  CreateReturnInput,
  ReturnDetail,
  UpdateReturnInput,
} from "@/fetchers/service/returns";
import type { UnitDetail } from "@/fetchers/service/units";
import {
  useCreateReturn,
  useReturnMutations,
} from "@/hooks/mutations/service/use-return-mutations";
import { useSalesOrders } from "@/hooks/queries/sales/use-sales-orders";
import { useServiceSettings } from "@/hooks/queries/service/use-jobs";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { isFeePercent } from "./return-settings";
import { useDescribeReturnProblem, useReturnError } from "./return-ui";
import { ServiceItemPicker } from "./service-item-picker";
import { UnitPicker } from "./unit-picker";

const MAX_LINES = 100;

export type LineDraft = {
  key: number;
  unitId: string | null;
  itemId: string | null;
  description: string;
  serialNumber: string;
  quantity: string;
  reason: string;
};
type LineInput = NonNullable<CreateReturnInput["lines"]>[number];

/** Whether a line says what comes back, and how much. */
export const lineReady = (line: LineDraft) =>
  line.unitId !== null ||
  (Boolean(
    line.itemId || line.description.trim() || line.serialNumber.trim(),
  ) &&
    isQuantity(line.quantity));

/** A unit brings its own item, name and serial number. */
export const lineInput = (line: LineDraft): LineInput =>
  line.unitId
    ? { unitId: line.unitId, reason: orNull(line.reason) }
    : {
        itemId: line.itemId,
        description: orNull(line.description),
        serialNumber: orNull(line.serialNumber),
        quantity: line.serialNumber.trim() ? "1" : line.quantity,
        reason: orNull(line.reason),
      };

const emptyLine = (key: number, unitId: string | null = null): LineDraft => ({
  key,
  unitId,
  itemId: null,
  description: "",
  serialNumber: "",
  quantity: "1",
  reason: "",
});

type Draft = {
  customerId: string | null;
  contactId: string | null;
  orderId: string | null;
  siteId: string | null;
  reference: string;
  customerNotes: string;
  internalNotes: string;
  /** Empty on a new return: the Service settings' fee. */
  restockFeePercent: string;
};
const draftOf = (row?: ReturnDetail, unit?: UnitDetail): Draft => ({
  customerId: row?.customer.id ?? unit?.customer.id ?? null,
  contactId: row?.contact?.id ?? null,
  orderId: row?.order?.id ?? null,
  siteId: row?.site?.id ?? null,
  reference: row?.reference ?? "",
  customerNotes: row?.customerNotes ?? "",
  internalNotes: row?.internalNotes ?? "",
  restockFeePercent: row?.restockFeePercent ?? "",
});

/** Only what changed is sent, so two people rarely undo each other. */
function detailChanges(draft: Draft, before: Draft): UpdateReturnInput {
  const input: UpdateReturnInput = {};
  for (const key of [
    "contactId",
    "orderId",
    "siteId",
    "reference",
    "customerNotes",
    "internalNotes",
  ] as const) {
    const value = draft[key]?.trim() || null;
    if (value !== (before[key] || null)) input[key] = value;
  }
  const fee = draft.restockFeePercent.trim();
  if (fee && Number(fee) !== Number(before.restockFeePercent || Number.NaN)) {
    input.restockFeePercent = fee;
  }
  return input;
}

/**
 * Starts a return, or changes one: the lines and the order only while it is a
 * draft, the rest until it is closed.
 */
export function ReturnFormDialog({
  workspaceId,
  row,
  unit,
  customerId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  /** Left out: a new return, which opens when it is saved. */
  row?: ReturnDetail;
  /** A new return starts with this unit. */
  unit?: UnitDetail;
  customerId?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const describe = useDescribeReturnProblem();
  const explain = useReturnError();
  const { canReadSalesOrders } = useWorkspacePermission();
  const apps = useWorkspaceApps(workspaceId);
  const create = useCreateReturn(workspaceId);
  const { update } = useReturnMutations(workspaceId, row?.id ?? "");
  const [draft, setDraft] = useState<Draft>(() => draftOf());
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [error, setError] = useState<string | null>(null);
  const nextKey = useRef(0);
  // The lines as they were, so unchanged ones are not written again.
  const before = useRef("");
  const asked = useAskedSave<ReturnDetail>((caught) =>
    setError(explain(caught)),
  );
  const isDraft = !row || row.status === "draft";
  const withOrders = canReadSalesOrders() && apps.isEnabled("sales");
  const settings = useServiceSettings(workspaceId, open);
  const reasons = settings.data?.returnReasons ?? [];
  const orders = useSalesOrders(
    open && withOrders && isDraft && draft.customerId ? workspaceId : "",
    { customerId: draft.customerId ?? "" },
  );

  const newLine = (unitId?: string) => {
    nextKey.current += 1;
    return emptyLine(nextKey.current, unitId);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens; a refetch must not undo typing
  useEffect(() => {
    if (!open) return;
    const start = draftOf(row, unit);
    setDraft({ ...start, customerId: start.customerId ?? customerId ?? null });
    const startLines = row
      ? row.lines.map((line) => ({
          ...newLine(line.unit?.id),
          itemId: line.item?.id ?? null,
          description: line.description,
          serialNumber: line.serialNumber ?? "",
          quantity: trimZeros(line.quantity),
          reason: line.reason ?? "",
        }))
      : [newLine(unit?.id)];
    setLines(startLines);
    before.current = JSON.stringify(startLines.map(lineInput));
    setError(null);
  }, [open]);

  const set = (patch: Partial<Draft>) =>
    setDraft((current) => ({ ...current, ...patch }));
  const change = (key: number, patch: Partial<LineDraft>) =>
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...patch } : line)),
    );
  const feeTyped = draft.restockFeePercent.trim();
  const feeWrong = feeTyped !== "" && !isFeePercent(feeTyped);
  const ready =
    draft.customerId !== null &&
    !feeWrong &&
    (!isDraft || lines.every(lineReady));
  const orderOptions = (orders.data?.orders ?? [])
    .filter((order) => order.status !== "draft" || order.id === draft.orderId)
    .map((order) => ({ value: order.id, label: order.number }));
  if (
    draft.orderId &&
    !orderOptions.some((option) => option.value === draft.orderId)
  ) {
    orderOptions.unshift({
      value: draft.orderId,
      label: row?.order?.number ?? "",
    });
  }

  const submit = () => {
    const { customerId: customer } = draft;
    if (!customer || !ready) return;
    setError(null);
    const details = detailChanges(draft, draftOf(row));
    const nextLines = lines.map(lineInput);
    const changed = isDraft && JSON.stringify(nextLines) !== before.current;
    void asked.save(async (acknowledgedWarnings) => {
      const saved = row
        ? await update.mutateAsync({
            ...details,
            ...(changed ? { lines: nextLines } : {}),
          })
        : await create.mutateAsync({
            customerId: customer,
            ...details,
            lines: nextLines,
            acknowledgedWarnings,
          });
      toast.success(
        row
          ? t("service:returns.toast.saved")
          : t("service:returns.toast.created", { number: saved.number }),
      );
      onOpenChange(false);
      if (!row) {
        void navigate({
          to: "/dashboard/workspace/$workspaceId/service/returns/$returnId",
          params: { workspaceId, returnId: saved.id },
        });
      }
      return saved;
    });
  };

  return (
    <>
      <FormDialog
        className="sm:max-w-2xl"
        open={open}
        onOpenChange={onOpenChange}
        title={
          row
            ? t("service:returns.form.editTitle", { number: row.number })
            : t("service:returns.form.title")
        }
        description={row ? undefined : t("service:returns.form.description")}
        submitLabel={
          row
            ? t("service:returns.form.save")
            : t("service:returns.form.submit")
        }
        submitDisabled={!ready}
        pending={create.isPending || update.isPending}
        error={error}
        onSubmit={submit}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          {!row && (
            <FormField
              id={id("customer")}
              label={t("service:returns.fields.customer")}
            >
              <CustomerPicker
                id={id("customer")}
                workspaceId={workspaceId}
                value={draft.customerId}
                allowCreate
                disabled={Boolean(unit)}
                onChange={(next) => {
                  set({ customerId: next, contactId: null, orderId: null });
                  // The units of another customer can't come back here.
                  setLines((current) =>
                    current.map((line) => ({ ...line, unitId: null })),
                  );
                }}
              />
            </FormField>
          )}
          <FormField
            id={id("contact")}
            label={t("service:returns.fields.contact")}
          >
            <ContactSelect
              id={id("contact")}
              workspaceId={workspaceId}
              customerId={draft.customerId}
              value={draft.contactId}
              onChange={(contactId) => set({ contactId })}
            />
          </FormField>
          <FormField
            id={id("reference")}
            label={t("service:returns.fields.reference")}
          >
            <Input
              id={id("reference")}
              value={draft.reference}
              maxLength={200}
              autoComplete="off"
              onChange={(event) => set({ reference: event.target.value })}
            />
          </FormField>
          {withOrders && isDraft && (
            <FormField
              id={id("order")}
              label={t("service:returns.fields.order")}
              hint={
                draft.orderId ? t("service:returns.form.orderHint") : undefined
              }
            >
              <OptionSelect
                id={id("order")}
                value={draft.orderId}
                disabled={!draft.customerId}
                noneLabel={t("service:returns.form.noOrder")}
                options={orderOptions}
                onChange={(orderId) => set({ orderId })}
              />
            </FormField>
          )}
          <FormField id={id("site")} label={t("service:returns.fields.site")}>
            <SitePicker
              id={id("site")}
              workspaceId={workspaceId}
              value={draft.siteId}
              noneLabel={t("service:returns.form.noSite")}
              onChange={(siteId) => set({ siteId })}
            />
          </FormField>
        </div>
        {isDraft && (
          <fieldset className="min-w-0 space-y-2">
            <legend className="mb-2 font-medium text-sm">
              {t("service:returns.form.lines")}
            </legend>
            <ul className="space-y-3">
              {lines.map((line, index) => (
                <li
                  key={line.key}
                  className="min-w-0 rounded-md border border-border p-3"
                >
                  <LineFields
                    workspaceId={workspaceId}
                    customerId={draft.customerId}
                    line={line}
                    reasons={reasons}
                    number={index + 1}
                    onChange={(patch) => change(line.key, patch)}
                    onRemove={
                      lines.length > 1
                        ? () =>
                            setLines((current) =>
                              current.filter((entry) => entry.key !== line.key),
                            )
                        : undefined
                    }
                  />
                </li>
              ))}
            </ul>
            {lines.length < MAX_LINES && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setLines((current) => [...current, newLine()])}
              >
                <Plus aria-hidden />
                {t("service:returns.form.addLine")}
              </Button>
            )}
          </fieldset>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id={id("customerNotes")}
            label={t("service:returns.fields.customerNotes")}
            hint={t("service:returns.form.customerNotesHint")}
          >
            <Textarea
              id={id("customerNotes")}
              rows={2}
              maxLength={10_000}
              value={draft.customerNotes}
              onChange={(event) => set({ customerNotes: event.target.value })}
            />
          </FormField>
          <FormField
            id={id("internalNotes")}
            label={t("service:returns.fields.internalNotes")}
            hint={t("service:returns.form.internalNotesHint")}
          >
            <Textarea
              id={id("internalNotes")}
              rows={2}
              maxLength={10_000}
              value={draft.internalNotes}
              onChange={(event) => set({ internalNotes: event.target.value })}
            />
          </FormField>
          {apps.isEnabled("sales") && (
            <FormField
              id={id("restockFee")}
              label={t("service:returns.fields.restockFee")}
              hint={
                feeWrong
                  ? t("service:settings.returns.feeRange")
                  : t("service:returns.form.restockFeeHint")
              }
            >
              <Input
                id={id("restockFee")}
                className="w-28"
                inputMode="decimal"
                maxLength={6}
                value={draft.restockFeePercent}
                placeholder={settings.data?.restockFeePercent ?? "0"}
                aria-invalid={feeWrong || undefined}
                onChange={(event) =>
                  set({ restockFeePercent: event.target.value })
                }
              />
            </FormField>
          )}
        </div>
      </FormDialog>
      <PreflightDialog {...asked.dialogProps} describe={describe} />
    </>
  );
}

function LineFields({
  workspaceId,
  customerId,
  line,
  reasons,
  number,
  onChange,
  onRemove,
}: {
  workspaceId: string;
  customerId: string | null;
  line: LineDraft;
  reasons: readonly string[];
  number: number;
  onChange: (patch: Partial<LineDraft>) => void;
  onRemove?: () => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const { canReadServiceUnits, canReadItems } = useWorkspacePermission();
  const loose = line.unitId === null;
  const serial = line.serialNumber.trim() !== "";
  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <div className="flex items-center justify-between gap-2 sm:col-span-2">
        <span className="text-muted-foreground text-xs">
          {t("service:returns.form.line", { number })}
        </span>
        {onRemove && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t("service:returns.form.removeLine", { number })}
            title={t("service:returns.form.removeLine", { number })}
            onClick={onRemove}
          >
            <Trash2 aria-hidden />
          </Button>
        )}
      </div>
      {canReadServiceUnits() && (
        <FormField
          id={id("unit")}
          label={t("service:returns.fields.unit")}
          className="sm:col-span-2"
        >
          <UnitPicker
            id={id("unit")}
            workspaceId={workspaceId}
            customerId={customerId}
            disabled={!customerId}
            value={line.unitId}
            noneLabel={t("service:returns.form.noUnit")}
            onChange={(unitId) => onChange({ unitId })}
          />
        </FormField>
      )}
      {loose && (
        <>
          {canReadItems() && (
            <FormField id={id("item")} label={t("service:returns.fields.item")}>
              <ServiceItemPicker
                id={id("item")}
                workspaceId={workspaceId}
                value={line.itemId}
                noneLabel={t("service:returns.form.noItem")}
                onChange={(itemId, item) =>
                  onChange({
                    itemId,
                    ...(item && !line.description.trim()
                      ? { description: item.name }
                      : {}),
                  })
                }
              />
            </FormField>
          )}
          <FormField
            id={id("description")}
            label={t("service:returns.fields.description")}
          >
            <Input
              id={id("description")}
              value={line.description}
              maxLength={500}
              autoComplete="off"
              onChange={(event) =>
                onChange({ description: event.target.value })
              }
            />
          </FormField>
          <FormField
            id={id("serial")}
            label={t("service:returns.fields.serialNumber")}
          >
            <Input
              id={id("serial")}
              value={line.serialNumber}
              maxLength={120}
              autoComplete="off"
              onChange={(event) =>
                onChange({ serialNumber: event.target.value })
              }
            />
          </FormField>
          <FormField
            id={id("quantity")}
            label={t("service:returns.fields.quantity")}
            hint={serial ? t("service:returns.form.onePiece") : undefined}
          >
            <QuantityInput
              id={id("quantity")}
              value={serial ? "1" : line.quantity}
              disabled={serial}
              invalid={!serial && !isQuantity(line.quantity)}
              onChange={(quantity) => onChange({ quantity })}
            />
          </FormField>
        </>
      )}
      <FormField
        id={id("reason")}
        label={t("service:returns.fields.reason")}
        className="sm:col-span-2"
      >
        <Input
          id={id("reason")}
          value={line.reason}
          maxLength={1_000}
          autoComplete="off"
          placeholder={t("service:returns.form.reasonPlaceholder")}
          onChange={(event) => onChange({ reason: event.target.value })}
        />
        {reasons.length > 0 && (
          <fieldset
            className="m-0 flex min-w-0 flex-wrap gap-1.5 border-0 p-0 pt-1"
            aria-label={t("service:returns.form.reasonList")}
          >
            {reasons.map((reason) => (
              <Button
                key={reason}
                type="button"
                variant={line.reason === reason ? "secondary" : "outline"}
                size="xs"
                aria-pressed={line.reason === reason}
                onClick={() => onChange({ reason })}
              >
                {reason}
              </Button>
            ))}
          </fieldset>
        )}
      </FormField>
    </div>
  );
}
