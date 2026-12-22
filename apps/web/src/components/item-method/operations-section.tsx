import {
  ArrowDown,
  ArrowUp,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  OptionSelect,
  RecordSection,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import { OperationSkillField } from "@/components/people/person-picker";
import { InstructionPicker } from "@/components/production/instruction-picker";
import {
  OperationDocuments,
  useLinkedDocuments,
} from "@/components/quality/documents/documents-in-force";
import { Badge } from "@/components/ui/badge";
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
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  addItemMethodOperation,
  addItemOperationParameter,
  addItemOperationStep,
  addItemOperationTool,
  deleteItemMethodOperation,
  deleteItemOperationParameter,
  deleteItemOperationStep,
  deleteItemOperationTool,
  type ItemMethodDetail,
  type ItemMethodOperation,
  type ItemOperationStep,
  type ItemPickerItem,
  reorderItemMethodOperations,
  updateItemMethodOperation,
  updateItemOperationStep,
} from "@/fetchers/item-method/item-method";
import type { DocumentInForce } from "@/fetchers/quality/documents";
import { useItemMethodOptions } from "@/hooks/queries/item-method/use-item-methods";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { moveId } from "./bom-lines-section";
import {
  ConfirmMethodDelete,
  itemCode,
  OPERATION_TYPES,
  type OperationType,
  STEP_KINDS,
  type StepKind,
  useItemMethodLabels,
  type useMethodWriter,
} from "./item-method-ui";
import { ItemPicker } from "./item-picker";
import { MethodImportButton } from "./method-import";

type Writer = ReturnType<typeof useMethodWriter>;

/** Routing operations, numbered 10, 20, 30 in order, each with its steps, tools and parameters. */
export function OperationsSection({
  workspaceId,
  detail,
  editable,
  writer,
}: {
  workspaceId: string;
  detail: ItemMethodDetail;
  editable: boolean;
  writer: Writer;
}) {
  const { t } = useTranslation();
  const [dialog, setDialog] = useState<
    { mode: "add" } | { mode: "edit"; operation: ItemMethodOperation } | null
  >(null);
  const [deleting, setDeleting] = useState<ItemMethodOperation | null>(null);
  const ids = detail.operations.map((operation) => operation.id);
  const documents = useLinkedDocuments(workspaceId, {
    methodId: detail.method.id,
  });

  const move = (operation: ItemMethodOperation, step: -1 | 1) => {
    const next = moveId(ids, operation.id, step);
    if (!next) return;
    void writer.run((ack) =>
      reorderItemMethodOperations(detail.method.id, next, ack),
    );
  };

  return (
    <RecordSection
      id="item-method-operations"
      title={t("itemMethods:operations.title")}
      actions={
        editable && (
          <>
            <MethodImportButton
              workspaceId={workspaceId}
              methodId={detail.method.id}
              kind="operations"
            />
            <Button
              size="xs"
              variant="outline"
              onClick={() => setDialog({ mode: "add" })}
            >
              <Plus aria-hidden className="size-3" />
              {t("itemMethods:operations.add")}
            </Button>
          </>
        )
      }
    >
      {detail.operations.length === 0 ? (
        <SectionEmpty>
          {editable
            ? t("itemMethods:operations.emptyEditable")
            : t("itemMethods:operations.empty")}
        </SectionEmpty>
      ) : (
        <ol className="flex flex-col gap-3">
          {detail.operations.map((operation, index) => (
            <OperationCard
              key={operation.id}
              workspaceId={workspaceId}
              changeId={detail.changeRequest?.id}
              operation={operation}
              documents={documents}
              number={(index + 1) * 10}
              editable={editable}
              writer={writer}
              first={index === 0}
              last={index === detail.operations.length - 1}
              onEdit={() => setDialog({ mode: "edit", operation })}
              onMove={(step) => move(operation, step)}
              onDelete={() => setDeleting(operation)}
            />
          ))}
        </ol>
      )}
      <OperationDialog
        workspaceId={workspaceId}
        methodId={detail.method.id}
        state={dialog}
        onClose={() => setDialog(null)}
        writer={writer}
      />
      <ConfirmMethodDelete
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t("itemMethods:operations.deleteTitle", {
          name: deleting?.name ?? "",
        })}
        description={t("itemMethods:operations.deleteDescription")}
        pending={writer.pending}
        onConfirm={async () => {
          if (!deleting) return;
          const done = await writer.run(
            (ack) => deleteItemMethodOperation(deleting.id, ack),
            t("itemMethods:operations.deleted"),
          );
          if (done) setDeleting(null);
        }}
      />
    </RecordSection>
  );
}

