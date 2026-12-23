import { Link, useNavigate } from "@tanstack/react-router";
import { Camera, Check, CircleAlert, ClipboardCheck, X } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { ReadingsGrid } from "@/components/quality/inspection/lot-page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type {
  FloorOperation,
  FloorStep,
  StepAnswerInput,
} from "@/fetchers/production/floor";
import { useCreateInspection } from "@/hooks/mutations/inspection/use-inspection-mutations";
import type { OperationActions } from "@/hooks/mutations/production/use-floor-mutations";
import { useUploadRecordFile } from "@/hooks/mutations/record-file/use-record-service-mutations";
import { useInspectionLot } from "@/hooks/queries/quality/use-inspection";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { formatDateTime } from "@/lib/format";
import { useSharedDeviceMode } from "@/lib/shared-device";
import { BIG_BUTTON, type FloorPosting } from "./floor-ui";

/** The record type of an operation: its photos and notes. */
export const OPERATION_RECORD = "work_order_operation";

/** The answer that counts: of this unit, or of the whole operation. */
const answerOf = (step: FloorStep, lotId: string | null) =>
  step.answers.find((answer) => answer.lotId === lotId);

/** Required steps that have no passing answer yet. */
export const openStepCount = (steps: readonly FloorStep[]) =>
  steps.filter(
    (step) =>
      step.required &&
      (step.answers.length === 0 ||
        step.answers.some((answer) => answer.passed === false)),
  ).length;

/** The steps of the routing: each with the control its answer needs. */
export function OperationSteps({
  workspaceId,
  operation,
  actions,
  posting,
  enabled,
  lotId,
  choice,
}: {
  workspaceId: string;
  operation: FloorOperation;
  actions: OperationActions;
  posting: FloorPosting;
  enabled: boolean;
  /** The serial number the answers are about; null for all of them. */
  lotId: string | null;
  /** The control that chooses it. */
  choice: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {operation.inspectionLot && (
        <InspectionLotStep
          workspaceId={workspaceId}
          lot={operation.inspectionLot}
        />
      )}
      {operation.inspection && (
        <InspectionStep
          workspaceId={workspaceId}
          operation={operation}
          inspection={operation.inspection}
          enabled={enabled}
        />
      )}
      {operation.steps.length > 0 && choice}
      <ol className="flex flex-col gap-3">
        {operation.steps.map((step, index) => (
          <StepCard
            // Another unit has answers of its own.
            key={`${step.id}:${lotId ?? ""}`}
            workspaceId={workspaceId}
            operationId={operation.id}
            number={index + 1}
            step={step}
            lotId={lotId}
            actions={actions}
            posting={posting}
            enabled={enabled}
          />
        ))}
      </ol>
    </div>
  );
}

