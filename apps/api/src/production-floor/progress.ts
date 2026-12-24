import {
  addDecimal,
  compareDecimal,
  divideDecimal,
  multiplyDecimal,
} from "@margaya/apps";
import type {
  ItemOperationStepKind,
  StepAnswer,
  WithinToleranceMode,
  WorkOrderOperationStatus,
  WorkOrderQuantityKind,
} from "../database/schema";
import type { PostingProblem } from "../utils/posting";

// What the pieces reported at the operations add up to. Pure, in decimal
// strings.

export type ProgressOperation = {
  id: string;
  status: WorkOrderOperationStatus;
  targetQuantity: string;
  goodQuantity: string;
  scrappedQuantity: string;
  reworkOfId: string | null;
};
export type OperationLink = { operationId: string; dependsOnId: string };

export const subtract = (a: string, b: string) =>
  addDecimal(a, multiplyDecimal(b, "-1"));
export const sum = (values: readonly string[]) =>
  values.reduce((total, value) => addDecimal(total, value), "0");
/** "2.500000" reads as "2.5" in a message. */
export const plain = (value: string) => addDecimal(value, "0");
const smaller = (a: string, b: string) => (compareDecimal(a, b) <= 0 ? a : b);

const counts = (operation: ProgressOperation) =>
  operation.status !== "cancelled";

/** The operations that redo work of this one, and those that redo theirs. */
function reworksOf<Operation extends ProgressOperation>(
  operations: readonly Operation[],
  operationId: string,
  seen = new Set<string>([operationId]),
): Operation[] {
  return operations
    .filter((one) => one.reworkOfId === operationId && !seen.has(one.id))
    .flatMap((one) => {
      seen.add(one.id);
      return [one, ...reworksOf(operations, one.id, seen)];
    });
}

/**
 * The operations the order's pieces leave from: the ones of the routing that
 * no other one comes after. Redone work counts with the operation it redoes.
 */
export function lastOperations<Operation extends ProgressOperation>(
  operations: readonly Operation[],
  links: readonly OperationLink[],
): Operation[] {
  const byId = new Map(operations.map((one) => [one.id, one]));
  const followed = new Set<string>();
  // Back from every routing operation to all that come before it, also
  // through cancelled ones and redone work.
  const walk = (id: string) => {
    for (const link of links) {
      if (link.operationId !== id || followed.has(link.dependsOnId)) continue;
      followed.add(link.dependsOnId);
      walk(link.dependsOnId);
    }
  };
  // Also back from redone work: the steps a rework routing runs
  // before its last one lead up to it and are never last themselves.
  for (const operation of operations) {
    if (counts(operation)) walk(operation.id);
  }
  return [...byId.values()].filter(
    (one) => counts(one) && !one.reworkOfId && !followed.has(one.id),
  );
}

/** Good pieces of an operation, with the ones that were sent back and redone. */
export function goodWithRework(
  operations: readonly ProgressOperation[],
  operation: ProgressOperation,
): string {
  return sum([
    operation.goodQuantity,
    ...reworksOf(operations, operation.id)
      .filter(counts)
      .map((one) => one.goodQuantity),
  ]);
}

/** Finished pieces of the order: what its last operations all have passed. */
export function completedPieces(
  operations: readonly ProgressOperation[],
  links: readonly OperationLink[],
): string {
  const [first, ...rest] = lastOperations(operations, links).map((one) =>
    goodWithRework(operations, one),
  );
  return rest.reduce(smaller, first ?? "0");
}

export function scrappedPieces(
  operations: readonly ProgressOperation[],
): string {
  return sum(operations.map((one) => one.scrappedQuantity));
}

/**
 * How many pieces an operation is short of what the order wants. The
 * allowance is there to be lost, so it is not missed; pieces sent back count
 * as long as the work that redoes them is there.
 */
export function shortBy(
  operations: readonly ProgressOperation[],
  operation: ProgressOperation,
  wanted: string,
): string {
  const needed = operation.reworkOfId
    ? operation.targetQuantity
    : smaller(operation.targetQuantity, wanted);
  const sentBack = operations
    .filter((one) => one.reworkOfId === operation.id && counts(one))
    .map((one) => one.targetQuantity);
  const short = subtract(needed, sum([operation.goodQuantity, ...sentBack]));
  return compareDecimal(short, "0") > 0 ? short : "0";
}

/** Nothing more to do here: every piece is accounted for and none is short. */
export function targetReached(
  operations: readonly ProgressOperation[],
  operation: ProgressOperation,
  wanted: string,
): boolean {
  return (
    compareDecimal(shortBy(operations, operation, wanted), "0") === 0 &&
    compareDecimal(
      sum([operation.goodQuantity, operation.scrappedQuantity]),
      operation.targetQuantity,
    ) >= 0
  );
}

/** More good pieces than planned, against the settings' tolerance. */
export function overCompletionProblem(
  input: { good: string; target: string; operationId: string },
  settings: {
    overCompletionTolerancePct: string;
    overCompletionWithin: WithinToleranceMode;
  },
): PostingProblem | null {
  const over = subtract(input.good, input.target);
  if (compareDecimal(over, "0") <= 0) return null;
  const limit = multiplyDecimal(
    input.target,
    addDecimal(
      "1",
      divideDecimal(settings.overCompletionTolerancePct, "100", 9),
      9,
    ),
  );
  const within = compareDecimal(input.good, limit) <= 0;
  if (within && settings.overCompletionWithin === "silent") return null;
  return {
    code: "over_completion",
    severity: within ? "warn" : "block",
    message: `That makes ${plain(input.good)} good, and ${plain(input.target)} are planned.`,
    values: { good: input.good, target: input.target, over },
    target: { type: "work_order_operation", id: input.operationId },
  };
}

