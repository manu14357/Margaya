import { Hash, Pencil } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  SettingsEmptyState,
  SettingsGroup,
  SettingsGroupMessage,
  SettingsReadOnlyNotice,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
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
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  NumberSequence,
  UpdateNumberSequenceInput,
} from "@/fetchers/numbering/numbering";
import { useUpdateNumberSequence } from "@/hooks/mutations/numbering/use-update-number-sequence";
import { useNumberSequences } from "@/hooks/queries/numbering/use-numbering";
import { HttpError } from "@/lib/http-error";
import {
  isValidTemplate,
  MAX_COUNTER,
  MAX_PADDING,
  MAX_TEMPLATE_LENGTH,
  MIN_PADDING,
  NUMBER_TOKENS,
  previewNumber,
} from "@/lib/numbering/preview";
import { toast } from "@/lib/toast";

function useSequenceLabel() {
  const { t } = useTranslation();
  return (key: string) => {
    switch (key) {
      case "quality_issue":
        return t("records:numbering.sequences.quality_issue");
      case "maintenance_order":
        return t("records:numbering.sequences.maintenance_order");
      case "gauge":
        return t("records:numbering.sequences.gauge");
      case "drawing":
        return t("records:numbering.sequences.drawing");
      case "item":
        return t("records:numbering.sequences.item");
      case "change_request":
        return t("records:numbering.sequences.change_request");
      case "supplier":
        return t("records:numbering.sequences.supplier");
      case "purchase_order":
        return t("records:numbering.sequences.purchase_order");
      case "rfq":
        return t("records:numbering.sequences.rfq");
      case "supplier_quote":
        return t("records:numbering.sequences.supplier_quote");
      case "inventory_count":
        return t("records:numbering.sequences.inventory_count");
      case "inventory_kanban":
        return t("records:numbering.sequences.inventory_kanban");
      case "inventory_receipt":
        return t("inventory:documents.numbering.receipt");
      case "inventory_shipment":
        return t("inventory:documents.numbering.shipment");
      case "inventory_transfer":
        return t("inventory:documents.numbering.transfer");
      case "inventory_issue":
        return t("inventory:documents.numbering.issue");
      case "work_order":
        return t("records:numbering.sequences.work_order");
      case "operation_batch":
        return t("records:numbering.sequences.operation_batch");
      case "material_request":
        return t("records:numbering.sequences.material_request");
      case "work_instruction":
        return t("records:numbering.sequences.work_instruction");
      case "lot_batch":
        return t("records:numbering.sequences.lot_batch");
      case "lot_serial":
        return t("records:numbering.sequences.lot_serial");
      case "lot_recall":
        return t("records:numbering.sequences.lot_recall");
      case "customer":
        return t("records:numbering.sequences.customer");
      case "sales_quote":
        return t("records:numbering.sequences.sales_quote");
      case "sales_order":
        return t("records:numbering.sequences.sales_order");
      case "sales_invoice":
        return t("records:numbering.sequences.sales_invoice");
      case "service_job":
        return t("records:numbering.sequences.service_job");
      case "service_return":
        return t("records:numbering.sequences.service_return");
      case "service_contract":
        return t("records:numbering.sequences.service_contract");
      case "inventory_adjustment":
        return t("inventory:documents.numbering.adjustment");
      case "inspection_plan":
        return t("records:numbering.sequences.inspection_plan");
      case "inspection_lot":
        return t("records:numbering.sequences.inspection_lot");
      case "controlled_document":
        return t("records:numbering.sequences.controlled_document");
      case "supplier_bill":
        return t("records:numbering.sequences.supplier_bill");
      case "supplier_credit":
        return t("records:numbering.sequences.supplier_credit");
      case "risk":
        return t("records:numbering.sequences.risk");
      case "fmea":
        return t("records:numbering.sequences.fmea");
      case "supplier_car":
        return t("records:numbering.sequences.supplier_car");
      case "supplier_return":
        return t("records:numbering.sequences.supplier_return");
      case "tool":
        return t("records:numbering.sequences.tool");
      default:
        return key;
    }
  };
}

