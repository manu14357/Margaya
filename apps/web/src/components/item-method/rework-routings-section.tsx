import { Pencil, Plus, Trash2, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  LoadError,
  OptionSelect,
  RecordSection,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import { useOrderError } from "@/components/production/order-ui";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { ConfirmStep } from "@/components/purchasing/quote-ui";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type { ItemMethodDetail } from "@/fetchers/item-method/item-method";
import type { ReworkRouting } from "@/fetchers/production/extras";
import { useReworkRoutingMutations } from "@/hooks/mutations/production/use-extras-mutations";
import { useItemMethodOptions } from "@/hooks/queries/item-method/use-item-methods";
import { useReworkRoutings } from "@/hooks/queries/production/use-extras";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";

// Rework routings. Correction operations an order of this method runs
// when an operation or an inspection fails; chosen when pieces are sent
// back. Their time and cost go to the order like any operation's.

type Step = ReworkRouting["operations"][number];
const EMPTY_STEP: Step = {
  name: "",
  processId: null,
  workCenterId: null,
  setupMinutes: "",
  runMinutes: "",
  instruction: null,
};
const MAX_STEPS = 20;

/** Minutes the API takes: none, or a number with so many decimals. */
const isMinutes = (typed: string, decimals: number) =>
  !typed.trim() ||
  new RegExp(`^\\d{1,9}(\\.\\d{1,${decimals}})?$`).test(typedDecimal(typed));

export function ReworkRoutingsSection({
  workspaceId,
  detail,
  editable,
}: {
  workspaceId: string;
  detail: ItemMethodDetail;
  editable: boolean;
}) {
  const { t } = useTranslation();
  const explain = useOrderError();
  const methodId = detail.method.id;
  const list = useReworkRoutings(workspaceId, methodId);
  const { remove } = useReworkRoutingMutations(workspaceId, methodId);
  const [editing, setEditing] = useState<ReworkRouting | "new" | null>(null);
  const [removing, setRemoving] = useState<ReworkRouting | null>(null);
  const reworks = list.data?.reworks ?? [];
  const operationName = (id: string | null) =>
    id
      ? (detail.operations.find((one) => one.id === id)?.name ?? "")
      : t("itemMethods:reworks.anyOperation");
  if (!editable && !list.isError && reworks.length === 0) return null;
  return (
    <RecordSection
      id="item-method-reworks"
      title={t("itemMethods:reworks.title")}
      actions={
        editable &&
        list.data && (
          <Button size="xs" variant="outline" onClick={() => setEditing("new")}>
            <Plus aria-hidden className="size-3" />
            {t("itemMethods:reworks.add")}
          </Button>
        )
      }
    >
      {list.isPending ? (
        <Skeleton className="h-10 w-full" />
      ) : !list.data ? (
        <LoadError onRetry={() => void list.refetch()} />
      ) : reworks.length === 0 ? (
        <SectionEmpty>{t("itemMethods:reworks.empty")}</SectionEmpty>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border">
          {reworks.map((rework) => (
            <li
              key={rework.id}
              className="flex min-w-0 flex-wrap items-start justify-between gap-2 px-3 py-2 text-sm"
            >
              <div className="min-w-0">
                <p className="font-medium">{rework.name}</p>
                <p className="text-muted-foreground">
                  {t("itemMethods:reworks.for", {
                    operation: operationName(rework.operationId),
                  })}
                  {" · "}
                  {rework.operations.map((step) => step.name).join(" → ")}
                </p>
              </div>
              {editable && (
                <div className="flex gap-1">
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={t("itemMethods:reworks.edit", {
                      name: rework.name,
                    })}
                    onClick={() => setEditing(rework)}
                  >
                    <Pencil aria-hidden />
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={t("itemMethods:reworks.remove", {
                      name: rework.name,
                    })}
                    onClick={() => setRemoving(rework)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <ReworkDialog
        workspaceId={workspaceId}
        detail={detail}
        state={editing}
        onClose={() => setEditing(null)}
      />
      <ConfirmStep
        title={t("itemMethods:reworks.removeTitle", {
          name: removing?.name ?? "",
        })}
        description={t("itemMethods:reworks.removeDescription")}
        action={t("itemMethods:reworks.removeAction")}
        destructive
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        pending={remove.isPending}
        onConfirm={() =>
          removing &&
          remove.mutate(removing.id, {
            onSuccess: () => setRemoving(null),
            onError: (caught) => toast.error(explain(caught)),
          })
        }
      />
    </RecordSection>
  );
}

function ReworkDialog({
  workspaceId,
  detail,
  state,
  onClose,
}: {
  workspaceId: string;
  detail: ItemMethodDetail;
  state: ReworkRouting | "new" | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const explain = useOrderError();
  const id = useId();
  const { add, update } = useReworkRoutingMutations(
    workspaceId,
    detail.method.id,
  );
  const [name, setName] = useState("");
  const [operationId, setOperationId] = useState<string | null>(null);
  const [steps, setSteps] = useState<Step[]>([EMPTY_STEP]);
  const [error, setError] = useState<string | null>(null);
  const options = useItemMethodOptions(workspaceId, state !== null);

  useEffect(() => {
    if (!state) return;
    setError(null);
    if (state === "new") {
      setName("");
      setOperationId(null);
      setSteps([EMPTY_STEP]);
    } else {
      setName(state.name);
      setOperationId(state.operationId);
      setSteps(state.operations);
    }
  }, [state]);

  const ready =
    name.trim() !== "" &&
    steps.length > 0 &&
    steps.every(
      (step) =>
        step.name.trim() &&
        isMinutes(step.setupMinutes, 3) &&
        isMinutes(step.runMinutes, 4),
    );
  const setStep = (index: number, patch: Partial<Step>) =>
    setSteps((all) =>
      all.map((step, at) => (at === index ? { ...step, ...patch } : step)),
    );

  return (
    <FormDialog
      open={state !== null}
      onOpenChange={(next) => !next && onClose()}
      title={
        state === "new"
          ? t("itemMethods:reworks.addTitle")
          : t("itemMethods:reworks.editTitle")
      }
      description={t("itemMethods:reworks.description")}
      submitLabel={t("itemMethods:reworks.save")}
      submitDisabled={!ready}
      pending={add.isPending || update.isPending}
      error={error}
      onSubmit={() => {
        setError(null);
        const input = {
          name: name.trim(),
          operationId,
          operations: steps.map((step) => ({
            name: step.name.trim(),
            processId: step.processId,
            workCenterId: step.workCenterId,
            setupMinutes: typedDecimal(step.setupMinutes) || "0",
            runMinutes: typedDecimal(step.runMinutes) || "0",
            instruction: step.instruction?.trim() || null,
          })),
        };
        const done = {
          onSuccess: onClose,
          onError: (caught: Error) => setError(explain(caught)),
        };
        if (state === "new") add.mutate(input, done);
        else if (state) update.mutate({ reworkId: state.id, ...input }, done);
      }}
    >
      <FormField id={`${id}-name`} label={t("itemMethods:reworks.name")}>
        <Input
          id={`${id}-name`}
          maxLength={200}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </FormField>
      <FormField
        id={`${id}-operation`}
        label={t("itemMethods:reworks.operation")}
      >
        <OptionSelect
          id={`${id}-operation`}
          value={operationId}
          onChange={setOperationId}
          noneLabel={t("itemMethods:reworks.anyOperation")}
          options={detail.operations.map((one) => ({
            value: one.id,
            label: one.name,
          }))}
        />
      </FormField>
      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="mb-1 font-medium text-sm">
          {t("itemMethods:reworks.steps")}
        </legend>
        {steps.map((step, index) => (
          <fieldset
            // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id until saved
            key={index}
            aria-label={t("production:instructions.steps.number", {
              number: index + 1,
            })}
            className="flex min-w-0 flex-col gap-3 rounded-lg border p-3"
          >
            <div className="flex items-center gap-2">
              <Input
                aria-label={t("itemMethods:reworks.stepName", {
                  number: index + 1,
                })}
                placeholder={t("itemMethods:reworks.stepPlaceholder")}
                maxLength={200}
                value={step.name}
                onChange={(event) =>
                  setStep(index, { name: event.target.value })
                }
              />
              <Input
                aria-label={t("itemMethods:reworks.stepMinutes", {
                  number: index + 1,
                })}
                placeholder={t("itemMethods:reworks.minutesPlaceholder")}
                inputMode="decimal"
                className="w-24 shrink-0"
                value={step.runMinutes}
                onChange={(event) =>
                  setStep(index, { runMinutes: event.target.value.trim() })
                }
              />
              <Button
                size="icon-xs"
                variant="ghost"
                disabled={steps.length === 1}
                aria-label={t("itemMethods:reworks.removeStep", {
                  number: index + 1,
                })}
                onClick={() =>
                  setSteps((all) => all.filter((_, at) => at !== index))
                }
              >
                <X aria-hidden />
              </Button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <RecordField
                id={`${id}-process-${index}`}
                label={t("itemMethods:operations.process")}
                value={step.processId}
                options={options.data?.processes}
                onChange={(processId) => setStep(index, { processId })}
              />
              <RecordField
                id={`${id}-center-${index}`}
                label={t("itemMethods:operations.workCenter")}
                value={step.workCenterId}
                options={options.data?.workCenters}
                onChange={(workCenterId) => setStep(index, { workCenterId })}
              />
              <FormField
                id={`${id}-setup-${index}`}
                label={t("itemMethods:operations.setupMinutes")}
              >
                <Input
                  id={`${id}-setup-${index}`}
                  inputMode="decimal"
                  value={step.setupMinutes}
                  onChange={(event) =>
                    setStep(index, { setupMinutes: event.target.value })
                  }
                />
              </FormField>
            </div>
            <FormField
              id={`${id}-instruction-${index}`}
              label={t("itemMethods:operations.instruction")}
            >
              <Textarea
                id={`${id}-instruction-${index}`}
                maxLength={5000}
                rows={2}
                value={step.instruction ?? ""}
                onChange={(event) =>
                  setStep(index, { instruction: event.target.value })
                }
              />
            </FormField>
          </fieldset>
        ))}
        {steps.length < MAX_STEPS && (
          <Button
            size="xs"
            variant="outline"
            className="self-start"
            onClick={() => setSteps((all) => [...all, EMPTY_STEP])}
          >
            <Plus aria-hidden className="size-3" />
            {t("itemMethods:reworks.addStep")}
          </Button>
        )}
      </fieldset>
    </FormDialog>
  );
}

/**
 * A process or work center of a step. Left out where there is none to
 * choose (the Maintenance app is off, or the reader may not see them); what
 * the step already has is kept then.
 */
function RecordField({
  id,
  label,
  value,
  options = [],
  onChange,
}: {
  id: string;
  label: string;
  value: string | null;
  options?: readonly { id: string; name: string }[];
  onChange: (value: string | null) => void;
}) {
  const { t } = useTranslation();
  if (options.length === 0) return null;
  const list = options.map((one) => ({ value: one.id, label: one.name }));
  // Only active ones are offered; an archived one stays until changed.
  if (value && !options.some((one) => one.id === value)) {
    list.push({ value, label: t("itemMethods:status.archived") });
  }
  return (
    <FormField id={id} label={label}>
      <OptionSelect
        id={id}
        value={value}
        onChange={onChange}
        noneLabel={t("itemMethods:common.none")}
        options={list}
      />
    </FormField>
  );
}
