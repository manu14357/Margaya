import type { AuditAction } from "../audit-log/actions";
import type { AuditInput } from "../audit-log/record";
import { WORK_INSTRUCTION_EVENTS } from "./types";

// Audit entries for work instructions, registered with the other event
// mappers in audit-log/capture-events.ts. They carry the instruction's
// number, versions and ids; never a name, step text, answer or note. A
// finished run names its project, so readers who can't see that project
// never see the entry.

type Mapper = (data: Record<string, unknown>) => Promise<AuditInput | null>;

const str = (value: unknown): string | null =>
  typeof value === "string" && value ? value : null;
const num = (value: unknown) => (typeof value === "number" ? value : null);

const entry =
  (
    action: AuditAction,
    metadata: (data: Record<string, unknown>) => Record<string, unknown>,
  ): Mapper =>
  async (data) => {
    const workspaceId = str(data.workspaceId);
    if (!workspaceId) return null;
    return {
      workspaceId,
      action,
      target: {
        type: "work_instruction",
        id: str(data.instructionId),
        label: str(data.number),
      },
      metadata: metadata(data),
      actor: { userId: str(data.userId) },
    };
  };

const version = (data: Record<string, unknown>) => ({
  version: num(data.version),
});

export const WORK_INSTRUCTION_AUDIT_EVENTS: Record<string, Mapper> = {
  [WORK_INSTRUCTION_EVENTS.created]: entry("work_instruction.created", version),
  [WORK_INSTRUCTION_EVENTS.published]: entry(
    "work_instruction.published",
    version,
  ),
  [WORK_INSTRUCTION_EVENTS.archived]: entry(
    "work_instruction.archived",
    () => ({}),
  ),
  [WORK_INSTRUCTION_EVENTS.restored]: entry(
    "work_instruction.restored",
    () => ({}),
  ),
  [WORK_INSTRUCTION_EVENTS.deleted]: entry(
    "work_instruction.deleted",
    () => ({}),
  ),
  // Only runs finished with required steps open; the others are routine work.
  [WORK_INSTRUCTION_EVENTS.runFinished]: async (data) =>
    data.overridden === true
      ? entry("work_instruction.run_overridden", (run) => ({
          ...version(run),
          runId: str(run.runId),
          projectId: str(run.projectId),
          taskId: str(run.taskId),
          operationId: str(run.operationId),
        }))(data)
      : null,
};