function OperationCard({
  workspaceId,
  changeId,
  operation,
  documents,
  number,
  editable,
  writer,
  first,
  last,
  onEdit,
  onMove,
  onDelete,
}: {
  workspaceId: string;
  changeId?: string;
  operation: ItemMethodOperation;
  documents: readonly DocumentInForce[];
  number: number;
  editable: boolean;
  writer: Writer;
  first: boolean;
  last: boolean;
  onEdit: () => void;
  onMove: (step: -1 | 1) => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const labels = useItemMethodLabels();
  const [stepDialog, setStepDialog] = useState<
    { mode: "add" } | { mode: "edit"; step: ItemOperationStep } | null
  >(null);
  const [toolOpen, setToolOpen] = useState(false);
  const [parameterOpen, setParameterOpen] = useState(false);
  const place = operation.workCenter?.name ?? operation.workCenterText ?? null;
  const headingId = `operation-${operation.id}`;

  return (
    <li
      aria-labelledby={headingId}
      className="@container min-w-0 rounded-lg border border-border bg-card"
    >
      <div className="flex items-start gap-3 px-3 py-2.5">
        <span className="mt-0.5 shrink-0 font-mono text-muted-foreground text-xs tabular-nums">
          {number}
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id={headingId} className="break-words font-medium text-sm">
              {operation.name}
            </h3>
            <Badge variant="outline" size="sm">
              {labels.operationType[operation.type]}
            </Badge>
            {operation.parallel && (
              <Badge variant="info" size="sm">
                {t("itemMethods:operations.parallel")}
              </Badge>
            )}
          </div>
          <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-muted-foreground text-xs">
            {place && <span>{place}</span>}
            {operation.process && <span>{operation.process.name}</span>}
            <span className="tabular-nums">
              {t("itemMethods:operations.setupShort", {
                minutes: operation.setupMinutes,
              })}
            </span>
            <span className="tabular-nums">
              {t("itemMethods:operations.runShort", {
                minutes: operation.runMinutes,
              })}
            </span>
            {operation.inspectionChecklist && (
              <span>
                {operation.inspectionChecklist.name
                  ? t("itemMethods:operations.checklistShort", {
                      name: operation.inspectionChecklist.name,
                    })
                  : t("itemMethods:operations.checklist")}
              </span>
            )}
            {operation.workInstruction && (
              <span>
                {operation.workInstruction.number} ·{" "}
                {operation.workInstruction.name}
              </span>
            )}
          </p>
          {operation.instruction && (
            <p className="whitespace-pre-wrap break-words pt-1 text-sm">
              {operation.instruction}
            </p>
          )}
          <OperationDocuments
            workspaceId={workspaceId}
            operationId={operation.id}
            documents={documents}
          />
        </div>
        {editable && (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("itemMethods:operations.actionsFor", {
                    name: operation.name,
                  })}
                />
              }
            >
              <MoreHorizontal aria-hidden />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={onEdit}>
                <Pencil aria-hidden />
                {t("itemMethods:common.edit")}
              </MenuItem>
              <MenuItem onClick={() => setStepDialog({ mode: "add" })}>
                <Plus aria-hidden />
                {t("itemMethods:steps.add")}
              </MenuItem>
              <MenuItem onClick={() => setToolOpen(true)}>
                <Plus aria-hidden />
                {t("itemMethods:tools.add")}
              </MenuItem>
              <MenuItem onClick={() => setParameterOpen(true)}>
                <Plus aria-hidden />
                {t("itemMethods:parameters.add")}
              </MenuItem>
              <MenuSeparator />
              <MenuItem disabled={first} onClick={() => onMove(-1)}>
                <ArrowUp aria-hidden />
                {t("itemMethods:common.moveUp")}
              </MenuItem>
              <MenuItem disabled={last} onClick={() => onMove(1)}>
                <ArrowDown aria-hidden />
                {t("itemMethods:common.moveDown")}
              </MenuItem>
              <MenuSeparator />
              <MenuItem variant="destructive" onClick={onDelete}>
                <Trash2 aria-hidden />
                {t("itemMethods:common.delete")}
              </MenuItem>
            </MenuPopup>
          </Menu>
        )}
      </div>

      {(operation.steps.length > 0 ||
        operation.tools.length > 0 ||
        operation.parameters.length > 0) && (
        <div className="grid gap-3 border-border/60 border-t px-3 py-2.5 @2xl:grid-cols-2">
          {operation.steps.length > 0 && (
            <div className="min-w-0 @2xl:col-span-2">
              <h4 className="mb-1 font-medium text-muted-foreground text-xs">
                {t("itemMethods:steps.title")}
              </h4>
              <ol className="flex flex-col divide-y divide-border/60 rounded-md border border-border">
                {operation.steps.map((step, index) => (
                  <li
                    key={step.id}
                    className="flex min-h-9 items-center gap-2 px-2.5 py-1 text-sm"
                  >
                    <span className="w-5 shrink-0 text-muted-foreground text-xs tabular-nums">
                      {index + 1}
                    </span>
                    <span className="min-w-0 flex-1 break-words">
                      {step.label}
                      {step.required && (
                        <span className="text-muted-foreground">
                          {" "}
                          {t("itemMethods:steps.requiredMark")}
                        </span>
                      )}
                      <span className="block text-muted-foreground text-xs">
                        {labels.stepKind[step.kind]}
                        {step.kind === "number" &&
                          (step.min !== null || step.max !== null) &&
                          ` · ${step.min ?? "…"} – ${step.max ?? "…"} ${step.unit ?? ""}`}
                        {step.kind === "list" &&
                          ` · ${step.options.join(", ")}`}
                      </span>
                    </span>
                    {editable && (
                      <>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={t("itemMethods:steps.editLabel", {
                            name: step.label,
                          })}
                          onClick={() => setStepDialog({ mode: "edit", step })}
                        >
                          <Pencil aria-hidden />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={t("itemMethods:steps.removeLabel", {
                            name: step.label,
                          })}
                          onClick={() =>
                            void writer.run(
                              (ack) => deleteItemOperationStep(step.id, ack),
                              t("itemMethods:steps.removed"),
                            )
                          }
                        >
                          <X aria-hidden />
                        </Button>
                      </>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          )}
          {operation.tools.length > 0 && (
            <div className="min-w-0">
              <h4 className="mb-1 font-medium text-muted-foreground text-xs">
                {t("itemMethods:tools.title")}
              </h4>
              <ul className="flex flex-wrap gap-1.5">
                {operation.tools.map((tool) => (
                  <li key={tool.id}>
                    <Badge variant="secondary" className="max-w-full gap-1">
                      <span className="truncate">
                        {itemCode(tool.tool)} · {tool.tool.name}
                        {tool.quantity !== "1" && ` × ${tool.quantity}`}
                      </span>
                      {editable && (
                        <button
                          type="button"
                          className="rounded-sm p-0.5 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                          aria-label={t("itemMethods:tools.removeLabel", {
                            name: tool.tool.name,
                          })}
                          onClick={() =>
                            void writer.run(
                              (ack) => deleteItemOperationTool(tool.id, ack),
                              t("itemMethods:tools.removed"),
                            )
                          }
                        >
                          <X aria-hidden className="size-3" />
                        </button>
                      )}
                    </Badge>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {operation.parameters.length > 0 && (
            <div className="min-w-0">
              <h4 className="mb-1 font-medium text-muted-foreground text-xs">
                {t("itemMethods:parameters.title")}
              </h4>
              <dl className="flex flex-col gap-0.5 text-sm">
                {operation.parameters.map((parameter) => (
                  <div key={parameter.id} className="flex items-center gap-2">
                    <dt className="min-w-0 truncate text-muted-foreground">
                      {parameter.key}
                    </dt>
                    <dd className="min-w-0 flex-1 truncate">
                      {parameter.value} {parameter.unit ?? ""}
                    </dd>
                    {editable && (
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t("itemMethods:parameters.removeLabel", {
                          name: parameter.key,
                        })}
                        onClick={() =>
                          void writer.run(
                            (ack) =>
                              deleteItemOperationParameter(parameter.id, ack),
                            t("itemMethods:parameters.removed"),
                          )
                        }
                      >
                        <X aria-hidden />
                      </Button>
                    )}
                  </div>
                ))}
              </dl>
            </div>
          )}
        </div>
      )}
      <StepDialog
        operationId={operation.id}
        state={stepDialog}
        onClose={() => setStepDialog(null)}
        writer={writer}
      />
      <ToolDialog
        workspaceId={workspaceId}
        changeId={changeId}
        operationId={operation.id}
        open={toolOpen}
        onClose={() => setToolOpen(false)}
        writer={writer}
      />
      <ParameterDialog
        operationId={operation.id}
        open={parameterOpen}
        onClose={() => setParameterOpen(false)}
        writer={writer}
      />
    </li>
  );
}

// --- operation dialog --------------------------------------------------------

type OperationForm = {
  name: string;
  type: OperationType;
  workCenterId: string | null;
  workCenterText: string;
  processId: string | null;
  skillId: string | null;
  setupMinutes: string;
  parallel: boolean;
  instruction: string;
  inspectionChecklistId: string | null;
  workInstructionId: string | null;
  workInstructionRequired: boolean;
};

function initialOperation(
  operation: ItemMethodOperation | null,
): OperationForm {
  return {
    name: operation?.name ?? "",
    type: operation?.type ?? "process",
    workCenterId: operation?.workCenter?.id ?? null,
    workCenterText: operation?.workCenterText ?? "",
    processId: operation?.process?.id ?? null,
    skillId: operation?.skill?.id ?? null,
    setupMinutes: operation?.setupMinutes ?? "0",
    parallel: operation?.parallel ?? false,
    instruction: operation?.instruction ?? "",
    inspectionChecklistId: operation?.inspectionChecklist?.id ?? null,
    workInstructionId: operation?.workInstruction?.id ?? null,
    workInstructionRequired: operation?.workInstructionRequired ?? false,
  };
}

export const RUN_TIME_UNITS = [
  "minutes",
  "seconds",
  "hours",
  "per_minute",
  "per_hour",
] as const;
export type RunTimeUnit = (typeof RUN_TIME_UNITS)[number];

/**
 * Run time as it is typed (a time per unit, or units per hour or minute) in
 * the minutes per unit the routing stores, which keeps four decimals. Null
 * for what is no time, such as zero units per hour.
 */
export function minutesPerUnit(
  typed: string,
  unit: RunTimeUnit,
): string | null {
  const text = typedDecimal(typed) || "0";
  if (!/^\d{1,12}(\.\d{1,12})?$/.test(text)) return null;
  // Minutes keep every digit typed.
  if (unit === "minutes") return text;
  const value = Number(text);
  const minutes =
    unit === "seconds"
      ? value / 60
      : unit === "hours"
        ? value * 60
        : (unit === "per_hour" ? 60 : 1) / value;
  if (!Number.isFinite(minutes)) return null;
  return String(Number(minutes.toFixed(4)));
}

function OperationDialog({
  workspaceId,
  methodId,
  state,
  onClose,
  writer,
}: {
  workspaceId: string;
  methodId: string;
  state:
    | { mode: "add" }
    | { mode: "edit"; operation: ItemMethodOperation }
    | null;
  onClose: () => void;
  writer: Writer;
}) {
  const { t } = useTranslation();
  const labels = useItemMethodLabels();
  const id = useId();
  const open = state !== null;
  const editing = state?.mode === "edit" ? state.operation : null;
  const options = useItemMethodOptions(workspaceId, open);
  // Work instructions belong to the Production app.
  const apps = useWorkspaceApps(workspaceId);
  const { canReadWorkInstructions } = useWorkspacePermission();
  const instructions =
    apps.isEnabled("production") && canReadWorkInstructions();
  const [form, setForm] = useState(() => initialOperation(editing));
  const [runTime, setRunTime] = useState(editing?.runMinutes ?? "0");
  const [runUnit, setRunUnit] = useState<RunTimeUnit>("minutes");
  const [wasOpen, setWasOpen] = useState<typeof state>(null);
  if (state !== wasOpen) {
    setWasOpen(state);
    if (state) {
      setForm(initialOperation(editing));
      setRunTime(editing?.runMinutes ?? "0");
      setRunUnit("minutes");
    }
  }
  const runMinutes = minutesPerUnit(runTime, runUnit);
  const runUnitLabels: Record<RunTimeUnit, string> = {
    minutes: t("itemMethods:runTimeUnit.minutes"),
    seconds: t("itemMethods:runTimeUnit.seconds"),
    hours: t("itemMethods:runTimeUnit.hours"),
    per_minute: t("itemMethods:runTimeUnit.perMinute"),
    per_hour: t("itemMethods:runTimeUnit.perHour"),
  };
  const set = <K extends keyof OperationForm>(
    key: K,
    value: OperationForm[K],
  ) => setForm((current) => ({ ...current, [key]: value }));
  const workCenters = options.data?.workCenters ?? [];
  const processes = options.data?.processes ?? [];
  const checklists = options.data?.inspectionChecklists ?? [];

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (runMinutes === null) {
      toast.error(t("itemMethods:operations.runInvalid"));
      return;
    }
    const fields = {
      name: form.name.trim(),
      type: form.type,
      workCenterId: form.workCenterId,
      workCenterText: form.workCenterId
        ? null
        : form.workCenterText.trim() || null,
      processId: form.processId,
      skillId: form.skillId,
      setupMinutes: typedDecimal(form.setupMinutes) || "0",
      runMinutes,
      parallel: form.parallel,
      instruction: form.instruction.trim() || null,
      inspectionChecklistId:
        form.type === "inspection" ? form.inspectionChecklistId : null,
      ...(instructions
        ? {
            workInstructionId: form.workInstructionId,
            workInstructionRequired:
              form.workInstructionId !== null && form.workInstructionRequired,
          }
        : {}),
    };
    const done = editing
      ? await writer.run(
          (ack) =>
            updateItemMethodOperation(editing.id, {
              ...fields,
              acknowledgedWarnings: ack,
            }),
          t("itemMethods:operations.saved"),
        )
      : await writer.run(
          (ack) =>
            addItemMethodOperation(methodId, {
              ...fields,
              acknowledgedWarnings: ack,
            }),
          t("itemMethods:operations.added"),
        );
    if (done) onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {editing
                ? t("itemMethods:operations.editTitle")
                : t("itemMethods:operations.addTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("itemMethods:operations.formDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor={`${id}-name`}>
                  {t("itemMethods:operations.name")}
                </Label>
                <Input
                  id={`${id}-name`}
                  required
                  maxLength={200}
                  value={form.name}
                  onChange={(event) => set("name", event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-type`}>
                  {t("itemMethods:operations.type")}
                </Label>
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
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-process`}>
                  {t("itemMethods:operations.process")}
                </Label>
                <OptionSelect
                  id={`${id}-process`}
                  value={form.processId}
                  onChange={(value) => set("processId", value)}
                  noneLabel={t("itemMethods:common.none")}
                  options={processes.map((process) => ({
                    value: process.id,
                    label: process.name,
                  }))}
                />
              </div>
              <OperationSkillField
                workspaceId={workspaceId}
                value={form.skillId}
                name={editing?.skill?.name}
                onChange={(value) => set("skillId", value)}
              />
              {workCenters.length > 0 && (
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-center`}>
                    {t("itemMethods:operations.workCenter")}
                  </Label>
                  <OptionSelect
                    id={`${id}-center`}
                    value={form.workCenterId}
                    onChange={(value) => set("workCenterId", value)}
                    noneLabel={t("itemMethods:common.none")}
                    options={workCenters.map((center) => ({
                      value: center.id,
                      label: center.name,
                    }))}
                  />
                </div>
              )}
              {!form.workCenterId && (
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-place`}>
                    {t("itemMethods:operations.place")}
                  </Label>
                  <Input
                    id={`${id}-place`}
                    maxLength={200}
                    value={form.workCenterText}
                    onChange={(event) =>
                      set("workCenterText", event.target.value)
                    }
                  />
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-setup`}>
                  {t("itemMethods:operations.setupMinutes")}
                </Label>
                <Input
                  id={`${id}-setup`}
                  inputMode="decimal"
                  value={form.setupMinutes}
                  onChange={(event) => set("setupMinutes", event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-run`}>
                  {t("itemMethods:operations.runTime")}
                </Label>
                <div className="flex gap-2">
                  <Input
                    id={`${id}-run`}
                    inputMode="decimal"
                    className="w-24 shrink-0"
                    value={runTime}
                    aria-describedby={`${id}-run-result`}
                    onChange={(event) => setRunTime(event.target.value)}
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
                </div>
                {runUnit !== "minutes" && runMinutes !== null && (
                  <p
                    id={`${id}-run-result`}
                    className="text-muted-foreground text-xs tabular-nums"
                  >
                    {t("itemMethods:operations.runResult", {
                      minutes: runMinutes,
                    })}
                  </p>
                )}
              </div>
              {form.type === "inspection" && (
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor={`${id}-checklist`}>
                    {t("itemMethods:operations.checklist")}
                  </Label>
                  <OptionSelect
                    id={`${id}-checklist`}
                    value={form.inspectionChecklistId}
                    onChange={(value) => set("inspectionChecklistId", value)}
                    noneLabel={t("itemMethods:common.none")}
                    options={checklists.map((checklist) => ({
                      value: checklist.id,
                      label: checklist.name,
                    }))}
                  />
                </div>
              )}
            </div>
            <label
              className="flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-11"
              htmlFor={`${id}-parallel`}
            >
              <Switch
                id={`${id}-parallel`}
                checked={form.parallel}
                onCheckedChange={(checked) => set("parallel", Boolean(checked))}
              />
              {t("itemMethods:operations.parallelLabel")}
            </label>
            {instructions && (
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-work-instruction`}>
                  {t("itemMethods:operations.workInstruction")}
                </Label>
                <InstructionPicker
                  id={`${id}-work-instruction`}
                  workspaceId={workspaceId}
                  value={form.workInstructionId}
                  onChange={(value) => set("workInstructionId", value)}
                />
                {form.workInstructionId && (
                  <label
                    className="flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-11"
                    htmlFor={`${id}-instruction-required`}
                  >
                    <Switch
                      id={`${id}-instruction-required`}
                      checked={form.workInstructionRequired}
                      onCheckedChange={(checked) =>
                        set("workInstructionRequired", checked === true)
                      }
                    />
                    {t("itemMethods:operations.workInstructionRequired")}
                  </label>
                )}
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-instruction`}>
                {t("itemMethods:operations.instruction")}
              </Label>
              <Textarea
                id={`${id}-instruction`}
                maxLength={20000}
                value={form.instruction}
                onChange={(event) => set("instruction", event.target.value)}
              />
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("itemMethods:common.cancel")}
            </Button>
            <Button type="submit" loading={writer.pending}>
              {t("itemMethods:common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// --- step, tool and parameter dialogs ----------------------------------------

type StepForm = {
  kind: StepKind;
  label: string;
  help: string;
  required: boolean;
  min: string;
  max: string;
  unit: string;
  options: string;
};

function initialStep(step: ItemOperationStep | null): StepForm {
  return {
    kind: step?.kind ?? "pass_fail",
    label: step?.label ?? "",
    help: step?.help ?? "",
    required: step?.required ?? true,
    min: step?.min ?? "",
    max: step?.max ?? "",
    unit: step?.unit ?? "",
    options: step?.options.join("\n") ?? "",
  };
}

/** The list options a person typed, one per line, without blanks or repeats. */
export function parseOptions(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/\r?\n/)
        .map((option) => option.trim())
        .filter(Boolean),
    ),
  ];
}

function StepDialog({
  operationId,
  state,
  onClose,
  writer,
}: {
  operationId: string;
  state: { mode: "add" } | { mode: "edit"; step: ItemOperationStep } | null;
  onClose: () => void;
  writer: Writer;
}) {
  const { t } = useTranslation();
  const labels = useItemMethodLabels();
  const id = useId();
  const editing = state?.mode === "edit" ? state.step : null;
  const [form, setForm] = useState(() => initialStep(editing));
  const [wasOpen, setWasOpen] = useState<typeof state>(null);
  if (state !== wasOpen) {
    setWasOpen(state);
    if (state) setForm(initialStep(editing));
  }
  const set = <K extends keyof StepForm>(key: K, value: StepForm[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const number = form.kind === "number";
    const fields = {
      kind: form.kind,
      label: form.label.trim(),
      help: form.help.trim() || null,
      required: form.required,
      min: number ? typedDecimal(form.min) || null : null,
      max: number ? typedDecimal(form.max) || null : null,
      unit: number ? form.unit.trim() || null : null,
      options: form.kind === "list" ? parseOptions(form.options) : [],
    };
    const done = editing
      ? await writer.run(
          (ack) =>
            updateItemOperationStep(editing.id, {
              ...fields,
              acknowledgedWarnings: ack,
            }),
          t("itemMethods:steps.saved"),
        )
      : await writer.run(
          (ack) =>
            addItemOperationStep(operationId, {
              ...fields,
              acknowledgedWarnings: ack,
            }),
          t("itemMethods:steps.added"),
        );
    if (done) onClose();
  };

  return (
    <Dialog open={state !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {editing
                ? t("itemMethods:steps.editTitle")
                : t("itemMethods:steps.addTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("itemMethods:steps.formDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-kind`}>
                  {t("itemMethods:steps.kind")}
                </Label>
                <OptionSelect
                  id={`${id}-kind`}
                  value={form.kind}
                  onChange={(value) =>
                    set("kind", (value ?? "pass_fail") as StepKind)
                  }
                  options={STEP_KINDS.map((kind) => ({
                    value: kind,
                    label: labels.stepKind[kind],
                  }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-label`}>
                  {t("itemMethods:steps.label")}
                </Label>
                <Input
                  id={`${id}-label`}
                  required
                  maxLength={200}
                  value={form.label}
                  onChange={(event) => set("label", event.target.value)}
                />
              </div>
              {form.kind === "number" && (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor={`${id}-min`}>
                      {t("itemMethods:steps.min")}
                    </Label>
                    <Input
                      id={`${id}-min`}
                      inputMode="decimal"
                      value={form.min}
                      onChange={(event) => set("min", event.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`${id}-max`}>
                      {t("itemMethods:steps.max")}
                    </Label>
                    <Input
                      id={`${id}-max`}
                      inputMode="decimal"
                      value={form.max}
                      onChange={(event) => set("max", event.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`${id}-unit`}>
                      {t("itemMethods:steps.unit")}
                    </Label>
                    <Input
                      id={`${id}-unit`}
                      maxLength={20}
                      value={form.unit}
                      onChange={(event) => set("unit", event.target.value)}
                    />
                  </div>
                </>
              )}
            </div>
            {form.kind === "list" && (
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-options`}>
                  {t("itemMethods:steps.options")}
                </Label>
                <Textarea
                  id={`${id}-options`}
                  value={form.options}
                  onChange={(event) => set("options", event.target.value)}
                />
                <p className="text-muted-foreground text-xs">
                  {t("itemMethods:steps.optionsHint")}
                </p>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-help`}>
                {t("itemMethods:steps.help")}
              </Label>
              <Textarea
                id={`${id}-help`}
                maxLength={2000}
                value={form.help}
                onChange={(event) => set("help", event.target.value)}
              />
            </div>
            <label
              className="flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-11"
              htmlFor={`${id}-required`}
            >
              <Switch
                id={`${id}-required`}
                checked={form.required}
                onCheckedChange={(checked) => set("required", Boolean(checked))}
              />
              {t("itemMethods:steps.required")}
            </label>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("itemMethods:common.cancel")}
            </Button>
            <Button type="submit" loading={writer.pending}>
              {t("itemMethods:common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ToolDialog({
  workspaceId,
  changeId,
  operationId,
  open,
  onClose,
  writer,
}: {
  workspaceId: string;
  changeId?: string;
  operationId: string;
  open: boolean;
  onClose: () => void;
  writer: Writer;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [tool, setTool] = useState<ItemPickerItem | null>(null);
  const [quantity, setQuantity] = useState("1");
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setTool(null);
      setQuantity("1");
    }
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!tool) return;
    const done = await writer.run(
      (ack) =>
        addItemOperationTool(operationId, {
          toolItemId: tool.id,
          quantity: typedDecimal(quantity) || "1",
          acknowledgedWarnings: ack,
        }),
      t("itemMethods:tools.added"),
    );
    if (done) onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("itemMethods:tools.addTitle")}</DialogTitle>
            <DialogDescription>
              {t("itemMethods:tools.formDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <ItemPicker
              workspaceId={workspaceId}
              kinds={["tool"]}
              changeId={changeId}
              value={tool}
              onChange={setTool}
              label={t("itemMethods:tools.tool")}
            />
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-quantity`}>
                {t("itemMethods:tools.quantity")}
              </Label>
              <Input
                id={`${id}-quantity`}
                inputMode="decimal"
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
              />
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("itemMethods:common.cancel")}
            </Button>
            <Button type="submit" disabled={!tool} loading={writer.pending}>
              {t("itemMethods:common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ParameterDialog({
  operationId,
  open,
  onClose,
  writer,
}: {
  operationId: string;
  open: boolean;
  onClose: () => void;
  writer: Writer;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [form, setForm] = useState({ key: "", value: "", unit: "" });
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setForm({ key: "", value: "", unit: "" });
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const done = await writer.run(
      (ack) =>
        addItemOperationParameter(operationId, {
          key: form.key.trim(),
          value: form.value.trim(),
          unit: form.unit.trim() || null,
          acknowledgedWarnings: ack,
        }),
      t("itemMethods:parameters.added"),
    );
    if (done) onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("itemMethods:parameters.addTitle")}</DialogTitle>
            <DialogDescription>
              {t("itemMethods:parameters.formDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_5rem]">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-key`}>
                {t("itemMethods:parameters.key")}
              </Label>
              <Input
                id={`${id}-key`}
                required
                maxLength={100}
                value={form.key}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    key: event.target.value,
                  }))
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-value`}>
                {t("itemMethods:parameters.value")}
              </Label>
              <Input
                id={`${id}-value`}
                maxLength={500}
                value={form.value}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    value: event.target.value,
                  }))
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-unit`}>
                {t("itemMethods:parameters.unit")}
              </Label>
              <Input
                id={`${id}-unit`}
                maxLength={20}
                value={form.unit}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    unit: event.target.value,
                  }))
                }
              />
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("itemMethods:common.cancel")}
            </Button>
            <Button type="submit" loading={writer.pending}>
              {t("itemMethods:common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