/**
 * Settings → Numbering: the readable numbers of app records (QI-0042). One
 * row per sequence of an app that is on. Counters never reset by period,
 * never cut a long number, and only ever move up.
 */
export function NumberingSettings({
  workspaceId,
  canManage,
  only,
  title,
  description,
}: {
  workspaceId: string;
  canManage: boolean;
  /** Only these sequences, on a module's own settings. */
  only?: readonly string[];
  title?: string;
  description?: string;
}) {
  const { t } = useTranslation();
  const label = useSequenceLabel();
  const sequences = useNumberSequences(canManage ? workspaceId : undefined);
  const update = useUpdateNumberSequence(workspaceId);
  const [editing, setEditing] = useState<NumberSequence | null>(null);

  if (!canManage) {
    return (
      <SettingsReadOnlyNotice>
        {t("records:numbering.readOnly")}
      </SettingsReadOnlyNotice>
    );
  }

  const list = (sequences.data?.sequences ?? []).filter(
    (sequence) => !only || only.includes(sequence.key),
  );

  return (
    <SettingsSection
      title={title ?? t("records:numbering.sectionTitle")}
      description={description ?? t("records:numbering.sectionDescription")}
    >
      {sequences.isLoading ? (
        <SettingsGroup>
          <div className="flex flex-col gap-2 p-4" aria-busy="true">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
          </div>
        </SettingsGroup>
      ) : sequences.isError ? (
        <SettingsGroup>
          <SettingsGroupMessage tone="error">
            {t("records:numbering.loadError")}{" "}
            <Button
              variant="link"
              size="xs"
              onClick={() => sequences.refetch()}
            >
              {t("records:tasks.retry")}
            </Button>
          </SettingsGroupMessage>
        </SettingsGroup>
      ) : list.length === 0 ? (
        <SettingsEmptyState
          icon={<Hash aria-hidden />}
          title={t("records:numbering.emptyTitle")}
          description={t("records:numbering.emptyDescription")}
        />
      ) : (
        <SettingsGroup>
          {list.map((sequence) => (
            <SettingsRow
              key={sequence.key}
              label={label(sequence.key)}
              description={t("records:numbering.nextIs", {
                number: sequence.preview,
              })}
            >
              <Button
                variant="outline"
                size="sm"
                onClick={() => setEditing(sequence)}
                aria-label={t("records:numbering.editLabel", {
                  name: label(sequence.key),
                })}
              >
                <Pencil aria-hidden />
                {t("records:numbering.edit")}
              </Button>
            </SettingsRow>
          ))}
        </SettingsGroup>
      )}
      {editing && (
        <SequenceDialog
          key={editing.key}
          sequence={editing}
          name={label(editing.key)}
          saving={update.isPending}
          onSave={(next, handlers) =>
            update.mutate({ key: editing.key, update: next }, handlers)
          }
          onClose={() => setEditing(null)}
        />
      )}
    </SettingsSection>
  );
}

