import { WORK_INSTRUCTION_RECORD_TYPE } from "../production/types";

// The work-instruction folder's names and limits.

export { WORK_INSTRUCTION_RECORD_TYPE };

/**
 * One time through an instruction, as a record of its own: the photos people
 * take belong to it, so they follow the run's project and not the
 * instruction, which everyone in the workspace may open.
 */
export const INSTRUCTION_RUN_RECORD_TYPE = "work_instruction_run" as const;

export const WORK_INSTRUCTION_EVENTS = {
  created: "work_instruction.created",
  published: "work_instruction.published",
  archived: "work_instruction.archived",
  restored: "work_instruction.restored",
  deleted: "work_instruction.deleted",
  runFinished: "work_instruction.run_finished",
} as const;

/** Ids, numbers and counts: no step text, answer or note leaves this way. */
export type WorkInstructionEvent = {
  workspaceId: string;
  instructionId: string;
  number: string;
  versionId?: string;
  version?: number;
  userId: string;
};

export type InstructionRunEvent = WorkInstructionEvent & {
  runId: string;
  projectId: string;
  taskId: string;
  operationId: string | null;
  failedChecks: number;
  /** Finished with required steps open, for a reason kept on the run. */
  overridden: boolean;
};

export const INSTRUCTION_NOT_FOUND = "Work instruction not found";
export const VERSION_NOT_FOUND = "Version not found";
export const STEP_NOT_FOUND = "Step not found";
export const RUN_NOT_FOUND = "Run not found";
export const TASK_NOT_FOUND = "Task not found";
export const OPERATION_NOT_FOUND = "Operation not found";

export const MAX_STEPS = 100;
export const MAX_MEDIA_PER_STEP = 12;
export const MAX_OPTIONS = 30;
/** Part ids one list of a step's 3D view names. */
export const MAX_STEP_PARTS = 2_000;
export const MAX_PART_ID = 500;
export const MAX_NAME = 200;
export const MAX_DESCRIPTION = 2_000;
export const MAX_TITLE = 200;
export const MAX_CONTENT = 20_000;
export const MAX_NOTE = 2_000;
export const MAX_REASON = 500;
export const MAX_TEXT_ANSWER = 2_000;
export const DEFAULT_PAGE = 50;
export const MAX_PAGE = 100;
