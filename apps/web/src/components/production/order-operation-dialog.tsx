import { ChevronRight, Plus, X } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { QuantityInput } from "@/components/inventory/pickers";
import {
  OPERATION_TYPES,
  type OperationType,
  STEP_KINDS,
  type StepKind,
  useItemMethodLabels,
} from "@/components/item-method/item-method-ui";
import {
  minutesPerUnit,
  parseOptions,
  RUN_TIME_UNITS,
  type RunTimeUnit,
} from "@/components/item-method/operations-section";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { OperationSkillField } from "@/components/people/person-picker";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { ItemPickerItem } from "@/fetchers/item-method/item-method";
import type {
  UpdateOperationInput,
  WorkOrder,
  WorkOrderOperation,
} from "@/fetchers/production/work-orders";
import { useWorkOrderMutations } from "@/hooks/mutations/production/use-work-order-mutations";
import { useItemMethodOptions } from "@/hooks/queries/item-method/use-item-methods";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { InstructionPicker } from "./instruction-picker";
import { OrderItemPicker, orNull, plain, useOrderError } from "./order-ui";

type StepRow = {
  key: string;
  id?: string;
  kind: StepKind;
  label: string;
  help: string | null;
  min: string;
  max: string;
  unit: string;
  options: string;
  required: boolean;
};
type ParameterRow = { key: string; name: string; value: string; unit: string };
type ToolRow = {
  key: string;
  itemId: string;
  label: string;
  quantity: string;
  note: string | null;
};

let rows = 0;
const rowKey = () => `row-${++rows}`;

const formOf = (operation: WorkOrderOperation | null) => ({
  name: operation?.name ?? "",
  type: (operation?.type ?? "process") as OperationType,
  processId: operation?.process?.id ?? null,
  skillId: operation?.skill?.id ?? null,
  workCenterId: operation?.workCenter?.id ?? null,
  workCenterText: operation?.workCenterText ?? "",
  setupMinutes: operation ? plain(operation.setupMinutes) : "0",
  instruction: operation?.instruction ?? "",
  inspectionChecklistId: operation?.checklist?.id ?? null,
  workInstructionId: operation?.workInstruction?.id ?? null,
  instructionRequired: operation?.instructionRequired ?? false,
});

const stepsOf = (operation: WorkOrderOperation | null): StepRow[] =>
  (operation?.steps ?? []).map((step) => ({
    key: step.id,
    id: step.id,
    kind: step.kind,
    label: step.label,
    help: step.help,
    min: step.min === null ? "" : plain(step.min),
    max: step.max === null ? "" : plain(step.max),
    unit: step.unit ?? "",
    options: step.options.join("\n"),
    required: step.required,
  }));

const signed = (value: string) => /^-?\d{1,12}(\.\d{1,6})?$/.test(value);

/**
 * One operation of this order. The item's own method never changes from
 * here, so people can write what this batch needs.
 */
