import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  StockDocument,
  StockDocumentLine,
} from "@/fetchers/inventory/documents";
import { useDocumentActions } from "@/hooks/mutations/inventory/use-document-mutations";
import { toast } from "@/lib/toast";
import {
  type KnownLot,
  KnownLotsField,
  knownLotInputs,
  type LotLine,
} from "../lots/lot-fields";
import { OptionSelect } from "../maintenance/maintenance-common";
import { FormField, ReasonSelect, useHasReasons } from "./document-fields";
import {
  NoteField,
  PostingDateField,
  StepDialog,
  type StepProps,
  useStep,
} from "./document-step";
import { BinPicker, QuantityInput } from "./pickers";
import { isQuantity, useFormatQuantity } from "./quantity";

// The steps that act on a whole stock document. Steps about one line are in
// line-dialogs.tsx.

export function usePostLabel() {
  const { t } = useTranslation();
  return (document: Pick<StockDocument, "kind" | "toSite" | "status">) => {
    switch (document.kind) {
      case "receipt":
        return t("inventory:documents.actions.postReceipt");
      case "shipment":
        return t("inventory:documents.actions.postShipment");
      case "adjustment":
        return t("inventory:documents.actions.postAdjustment");
      case "transfer":
        if (document.toSite) return t("inventory:documents.actions.ship");
        return document.status === "in_transit"
          ? t("inventory:documents.actions.moveRest")
          : t("inventory:documents.actions.moveAll");
      // Posted by its work order, never from here.
      case "issue":
        return t("inventory:documents.kind.issue");
    }
  };
}

export function PostDialog({
  workspaceId,
  document,
  open,
  onOpenChange,
}: StepProps) {
  const { t } = useTranslation();
  const label = usePostLabel()(document);
  const { post } = useDocumentActions(workspaceId, document.id);
  const step = useStep(workspaceId, open, onOpenChange);
  const [date, setDate] = useState("");
  useEffect(() => {
    if (open) setDate("");
  }, [open]);
  const count = document.lines.filter((line) => !line.moved).length;
  const description = {
    receipt: t("inventory:documents.post.receipt", { count }),
    shipment: t("inventory:documents.post.shipment", { count }),
    adjustment: t("inventory:documents.post.adjustment", { count }),
    transfer: document.toSite
      ? t("inventory:documents.post.ship", {
          count,
          site: document.toSite.name,
        })
      : t("inventory:documents.post.move", { count }),
    issue: "",
  }[document.kind];
  return (
    <StepDialog
      open={open}
      onOpenChange={onOpenChange}
      title={label}
      description={description}
      submitLabel={label}
      step={step}
      onSubmit={() =>
        step.send(
          (acknowledgedWarnings) =>
            post.mutateAsync({
              postingDate: date || undefined,
              acknowledgedWarnings,
              idempotencyKey: step.keyFor(date),
            }),
          () => {
            toast.success(
              document.toSite
                ? t("inventory:documents.toast.shipped", {
                    number: document.number,
                  })
                : t("inventory:documents.toast.posted", {
                    number: document.number,
                  }),
            );
            onOpenChange(false);
          },
        )
      }
    >
      <PostingDateField value={date} onChange={setDate} />
    </StepDialog>
  );
}

export function VoidDialog({
  workspaceId,
  document,
  open,
  onOpenChange,
}: StepProps) {
  const { t } = useTranslation();
  const { voidIt } = useDocumentActions(workspaceId, document.id);
  const step = useStep(workspaceId, open, onOpenChange);
  const [reason, setReason] = useState("");
  useEffect(() => {
    if (open) setReason("");
  }, [open]);
  return (
    <StepDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("inventory:documents.void.title", { number: document.number })}
      description={t("inventory:documents.void.description")}
      submitLabel={t("inventory:documents.void.submit")}
      destructive
      ready={Boolean(reason.trim())}
      step={step}
      onSubmit={() =>
        step.send(
          () =>
            voidIt.mutateAsync({
              reason: reason.trim(),
              idempotencyKey: step.keyFor(reason),
            }),
          () => {
            toast.success(
              t("inventory:documents.toast.voided", {
                number: document.number,
              }),
            );
            onOpenChange(false);
          },
        )
      }
    >
      <NoteField
        label={t("inventory:documents.void.reason")}
        value={reason}
        onChange={setReason}
      />
    </StepDialog>
  );
}

type Row = { quantity: string; binId: string | null; lots?: LotLine[] };
type Rows = Record<string, Row>;

