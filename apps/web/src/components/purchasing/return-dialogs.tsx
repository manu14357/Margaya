import { addDecimal, compareDecimal } from "@margaya/apps";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { QuantityInput } from "@/components/inventory/pickers";
import { isQuantity } from "@/components/inventory/quantity";
import { LoadError } from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type {
  ReturnableLine,
  SupplierReturn,
  SupplierReturnLineInput,
  SupplierReturnStatus,
} from "@/fetchers/purchasing/returns";
import {
  useReturnableLines,
  useSupplierReturnActions,
} from "@/hooks/queries/purchasing/use-supplier-returns";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { useOrderError } from "./order-ui";
import { PriceInput } from "./price";
import { FormDialog } from "./quote-forms";
import { trimZeros } from "./quote-ui";

// Choosing what goes back to a supplier: an order's posted receipt lines,
// each with what may still go back. Starting a return and changing a draft
// return's lines share the dialog.

export type ReturnDraft = { quantity: string; reason: string };

/**
 * The lines to send: those with a quantity, each with its own reason or the
 * one for all. Null while a quantity or a reason is missing.
 */
export function returnLineInputs(
  drafts: Readonly<Record<string, ReturnDraft>>,
  reasonForAll: string,
): SupplierReturnLineInput[] | null {
  const lines: SupplierReturnLineInput[] = [];
  for (const [receiptLineId, draft] of Object.entries(drafts)) {
    if (draft.quantity.trim() === "") continue;
    const reason = draft.reason.trim() || reasonForAll.trim();
    if (!isQuantity(draft.quantity) || !reason) return null;
    lines.push({ receiptLineId, quantity: draft.quantity, reason });
  }
  return lines.length > 0 ? lines : null;
}

export function useReturnStatusLabels(): Record<SupplierReturnStatus, string> {
  const { t } = useTranslation();
  return {
    draft: t("purchasing:returns.status.draft"),
    shipped: t("purchasing:returns.status.shipped"),
    cancelled: t("purchasing:returns.status.cancelled"),
  };
}

const RETURN_DOT: Record<SupplierReturnStatus, string> = {
  draft: "bg-(--status-backlog)",
  shipped: "bg-(--status-completed)",
  cancelled: "bg-(--status-cancelled)",
};

export function ReturnStatusBadge({
  status,
}: {
  status: SupplierReturnStatus;
}) {
  const labels = useReturnStatusLabels();
  return (
    <Badge variant="outline" className="gap-1.5 font-medium">
      <span
        aria-hidden
        className={cn("size-1.5 rounded-full", RETURN_DOT[status])}
      />
      {labels[status]}
    </Badge>
  );
}

