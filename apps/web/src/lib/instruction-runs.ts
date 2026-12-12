import { compareDecimal } from "@margaya/apps";
import type {
  AssignedInstruction,
  InstructionRun,
  InstructionRunStep,
  StepAnswerInput,
} from "@/fetchers/production/instructions";
import type { OutboxItem } from "@/lib/offline-tasks/store";

// What a run looks like while answers given without a connection still wait
// on this device: the server's copy with those answers laid over it.

export type RunChange = { workspaceId: string; runId: string } & (
  | { stepId: string; answer: StepAnswerInput }
  | { overrideReason: string | null; occurredAt: string }
);

type Person = { name: string } | null | undefined;

/** Photos taken in this tab, by the id of the change that holds them. */
const photos = new Map<string, string>();

export function rememberPhoto(ref: string, file: Blob): void {
  photos.set(ref, URL.createObjectURL(file));
}

const isOf = (item: OutboxItem, runId: string) =>
  item.payload.runId === runId && item.state !== "attention";

/** Inside the limits or not; null for what has none. */
function passes(step: InstructionRunStep, value: StepAnswerInput["value"]) {
  if (step.checkKind === "pass_fail") return value === true;
  if (step.checkKind !== "number" || (step.min === null && step.max === null)) {
    return null;
  }
  const number = String(value);
  return (
    (step.min === null || compareDecimal(number, step.min) >= 0) &&
    (step.max === null || compareDecimal(number, step.max) <= 0)
  );
}

function answered(
  step: InstructionRunStep,
  answer: StepAnswerInput,
  by: Person,
): InstructionRunStep {
  const at = answer.occurredAt ?? new Date().toISOString();
  // Someone answered it later: theirs counts.
  if (step.record && step.record.recordedAt >= at) return step;
  const { fileId } = answer;
  const photo =
    step.checkKind === "photo" && fileId
      ? step.record?.photo?.id === fileId
        ? step.record.photo
        : ({
            id: fileId,
            url: photos.get(fileId) ?? "",
          } as NonNullable<InstructionRunStep["record"]>["photo"])
      : null;
  return {
    ...step,
    record: {
      value: step.checkKind === null ? null : (answer.value ?? null),
      photo,
      passed: passes(step, answer.value),
      note: answer.note ?? null,
      recordedBy: by?.name ?? null,
      recordedAt: at,
    },
  };
}

/** The run with what this device still has to send. */
export function withWaiting(
  run: InstructionRun,
  items: readonly OutboxItem[],
  by: Person,
): InstructionRun {
  if (run.finishedAt) return run;
  let shown = run;
  for (const item of items) {
    if (!isOf(item, run.id)) continue;
    if (item.kind === "instruction.answer") {
      const { stepId, answer } = item.payload as {
        stepId: string;
        answer: StepAnswerInput;
      };
      shown = {
        ...shown,
        steps: shown.steps.map((step) =>
          step.id === stepId ? answered(step, answer, by) : step,
        ),
      };
    } else if (item.kind === "instruction.finish") {
      shown = {
        ...shown,
        finishedAt: String(item.payload.occurredAt),
        finishedBy: by?.name ?? null,
        canDiscard: false,
      };
    }
  }
  return shown;
}

/** Where an instruction stands, with a finish that still waits here. */
export function withWaitingFinish<T extends AssignedInstruction>(
  state: T,
  items: readonly OutboxItem[],
  by: Person,
): T {
  const { open } = state;
  const finish =
    open &&
    items.find(
      (item) => item.kind === "instruction.finish" && isOf(item, open.id),
    );
  if (!open || !finish) return state;
  return {
    ...state,
    open: null,
    finished: {
      ...open,
      finishedAt: String(finish.payload.occurredAt),
      finishedBy: by?.name ?? null,
    },
  };
}
