import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { AddressSelect } from "@/components/customers/customer-parts";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { useCustomerError } from "@/components/customers/customer-ui";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { UnitDetail } from "@/fetchers/service/units";
import type { UnitMutations } from "@/hooks/mutations/service/use-unit-mutations";
import { useAssets } from "@/hooks/queries/asset-register/use-assets";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";

type DialogProps = { open: boolean; onOpenChange: (open: boolean) => void };

/** Passes a unit to another customer; its history goes with it. */
export function MoveUnitDialog({
  workspaceId,
  unit,
  move,
  open,
  onOpenChange,
}: DialogProps & {
  workspaceId: string;
  unit: UnitDetail;
  move: UnitMutations["move"];
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const explain = useCustomerError();
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [siteId, setSiteId] = useState<string | null>(null);
  const [movedOn, setMovedOn] = useState("");
  const [restart, setRestart] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setCustomerId(null);
    setSiteId(null);
    setMovedOn("");
    setRestart(false);
    setNote("");
    setError(null);
  }, [open]);
  const same = customerId === unit.customer.id;

  const submit = async () => {
    if (!customerId) return;
    setError(null);
    try {
      const moved = await move.mutateAsync({
        customerId,
        customerSiteId: siteId,
        ...(movedOn ? { movedOn } : {}),
        ...(restart ? { restartWarranty: true } : {}),
        note: orNull(note),
      });
      toast.success(
        t("service:units.toast.moved", { customer: moved.customer.name }),
      );
      onOpenChange(false);
    } catch (caught) {
      setError(explain(caught, t("service:units.saveError")));
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("service:units.move.title")}
      description={t("service:units.move.description", {
        customer: unit.customer.name,
      })}
      submitLabel={t("service:units.move.submit")}
      submitDisabled={!customerId || same}
      pending={move.isPending}
      error={error}
      onSubmit={() => void submit()}
    >
      <FormField
        id={id("customer")}
        label={t("service:units.move.customer")}
        hint={same ? t("service:units.move.same") : undefined}
      >
        <CustomerPicker
          id={id("customer")}
          workspaceId={workspaceId}
          value={customerId}
          allowCreate
          invalid={same}
          onChange={(next) => {
            setCustomerId(next);
            setSiteId(null);
          }}
        />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id={id("site")} label={t("service:units.fields.address")}>
          <AddressSelect
            id={id("site")}
            workspaceId={workspaceId}
            customerId={customerId}
            value={siteId}
            onChange={setSiteId}
          />
        </FormField>
        <FormField
          id={id("date")}
          label={t("service:units.move.date")}
          hint={t("service:units.move.dateHint")}
        >
          <Input
            id={id("date")}
            type="date"
            value={movedOn}
            onChange={(event) => setMovedOn(event.target.value)}
          />
        </FormField>
      </div>
      <div className="flex items-start gap-3">
        <Switch
          id={id("restart")}
          checked={restart}
          onCheckedChange={setRestart}
        />
        <label htmlFor={id("restart")} className="min-w-0 text-sm">
          <span className="block font-medium">
            {t("service:units.move.restart")}
          </span>
          <span className="block text-muted-foreground text-xs">
            {t("service:units.move.restartHint")}
          </span>
        </label>
      </div>
      <FormField id={id("note")} label={t("service:units.move.note")}>
        <Textarea
          id={id("note")}
          rows={2}
          maxLength={500}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** Takes a unit out of use; a reason goes in its history. */
export function RetireUnitDialog({
  unit,
  status,
  open,
  onOpenChange,
}: DialogProps & { unit: UnitDetail; status: UnitMutations["status"] }) {
  const { t } = useTranslation();
  const reasonId = useId();
  const explain = useCustomerError();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setReason("");
    setError(null);
  }, [open]);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("service:units.retire.title", { name: unit.name })}
      description={t("service:units.retire.description")}
      submitLabel={t("service:units.actions.retire")}
      submitDisabled={!reason.trim()}
      destructive
      pending={status.isPending}
      error={error}
      onSubmit={() => {
        setError(null);
        status.mutate(
          { status: "retired", reason: reason.trim() },
          {
            onSuccess: () => {
              toast.success(t("service:units.toast.retired"));
              onOpenChange(false);
            },
            onError: (caught) =>
              setError(explain(caught, t("service:units.saveError"))),
          },
        );
      }}
    >
      <FormField id={reasonId} label={t("service:units.retire.reason")}>
        <Textarea
          id={reasonId}
          rows={2}
          maxLength={500}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** Gives a unit an asset, new or there already, so it can have a label. */
export function UnitAssetDialog({
  workspaceId,
  unit,
  giveAsset,
  open,
  onOpenChange,
  onDone,
}: DialogProps & {
  workspaceId: string;
  unit: UnitDetail;
  giveAsset: UnitMutations["giveAsset"];
  /** After it was given: the label comes next. */
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const explain = useCustomerError();
  const { canCreateAssets } = useWorkspacePermission();
  const assets = useAssets(workspaceId, {}, open);
  const [assetId, setAssetId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setAssetId(null);
    setCode("");
    setError(null);
  }, [open]);
  const options = (assets.data?.items ?? [])
    .filter((asset) => asset.kind === "asset" && asset.status !== "retired")
    .map((asset) => ({
      value: asset.id,
      label: `${asset.code} · ${asset.name}`,
    }));
  const isNew = assetId === null;
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("service:units.asset.title")}
      description={t("service:units.asset.description")}
      submitLabel={t("service:units.asset.submit")}
      submitDisabled={isNew && !canCreateAssets()}
      pending={giveAsset.isPending}
      error={error}
      onSubmit={() => {
        setError(null);
        giveAsset.mutate(
          isNew
            ? { ...(code.trim() ? { code: code.trim() } : {}) }
            : { registerItemId: assetId },
          {
            onSuccess: () => {
              onOpenChange(false);
              onDone();
            },
            onError: (caught) =>
              setError(explain(caught, t("service:units.saveError"))),
          },
        );
      }}
    >
      <FormField
        id={`${baseId}-asset`}
        label={t("service:units.asset.which")}
        hint={
          isNew && !canCreateAssets()
            ? t("service:units.asset.noRight")
            : undefined
        }
      >
        <OptionSelect
          id={`${baseId}-asset`}
          value={assetId}
          noneLabel={t("service:units.asset.new")}
          options={options}
          onChange={setAssetId}
        />
      </FormField>
      {isNew && (
        <FormField
          id={`${baseId}-code`}
          label={t("service:units.asset.code")}
          hint={t("service:units.asset.codeHint")}
        >
          <Input
            id={`${baseId}-code`}
            value={code}
            maxLength={64}
            autoComplete="off"
            className="font-mono"
            placeholder={unit.serialNumber ?? undefined}
            onChange={(event) => setCode(event.target.value)}
          />
        </FormField>
      )}
    </FormDialog>
  );
}