function StepCard({
  workspaceId,
  operationId,
  number,
  step,
  lotId,
  actions,
  posting,
  enabled,
}: {
  workspaceId: string;
  operationId: string;
  number: number;
  step: FloorStep;
  lotId: string | null;
  actions: OperationActions;
  posting: FloorPosting;
  enabled: boolean;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const format = useFormatQuantity();
  const shown = answerOf(step, lotId);
  const [text, setText] = useState("");
  const camera = useRef<HTMLInputElement>(null);
  const upload = useUploadRecordFile({
    workspaceId,
    recordType: OPERATION_RECORD,
    recordId: operationId,
  });
  const name = `step-${step.id}`;
  const busy = posting.doing === name;

  const send = (input: StepAnswerInput) =>
    void posting.run(
      name,
      () => actions.answer(step.id, step.label, { ...input, lotId }),
      () => {
        setText("");
        return null;
      },
    );
  const onPhoto = (file: File | undefined) => {
    if (!file) return;
    void posting.run(name, async () => {
      const stored = await upload.mutateAsync({ file });
      return actions.answer(step.id, step.label, { fileId: stored.id, lotId });
    });
  };
  const limits =
    step.kind === "number" && (step.min !== null || step.max !== null)
      ? step.min !== null && step.max !== null
        ? t("production:floor.steps.between", {
            min: format(step.min),
            max: format(step.max, step.unit),
          })
        : step.min !== null
          ? t("production:floor.steps.atLeast", {
              min: format(step.min, step.unit),
            })
          : t("production:floor.steps.atMost", {
              max: format(step.max ?? "0", step.unit),
            })
      : null;
  const said =
    shown &&
    (typeof shown.value === "boolean"
      ? shown.value
        ? t("production:floor.steps.pass")
        : t("production:floor.steps.fail")
      : shown.value !== null
        ? [String(shown.value), step.kind === "number" && step.unit]
            .filter(Boolean)
            .join(" ")
        : shown.fileId
          ? t("production:floor.steps.photoAdded")
          : null);
  const numeric = /^-?\d{1,12}([.,]\d{1,6})?$/.test(text.trim());

  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 break-words font-medium text-base">
          <span className="me-2 text-muted-foreground tabular-nums">
            {number}.
          </span>
          {step.label}
        </p>
        {shown ? (
          <Badge
            variant={shown.passed === false ? "error" : "success"}
            className="shrink-0 text-sm sm:text-sm"
          >
            {shown.passed === false ? (
              <CircleAlert aria-hidden />
            ) : (
              <Check aria-hidden />
            )}
            {said}
          </Badge>
        ) : (
          step.required && (
            <Badge variant="outline" className="shrink-0 text-sm sm:text-sm">
              {t("production:floor.steps.required")}
            </Badge>
          )
        )}
      </div>
      {(step.help || limits) && (
        <p className="break-words text-base text-muted-foreground">
          {[step.help, limits].filter(Boolean).join(" · ")}
        </p>
      )}
      {shown && (
        <p className="text-muted-foreground text-sm">
          {[
            shown.recordedBy?.name,
            formatDateTime(shown.recordedAt, i18n.language),
            shown.note,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
      {enabled && step.kind === "pass_fail" && (
        <div className="grid grid-cols-2 gap-3">
          <Button
            variant="outline"
            aria-pressed={shown?.value === true}
            className={cn(
              BIG_BUTTON,
              shown?.value === true && "border-success ring-1 ring-success/40",
            )}
            disabled={busy}
            onClick={() => send({ value: true })}
          >
            <Check aria-hidden />
            {t("production:floor.steps.pass")}
          </Button>
          <Button
            variant="destructive-outline"
            aria-pressed={shown?.value === false}
            className={cn(
              BIG_BUTTON,
              shown?.value === false &&
                "border-destructive ring-1 ring-destructive/40",
            )}
            disabled={busy}
            onClick={() => send({ value: false })}
          >
            <X aria-hidden />
            {t("production:floor.steps.fail")}
          </Button>
        </div>
      )}
      {enabled && step.kind === "list" && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {step.options.map((option) => (
            <Button
              key={option}
              variant="outline"
              aria-pressed={shown?.value === option}
              className={cn(
                "h-auto min-h-14 whitespace-normal py-2 text-base sm:h-auto sm:text-base",
                shown?.value === option &&
                  "border-primary bg-accent ring-1 ring-primary/40",
              )}
              disabled={busy}
              onClick={() => send({ value: option })}
            >
              {option}
            </Button>
          ))}
        </div>
      )}
      {enabled && (step.kind === "number" || step.kind === "text") && (
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const value = text.trim();
            if (step.kind === "text") {
              if (value) send({ value });
            } else if (numeric)
              send({ value: Number(value.replace(",", ".")) });
          }}
        >
          <Label htmlFor={`${id}-value`} className="sr-only">
            {step.label}
          </Label>
          {step.kind === "number" ? (
            <Input
              id={`${id}-value`}
              inputMode="decimal"
              autoComplete="off"
              value={text}
              placeholder={step.unit ?? undefined}
              onChange={(event) => setText(event.target.value)}
              className="h-14 flex-1 text-lg sm:text-lg [&_[data-slot=input]]:h-full sm:[&_[data-slot=input]]:h-full"
            />
          ) : (
            <Textarea
              id={`${id}-value`}
              rows={2}
              maxLength={2000}
              value={text}
              className="flex-1 text-base sm:text-base"
              onChange={(event) => setText(event.target.value)}
            />
          )}
          <Button
            type="submit"
            className="h-14 px-6 text-base sm:h-14 sm:text-base"
            disabled={step.kind === "text" ? !text.trim() : !numeric}
            loading={busy}
          >
            {t("production:floor.steps.save")}
          </Button>
        </form>
      )}
      {enabled && step.kind === "photo" && (
        <>
          <input
            ref={camera}
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(event) => {
              onPhoto(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
          <Button
            variant="outline"
            className={BIG_BUTTON}
            loading={busy}
            onClick={() => camera.current?.click()}
          >
            <Camera aria-hidden />
            {t("production:floor.steps.takePhoto")}
          </Button>
        </>
      )}
    </li>
  );
}

/**
 * The quality inspection lot the operation opened: readings go in right
 * here, and the operation finishes once the lot is decided on its page.
 */
function InspectionLotStep({
  workspaceId,
  lot,
}: {
  workspaceId: string;
  lot: NonNullable<FloorOperation["inspectionLot"]>;
}) {
  const { t } = useTranslation();
  const onDevice = useSharedDeviceMode();
  const {
    canCreateQualityIssues,
    canReadInspectionPlans,
    canUpdateQualityIssues,
  } = useWorkspacePermission();
  const [open, setOpen] = useState(false);
  const decided = lot.status === "accepted" || lot.status === "rejected";
  const rejected = lot.status === "rejected";
  // Recording a reading needs these two, as on the lot's own page.
  const mayRecord =
    !decided &&
    lot.status !== "in_review" &&
    canCreateQualityIssues() &&
    canReadInspectionPlans();
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="flex min-w-0 flex-col gap-0.5">
          <span className="flex items-start gap-2 font-medium text-base">
            <ClipboardCheck
              aria-hidden
              className="mt-0.5 size-5 shrink-0 text-muted-foreground"
            />
            <span className="min-w-0 break-words">
              {t("production:floor.inspectionLot.title", {
                number: lot.number,
              })}
            </span>
          </span>
          <span className="ps-7 text-muted-foreground text-sm">
            {t("production:floor.inspectionLot.samples", {
              count: lot.sampleSize,
            })}
          </span>
        </p>
        <Badge
          variant={!decided ? "info" : rejected ? "error" : "success"}
          className="shrink-0 text-sm sm:text-sm"
        >
          {lot.status === "in_review"
            ? t("production:floor.inspectionLot.inReview")
            : !decided
              ? t("production:floor.inspection.open")
              : rejected
                ? t("production:floor.inspection.failed")
                : t("production:floor.inspection.passed")}
        </Badge>
      </div>
      {mayRecord && (
        <Button
          variant={open ? "outline" : "default"}
          className={BIG_BUTTON}
          aria-expanded={open}
          onClick={() => setOpen((shown) => !shown)}
        >
          {open
            ? t("production:floor.inspectionLot.hide")
            : t("production:floor.inspectionLot.record")}
        </Button>
      )}
      {open && mayRecord && (
        <FloorLotReadings workspaceId={workspaceId} lotId={lot.id} />
      )}
      {/* Deciding and the lot's history are office work, never a device's. */}
      {!onDevice && (decided || canUpdateQualityIssues()) && (
        <Button
          variant="outline"
          className={BIG_BUTTON}
          render={
            <Link
              to="/dashboard/workspace/$workspaceId/quality/lots/$lotId"
              params={{ workspaceId, lotId: lot.id }}
            />
          }
        >
          {decided
            ? t("production:floor.inspection.view")
            : t("production:floor.inspectionLot.decide")}
        </Button>
      )}
    </section>
  );
}

/**
 * The lot's measurement grid at the operation: readings go in here, on a
 * shared device too; the decision is someone else's.
 */
function FloorLotReadings({
  workspaceId,
  lotId,
}: {
  workspaceId: string;
  lotId: string;
}) {
  const { t } = useTranslation();
  const query = useInspectionLot(workspaceId, lotId);
  const [, setDirty] = useState(false);
  if (query.isError) {
    return (
      <p className="text-muted-foreground text-sm" role="alert">
        {t("production:floor.inspectionLot.unavailable")}
      </p>
    );
  }
  if (!query.data) return <Skeleton className="h-32 w-full" />;
  const lot = query.data;
  return (
    <ReadingsGrid
      floor
      workspaceId={workspaceId}
      lot={lot}
      editable={lot.status === "pending" || lot.status === "in_progress"}
      onDirtyChange={setDirty}
    />
  );
}

/** The checklist of the operation: start it, go on with it, or its result. */
function InspectionStep({
  workspaceId,
  operation,
  inspection,
  enabled,
}: {
  workspaceId: string;
  operation: FloorOperation;
  inspection: NonNullable<FloorOperation["inspection"]>;
  enabled: boolean;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const create = useCreateInspection(operation.taskId);
  // A run is a task change of the order's project: the API checks it too.
  const mayRun = useWorkspacePermission().canInProject(
    operation.project.id,
    "updateTasks",
  );
  const { run } = inspection;
  const over = run?.status === "completed";
  const failed = run?.outcome === "fail";
  const to =
    "/dashboard/workspace/$workspaceId/project/$projectId/inspections/$runId";
  const start = async () => {
    const created = await create.mutateAsync({
      checklistId: inspection.id,
      operationId: operation.id,
      start: true,
    });
    void navigate({
      to,
      params: {
        workspaceId,
        projectId: operation.project.id,
        runId: created.id,
      },
    });
  };
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="flex min-w-0 items-start gap-2 font-medium text-base">
          <ClipboardCheck
            aria-hidden
            className="mt-0.5 size-5 shrink-0 text-muted-foreground"
          />
          <span className="min-w-0 break-words">{inspection.name}</span>
        </p>
        {run && (
          <Badge
            variant={!over ? "info" : failed ? "error" : "success"}
            className="shrink-0 text-sm sm:text-sm"
          >
            {!over
              ? t("production:floor.inspection.open")
              : failed
                ? t("production:floor.inspection.failed")
                : t("production:floor.inspection.passed")}
          </Badge>
        )}
      </div>
      {create.isError && (
        <p role="alert" className="text-base text-destructive-foreground">
          {t("production:floor.inspection.error")}
        </p>
      )}
      {run && (
        <Button
          variant={over ? "outline" : "default"}
          className={BIG_BUTTON}
          render={
            <Link
              to={to}
              params={{
                workspaceId,
                projectId: operation.project.id,
                runId: run.id,
              }}
            />
          }
        >
          {over
            ? t("production:floor.inspection.view")
            : t("production:floor.inspection.continue")}
        </Button>
      )}
      {enabled && mayRun && (!run || (over && failed)) && (
        <Button
          variant={run ? "outline" : "default"}
          className={BIG_BUTTON}
          loading={create.isPending}
          onClick={() => void start().catch(() => undefined)}
        >
          {run
            ? t("production:floor.inspection.again")
            : t("production:floor.inspection.start")}
        </Button>
      )}
    </section>
  );
}
