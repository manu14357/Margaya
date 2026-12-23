import { compareDecimal } from "@margaya/apps";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  StockDocument,
  StockDocumentLine,
} from "@/fetchers/inventory/documents";
import { useDocumentActions } from "@/hooks/mutations/inventory/use-document-mutations";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { toast } from "@/lib/toast";
import {
  type LotLine,
  LotLinesField,
  lotInputs,
  lotsComplete,
} from "../lots/lot-fields";
import { sumLots } from "../lots/lot-lines";
import { OptionSelect } from "../maintenance/maintenance-common";
import { FormField } from "./document-fields";
import { lotLineOf } from "./document-line-dialog";
import { NoteField, StepDialog, useStep } from "./document-step";
import { BinPicker, QuantityInput, stockItemCode } from "./pickers";
import { isQuantity } from "./quantity";

// The steps that act on one line of a stock document.

export type LineStepProps = {
  workspaceId: string;
  document: StockDocument;
  /** The line it is about; null while closed. */
  line: StockDocumentLine | null;
  onOpenChange: (open: boolean) => void;
};

const lineName = (line: StockDocumentLine | null) =>
  line?.item
    ? `${stockItemCode(line.item)} · ${line.item.name}`
    : (line?.description ?? "");

/** What a posted line should have said. Writes the difference. */
export function CorrectLineDialog({
  workspaceId,
  document,
  line,
  onOpenChange,
}: LineStepProps) {
  const { t } = useTranslation();
  const id = useId();
  const open = Boolean(line);
  const { correct } = useDocumentActions(workspaceId, document.id);
  const step = useStep(workspaceId, open, onOpenChange);
  const [quantity, setQuantity] = useState("");
  const [note, setNote] = useState("");
  // What each lot should have said, by the id the line gives it.
  const [lots, setLots] = useState<Record<string, string>>({});
  const current = line ? (line.correctedQuantity ?? line.quantity) : "";
  const tracked = (line?.lots.length ?? 0) > 0;
  const total = tracked
    ? sumLots(Object.values(lots).map((value) => ({ quantity: value || "0" })))
    : quantity;
  // biome-ignore lint/correctness/useExhaustiveDependencies: filled on opening only
  useEffect(() => {
    if (!open) return;
    setQuantity(current);
    setLots(
      Object.fromEntries(
        (line?.lots ?? []).map((lot) => [
          lot.id,
          lot.correctedQuantity ?? lot.quantity,
        ]),
      ),
    );
    setNote("");
  }, [open, line?.id]);
  return (
    <StepDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("inventory:documents.correct.title")}
      description={
        document.source
          ? t("inventory:documents.correct.sourceDescription", {
              line: lineName(line),
            })
          : t("inventory:documents.correct.description", {
              line: lineName(line),
            })
      }
      submitLabel={t("inventory:documents.correct.submit")}
      ready={
        isQuantity(total, true) &&
        Object.values(lots).every((value) => isQuantity(value, true)) &&
        (compareDecimal(total, current) !== 0 ||
          (line?.lots ?? []).some(
            (lot) =>
              lots[lot.id] !== undefined &&
              lots[lot.id] !== (lot.correctedQuantity ?? lot.quantity),
          )) &&
        Boolean(note.trim())
      }
      step={step}
      onSubmit={() => {
        if (!line) return;
        step.send(
          () =>
            correct.mutateAsync({
              lineId: line.id,
              quantity: total,
              ...(tracked
                ? {
                    lots: Object.entries(lots).map(([lotId, value]) => ({
                      id: lotId,
                      quantity: value,
                    })),
                  }
                : {}),
              note: note.trim(),
              idempotencyKey: step.keyFor(
                JSON.stringify([line.id, total, lots, note]),
              ),
            }),
          () => {
            toast.success(t("inventory:documents.toast.corrected"));
            onOpenChange(false);
          },
        );
      }}
    >
      {tracked ? (
        <fieldset className="space-y-2">
          <legend className="pb-1.5 font-medium text-sm">
            {t("inventory:documents.correct.perLot")}
          </legend>
          {(line?.lots ?? []).map((lot) => (
            <div key={lot.id} className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-mono text-sm">
                {lot.lot?.number ?? lot.number}
              </span>
              <QuantityInput
                className="w-36 shrink-0"
                label={t("lots:fields.quantityOf", {
                  number: lot.lot?.number ?? lot.number ?? "",
                })}
                value={lots[lot.id] ?? ""}
                onChange={(next) =>
                  setLots((before) => ({ ...before, [lot.id]: next }))
                }
                unitCode={line?.item?.unit}
                decimals={line?.item?.decimals}
              />
            </div>
          ))}
        </fieldset>
      ) : (
        <FormField id={id} label={t("inventory:documents.correct.quantity")}>
          <QuantityInput
            id={id}
            value={quantity}
            onChange={setQuantity}
            unitCode={line?.item?.unit}
            decimals={line?.item?.decimals}
          />
        </FormField>
      )}
      <NoteField
        label={t("inventory:documents.correct.note")}
        value={note}
        onChange={setNote}
      />
    </StepDialog>
  );
}

