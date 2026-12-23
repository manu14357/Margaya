import { addDecimal, compareDecimal } from "@margaya/apps";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import { useAskedSave } from "@/components/customers/customer-ui";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import {
  BinPicker,
  QuantityInput,
  SitePicker,
} from "@/components/inventory/pickers";
import { isQuantity, useFormatQuantity } from "@/components/inventory/quantity";
import {
  type LotLine,
  LotLinesField,
  lotInputs,
  lotsComplete,
} from "@/components/lots/lot-fields";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { trimZeros } from "@/components/purchasing/quote-ui";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type {
  ReceiveReturnInput,
  ReturnDetail,
  ReturnLine,
} from "@/fetchers/service/returns";
import type { ReturnMutations } from "@/hooks/mutations/service/use-return-mutations";
import { useSites } from "@/hooks/queries/site/use-sites";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { useRepairProject } from "./repair-project";
import { useDescribeReturnProblem, useReturnError } from "./return-ui";
import { joined } from "./unit-ui";

type Entry = {
  quantity: string;
  to: "hold" | "repair";
  binId: string | null;
  lots: LotLine[];
};

/** What may still come in on a line; "0" once it is decided. */
export const toCome = (line: ReturnLine) =>
  line.disposition
    ? "0"
    : addDecimal(line.quantity, `-${line.receivedQuantity}`);

/**
 * Books what came in. Goods wait on hold for a decision, or go straight to
 * repair: then they stay the customer's and a service job is made at once.
 */
