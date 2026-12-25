import { addDecimal, compareDecimal } from "@margaya/apps";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import { QuantityInput } from "@/components/inventory/pickers";
import { isQuantity } from "@/components/inventory/quantity";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Toggle, ToggleGroup } from "@/components/ui/toggle-group";
import type { EarlierWorkInput } from "@/fetchers/production/floor";
import type {
  WorkOrder,
  WorkOrderOperation,
} from "@/fetchers/production/work-orders";
import { useEnterEarlierWork } from "@/hooks/mutations/production/use-floor-mutations";
import { useFloorOperation } from "@/hooks/queries/production/use-floor";
import { useProductionReasons } from "@/hooks/queries/production/use-work-orders";
import { useGetActiveWorkspaceUsers } from "@/hooks/queries/workspace-users/use-get-active-workspace-users";
import { fromZonedInput, toZonedInput } from "@/lib/schedule/zoned";
import { toast } from "@/lib/toast";
import { useDescribeFloorProblem } from "./floor-ui";
import { orNull, useOrderError } from "./order-ui";

const MACHINE = "machine";
const HOUR = 3_600_000;
const MAX_HOURS = 24;
export const EARLIER_WORK_DAYS = 92;

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

type Draft = {
  who: string | null;
  kind: "labour" | "setup";
  from: string;
  to: string;
  good: string;
  goodUnits: string[];
  scrap: string;
  scrapUnits: string[];
  reasonId: string | null;
  note: string;
  finish: boolean;
  shortReason: string;
};

const EMPTY: Draft = {
  who: null,
  kind: "labour",
  from: "",
  to: "",
  good: "",
  goodUnits: [],
  scrap: "",
  scrapUnits: [],
  reasonId: null,
  note: "",
  finish: false,
  shortReason: "",
};

/** What is wrong with the times, before the server is asked. */
export function timesProblem(
  start: string | null,
  end: string | null,
  now: number,
): "order" | "future" | "long" | "old" | null {
  if (!start || !end) return null;
  const from = Date.parse(start);
  const to = Date.parse(end);
  if (to <= from) return "order";
  if (to > now) return "future";
  if (to - from > MAX_HOURS * HOUR) return "long";
  if (now - from > EARLIER_WORK_DAYS * 24 * HOUR) return "old";
  return null;
}

/**
 * Work of the past days that nobody recorded: who, when, how many. The same
 * rules as on the floor, and no timer starts or stops.
 */