/** Moves one line of a move list, or part of it. */
export function PickLineDialog({
  workspaceId,
  document,
  line,
  onOpenChange,
}: LineStepProps) {
  const { t } = useTranslation();
  const base = useId();
  const open = Boolean(line);
  const { pick } = useDocumentActions(workspaceId, document.id);
  const step = useStep(workspaceId, open, onOpenChange);
  const [quantity, setQuantity] = useState("");
  const [fromBinId, setFromBinId] = useState<string | null>(null);
  const [toBinId, setToBinId] = useState<string | null>(null);
  const [lots, setLots] = useState<LotLine[]>([]);
  const tracked =
    line?.item?.tracking === "batch" || line?.item?.tracking === "serial";
  // biome-ignore lint/correctness/useExhaustiveDependencies: filled on opening only
  useEffect(() => {
    if (!line) return;
    setQuantity(line.quantity);
    setFromBinId(line.fromBin?.id ?? null);
    setToBinId(line.toBin?.id ?? null);
    setLots(line.lots.map(lotLineOf));
  }, [line?.id]);
  const siteId = document.site?.id ?? null;
  const noBin = t("inventory:documents.line.noBin");
  return (
    <StepDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("inventory:documents.pick.title")}
      description={lineName(line)}
      submitLabel={t("inventory:documents.pick.submit")}
      ready={
        isQuantity(quantity) &&
        (!tracked || lotsComplete(quantity, lots, "out"))
      }
      step={step}
      onSubmit={() => {
        if (!line) return;
        step.send(
          (acknowledgedWarnings) =>
            pick.mutateAsync({
              lineId: line.id,
              quantity,
              fromBinId,
              toBinId,
              ...(tracked ? { lots: lotInputs(lots) } : {}),
              acknowledgedWarnings,
              idempotencyKey: step.keyFor(
                JSON.stringify([line.id, quantity, fromBinId, toBinId, lots]),
              ),
            }),
          () => onOpenChange(false),
        );
      }}
    >
      <FormField
        id={`${base}-quantity`}
        label={t("inventory:documents.line.quantity")}
        hint={t("inventory:documents.pick.partHint")}
      >
        <QuantityInput
          id={`${base}-quantity`}
          value={quantity}
          onChange={setQuantity}
          unitCode={line?.item?.unit}
          decimals={line?.item?.decimals}
        />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={`${base}-from`}
          label={t("inventory:documents.line.from")}
        >
          <BinPicker
            id={`${base}-from`}
            workspaceId={workspaceId}
            siteId={siteId}
            itemId={line?.item?.id}
            unitCode={line?.item?.unit}
            value={fromBinId}
            noneLabel={noBin}
            onChange={(next) => {
              setFromBinId(next);
              setLots([]);
            }}
          />
        </FormField>
        <FormField id={`${base}-to`} label={t("inventory:documents.line.to")}>
          <BinPicker
            id={`${base}-to`}
            workspaceId={workspaceId}
            siteId={siteId}
            value={toBinId}
            noneLabel={noBin}
            onChange={setToBinId}
          />
        </FormField>
      </div>
      {line?.item && tracked && isQuantity(quantity) && (
        <LotLinesField
          workspaceId={workspaceId}
          itemId={line.item.id}
          siteId={siteId}
          binId={fromBinId ?? "none"}
          direction="out"
          quantity={quantity}
          value={lots}
          onChange={setLots}
          moving
        />
      )}
    </StepDialog>
  );
}