/** One quantity and one location per line; an empty quantity skips it. */
function LineRows({
  workspaceId,
  siteId,
  lines,
  lotsOf,
  leftText,
  rows,
  onChange,
}: {
  workspaceId: string;
  siteId: string | null;
  lines: readonly StockDocumentLine[];
  lotsOf: LotsOf;
  leftText: (line: StockDocumentLine) => string;
  rows: Readonly<Rows>;
  onChange: (lineId: string, row: Row) => void;
}) {
  const { t } = useTranslation();
  return (
    <ul className="flex flex-col divide-y divide-border/60 rounded-md border border-border">
      {lines.map((line) => {
        const row = rows[line.id] ?? { quantity: "", binId: null };
        const name = line.item?.name ?? "";
        return (
          <li key={line.id} className="flex flex-col gap-2 px-3 py-2.5">
            <div className="flex min-w-0 items-baseline justify-between gap-3">
              <span className="min-w-0 truncate font-medium text-sm">
                {name}
              </span>
              <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                {leftText(line)}
              </span>
            </div>
            <div className="grid gap-2 min-[480px]:grid-cols-[9rem_minmax(0,1fr)]">
              <QuantityInput
                value={row.quantity}
                onChange={(quantity) => onChange(line.id, { ...row, quantity })}
                unitCode={line.item?.unit}
                decimals={line.item?.decimals}
                label={t("inventory:documents.line.quantityOf", { name })}
              />
              <BinPicker
                label={t("inventory:documents.line.toOf", { name })}
                workspaceId={workspaceId}
                siteId={siteId}
                value={row.binId}
                noneLabel={t("inventory:documents.line.noBin")}
                onChange={(binId) => onChange(line.id, { ...row, binId })}
              />
            </div>
            {line.item && (
              <KnownLotsField
                lots={lotsOf(line)}
                serial={line.item.tracking === "serial"}
                unit={{ code: line.item.unit, decimals: line.item.decimals }}
                quantity={row.quantity}
                value={row.lots ?? []}
                onChange={(lots) => onChange(line.id, { ...row, lots })}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

type LotsOf = (line: StockDocumentLine) => KnownLot[];

/** Lots of a line that still have something in that step. */
const lotsWith =
  (left: "inTransit" | "leftToPutAway"): LotsOf =>
  (line) =>
    line.lots.flatMap(({ lot, number, [left]: rest }) =>
      lot && isQuantity(rest ?? "")
        ? [{ lotId: lot.id, number: lot.number ?? number, left: rest ?? "" }]
        : [],
    );
const onTheWay = lotsWith("inTransit");
const toPutAway = lotsWith("leftToPutAway");

/** The rows with a quantity, and whether each says which lots it is. */
function filled(
  rows: Readonly<Rows>,
  lines: readonly StockDocumentLine[],
  lotsOf: LotsOf,
) {
  const entries = lines.flatMap((line) => {
    const row = rows[line.id];
    if (!row || !isQuantity(row.quantity)) return [];
    const { ready, lots } = knownLotInputs(
      lotsOf(line),
      row.quantity,
      row.lots ?? [],
    );
    return [{ lineId: line.id, row, ready, lots }];
  });
  return {
    entries,
    ready: entries.length > 0 && entries.every((entry) => entry.ready),
  };
}

/** What arrived at the other site; the rest stays on its way. */
export function ReceiveDialog({
  workspaceId,
  document,
  open,
  onOpenChange,
}: StepProps) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const { receive } = useDocumentActions(workspaceId, document.id);
  const step = useStep(workspaceId, open, onOpenChange);
  const [rows, setRows] = useState<Rows>({});
  const [date, setDate] = useState("");
  const lines = document.lines.filter((line) =>
    isQuantity(line.inTransit ?? ""),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: filled on opening only
  useEffect(() => {
    if (!open) return;
    setDate("");
    setRows(
      Object.fromEntries(
        lines.map((line) => [
          line.id,
          { quantity: line.inTransit ?? "", binId: line.toBin?.id ?? null },
        ]),
      ),
    );
  }, [open]);
  const sending = filled(rows, lines, onTheWay);
  return (
    <StepDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("inventory:documents.receive.title")}
      description={t("inventory:documents.receive.description", {
        site: document.toSite?.name ?? "",
      })}
      submitLabel={t("inventory:documents.actions.receive")}
      ready={sending.ready}
      step={step}
      onSubmit={() =>
        step.send(
          (acknowledgedWarnings) =>
            receive.mutateAsync({
              lines: sending.entries.map(({ lineId, row, lots }) => ({
                lineId,
                quantity: row.quantity,
                binId: row.binId,
                lots,
              })),
              postingDate: date || undefined,
              acknowledgedWarnings,
              idempotencyKey: step.keyFor(JSON.stringify([rows, date])),
            }),
          () => {
            toast.success(t("inventory:documents.toast.received"));
            onOpenChange(false);
          },
        )
      }
    >
      <LineRows
        workspaceId={workspaceId}
        siteId={document.toSite?.id ?? null}
        lines={lines}
        lotsOf={onTheWay}
        leftText={(line) =>
          t("inventory:documents.receive.onTheWay", {
            quantity: format(line.inTransit ?? "0", line.item?.unit),
          })
        }
        rows={rows}
        onChange={(lineId, row) =>
          setRows((current) => ({ ...current, [lineId]: row }))
        }
      />
      <PostingDateField value={date} onChange={setDate} />
    </StepDialog>
  );
}

/** Passed goods, from the inspection location to where they belong. */
export function PutAwayDialog({
  workspaceId,
  document,
  open,
  onOpenChange,
}: StepProps) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const { putAway } = useDocumentActions(workspaceId, document.id);
  const step = useStep(workspaceId, open, onOpenChange);
  const [rows, setRows] = useState<Rows>({});
  const lines = document.lines.filter((line) =>
    isQuantity(line.inspection?.leftToPutAway ?? ""),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: filled on opening only
  useEffect(() => {
    if (!open) return;
    setRows(
      Object.fromEntries(
        lines.map((line) => [
          line.id,
          { quantity: line.inspection?.leftToPutAway ?? "", binId: null },
        ]),
      ),
    );
  }, [open]);
  const sending = filled(rows, lines, toPutAway);
  return (
    <StepDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("inventory:documents.putAway.title")}
      description={t("inventory:documents.putAway.description")}
      submitLabel={t("inventory:documents.actions.putAway")}
      ready={sending.ready}
      step={step}
      onSubmit={() =>
        step.send(
          (acknowledgedWarnings) =>
            putAway.mutateAsync({
              lines: sending.entries.map(({ lineId, row, lots }) => ({
                lineId,
                quantity: row.quantity,
                toBinId: row.binId,
                lots,
              })),
              acknowledgedWarnings,
              idempotencyKey: step.keyFor(JSON.stringify(rows)),
            }),
          () => {
            toast.success(t("inventory:documents.toast.putAway"));
            onOpenChange(false);
          },
        )
      }
    >
      <LineRows
        workspaceId={workspaceId}
        siteId={document.site?.id ?? null}
        lines={lines}
        lotsOf={toPutAway}
        leftText={(line) =>
          t("inventory:documents.putAway.left", {
            quantity: format(
              line.inspection?.leftToPutAway ?? "0",
              line.item?.unit,
            ),
          })
        }
        rows={rows}
        onChange={(lineId, row) =>
          setRows((current) => ({ ...current, [lineId]: row }))
        }
      />
    </StepDialog>
  );
}

/** The rest of a transfer that won't arrive: back, or written off. */
export function CloseTransitDialog({
  workspaceId,
  document,
  open,
  onOpenChange,
  mayWriteOff,
}: StepProps & { mayWriteOff: boolean }) {
  const { t } = useTranslation();
  const base = useId();
  const { closeTransit } = useDocumentActions(workspaceId, document.id);
  const step = useStep(workspaceId, open, onOpenChange);
  const hasReasons = useHasReasons(workspaceId);
  const [outcome, setOutcome] = useState<"returned" | "lost">("returned");
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  useEffect(() => {
    if (!open) return;
    setOutcome("returned");
    setReasonId(null);
    setNote("");
  }, [open]);
  const lost = outcome === "lost";
  return (
    <StepDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("inventory:documents.closeTransit.title")}
      description={t("inventory:documents.closeTransit.description")}
      submitLabel={t("inventory:documents.closeTransit.submit")}
      destructive={lost}
      ready={!lost || Boolean(note.trim() || reasonId)}
      step={step}
      onSubmit={() =>
        step.send(
          () =>
            closeTransit.mutateAsync({
              outcome,
              reasonId: lost ? reasonId : null,
              note: note.trim() || null,
              idempotencyKey: step.keyFor(
                JSON.stringify([outcome, reasonId, note]),
              ),
            }),
          () => {
            toast.success(t("inventory:documents.toast.transitClosed"));
            onOpenChange(false);
          },
        )
      }
    >
      <FormField
        id={`${base}-outcome`}
        label={t("inventory:documents.closeTransit.outcome")}
        hint={
          lost
            ? t("inventory:documents.closeTransit.lostHint")
            : t("inventory:documents.closeTransit.returnedHint", {
                site: document.site?.name ?? "",
              })
        }
      >
        <OptionSelect
          id={`${base}-outcome`}
          value={outcome}
          options={[
            {
              value: "returned",
              label: t("inventory:documents.closeTransit.returned"),
            },
            ...(mayWriteOff
              ? [
                  {
                    value: "lost",
                    label: t("inventory:documents.closeTransit.lost"),
                  },
                ]
              : []),
          ]}
          onChange={(next) => setOutcome(next === "lost" ? "lost" : "returned")}
        />
      </FormField>
      {lost && hasReasons && (
        <FormField
          id={`${base}-reason`}
          label={t("inventory:documents.line.reason")}
        >
          <ReasonSelect
            workspaceId={workspaceId}
            id={`${base}-reason`}
            value={reasonId}
            onChange={setReasonId}
          />
        </FormField>
      )}
      <NoteField
        label={
          lost && !hasReasons
            ? t("inventory:documents.line.why")
            : t("inventory:documents.line.noteOptional")
        }
        value={note}
        onChange={setNote}
      />
    </StepDialog>
  );
}
