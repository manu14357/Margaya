import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import { useAskedSave } from "@/components/customers/customer-ui";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import { BinPicker } from "@/components/inventory/pickers";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type {
  DecideLineInput,
  Disposition,
  GoodsTo,
  ReturnDetail,
  ReturnLine,
  SendBackInput,
} from "@/fetchers/service/returns";
import type { ReturnMutations } from "@/hooks/mutations/service/use-return-mutations";
import { useStockReasons } from "@/hooks/queries/inventory/use-documents";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { useRepairProject } from "./repair-project";
import {
  DISPOSITIONS,
  useDescribeReturnProblem,
  useDispositionLabels,
  useGoodsLabels,
  useReturnError,
} from "./return-ui";
import { joined } from "./unit-ui";

type LineDialogProps = {
  workspaceId: string;
  row: ReturnDetail;
  /** The line asked about; null closes the dialog. */
  line: ReturnLine | null;
  onClose: () => void;
};

/** The last line stays readable while its dialog closes. */
function useLast<T>(value: T | null): T | null {
  const [last, setLast] = useState(value);
  useEffect(() => {
    if (value) setLast(value);
  }, [value]);
  return value ?? last;
}

/** Restocking and scrapping say where the goods go; the rest has to ask. */
const GOODS_OF: Partial<Record<Disposition, GoodsTo>> = {
  restock: "stock",
  scrap: "scrap",
};

/** What happens with one line that came in. */
export function DecideLineDialog({
  workspaceId,
  row,
  line: current,
  decide,
  onClose,
}: LineDialogProps & { decide: ReturnMutations["decide"] }) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const labels = useDispositionLabels();
  const goodsLabels = useGoodsLabels();
  const format = useFormatQuantity();
  const describe = useDescribeReturnProblem();
  const explain = useReturnError();
  const { canCreateServiceJobs, canMoveStock, canAdjustStock } =
    useWorkspacePermission();
  const line = useLast(current);
  const open = current !== null;
  const [disposition, setDisposition] = useState<Disposition>("repair");
  const [goodsTo, setGoodsTo] = useState<GoodsTo>("stock");
  const [binId, setBinId] = useState<string | null>(null);
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submission = useSubmissionKey();
  const asked = useAskedSave<ReturnDetail>((caught) =>
    setError(explain(caught)),
  );
  // With Inventory on, the server needs stock:adjust to scrap and
  // stock:move for the other answers that aren't a repair.
  const choices = DISPOSITIONS.filter((value) =>
    value === "repair"
      ? canCreateServiceJobs()
      : !row.inventoryOn ||
        (value === "scrap" ? canAdjustStock() : canMoveStock()),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new line starts over
  useEffect(() => {
    if (!open) return;
    submission.settle();
    setDisposition(choices[0] ?? "replace");
    setGoodsTo("stock");
    setBinId(null);
    setReasonId(null);
    setNote("");
    setError(null);
  }, [current?.id]);

  const onHold = (line?.goodsChoices.length ?? 0) > 0;
  const stocked =
    row.inventoryOn && line?.item != null && line.item.tracking !== "none";
  const asksGoods =
    onHold && disposition !== "repair" && !GOODS_OF[disposition];
  const goods: GoodsTo | undefined =
    GOODS_OF[disposition] ?? (asksGoods ? goodsTo : undefined);
  const asksBin = goods === "stock" && stocked;
  const asksReason = goods === "scrap" && onHold;
  const reasons = useStockReasons(workspaceId, open && asksReason);
  const project = useRepairProject(workspaceId, open, disposition === "repair");
  const hints: Record<Disposition, string> = {
    repair: t("service:returns.decide.hints.repair"),
    replace: t("service:returns.decide.hints.replace"),
    credit: t("service:returns.decide.hints.credit"),
    restock: t("service:returns.decide.hints.restock"),
    scrap: t("service:returns.decide.hints.scrap"),
    no_action: t("service:returns.decide.hints.no_action"),
  };

  const submit = () => {
    if (!line) return;
    setError(null);
    const what: Omit<
      DecideLineInput,
      "acknowledgedWarnings" | "idempotencyKey"
    > = {
      disposition,
      note: orNull(note),
      ...(asksGoods ? { goods: goodsTo } : {}),
      ...(asksBin ? { binId } : {}),
      ...(asksReason ? { reasonId } : {}),
      ...project.input,
    };
    void asked.save(async (acknowledgedWarnings) => {
      const saved = await decide.mutateAsync({
        lineId: line.id,
        input: {
          ...what,
          acknowledgedWarnings,
          idempotencyKey: submission.keyFor(JSON.stringify([line.id, what])),
        },
      });
      toast.success(t("service:returns.toast.decided"));
      onClose();
      return saved;
    });
  };

  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={(next) => !next && onClose()}
        title={t("service:returns.decide.title")}
        description={line ? joined(line.description, line.serialNumber) : ""}
        submitLabel={t("service:returns.decide.submit")}
        submitDisabled={!project.ready}
        pending={decide.isPending}
        error={error}
        onSubmit={submit}
      >
        <FormField
          id={id("what")}
          label={t("service:returns.decide.what")}
          hint={hints[disposition]}
        >
          <OptionSelect
            id={id("what")}
            value={disposition}
            options={choices.map((value) => ({ value, label: labels[value] }))}
            onChange={(value) =>
              setDisposition(
                DISPOSITIONS.find((entry) => entry === value) ?? "repair",
              )
            }
          />
        </FormField>
        {project.field}
        {asksGoods && line && (
          <FormField
            id={id("goods")}
            label={t("service:returns.decide.goods")}
            hint={t("service:returns.decide.onHold", {
              quantity: format(line.onHold, line.item?.unit ?? null),
            })}
          >
            <OptionSelect
              id={id("goods")}
              value={goodsTo}
              options={line.goodsChoices.map((value) => ({
                value,
                label: goodsLabels[value],
              }))}
              onChange={(value) =>
                setGoodsTo(
                  line.goodsChoices.find((entry) => entry === value) ?? "stock",
                )
              }
            />
          </FormField>
        )}
        {asksBin && (
          <FormField
            id={id("bin")}
            label={t("service:returns.decide.location")}
            hint={
              row.site ? undefined : t("service:returns.decide.locationNoSite")
            }
          >
            <BinPicker
              id={id("bin")}
              workspaceId={workspaceId}
              siteId={row.site?.id ?? null}
              itemId={line?.item?.id}
              unitCode={line?.item?.unit}
              noneLabel={t("service:returns.decide.usualLocation")}
              value={binId}
              onChange={setBinId}
            />
          </FormField>
        )}
        {asksReason && (
          <FormField
            id={id("reason")}
            label={t("service:returns.decide.reason")}
          >
            <OptionSelect
              id={id("reason")}
              value={reasonId}
              noneLabel={t("service:returns.decide.noReason")}
              options={(reasons.data?.reasons ?? [])
                .filter((reason) => reason.active)
                .map((reason) => ({ value: reason.id, label: reason.name }))}
              onChange={setReasonId}
            />
          </FormField>
        )}
        {disposition !== "repair" && (
          <FormField
            id={id("note")}
            label={
              disposition === "replace"
                ? t("service:returns.decide.replaceNote")
                : disposition === "credit"
                  ? t("service:returns.decide.creditNote")
                  : t("service:returns.decide.note")
            }
          >
            <Input
              id={id("note")}
              value={note}
              maxLength={1_000}
              autoComplete="off"
              onChange={(event) => setNote(event.target.value)}
            />
          </FormField>
        )}
      </FormDialog>
      <PreflightDialog {...asked.dialogProps} describe={describe} />
    </>
  );
}