/**
 * Scrapped pieces that were at this operation or came past it: material that
 * goes on here was used by them, and by no piece lost at an earlier one.
 * Null: material of the whole order, which every scrapped piece used.
 */
export function scrappedPast(
  operations: readonly ProgressOperation[],
  links: readonly OperationLink[],
  operationId: string | null,
): string {
  if (!operationId || !operations.some(({ id }) => id === operationId)) {
    return scrappedPieces(operations);
  }
  const past = new Set([operationId]);
  // Forward to what comes after it, and to the work that redoes any of them.
  for (let before = 0; before !== past.size; ) {
    before = past.size;
    for (const link of links) {
      if (past.has(link.dependsOnId)) past.add(link.operationId);
    }
    for (const one of operations) {
      if (one.reworkOfId && past.has(one.reworkOfId)) past.add(one.id);
    }
  }
  return scrappedPieces(operations.filter(({ id }) => past.has(id)));
}

/**
 * How many pieces the finished operations before this one passed on. Null
 * while one of them still runs, or when none of them reported any.
 */
export function passedOn(
  operations: readonly ProgressOperation[],
  links: readonly OperationLink[],
  operation: Pick<ProgressOperation, "id" | "reworkOfId">,
): string | null {
  // Pieces that are redone come from the operation they were sent back at.
  if (operation.reworkOfId) return null;
  const before = operations.filter(
    (one) =>
      counts(one) &&
      links.some(
        (link) =>
          link.operationId === operation.id && link.dependsOnId === one.id,
      ),
  );
  if (
    before.length === 0 ||
    before.some(
      (one) =>
        one.status !== "done" ||
        one.reworkOfId !== null ||
        compareDecimal(sum([one.goodQuantity, one.scrappedQuantity]), "0") ===
          0,
    )
  ) {
    return null;
  }
  return before.map((one) => goodWithRework(operations, one)).reduce(smaller);
}

/**
 * Pieces that can't be there: more than the operation before passed on, or
 * more scrap than was ever planned. A typing mistake more often than not, and
 * sometimes true, so it is asked and never refused.
 */
export function pieceCountProblems(
  input: {
    kind: WorkOrderQuantityKind;
    quantity: string;
    operation: ProgressOperation & { name: string };
  },
  operations: readonly ProgressOperation[],
  links: readonly OperationLink[],
): PostingProblem[] {
  const { kind, quantity, operation } = input;
  if (kind === "rework") return [];
  const target = { type: "work_order_operation", id: operation.id };
  const problems: PostingProblem[] = [];
  const scrapped = addDecimal(operation.scrappedQuantity, quantity);
  if (
    kind === "scrap" &&
    compareDecimal(scrapped, operation.targetQuantity) > 0
  ) {
    problems.push({
      code: "scrap_above_planned",
      severity: "warn",
      message: `That makes ${plain(scrapped)} scrapped, and only ${plain(operation.targetQuantity)} are planned.`,
      values: { scrapped, target: operation.targetQuantity },
      target,
    });
  }
  const arrived = passedOn(operations, links, operation);
  const used = sum([
    operation.goodQuantity,
    operation.scrappedQuantity,
    quantity,
  ]);
  if (arrived !== null && compareDecimal(used, arrived) > 0) {
    problems.push({
      code: "more_than_passed_on",
      severity: "warn",
      message: `That makes ${plain(used)} pieces at "${operation.name}", and the operation before passed on ${plain(arrived)}.`,
      values: { operation: operation.name, used, arrived },
      target,
    });
  }
  return problems;
}

export type StepRule = {
  kind: ItemOperationStepKind;
  min: string | null;
  max: string | null;
  options: readonly string[];
};

/**
 * Whether an answer passes its step: true or false for a check, null where
 * nothing can fail. "invalid" when it doesn't fit the step.
 */
export function judgeAnswer(
  step: StepRule,
  answer: StepAnswer,
): boolean | null | "invalid" {
  const { value, fileId } = answer;
  switch (step.kind) {
    case "pass_fail":
      return typeof value === "boolean" ? value : "invalid";
    case "number": {
      const text = typeof value === "number" ? String(value) : value;
      if (typeof text !== "string" || !/^-?\d{1,12}(\.\d{1,6})?$/.test(text)) {
        return "invalid";
      }
      return (
        (step.min === null || compareDecimal(text, step.min) >= 0) &&
        (step.max === null || compareDecimal(text, step.max) <= 0)
      );
    }
    case "text":
      return typeof value === "string" && value.trim() ? null : "invalid";
    case "list":
      return typeof value === "string" && step.options.includes(value)
        ? null
        : "invalid";
    case "photo":
      return fileId ? null : "invalid";
  }
}

export type StepState = {
  stepId: string;
  required: boolean;
  /** The newest answer of each unit; null: the whole operation. */
  answers: readonly { lotId: string | null; passed: boolean | null }[];
};

/** The required steps without an answer, and the ones whose answer failed. */
export function openSteps(
  steps: readonly StepState[],
  scrappedLots: ReadonlySet<string> = new Set(),
): { missing: string[]; failed: string[] } {
  const missing: string[] = [];
  const failed: string[] = [];
  for (const step of steps) {
    if (!step.required) continue;
    const answers = step.answers.filter(
      ({ lotId }) => !lotId || !scrappedLots.has(lotId),
    );
    if (answers.length === 0) missing.push(step.stepId);
    else if (answers.some(({ passed }) => passed === false)) {
      failed.push(step.stepId);
    }
  }
  return { missing, failed };
}