export function OperationDialog({
  workspaceId,
  order,
  open,
  operation,
  onClose,
}: {
  workspaceId: string;
  order: WorkOrder;
  open: boolean;
  /** Null: a new one, after the last. */
  operation: WorkOrderOperation | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const labels = useItemMethodLabels();
  const explain = useOrderError();
  const { canReadWorkInstructions } = useWorkspacePermission();
  const options = useItemMethodOptions(workspaceId, open);
  const { addOperation, updateOperation } = useWorkOrderMutations({
    workspaceId,
    orderId: order.id,
  });
  const [form, setForm] = useState(() => formOf(operation));
  const [runTime, setRunTime] = useState("0");
  const [runUnit, setRunUnit] = useState<RunTimeUnit>("minutes");
  const [after, setAfter] = useState<string[] | null>(null);
  const [steps, setSteps] = useState<StepRow[]>([]);
  const [tools, setTools] = useState<ToolRow[]>([]);
  const [parameters, setParameters] = useState<ParameterRow[]>([]);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: only on opening
  useEffect(() => {
    if (!open) return;
    setForm(formOf(operation));
    setRunTime(operation ? plain(operation.runMinutes) : "0");
    setRunUnit("minutes");
    setAfter(operation ? operation.dependsOn : null);
    setSteps(stepsOf(operation));
    setTools(
      (operation?.tools ?? []).map((tool) => ({
        key: rowKey(),
        itemId: tool.itemId,
        label: `${tool.number} ${tool.name}`,
        quantity: plain(tool.quantity),
        note: tool.note,
      })),
    );
    setParameters(
      (operation?.parameters ?? []).map((parameter) => ({
        key: rowKey(),
        name: parameter.key,
        value: parameter.value,
        unit: parameter.unit ?? "",
      })),
    );
    setMore(
      !!operation &&
        operation.steps.length +
          operation.tools.length +
          operation.parameters.length >
          0,
    );
    setError(null);
  }, [open]);

  const set = <Key extends keyof typeof form>(
    key: Key,
    value: (typeof form)[Key],
  ) => setForm((current) => ({ ...current, [key]: value }));
  const runMinutes = minutesPerUnit(runTime, runUnit);
  const runUnitLabels: Record<RunTimeUnit, string> = {
    minutes: t("itemMethods:runTimeUnit.minutes"),
    seconds: t("itemMethods:runTimeUnit.seconds"),
    hours: t("itemMethods:runTimeUnit.hours"),
    per_minute: t("itemMethods:runTimeUnit.perMinute"),
    per_hour: t("itemMethods:runTimeUnit.perHour"),
  };
  const named = (list: readonly { id: string; name: string }[]) =>
    list.map((one) => ({ value: one.id, label: one.name }));
  const others = order.operations.filter(
    (one) => one.id !== operation?.id && one.status !== "cancelled",
  );

  const problem =
    runMinutes === null
      ? t("itemMethods:operations.runInvalid")
      : steps.some(
            (step) =>
              !step.label.trim() ||
              (step.kind === "number" &&
                [step.min, step.max].some((value) => value && !signed(value))),
          )
        ? t("production:orders.operationForm.stepInvalid")
        : parameters.some((parameter) => !parameter.name.trim())
          ? t("production:orders.operationForm.parameterInvalid")
          : null;

  const submit = () => {
    if (problem || runMinutes === null) {
      setError(problem);
      return;
    }
    setError(null);
    const input = {
      name: form.name.trim(),
      type: form.type,
      processId: form.processId,
      skillId: form.skillId,
      workCenterId: form.workCenterId,
      workCenterText: form.workCenterId ? null : orNull(form.workCenterText),
      setupMinutes: form.setupMinutes || "0",
      runMinutes,
      instruction: orNull(form.instruction),
      inspectionChecklistId:
        form.type === "inspection" ? form.inspectionChecklistId : null,
      ...(after ? { dependsOn: after } : {}),
      // Left out unless it changed: another version may be published now.
      ...(form.workInstructionId !== (operation?.workInstruction?.id ?? null)
        ? { workInstructionId: form.workInstructionId }
        : {}),
      instructionRequired: !!form.workInstructionId && form.instructionRequired,
      steps: steps.map((step) => ({
        ...(step.id ? { id: step.id } : {}),
        kind: step.kind,
        label: step.label.trim(),
        help: step.help,
        required: step.required,
        min: step.kind === "number" ? orNull(step.min) : null,
        max: step.kind === "number" ? orNull(step.max) : null,
        unit: step.kind === "number" ? orNull(step.unit) : null,
        options: step.kind === "list" ? parseOptions(step.options) : [],
      })),
      tools: tools.map(({ itemId, quantity, note }) => ({
        itemId,
        quantity: quantity || "1",
        note,
      })),
      parameters: parameters.map((parameter) => ({
        key: parameter.name.trim(),
        value: parameter.value.trim(),
        unit: orNull(parameter.unit),
      })),
    } satisfies UpdateOperationInput;
    const callbacks = {
      onSuccess: () => {
        toast.success(
          operation
            ? t("production:orders.operationForm.saved")
            : t("production:orders.operationForm.added"),
        );
        onClose();
      },
      onError: (caught: unknown) => setError(explain(caught)),
    };
    if (operation) {
      updateOperation.mutate({ id: operation.id, input }, callbacks);
    } else {
      addOperation.mutate(input, callbacks);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      className="sm:max-w-2xl"
      title={
        operation
          ? t("production:orders.operationForm.editTitle")
          : t("production:orders.operationForm.addTitle")
      }
      description={t("production:orders.operationForm.description")}
      submitLabel={t("production:orders.edit.submit")}
      submitDisabled={!form.name.trim()}
      pending={addOperation.isPending || updateOperation.isPending}
      error={error}
      onSubmit={submit}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={`${id}-name`}
          label={t("itemMethods:operations.name")}
          className="sm:col-span-2"
        >
          <Input
            id={`${id}-name`}
            maxLength={200}
            value={form.name}
            onChange={(event) => set("name", event.target.value)}
          />
        </FormField>
        <FormField id={`${id}-type`} label={t("itemMethods:operations.type")}>
          <OptionSelect
            id={`${id}-type`}
            value={form.type}
            onChange={(value) =>
              set("type", (value ?? "process") as OperationType)
            }
            options={OPERATION_TYPES.map((type) => ({
              value: type,
              label: labels.operationType[type],
            }))}
          />
        </FormField>
        <FormField
          id={`${id}-center`}
          label={t("itemMethods:operations.workCenter")}
        >
          <OptionSelect
            id={`${id}-center`}
            value={form.workCenterId}
            onChange={(value) => set("workCenterId", value)}
            noneLabel={t("itemMethods:common.none")}
            options={named(options.data?.workCenters ?? [])}
          />
        </FormField>
        {!form.workCenterId && (
          <FormField
            id={`${id}-place`}
            label={t("itemMethods:operations.place")}
          >
            <Input
              id={`${id}-place`}
              maxLength={200}
              value={form.workCenterText}
              onChange={(event) => set("workCenterText", event.target.value)}
            />
          </FormField>
        )}
        {(options.data?.processes.length ?? 0) > 0 && (
          <FormField
            id={`${id}-process`}
            label={t("itemMethods:operations.process")}
          >
            <OptionSelect
              id={`${id}-process`}
              value={form.processId}
              onChange={(value) => set("processId", value)}
              noneLabel={t("itemMethods:common.none")}
              options={named(options.data?.processes ?? [])}
            />
          </FormField>
        )}
        <OperationSkillField
          workspaceId={workspaceId}
          value={form.skillId}
          name={operation?.skill?.name}
          onChange={(value) => set("skillId", value)}
        />
        <FormField
          id={`${id}-setup`}
          label={t("itemMethods:operations.setupMinutes")}
        >
          <QuantityInput
            id={`${id}-setup`}
            decimals={3}
            value={form.setupMinutes}
            onChange={(value) => set("setupMinutes", value)}
          />
        </FormField>
        <FormField id={`${id}-run`} label={t("itemMethods:operations.runTime")}>
          <span className="flex gap-2">
            <QuantityInput
              id={`${id}-run`}
              className="w-24 shrink-0"
              decimals={4}
              value={runTime}
              onChange={setRunTime}
            />
            <OptionSelect
              label={t("itemMethods:operations.runTimeUnit")}
              value={runUnit}
              className="min-w-0"
              onChange={(value) =>
                setRunUnit((value ?? "minutes") as RunTimeUnit)
              }
              options={RUN_TIME_UNITS.map((unit) => ({
                value: unit,
                label: runUnitLabels[unit],
              }))}
            />
          </span>
        </FormField>
        {form.type === "inspection" && (
          <FormField
            id={`${id}-checklist`}
            label={t("itemMethods:operations.checklist")}
            className="sm:col-span-2"
          >
            <OptionSelect
              id={`${id}-checklist`}
              value={form.inspectionChecklistId}
              onChange={(value) => set("inspectionChecklistId", value)}
              noneLabel={t("itemMethods:common.none")}
              options={named(options.data?.inspectionChecklists ?? [])}
            />
          </FormField>
        )}
        {canReadWorkInstructions() && (
          <FormField
            id={`${id}-work-instruction`}
            label={t("production:orders.operation.workInstruction")}
            className="sm:col-span-2"
          >
            <InstructionPicker
              id={`${id}-work-instruction`}
              workspaceId={workspaceId}
              value={form.workInstructionId}
              onChange={(value) => set("workInstructionId", value)}
            />
            {form.workInstructionId && (
              <label
                htmlFor={`${id}-required`}
                className="flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-11"
              >
                <Switch
                  id={`${id}-required`}
                  checked={form.instructionRequired}
                  onCheckedChange={(checked) =>
                    set("instructionRequired", Boolean(checked))
                  }
                />
                {t("production:orders.operationForm.instructionRequired")}
              </label>
            )}
          </FormField>
        )}
      </div>
      {others.length > 0 && (
        <fieldset className="space-y-1.5">
          <legend className="font-medium text-sm">
            {t("production:orders.operations.after")}
          </legend>
          <p className="text-muted-foreground text-xs">
            {after === null
              ? t("production:orders.operationForm.afterLast")
              : after.length === 0
                ? t("production:orders.operationForm.afterNone")
                : t("production:orders.operationForm.afterHint")}
          </p>
          <div className="grid gap-x-4 sm:grid-cols-2">
            {others.map((one) => (
              <label
                key={one.id}
                htmlFor={`${id}-after-${one.id}`}
                className="flex min-h-8 min-w-0 items-center gap-2 text-sm pointer-coarse:min-h-11"
              >
                <Checkbox
                  id={`${id}-after-${one.id}`}
                  checked={after?.includes(one.id) ?? false}
                  onCheckedChange={(checked) =>
                    setAfter(
                      checked
                        ? [...(after ?? []), one.id]
                        : (after ?? []).filter((other) => other !== one.id),
                    )
                  }
                />
                <span className="min-w-0 break-words">
                  {order.operations.indexOf(one) + 1}. {one.name}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <FormField
        id={`${id}-text`}
        label={t("itemMethods:operations.instruction")}
      >
        <Textarea
          id={`${id}-text`}
          maxLength={20000}
          value={form.instruction}
          onChange={(event) => set("instruction", event.target.value)}
        />
      </FormField>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="-ms-2"
        aria-expanded={more}
        onClick={() => setMore(!more)}
      >
        <ChevronRight
          aria-hidden
          className={cn("transition-transform", more && "rotate-90")}
        />
        {t("production:orders.operationForm.more")}
      </Button>
      {more && (
        <>
          <StepRows id={id} rows={steps} onChange={setSteps} />
          <RowList
            title={t("production:orders.operations.parameters")}
            addLabel={t("production:orders.operationForm.addParameter")}
            onAdd={() =>
              setParameters([
                ...parameters,
                { key: rowKey(), name: "", value: "", unit: "" },
              ])
            }
          >
            {parameters.map((parameter) => {
              const change = (patch: Partial<ParameterRow>) =>
                setParameters(
                  parameters.map((one) =>
                    one === parameter ? { ...one, ...patch } : one,
                  ),
                );
              return (
                <Row
                  key={parameter.key}
                  onRemove={() =>
                    setParameters(parameters.filter((one) => one !== parameter))
                  }
                >
                  <Input
                    className="min-w-32 flex-[2]"
                    aria-label={t("production:orders.operationForm.setting")}
                    placeholder={t("production:orders.operationForm.setting")}
                    maxLength={100}
                    value={parameter.name}
                    onChange={(event) => change({ name: event.target.value })}
                  />
                  <Input
                    className="min-w-20 flex-1"
                    aria-label={t("production:orders.traveler.value")}
                    placeholder={t("production:orders.traveler.value")}
                    maxLength={500}
                    value={parameter.value}
                    onChange={(event) => change({ value: event.target.value })}
                  />
                  <Input
                    className="w-20"
                    aria-label={t("production:orders.traveler.unit")}
                    placeholder={t("production:orders.traveler.unit")}
                    maxLength={20}
                    value={parameter.unit}
                    onChange={(event) => change({ unit: event.target.value })}
                  />
                </Row>
              );
            })}
          </RowList>
          <RowList title={t("production:orders.operations.tools")}>
            {tools.map((tool) => (
              <Row
                key={tool.key}
                onRemove={() => setTools(tools.filter((one) => one !== tool))}
              >
                <span className="min-w-0 flex-1 break-words text-sm">
                  {tool.label}
                </span>
                <QuantityInput
                  className="w-20"
                  label={t("production:orders.fields.quantity")}
                  value={tool.quantity}
                  onChange={(quantity) =>
                    setTools(
                      tools.map((one) =>
                        one === tool ? { ...one, quantity } : one,
                      ),
                    )
                  }
                />
              </Row>
            ))}
            <li>
              <ToolPicker
                workspaceId={workspaceId}
                onPick={(item) =>
                  setTools([
                    ...tools.filter((one) => one.itemId !== item.id),
                    {
                      key: rowKey(),
                      itemId: item.id,
                      label: `${item.number} ${item.name}`,
                      quantity: "1",
                      note: null,
                    },
                  ])
                }
              />
            </li>
          </RowList>
        </>
      )}
    </FormDialog>
  );
}

const TOOL_KINDS = ["tool"];

function ToolPicker({
  workspaceId,
  onPick,
}: {
  workspaceId: string;
  onPick: (item: ItemPickerItem) => void;
}) {
  const { t } = useTranslation();
  return (
    <OrderItemPicker
      workspaceId={workspaceId}
      kinds={TOOL_KINDS}
      label={t("production:orders.operationForm.addTool")}
      value={null}
      onChange={(item) => item && onPick(item)}
    />
  );
}

function StepRows({
  id,
  rows: steps,
  onChange,
}: {
  id: string;
  rows: StepRow[];
  onChange: (rows: StepRow[]) => void;
}) {
  const { t } = useTranslation();
  const { stepKind } = useItemMethodLabels();
  return (
    <RowList
      title={t("production:orders.operations.steps")}
      addLabel={t("production:orders.operationForm.addStep")}
      onAdd={() =>
        onChange([
          ...steps,
          {
            key: rowKey(),
            kind: "pass_fail",
            label: "",
            help: null,
            min: "",
            max: "",
            unit: "",
            options: "",
            required: true,
          },
        ])
      }
    >
      {steps.map((step) => {
        const change = (patch: Partial<StepRow>) =>
          onChange(
            steps.map((one) => (one === step ? { ...one, ...patch } : one)),
          );
        return (
          <Row
            key={step.key}
            onRemove={() => onChange(steps.filter((one) => one !== step))}
          >
            <Input
              className="min-w-40 flex-[2]"
              aria-label={t("production:orders.traveler.step")}
              placeholder={t("production:orders.traveler.step")}
              maxLength={200}
              value={step.label}
              onChange={(event) => change({ label: event.target.value })}
            />
            <OptionSelect
              className="w-32 min-w-0"
              label={t("production:orders.operationForm.stepKind")}
              value={step.kind}
              onChange={(value) =>
                change({ kind: (value ?? "pass_fail") as StepKind })
              }
              options={STEP_KINDS.map((kind) => ({
                value: kind,
                label: stepKind[kind],
              }))}
            />
            {step.kind === "number" &&
              (
                [
                  ["min", t("production:orders.operationForm.min")],
                  ["max", t("production:orders.operationForm.max")],
                  ["unit", t("production:orders.traveler.unit")],
                ] as const
              ).map(([key, label]) => (
                <Input
                  key={key}
                  className="w-20"
                  aria-label={label}
                  placeholder={label}
                  maxLength={20}
                  value={step[key]}
                  onChange={(event) => change({ [key]: event.target.value })}
                />
              ))}
            {step.kind === "list" && (
              <Textarea
                className="w-full"
                aria-label={t("production:orders.operationForm.choices")}
                placeholder={t("production:orders.operationForm.choices")}
                value={step.options}
                onChange={(event) => change({ options: event.target.value })}
              />
            )}
            <label
              htmlFor={`${id}-${step.key}-required`}
              className="flex min-h-8 items-center gap-1.5 text-xs pointer-coarse:min-h-11"
            >
              <Checkbox
                id={`${id}-${step.key}-required`}
                checked={step.required}
                onCheckedChange={(checked) =>
                  change({ required: Boolean(checked) })
                }
              />
              {t("production:orders.operations.required")}
            </label>
          </Row>
        );
      })}
    </RowList>
  );
}

function RowList({
  title,
  addLabel,
  onAdd,
  children,
}: {
  title: string;
  addLabel?: string;
  onAdd?: () => void;
  children: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium text-sm">{title}</p>
        {onAdd && (
          <Button type="button" variant="ghost" size="xs" onClick={onAdd}>
            <Plus aria-hidden />
            {addLabel}
          </Button>
        )}
      </div>
      <ul className="space-y-2">{children}</ul>
    </div>
  );
}

function Row({
  onRemove,
  children,
}: {
  onRemove: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const label = t("production:orders.operationForm.removeRow");
  return (
    <li className="flex items-start gap-1.5 rounded-lg border bg-card p-2">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {children}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        title={label}
        onClick={onRemove}
      >
        <X aria-hidden />
      </Button>
    </li>
  );
}