/** A repaired product leaves for the customer again. */
export function SendBackDialog({
  line: current,
  sendBack,
  onClose,
}: Pick<LineDialogProps, "line" | "onClose"> & {
  sendBack: ReturnMutations["sendBack"];
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const describe = useDescribeReturnProblem();
  const explain = useReturnError();
  const line = useLast(current);
  const open = current !== null;
  const [carrier, setCarrier] = useState("");
  const [tracking, setTracking] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submission = useSubmissionKey();
  const asked = useAskedSave<ReturnDetail>((caught) =>
    setError(explain(caught)),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new line starts over
  useEffect(() => {
    if (!open) return;
    submission.settle();
    setCarrier("");
    setTracking("");
    setError(null);
  }, [current?.id]);

  const submit = () => {
    if (!line) return;
    setError(null);
    const what: SendBackInput = {
      carrier: orNull(carrier),
      trackingNumber: orNull(tracking),
    };
    void asked.save(async (acknowledgedWarnings) => {
      const saved = await sendBack.mutateAsync({
        lineId: line.id,
        input: {
          ...what,
          acknowledgedWarnings,
          idempotencyKey: submission.keyFor(JSON.stringify([line.id, what])),
        },
      });
      toast.success(t("service:returns.toast.sentBack"));
      onClose();
      return saved;
    });
  };

  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={(next) => !next && onClose()}
        title={t("service:returns.sendBack.title")}
        description={line ? joined(line.description, line.serialNumber) : ""}
        submitLabel={t("service:returns.sendBack.submit")}
        pending={sendBack.isPending}
        error={error}
        onSubmit={submit}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id={`${baseId}-carrier`}
            label={t("service:returns.sendBack.carrier")}
          >
            <Input
              id={`${baseId}-carrier`}
              value={carrier}
              maxLength={200}
              autoComplete="off"
              onChange={(event) => setCarrier(event.target.value)}
            />
          </FormField>
          <FormField
            id={`${baseId}-tracking`}
            label={t("service:returns.sendBack.tracking")}
          >
            <Input
              id={`${baseId}-tracking`}
              value={tracking}
              maxLength={200}
              autoComplete="off"
              onChange={(event) => setTracking(event.target.value)}
            />
          </FormField>
        </div>
      </FormDialog>
      <PreflightDialog {...asked.dialogProps} describe={describe} />
    </>
  );
}

/** Nothing comes back after all; the reason stays on the return. */
export function CancelReturnDialog({
  row,
  cancel,
  open,
  onOpenChange,
}: {
  row: ReturnDetail;
  cancel: ReturnMutations["cancel"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const reasonId = useId();
  const explain = useReturnError();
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
      title={t("service:returns.cancel.title", { number: row.number })}
      description={t("service:returns.cancel.description")}
      submitLabel={t("service:returns.actions.cancel")}
      dismissLabel={t("service:returns.cancel.keep")}
      submitDisabled={!reason.trim()}
      destructive
      pending={cancel.isPending}
      error={error}
      onSubmit={() => {
        setError(null);
        cancel.mutate(reason.trim(), {
          onSuccess: () => {
            toast.success(t("service:returns.toast.cancelled"));
            onOpenChange(false);
          },
          onError: (caught) => setError(explain(caught)),
        });
      }}
    >
      <FormField id={reasonId} label={t("service:returns.cancel.reason")}>
        <Textarea
          id={reasonId}
          rows={2}
          maxLength={1_000}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}