export function EarlierWorkDialog({
  workspaceId,
  order,
  operation,
  onClose,
}: {
  workspaceId: string;
  order: WorkOrder;
  operation: WorkOrderOperation | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const explain = useOrderError();
  const describe = useDescribeFloorProblem(order.item.unit);
  const submission = useSubmissionKey();
  const preflight = usePreflight<unknown>();
  const enter = useEnterEarlierWork(workspaceId, order);
  const users = useGetActiveWorkspaceUsers(workspaceId);
  const reasons = useProductionReasons(workspaceId, "scrap", !!operation);
  const floor = useFloorOperation(workspaceId, operation?.id ?? "");
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: only on opening
  useEffect(() => {
    if (!operation) return;
    setDraft({ ...EMPTY, who: operation.assignee?.id ?? null });
    setError(null);
  }, [operation?.id]);
  const set = (values: Partial<Draft>) =>
    setDraft((current) => ({ ...current, ...values }));

  const zone = browserZone();
  const start = fromZonedInput(draft.from, zone);
  const end = fromZonedInput(draft.to, zone);
  const wrong = timesProblem(start, end, Date.now());
  const byMachine = draft.who === MACHINE;
  const units =
    floor.data?.itemTracking === "serial"
      ? floor.data.units.filter(
          (unit) =>
            unit.status !== "scrapped" && unit.lotStatus === "available",
        )
      : [];
  const byUnit = units.length > 0;
  const good = byUnit ? String(draft.goodUnits.length || "") : draft.good;
  const scrap = byUnit ? String(draft.scrapUnits.length || "") : draft.scrap;
  const amountOk = (value: string) => !value || isQuantity(value);
  const short =
    !!operation &&
    draft.finish &&
    amountOk(good) &&
    compareDecimal(
      addDecimal(operation.goodQuantity, good || "0"),
      operation.targetQuantity,
    ) < 0;
  const needsReason = !!scrap && !draft.reasonId && !draft.note.trim();
  const ready =
    !!draft.who &&
    !!start &&
    !!end &&
    !wrong &&
    amountOk(good) &&
    amountOk(scrap) &&
    !needsReason;

  const problem =
    wrong &&
    {
      order: t("production:orders.earlier.wrongOrder"),
      future: t("production:orders.earlier.notOver"),
      long: t("production:orders.earlier.tooLong"),
      old: t("production:orders.earlier.tooOld", { days: EARLIER_WORK_DAYS }),
    }[wrong];

  const submit = () => {
    if (!operation || !start || !end || !draft.who) return;
    setError(null);
    const input: EarlierWorkInput = {
      userId: byMachine ? null : draft.who,
      kind: byMachine ? "machine" : draft.kind,
      start,
      end,
      ...(good && { good }),
      ...(scrap && { scrap }),
      ...(byUnit && draft.goodUnits.length && { goodLotIds: draft.goodUnits }),
      ...(byUnit &&
        draft.scrapUnits.length && { scrapLotIds: draft.scrapUnits }),
      ...(scrap && { scrapReasonId: draft.reasonId }),
      note: orNull(draft.note),
      finish: draft.finish,
      ...(short && { shortReason: orNull(draft.shortReason) }),
    };
    void preflight
      .run(async (acknowledgedWarnings) => {
        const body = { ...input, acknowledgedWarnings };
        try {
          const saved = await enter.mutateAsync({
            operationId: operation.id,
            input: body,
            key: submission.keyFor(JSON.stringify([operation.id, body])),
          });
          submission.settle();
          toast.success(
            saved.orderStatus === "completed"
              ? t("production:orders.toast.completed", {
                  number: order.number,
                })
              : t("production:orders.earlier.done", { name: operation.name }),
          );
          onClose();
          return saved;
        } catch (caught) {
          submission.settle(caught);
          throw caught;
        }
      })
      .catch((caught) => setError(explain(caught)));
  };

  const pickUnits = (key: "goodUnits" | "scrapUnits", label: string) => {
    const other = key === "goodUnits" ? draft.scrapUnits : draft.goodUnits;
    return (
      <fieldset className="min-w-0">
        <legend className="mb-1.5 font-medium text-sm">{label}</legend>
        <ToggleGroup
          multiple
          variant="outline"
          className="max-h-40 flex-wrap overflow-y-auto"
          value={draft[key]}
          onValueChange={(next) => set({ [key]: next as string[] })}
        >
          {units
            .filter((unit) => key === "scrapUnits" || !unit.good)
            .map((unit) => (
              <Toggle
                key={unit.lotId}
                value={unit.lotId}
                disabled={other.includes(unit.lotId)}
                className="pointer-coarse:min-h-11"
              >
                {unit.number}
              </Toggle>
            ))}
        </ToggleGroup>
      </fieldset>
    );
  };

  return (
    <>
      <FormDialog
        open={!!operation}
        onOpenChange={(next) => !next && onClose()}
        title={t("production:orders.earlier.title", {
          name: operation?.name ?? "",
        })}
        description={t("production:orders.earlier.description")}
        submitLabel={t("production:orders.earlier.submit")}
        submitDisabled={!ready}
        pending={enter.isPending}
        error={error ?? problem}
        onSubmit={submit}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id={`${id}-who`}
            label={t("production:orders.earlier.who")}
          >
            <OptionSelect
              id={`${id}-who`}
              value={draft.who}
              onChange={(who) => set({ who })}
              options={[
                ...(users.data?.members ?? []).map((member) => ({
                  value: member.userId,
                  label:
                    member.user?.name || member.user?.email || member.userId,
                })),
                ...(operation?.workCenter
                  ? [
                      {
                        value: MACHINE,
                        label: t("production:orders.earlier.machine", {
                          name: operation.workCenter.name,
                        }),
                      },
                    ]
                  : []),
              ]}
            />
          </FormField>
          {!byMachine && (
            <FormField
              id={`${id}-kind`}
              label={t("production:orders.earlier.kind")}
            >
              <OptionSelect
                id={`${id}-kind`}
                value={draft.kind}
                onChange={(kind) =>
                  set({ kind: kind === "setup" ? "setup" : "labour" })
                }
                options={[
                  {
                    value: "labour",
                    label: t("production:orders.earlier.labour"),
                  },
                  {
                    value: "setup",
                    label: t("production:orders.earlier.setup"),
                  },
                ]}
              />
            </FormField>
          )}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id={`${id}-from`}
            label={t("production:orders.earlier.from")}
          >
            <Input
              id={`${id}-from`}
              type="datetime-local"
              value={draft.from}
              max={toZonedInput(new Date().toISOString(), zone)}
              onChange={(event) => {
                const from = event.target.value;
                // Most work ends on the day it began.
                set({ from, ...(!draft.to && from && { to: from }) });
              }}
            />
          </FormField>
          <FormField id={`${id}-to`} label={t("production:orders.earlier.to")}>
            <Input
              id={`${id}-to`}
              type="datetime-local"
              value={draft.to}
              min={draft.from || undefined}
              onChange={(event) => set({ to: event.target.value })}
            />
          </FormField>
        </div>
        {byUnit ? (
          <>
            {pickUnits("goodUnits", t("production:orders.earlier.goodUnits"))}
            {pickUnits("scrapUnits", t("production:orders.earlier.scrapUnits"))}
          </>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              id={`${id}-good`}
              label={t("production:floor.report.good")}
            >
              <QuantityInput
                id={`${id}-good`}
                value={draft.good}
                onChange={(value) => set({ good: value })}
                unitCode={order.item.unit}
                decimals={order.item.decimals}
              />
            </FormField>
            <FormField
              id={`${id}-scrap`}
              label={t("production:floor.report.scrap")}
            >
              <QuantityInput
                id={`${id}-scrap`}
                value={draft.scrap}
                onChange={(value) => set({ scrap: value })}
                unitCode={order.item.unit}
                decimals={order.item.decimals}
              />
            </FormField>
          </div>
        )}
        {scrap && (
          <FormField
            id={`${id}-reason`}
            label={t("production:floor.report.reason")}
            hint={
              needsReason
                ? t("production:floor.problems.reasonRequired")
                : undefined
            }
          >
            <OptionSelect
              id={`${id}-reason`}
              value={draft.reasonId}
              onChange={(reasonId) => set({ reasonId })}
              noneLabel={t("production:orders.sendBack.noReason")}
              options={(reasons.data ?? [])
                .filter((reason) => reason.active)
                .map((reason) => ({ value: reason.id, label: reason.name }))}
            />
          </FormField>
        )}
        <FormField
          id={`${id}-note`}
          label={t("production:orders.sendBack.note")}
        >
          <Input
            id={`${id}-note`}
            maxLength={2000}
            value={draft.note}
            onChange={(event) => set({ note: event.target.value })}
          />
        </FormField>
        <label
          htmlFor={`${id}-finish`}
          className="flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-11"
        >
          <Switch
            id={`${id}-finish`}
            checked={draft.finish}
            onCheckedChange={(finish) => set({ finish: Boolean(finish) })}
          />
          {t("production:orders.earlier.finish")}
        </label>
        {short && (
          <FormField
            id={`${id}-short`}
            label={t("production:orders.earlier.shortReason")}
          >
            <Input
              id={`${id}-short`}
              maxLength={500}
              value={draft.shortReason}
              onChange={(event) => set({ shortReason: event.target.value })}
            />
          </FormField>
        )}
      </FormDialog>
      <PreflightDialog {...preflight.dialogProps} describe={describe} />
    </>
  );
}
