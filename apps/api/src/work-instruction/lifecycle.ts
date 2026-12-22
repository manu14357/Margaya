import { and, eq, exists, inArray, ne, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  itemTable,
  recordAttachmentTable,
  workInstructionRunTable,
  workInstructionStepTable,
  workInstructionTable,
  workInstructionVersionTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { publishEvent } from "../events";
import {
  recordEvent,
  removeRecordData,
  takeNextNumber,
} from "../production/platform";
import { copyRecordFiles } from "../record-file/carry";
import { deleteRecordFile } from "../record-file/service";
import type { Transaction } from "../utils/posting";
import { announce } from "./steps";
import { announceSyncedWork, syncInstructionToWork } from "./sync";
import {
  WORK_INSTRUCTION_EVENTS,
  WORK_INSTRUCTION_RECORD_TYPE,
  type WorkInstructionEvent,
} from "./types";
import {
  ARCHIVED,
  copySteps,
  type InstructionRow,
  listVersions,
  loadInstruction,
  loadSteps,
  loadVersion,
  lockDraft,
  lockStepFiles,
  stepFileIds,
  type VersionRow,
} from "./versions";

// The life of an instruction and its versions: draft, published, archived.
// One draft and one published version at a time. Publishing a version
// archives the one before it; work under way keeps the version it started
// with. Every write holds the instruction's row, so two never cross.

export type InstructionRef = {
  workspaceId: string;
  instructionId: string;
  userId: string;
};

const textOrNull = (value: string | null | undefined) => value?.trim() || null;

const lockInstruction = (tx: Transaction, ref: InstructionRef) =>
  loadInstruction(tx, ref.workspaceId, ref.instructionId, { lock: true });

async function lockActive(tx: Transaction, ref: InstructionRef) {
  const instruction = await lockInstruction(tx, ref);
  if (instruction.archivedAt) {
    throw new HTTPException(409, { message: ARCHIVED });
  }
  return instruction;
}

const history = (
  tx: Transaction,
  instruction: Pick<InstructionRow, "id" | "workspaceId">,
  actorId: string,
  action: string,
  changes: Record<string, unknown> = {},
) =>
  recordEvent(tx, {
    workspaceId: instruction.workspaceId,
    recordType: WORK_INSTRUCTION_RECORD_TYPE,
    recordId: instruction.id,
    action,
    actorId,
    changes,
  });

const tell = (
  name: string,
  instruction: Pick<InstructionRow, "id" | "workspaceId" | "number">,
  userId: string,
  version?: Pick<VersionRow, "id" | "version">,
) =>
  publishEvent(name, {
    workspaceId: instruction.workspaceId,
    instructionId: instruction.id,
    number: instruction.number,
    ...(version ? { versionId: version.id, version: version.version } : {}),
    userId,
  } satisfies WorkInstructionEvent);

async function assertItem(
  tx: Transaction,
  workspaceId: string,
  itemId: string | null | undefined,
) {
  if (!itemId) return;
  const [row] = await tx
    .select({ id: itemTable.id })
    .from(itemTable)
    .where(
      and(eq(itemTable.id, itemId), eq(itemTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!row) throw new HTTPException(400, { message: "itemId: Unknown item" });
}

type NewInstruction = {
  workspaceId: string;
  userId: string;
  name: string;
  description?: string | null;
  itemId?: string | null;
};

async function insertInstruction(tx: Transaction, input: NewInstruction) {
  const { workspaceId, userId } = input;
  const number = await takeNextNumber(tx, {
    workspaceId,
    sequenceKey: WORK_INSTRUCTION_RECORD_TYPE,
  });
  const [instruction] = await tx
    .insert(workInstructionTable)
    .values({
      workspaceId,
      number,
      name: input.name.trim(),
      description: textOrNull(input.description),
      itemId: input.itemId ?? null,
      createdBy: userId,
    })
    .returning();
  if (!instruction) throw new Error("The instruction was not written");
  const version = await insertVersion(tx, instruction, 1, userId);
  await history(tx, instruction, userId, "created", {
    number,
    name: instruction.name,
  });
  return { instruction, version };
}

async function insertVersion(
  tx: Transaction,
  instruction: Pick<InstructionRow, "id" | "workspaceId">,
  version: number,
  userId: string,
) {
  const [row] = await tx
    .insert(workInstructionVersionTable)
    .values({
      workspaceId: instruction.workspaceId,
      instructionId: instruction.id,
      version,
      createdBy: userId,
    })
    .returning();
  if (!row) throw new Error("The version was not written");
  return row;
}

export async function createInstruction(input: NewInstruction) {
  const { instruction, version } = await db.transaction(async (tx) => {
    await assertItem(tx, input.workspaceId, input.itemId);
    return insertInstruction(tx, input);
  });
  await tell(
    WORK_INSTRUCTION_EVENTS.created,
    instruction,
    input.userId,
    version,
  );
  await announce(instruction);
  return { id: instruction.id, versionId: version.id };
}

async function itemNumbers(tx: Transaction, ids: (string | null)[]) {
  const known = ids.flatMap((id) => id ?? []);
  if (known.length === 0) return new Map<string, string>();
  const rows = await tx
    .select({ id: itemTable.id, number: itemTable.number })
    .from(itemTable)
    .where(inArray(itemTable.id, known));
  return new Map(rows.map((row) => [row.id, row.number]));
}

export async function updateInstruction(
  ref: InstructionRef,
  patch: { name?: string; description?: string | null; itemId?: string | null },
) {
  const instruction = await db.transaction(async (tx) => {
    const before = await lockActive(tx, ref);
    const after = {
      name: patch.name === undefined ? before.name : patch.name.trim(),
      description:
        patch.description === undefined
          ? before.description
          : textOrNull(patch.description),
      itemId: patch.itemId === undefined ? before.itemId : patch.itemId,
    };
    const changes: Record<string, unknown> = {};
    for (const field of ["name", "description"] as const) {
      if (before[field] !== after[field]) {
        changes[field] = { from: before[field], to: after[field] };
      }
    }
    if (before.itemId !== after.itemId) {
      await assertItem(tx, ref.workspaceId, after.itemId);
      const numbers = await itemNumbers(tx, [before.itemId, after.itemId]);
      changes.item = {
        from: numbers.get(before.itemId ?? "") ?? null,
        to: numbers.get(after.itemId ?? "") ?? null,
      };
    }
    await tx
      .update(workInstructionTable)
      .set(after)
      .where(eq(workInstructionTable.id, before.id));
    await history(tx, before, ref.userId, "updated", changes);
    return before;
  });
  await announce(instruction);
}

/** Archives or restores. An archived one is offered for no new work. */
export async function setArchived(ref: InstructionRef, archived: boolean) {
  const instruction = await db.transaction(async (tx) => {
    const row = await lockInstruction(tx, ref);
    if (Boolean(row.archivedAt) === archived) return null;
    await tx
      .update(workInstructionTable)
      .set({ archivedAt: archived ? new Date() : null })
      .where(eq(workInstructionTable.id, row.id));
    await history(tx, row, ref.userId, archived ? "archived" : "restored");
    return row;
  });
  if (!instruction) return;
  await tell(
    archived
      ? WORK_INSTRUCTION_EVENTS.archived
      : WORK_INSTRUCTION_EVENTS.restored,
    instruction,
    ref.userId,
  );
  await announce(instruction);
}

/** Only one that was never published; anything else may be in use. */
export async function deleteInstruction(ref: InstructionRef) {
  const instruction = await db.transaction(async (tx) => {
    const row = await lockInstruction(tx, ref);
    const versions = await listVersions(tx, row.id);
    if (versions.some((version) => version.status !== "draft")) {
      throw new HTTPException(409, {
        message:
          "This work instruction has been published. Archive it instead, so its records stay.",
      });
    }
    await removeRecordData(tx, {
      workspaceId: row.workspaceId,
      recordType: WORK_INSTRUCTION_RECORD_TYPE,
      recordId: row.id,
    });
    await tx
      .delete(workInstructionTable)
      .where(eq(workInstructionTable.id, row.id));
    return row;
  });
  await tell(WORK_INSTRUCTION_EVENTS.deleted, instruction, ref.userId);
  await announce(instruction);
}

/** A copy with a number of its own: the steps and their files, as a draft. */
export async function duplicateInstruction(
  ref: InstructionRef,
  input: { name?: string },
) {
  const made = await db.transaction(async (tx) => {
    const source = await lockInstruction(tx, ref);
    const versions = await listVersions(tx, source.id);
    const from =
      versions.find((version) => version.status === "published") ?? versions[0];
    const copy = await insertInstruction(tx, {
      workspaceId: source.workspaceId,
      userId: ref.userId,
      name: input.name ?? source.name,
      description: source.description,
      itemId: source.itemId,
    });
    if (from) {
      const steps = await loadSteps(tx, from.id);
      const fileIds = await copyRecordFiles(tx, {
        from: {
          workspaceId: source.workspaceId,
          recordType: WORK_INSTRUCTION_RECORD_TYPE,
          recordId: source.id,
        },
        toRecordId: copy.instruction.id,
        fileIds: steps.flatMap((step) => stepFileIds(step)),
      });
      await copySteps(tx, steps, copy.version.id, fileIds);
    }
    return copy;
  });
  await tell(
    WORK_INSTRUCTION_EVENTS.created,
    made.instruction,
    ref.userId,
    made.version,
  );
  await announce(made.instruction);
  return { id: made.instruction.id, versionId: made.version.id };
}

/** A draft that starts as a copy of a version, the published one if unsaid. */
export async function createVersion(
  ref: InstructionRef,
  input: { fromVersionId?: string },
) {
  const made = await db.transaction(async (tx) => {
    const instruction = await lockActive(tx, ref);
    const versions = await listVersions(tx, instruction.id);
    if (versions.some((version) => version.status === "draft")) {
      throw new HTTPException(409, {
        message: "There is a draft already. Publish or discard it first.",
      });
    }
    const from = input.fromVersionId
      ? await loadVersion(tx, instruction, input.fromVersionId)
      : (versions.find((version) => version.status === "published") ??
        versions[0]);
    const version = await insertVersion(
      tx,
      instruction,
      (versions[0]?.version ?? 0) + 1,
      ref.userId,
    );
    if (from) await copySteps(tx, await loadSteps(tx, from.id), version.id);
    await history(tx, instruction, ref.userId, "version_created", {
      version: version.version,
    });
    return { instruction, version };
  });
  await announce(made.instruction);
  return { id: made.instruction.id, versionId: made.version.id };
}

/** Throws a draft away. The first one goes with its instruction. */
export async function discardDraft(
  ref: InstructionRef & { versionId: string },
) {
  const instruction = await db.transaction(async (tx) => {
    const { instruction, version } = await lockDraft(
      tx,
      ref.workspaceId,
      ref.instructionId,
      ref.versionId,
    );
    const versions = await listVersions(tx, instruction.id);
    if (versions.length === 1) {
      throw new HTTPException(409, {
        message:
          "This is the only version. Delete the work instruction instead.",
      });
    }
    await tx
      .delete(workInstructionVersionTable)
      .where(eq(workInstructionVersionTable.id, version.id));
    await history(tx, instruction, ref.userId, "version_discarded", {
      version: version.version,
    });
    return instruction;
  });
  await dropUnusedFiles(instruction, ref.userId);
  await announce(instruction);
}

export async function publishVersion(
  ref: InstructionRef & { versionId: string },
  input: { note?: string | null },
  /** Stores the electronic signature with the publish (signature/). */
  sign?: (
    tx: Transaction,
    steps: Awaited<ReturnType<typeof loadSteps>>,
  ) => Promise<unknown>,
) {
  const { instruction, version, synced } = await db.transaction(async (tx) => {
    const { instruction, version } = await lockDraft(
      tx,
      ref.workspaceId,
      ref.instructionId,
      ref.versionId,
    );
    const steps = await loadSteps(tx, version.id);
    if (steps.length === 0) {
      throw new HTTPException(422, { message: "Add at least one step first" });
    }
    const fileIds = steps.flatMap((step) => stepFileIds(step));
    const files = await lockStepFiles(tx, instruction, fileIds);
    if (fileIds.some((id) => !files.has(id))) {
      throw new HTTPException(422, {
        message: "A step names a file that was deleted. Remove it first.",
      });
    }
    await sign?.(tx, steps);
    // The old one goes first: only one version is published at a time.
    await tx
      .update(workInstructionVersionTable)
      .set({ status: "archived" })
      .where(
        and(
          eq(workInstructionVersionTable.instructionId, instruction.id),
          eq(workInstructionVersionTable.status, "published"),
        ),
      );
    await tx
      .update(workInstructionVersionTable)
      .set({
        status: "published",
        note: textOrNull(input.note),
        publishedBy: ref.userId,
        publishedAt: new Date(),
      })
      .where(eq(workInstructionVersionTable.id, version.id));
    await history(tx, instruction, ref.userId, "version_published", {
      version: version.version,
    });
    // Work nobody started takes the new version.
    const synced = await syncInstructionToWork(tx, {
      instructionId: instruction.id,
      versionId: version.id,
    });
    return { instruction, version, synced };
  });
  await announceSyncedWork(synced);
  await tell(
    WORK_INSTRUCTION_EVENTS.published,
    instruction,
    ref.userId,
    version,
  );
  await dropUnusedFiles(instruction, ref.userId);
  await announce(instruction);
}

/** Whether a step of any version of the instruction shows the file. */
const namedByStep = (
  instructionId: string,
  fileId: string | typeof recordAttachmentTable.id,
) =>
  sql<boolean>`exists (select 1 from ${workInstructionStepTable} inner join ${workInstructionVersionTable} on ${workInstructionVersionTable.id} = ${workInstructionStepTable.versionId} where ${workInstructionVersionTable.instructionId} = ${instructionId} and (${workInstructionStepTable.media} @> jsonb_build_array(jsonb_build_object('fileId', ${fileId}::text)) or ${workInstructionStepTable.model}->>'fileId' = ${fileId}::text or ${workInstructionStepTable.model}->>'stillFileId' = ${fileId}::text))`;

export async function stepFileInUse(
  executor: Pick<Transaction, "select">,
  instructionId: string,
  fileId: string,
): Promise<boolean> {
  const [row] = await executor
    // Nested, so that its columns keep their table names (see stepCount).
    .select({ used: sql<boolean>`${namedByStep(instructionId, fileId)}` })
    .from(workInstructionTable)
    .where(eq(workInstructionTable.id, instructionId));
  return row?.used ?? false;
}

/**
 * Whether people working from the instruction see the file: a step of the
 * published version names it, or one of an older version that a run or a
 * released order still uses. What only a draft shows is not theirs yet.
 */
export async function stepFileInWork(
  instructionId: string,
  fileId: string,
): Promise<boolean> {
  const version = workInstructionVersionTable;
  const [row] = await db
    .select({ id: version.id })
    .from(version)
    .innerJoin(
      workInstructionStepTable,
      eq(workInstructionStepTable.versionId, version.id),
    )
    .where(
      and(
        eq(version.instructionId, instructionId),
        ne(version.status, "draft"),
        or(
          sql`${workInstructionStepTable.media} @> ${JSON.stringify([{ fileId }])}::jsonb`,
          sql`${workInstructionStepTable.model}->>'fileId' = ${fileId}`,
          sql`${workInstructionStepTable.model}->>'stillFileId' = ${fileId}`,
        ),
        or(
          eq(version.status, "published"),
          exists(
            db
              .select({ one: sql`1` })
              .from(workInstructionRunTable)
              .where(eq(workInstructionRunTable.versionId, version.id)),
          ),
          exists(
            db
              .select({ one: sql`1` })
              .from(workOrderOperationTable)
              .innerJoin(
                workOrderTable,
                eq(workOrderTable.id, workOrderOperationTable.workOrderId),
              )
              .where(
                and(
                  eq(workOrderOperationTable.instructionVersionId, version.id),
                  ne(workOrderTable.status, "draft"),
                ),
              ),
          ),
        ),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** Deletes the files no step shows any more: taken off before publishing. */
async function dropUnusedFiles(
  instruction: Pick<InstructionRow, "id" | "workspaceId">,
  userId: string,
) {
  const ref = {
    workspaceId: instruction.workspaceId,
    recordType: WORK_INSTRUCTION_RECORD_TYPE,
    recordId: instruction.id,
  };
  const rows = await db
    .select({ id: recordAttachmentTable.id })
    .from(recordAttachmentTable)
    .where(
      and(
        eq(recordAttachmentTable.workspaceId, ref.workspaceId),
        eq(recordAttachmentTable.recordType, ref.recordType),
        eq(recordAttachmentTable.recordId, ref.recordId),
        eq(recordAttachmentTable.kind, "file"),
        sql`not ${namedByStep(instruction.id, recordAttachmentTable.id)}`,
      ),
    );
  for (const row of rows) {
    try {
      await deleteRecordFile(ref, row.id, userId);
    } catch (error) {
      // Released by hand, or shown by a step since: it stays.
      if (!(error instanceof HTTPException)) throw error;
    }
  }
}