/** Passed or failed, for a line no checklist decides. */
export function InspectLineDialog({
  workspaceId,
  document,
  line,
  onOpenChange,
}: LineStepProps) {
  const { t } = useTranslation();
  const id = useId();
  const open = Boolean(line);
  const { inspect } = useDocumentActions(workspaceId, document.id);
  const step = useStep(workspaceId, open, onOpenChange);
  const [result, setResult] = useState<"passed" | "failed">("passed");
  const [note, setNote] = useState("");
  useEffect(() => {
    if (!open) return;
    setResult("passed");
    setNote("");
  }, [open]);
  return (
    <StepDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("inventory:documents.inspection.title")}
      description={lineName(line)}
      submitLabel={t("inventory:documents.inspection.save")}
      step={step}
      onSubmit={() => {
        if (!line) return;
        step.send(
          () =>
            inspect.mutateAsync({
              lineId: line.id,
              result,
              note: note.trim() || null,
            }),
          () => onOpenChange(false),
        );
      }}
    >
      <FormField
        id={id}
        label={t("inventory:documents.inspection.result")}
        hint={
          result === "passed"
            ? t("inventory:documents.inspection.passedHint")
            : t("inventory:documents.inspection.failedHint")
        }
      >
        <OptionSelect
          id={id}
          value={result}
          options={[
            {
              value: "passed",
              label: t("inventory:documents.inspection.passed"),
            },
            {
              value: "failed",
              label: t("inventory:documents.inspection.failed"),
            },
          ]}
          onChange={(next) =>
            setResult(next === "failed" ? "failed" : "passed")
          }
        />
      </FormField>
      <NoteField
        label={t("inventory:documents.line.noteOptional")}
        value={note}
        onChange={setNote}
      />
    </StepDialog>
  );
}

/** Where the NCR of a failed line opens its task. */
export function OpenIssueDialog({
  workspaceId,
  document,
  line,
  onOpenChange,
  onOpened,
}: LineStepProps & { onOpened: (issueId: string) => void }) {
  const { t } = useTranslation();
  const id = useId();
  const open = Boolean(line);
  const { openIssue } = useDocumentActions(workspaceId, document.id);
  const step = useStep(workspaceId, open, onOpenChange);
  const projects = useGetProjects({ workspaceId });
  const [projectId, setProjectId] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: filled on opening only
  useEffect(() => {
    if (open) setProjectId(line?.inspection?.run?.projectId ?? null);
  }, [open]);
  const options = (
    (projects.data ?? []) as {
      id: string;
      name: string;
      archivedAt?: unknown;
    }[]
  ).filter((project) => !project.archivedAt);
  return (
    <StepDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("inventory:documents.issue.title")}
      description={t("inventory:documents.issue.description")}
      submitLabel={t("inventory:documents.issue.submit")}
      ready={Boolean(projectId)}
      step={step}
      onSubmit={() => {
        if (!line) return;
        step.send(
          async () => {
            const { issueId } = await openIssue.mutateAsync({
              lineId: line.id,
              projectId: projectId ?? undefined,
            });
            onOpened(issueId);
          },
          () => onOpenChange(false),
        );
      }}
    >
      <FormField id={id} label={t("inventory:documents.issue.project")}>
        <OptionSelect
          id={id}
          value={projectId}
          noneLabel={t("inventory:documents.issue.chooseProject")}
          options={options.map((project) => ({
            value: project.id,
            label: project.name,
          }))}
          onChange={setProjectId}
        />
      </FormField>
    </StepDialog>
  );
}