/** Changes the format and the next number of one sequence. */
export function SequenceDialog({
  sequence,
  name,
  onSave,
  saving,
  onClose,
}: {
  sequence: Pick<NumberSequence, "prefix" | "suffix" | "padding" | "next">;
  name: string;
  onSave: (
    update: UpdateNumberSequenceInput,
    handlers: { onSuccess: () => void; onError: (error: unknown) => void },
  ) => void;
  saving: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [prefix, setPrefix] = useState(sequence.prefix);
  const [suffix, setSuffix] = useState(sequence.suffix);
  const [padding, setPadding] = useState(String(sequence.padding));
  const [next, setNext] = useState(String(sequence.next));

  const paddingValue = Number(padding);
  const nextValue = Number(next);
  const prefixOk = isValidTemplate(prefix);
  const suffixOk = isValidTemplate(suffix);
  const paddingOk =
    Number.isInteger(paddingValue) &&
    paddingValue >= MIN_PADDING &&
    paddingValue <= MAX_PADDING;
  const nextTooLow =
    Number.isSafeInteger(nextValue) && nextValue < sequence.next;
  const nextTooHigh = nextValue > MAX_COUNTER && nextValue !== sequence.next;
  const nextOk = Number.isSafeInteger(nextValue) && !nextTooLow && !nextTooHigh;
  const valid = prefixOk && suffixOk && paddingOk && nextOk;
  const preview = valid
    ? previewNumber({ prefix, suffix, padding: paddingValue }, nextValue)
    : null;

  const save = () => {
    if (!valid) return;
    onSave(
      {
        prefix,
        suffix,
        padding: paddingValue,
        ...(nextValue !== sequence.next ? { next: nextValue } : {}),
      },
      {
        onSuccess: () => {
          toast.success(t("records:numbering.saved"));
          onClose();
        },
        onError: (error) =>
          toast.error(
            error instanceof HttpError && error.status === 409
              ? t("records:numbering.nextMovedOn")
              : t("records:numbering.saveError"),
          ),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {t("records:numbering.dialogTitle", { name })}
            </DialogTitle>
            <DialogDescription>
              {t("records:numbering.dialogDescription", {
                tokens: NUMBER_TOKENS.join(" "),
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="grid gap-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor={`${id}-prefix`}>
                  {t("records:numbering.prefix")}
                </Label>
                <Input
                  id={`${id}-prefix`}
                  value={prefix}
                  maxLength={MAX_TEMPLATE_LENGTH}
                  aria-invalid={!prefixOk || undefined}
                  onChange={(event) => setPrefix(event.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor={`${id}-suffix`}>
                  {t("records:numbering.suffix")}
                </Label>
                <Input
                  id={`${id}-suffix`}
                  value={suffix}
                  maxLength={MAX_TEMPLATE_LENGTH}
                  aria-invalid={!suffixOk || undefined}
                  onChange={(event) => setSuffix(event.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor={`${id}-padding`}>
                  {t("records:numbering.padding")}
                </Label>
                <Input
                  id={`${id}-padding`}
                  type="number"
                  inputMode="numeric"
                  min={MIN_PADDING}
                  max={MAX_PADDING}
                  value={padding}
                  aria-invalid={!paddingOk || undefined}
                  onChange={(event) => setPadding(event.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor={`${id}-next`}>
                  {t("records:numbering.next")}
                </Label>
                <Input
                  id={`${id}-next`}
                  type="number"
                  inputMode="numeric"
                  min={sequence.next}
                  value={next}
                  aria-invalid={!nextOk || undefined}
                  aria-describedby={`${id}-next-hint`}
                  onChange={(event) => setNext(event.target.value)}
                />
              </div>
            </div>
            <p
              id={`${id}-next-hint`}
              className={
                nextTooLow || nextTooHigh
                  ? "text-destructive text-xs"
                  : "text-muted-foreground text-xs"
              }
              role={nextTooLow || nextTooHigh ? "alert" : undefined}
            >
              {nextTooLow
                ? t("records:numbering.nextTooLow", { next: sequence.next })
                : nextTooHigh
                  ? t("records:numbering.nextTooHigh")
                  : t("records:numbering.nextHint")}
            </p>
            {(!prefixOk || !suffixOk) && (
              <p role="alert" className="text-destructive text-xs">
                {t("records:numbering.badTemplate")}
              </p>
            )}
            <div className="rounded-md border border-border bg-muted/40 p-3 text-sm">
              <span className="text-muted-foreground">
                {t("records:numbering.preview")}{" "}
              </span>
              <output className="font-semibold tabular-nums">
                {preview ?? "—"}
              </output>
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" disabled={!valid} loading={saving}>
              {t("records:numbering.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