export function ReturnReceiveDialog({
  workspaceId,
  row,
  receive,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  row: ReturnDetail;
  receive: ReturnMutations["receive"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const format = useFormatQuantity();
  const describe = useDescribeReturnProblem();
  const explain = useReturnError();
  const { canCreateServiceJobs, canMoveStock } = useWorkspacePermission();
  const canRepair = canCreateServiceJobs();
  // Holding goods moves them into stock: with Inventory on that needs
  // stock:move, so whoever lacks it can only send units to repair.
  const canHold = !row.inventoryOn || canMoveStock();
  const firstTo: Entry["to"] = canHold ? "hold" : "repair";
  const sites = useSites(workspaceId);
  // The lines as they were when the dialog opened: typing is never lost.
  const [lines, setLines] = useState<ReturnLine[]>([]);
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [siteId, setSiteId] = useState<string | null>(null);
  const [date, setDate] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submission = useSubmissionKey();
  const asked = useAskedSave<ReturnDetail>((caught) =>
    setError(explain(caught)),
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens, not when the return refetches under it
  useEffect(() => {
    if (!open) return;
    const waiting = row.lines.filter(
      (line) => compareDecimal(toCome(line), "0") > 0,
    );
    submission.settle();
    setLines(waiting);
    setEntries(
      Object.fromEntries(
        waiting.map((line) => [
          line.id,
          {
            quantity: trimZeros(toCome(line)),
            to: firstTo,
            binId: null,
            lots: [],
          } satisfies Entry,
        ]),
      ),
    );
    setSiteId(row.site?.id ?? null);
    setDate("");
    setNotes("");
    setError(null);
  }, [open]);

  const live = (sites.data ?? []).filter((site) => !site.archivedAt);
  const site = siteId ?? (live.length === 1 ? (live[0]?.id ?? null) : null);
  const change = (lineId: string, patch: Partial<Entry>) =>
    setEntries((current) => ({
      ...current,
      [lineId]: { ...(current[lineId] as Entry), ...patch },
    }));
  const entryOf = (line: ReturnLine): Entry =>
    entries[line.id] ?? { quantity: "", to: firstTo, binId: null, lots: [] };
  const intoStock = (line: ReturnLine) =>
    row.inventoryOn &&
    line.item !== null &&
    line.item.tracking !== "none" &&
    entryOf(line).to === "hold";
  const arriving = lines.filter((line) => isQuantity(entryOf(line).quantity));
  const wrong = lines.some(
    (line) =>
      entryOf(line).quantity !== "" &&
      !isQuantity(entryOf(line).quantity, true),
  );
  const needsSite = arriving.some(intoStock);
  const unnamed = arriving.some(
    (line) =>
      intoStock(line) &&
      entryOf(line).lots.length > 0 &&
      !lotsComplete(entryOf(line).quantity, entryOf(line).lots, "in"),
  );
  const project = useRepairProject(
    workspaceId,
    open,
    arriving.some((line) => entryOf(line).to === "repair"),
  );
  const ready =
    project.ready &&
    arriving.length > 0 &&
    !wrong &&
    !unnamed &&
    (!needsSite || Boolean(site));

  const submit = () => {
    if (!ready || receive.isPending) return;
    setError(null);
    const what: Omit<ReceiveReturnInput, "acknowledgedWarnings"> = {
      siteId: site,
      ...(date ? { postingDate: date } : {}),
      notes: orNull(notes),
      ...project.input,
      lines: arriving.map((line) => {
        const { quantity, to, binId, lots } = entryOf(line);
        return {
          lineId: line.id,
          quantity,
          to,
          ...(intoStock(line) ? { binId } : {}),
          ...(intoStock(line) && lots.length > 0
            ? { lots: lotInputs(lots) }
            : {}),
        };
      }),
    };
    void asked.save(async (acknowledgedWarnings) => {
      const saved = await receive.mutateAsync({
        ...what,
        acknowledgedWarnings,
        idempotencyKey: submission.keyFor(JSON.stringify(what)),
      });
      toast.success(t("service:returns.toast.received"));
      onOpenChange(false);
      return saved;
    });
  };

  return (
    <>
      <FormDialog
        className="sm:max-w-2xl"
        open={open}
        onOpenChange={onOpenChange}
        title={t("service:returns.receive.title", { number: row.number })}
        description={
          row.inventoryOn
            ? t("service:returns.receive.description")
            : t("service:returns.receive.descriptionCount")
        }
        submitLabel={t("service:returns.receive.submit")}
        submitDisabled={!ready}
        pending={receive.isPending}
        error={error}
        onSubmit={submit}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField id={id("site")} label={t("service:returns.fields.site")}>
            <SitePicker
              id={id("site")}
              workspaceId={workspaceId}
              value={site}
              noneLabel={
                needsSite ? undefined : t("service:returns.form.noSite")
              }
              onChange={(next) => {
                setSiteId(next);
                // A location belongs to one site.
                for (const line of lines) change(line.id, { binId: null });
              }}
            />
          </FormField>
          <FormField
            id={id("date")}
            label={t("service:returns.receive.date")}
            hint={t("service:returns.receive.dateHint")}
          >
            <Input
              id={id("date")}
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </FormField>
        </div>
        <ul
          aria-label={t("service:returns.form.lines")}
          className="divide-y divide-border/60 rounded-md border border-border"
        >
          {lines.map((line) => {
            const entry = entryOf(line);
            const name = line.description;
            return (
              <li key={line.id} className="grid min-w-0 gap-2 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="break-words font-medium text-sm">
                    {joined(name, line.serialNumber)}
                  </p>
                  <p className="break-words text-muted-foreground text-xs">
                    {joined(
                      t("service:returns.receive.toCome", {
                        quantity: format(toCome(line), line.item?.unit ?? null),
                      }),
                      line.reason,
                    )}
                  </p>
                </div>
                <div className="grid min-w-0 gap-2 sm:grid-cols-[8rem_minmax(0,1fr)_minmax(0,1fr)]">
                  <QuantityInput
                    label={t("service:returns.receive.quantityOf", { name })}
                    value={entry.quantity}
                    unitCode={line.item?.unit}
                    decimals={line.item?.decimals}
                    placeholder="0"
                    invalid={
                      entry.quantity !== "" && !isQuantity(entry.quantity, true)
                    }
                    onChange={(quantity) => change(line.id, { quantity })}
                  />
                  {canRepair && canHold ? (
                    <OptionSelect
                      label={t("service:returns.receive.nextOf", { name })}
                      value={entry.to}
                      options={[
                        {
                          value: "hold",
                          label: t("service:returns.receive.hold"),
                        },
                        {
                          value: "repair",
                          label: t("service:returns.receive.repair"),
                        },
                      ]}
                      onChange={(value) =>
                        change(line.id, {
                          to: value === "repair" ? "repair" : "hold",
                        })
                      }
                    />
                  ) : (
                    <span className="hidden sm:block" />
                  )}
                  {intoStock(line) && (
                    <BinPicker
                      workspaceId={workspaceId}
                      siteId={site}
                      label={t("service:returns.receive.locationOf", { name })}
                      noneLabel={t("service:returns.receive.usualLocation")}
                      value={entry.binId}
                      onChange={(binId) => change(line.id, { binId })}
                    />
                  )}
                </div>
                {intoStock(line) &&
                  line.item &&
                  // The serial number is known: the API takes it over.
                  !line.serialNumber &&
                  isQuantity(entry.quantity) && (
                    <LotLinesField
                      workspaceId={workspaceId}
                      itemId={line.item.id}
                      siteId={site}
                      direction="in"
                      quantity={entry.quantity}
                      value={entry.lots}
                      onChange={(lots) => change(line.id, { lots })}
                    />
                  )}
              </li>
            );
          })}
        </ul>
        {project.field}
        <FormField id={id("notes")} label={t("service:returns.receive.notes")}>
          <Textarea
            id={id("notes")}
            rows={2}
            maxLength={1_000}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
        </FormField>
      </FormDialog>
      <PreflightDialog {...asked.dialogProps} describe={describe} />
    </>
  );
}