/** Starts a return from an order, or sets a draft return's lines. */
export function ReturnLinesDialog({
  workspaceId,
  orderId,
  existing,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  orderId: string;
  /** A draft return whose lines are changed; left out: a new return. */
  existing?: SupplierReturn;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const navigate = useNavigate();
  const explain = useOrderError();
  const returnable = useReturnableLines(workspaceId, orderId, open);
  const { create, lines: setLines } = useSupplierReturnActions(workspaceId);
  const [drafts, setDrafts] = useState<Record<string, ReturnDraft>>({});
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on open only
  useEffect(() => {
    if (!open) return;
    setError(null);
    setReason(existing?.reason ?? "");
    setDrafts(
      Object.fromEntries(
        (existing?.lines ?? []).flatMap((line) =>
          line.receiptLineId
            ? [
                [
                  line.receiptLineId,
                  { quantity: line.quantity, reason: line.reason },
                ],
              ]
            : [],
        ),
      ),
    );
  }, [open]);

  const rows = returnable.data?.lines ?? [];
  // A draft's own lines hold their quantity; here it may be used again.
  const left = (line: ReturnableLine) =>
    addDecimal(
      line.returnable,
      existing?.lines.find((own) => own.receiptLineId === line.receiptLineId)
        ?.quantity ?? "0",
    );
  const lines = returnLineInputs(drafts, reason);

  const submit = () => {
    if (!lines) return;
    setError(null);
    const onError = (caught: unknown) => setError(explain(caught));
    if (existing) {
      setLines.mutate(
        { returnId: existing.id, lines },
        { onSuccess: () => onOpenChange(false), onError },
      );
      return;
    }
    create.mutate(
      { purchaseOrderId: orderId, reason: reason.trim() || null, lines },
      {
        onSuccess: (created) => {
          toast.success(
            t("purchasing:returns.created", { number: created.number }),
          );
          onOpenChange(false);
          void navigate({
            to: "/dashboard/workspace/$workspaceId/purchasing/returns/$returnId",
            params: { workspaceId, returnId: created.id },
          });
        },
        onError,
      },
    );
  };

  const change = (id: string, patch: Partial<ReturnDraft>) =>
    setDrafts((current) => ({
      ...current,
      [id]: { ...(current[id] ?? { quantity: "", reason: "" }), ...patch },
    }));

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      className="sm:max-w-2xl"
      title={
        existing
          ? t("purchasing:returns.linesTitle", { number: existing.number })
          : t("purchasing:returns.newTitle")
      }
      description={t("purchasing:returns.newDescription")}
      submitLabel={
        existing
          ? t("purchasing:returns.saveLines")
          : t("purchasing:returns.start")
      }
      submitDisabled={!lines}
      pending={create.isPending || setLines.isPending}
      error={error}
      onSubmit={submit}
    >
      <div className="grid gap-4">
        <div className="grid gap-1.5">
          <Label htmlFor={`${base}-reason`}>
            {t("purchasing:returns.reason")}
          </Label>
          <Input
            id={`${base}-reason`}
            maxLength={200}
            value={reason}
            placeholder={t("purchasing:returns.reasonPlaceholder")}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
        {returnable.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : returnable.isError ? (
          <LoadError onRetry={() => void returnable.refetch()} />
        ) : rows.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {t("purchasing:returns.nothingReceived")}
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
            {rows.map((line) => {
              const draft = drafts[line.receiptLineId];
              const most = left(line);
              const none = compareDecimal(most, "0") <= 0;
              return (
                <li
                  key={line.receiptLineId}
                  className="grid gap-2 px-3 py-2 sm:grid-cols-[minmax(0,1fr)_7rem_minmax(0,12rem)] sm:items-center"
                >
                  <span className="flex min-w-0 flex-col text-sm">
                    <span className="truncate font-medium">
                      {line.itemNumber}{" "}
                      <span className="font-normal text-muted-foreground">
                        {line.itemName}
                      </span>
                    </span>
                    <span className="text-muted-foreground text-xs">
                      {t("purchasing:returns.receivedLine", {
                        document: line.documentNumber,
                        received: line.received,
                        left: most,
                        unit: line.unitCode ?? "",
                      })}
                    </span>
                  </span>
                  <QuantityInput
                    label={t("purchasing:returns.quantityFor", {
                      item: line.itemNumber,
                    })}
                    value={draft?.quantity ?? ""}
                    unitCode={line.unitCode}
                    placeholder="0"
                    disabled={none}
                    onChange={(quantity) =>
                      change(line.receiptLineId, { quantity })
                    }
                  />
                  <Input
                    aria-label={t("purchasing:returns.reasonFor", {
                      item: line.itemNumber,
                    })}
                    maxLength={200}
                    placeholder={t("purchasing:returns.lineReasonPlaceholder")}
                    value={draft?.reason ?? ""}
                    disabled={none}
                    onChange={(event) =>
                      change(line.receiptLineId, {
                        reason: event.target.value,
                      })
                    }
                  />
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </FormDialog>
  );
}

const DETAILS = [
  "reason",
  "supplierRma",
  "carrier",
  "trackingNumber",
  "notes",
] as const;
type Details = Record<(typeof DETAILS)[number], string>;

/** The supplier's RMA number, the carrier, tracking and notes. */
export function ReturnDetailsDialog({
  workspaceId,
  value,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  value: SupplierReturn;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const explain = useOrderError();
  const { update } = useSupplierReturnActions(workspaceId);
  const read = (): Details => ({
    reason: value.reason ?? "",
    supplierRma: value.supplierRma ?? "",
    carrier: value.carrier ?? "",
    trackingNumber: value.trackingNumber ?? "",
    notes: value.notes ?? "",
  });
  const [draft, setDraft] = useState<Details>(read);
  const [error, setError] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on open only
  useEffect(() => {
    if (!open) return;
    setError(null);
    setDraft(read());
  }, [open]);
  const labels: Details = {
    reason: t("purchasing:returns.reason"),
    supplierRma: t("purchasing:returns.rma"),
    carrier: t("purchasing:returns.carrier"),
    trackingNumber: t("purchasing:returns.tracking"),
    notes: t("purchasing:returns.notes"),
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("purchasing:returns.detailsTitle", { number: value.number })}
      submitLabel={t("purchasing:returns.save")}
      pending={update.isPending}
      error={error}
      onSubmit={() => {
        const patch = Object.fromEntries(
          DETAILS.map((key) => [key, draft[key].trim() || null]),
        );
        update.mutate(
          { returnId: value.id, ...patch },
          {
            onSuccess: () => onOpenChange(false),
            onError: (caught) => setError(explain(caught)),
          },
        );
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {DETAILS.map((key) => {
          const field = {
            id: `${base}-${key}`,
            value: draft[key],
            onChange: (event: { target: { value: string } }) => {
              const next = event.target.value;
              setDraft((current) => ({ ...current, [key]: next }));
            },
          };
          return (
            <div
              key={key}
              className={
                key === "reason" || key === "notes"
                  ? "grid gap-1.5 sm:col-span-2"
                  : "grid gap-1.5"
              }
            >
              <Label htmlFor={field.id}>{labels[key]}</Label>
              {key === "notes" ? (
                <Textarea {...field} rows={3} maxLength={2000} />
              ) : (
                <Input {...field} maxLength={200} />
              )}
            </div>
          );
        })}
      </div>
    </FormDialog>
  );
}

/** What the supplier keeps for taking the goods back; empty clears it. */
export function RestockingFeeDialog({
  workspaceId,
  value,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  value: SupplierReturn;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const explain = useOrderError();
  const { update } = useSupplierReturnActions(workspaceId);
  const [fee, setFee] = useState("");
  const [error, setError] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on open only
  useEffect(() => {
    if (!open) return;
    setError(null);
    setFee(value.restockingFee ? trimZeros(value.restockingFee) : "");
  }, [open]);
  const invalid = fee.trim() !== "" && !/^\d+(\.\d{1,4})?$/.test(fee.trim());
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("purchasing:returns.fee.title", { number: value.number })}
      description={t("purchasing:returns.fee.description")}
      submitLabel={t("purchasing:returns.save")}
      submitDisabled={invalid}
      pending={update.isPending}
      error={error}
      onSubmit={() =>
        update.mutate(
          { returnId: value.id, restockingFee: fee.trim() || null },
          {
            onSuccess: () => onOpenChange(false),
            onError: (caught) => setError(explain(caught)),
          },
        )
      }
    >
      <div className="grid gap-1.5">
        <Label htmlFor={`${base}-fee`}>
          {t("purchasing:returns.fee.label")}
        </Label>
        <PriceInput
          id={`${base}-fee`}
          value={fee}
          currency={value.currency}
          invalid={invalid}
          onChange={setFee}
        />
      </div>
    </FormDialog>
  );
}
