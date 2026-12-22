import { and, count, eq, max } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  type ItemOperationStepKind,
  type WorkInstructionMedia,
  type WorkInstructionStepModel,
  workInstructionStepTable,
  workInstructionVersionTable,
} from "../database/schema";
import { publishProductionChange } from "../production/platform";
import type { Transaction } from "../utils/posting";
import { cleanCheck, cleanContent, cleanVideoUrl, mediaKind } from "./content";
import {
  MAX_STEPS,
  STEP_NOT_FOUND,
  WORK_INSTRUCTION_RECORD_TYPE,
} from "./types";
import {
  type InstructionRow,
  lockDraft,
  lockStepFiles,
  type StepRow,
  stepCheckOf,
} from "./versions";

// Writing the steps of a draft.

export type StepInput = {
  title?: string;
  content?: string;
  media?: { fileId: string; caption?: string | null }[];
  videoUrl?: string | null;
  checkKind?: ItemOperationStepKind | null;
  checkLabel?: string | null;
  required?: boolean;
  min?: string | null;
  max?: string | null;
  unit?: string | null;
  options?: string[];
  model?: StepModelInput | null;
};

type Vec3 = [number, number, number];
export type StepModelInput = {
  fileId: string;
  stillFileId?: string | null;
  shown?: string[];
  ghosted?: string[];
  hidden?: string[];
  camera?: { position: Vec3; target: Vec3 } | null;
  move?: { partIds: string[]; direction: Vec3; distanceMm: number } | null;
};

export type DraftRef = {
  workspaceId: string;
  instructionId: string;
  versionId: string;
};

export const announce = (
  instruction: Pick<InstructionRow, "id" | "workspaceId">,
) =>
  publishProductionChange({
    workspaceId: instruction.workspaceId,
    recordType: WORK_INSTRUCTION_RECORD_TYPE,
    recordId: instruction.id,
  });

async function stepMedia(
  tx: Transaction,
  instruction: InstructionRow,
  input: NonNullable<StepInput["media"]>,
): Promise<WorkInstructionMedia[]> {
  const files = await lockStepFiles(
    tx,
    instruction,
    input.map((entry) => entry.fileId),
  );
  const seen = new Set<string>();
  return input.flatMap(({ fileId, caption }) => {
    const file = files.get(fileId);
    if (!file) {
      throw new HTTPException(400, {
        message: "media: A file does not belong to this work instruction",
      });
    }
    if (seen.has(fileId)) return [];
    seen.add(fileId);
    const text = caption?.trim();
    return [
      {
        fileId,
        kind: mediaKind(file.mimeType),
        ...(text ? { caption: text } : {}),
      },
    ];
  });
}

const unique = (ids: readonly string[] = []) => [...new Set(ids)];

/** A part named in two lists counts in the last: hidden over see-through. */
export function cleanStepModel(
  input: StepModelInput,
): Omit<WorkInstructionStepModel, "fileId" | "stillFileId"> {
  const hidden = unique(input.hidden);
  const ghosted = unique(input.ghosted).filter((id) => !hidden.includes(id));
  const shown = unique(input.shown).filter(
    (id) => !hidden.includes(id) && !ghosted.includes(id),
  );
  const move = input.move ?? null;
  const length = move ? Math.hypot(...move.direction) : 0;
  if (move && length < 1e-9) {
    throw new HTTPException(400, {
      message: "model.move: The direction has no length",
    });
  }
  return {
    shown,
    ghosted,
    hidden,
    camera: input.camera ?? null,
    move: move
      ? {
          partIds: unique(move.partIds),
          direction: move.direction.map((value) => value / length) as Vec3,
          distanceMm: move.distanceMm,
        }
      : null,
  };
}

async function stepModel(
  tx: Transaction,
  instruction: InstructionRow,
  input: StepModelInput | null,
): Promise<WorkInstructionStepModel | null> {
  if (!input) return null;
  const stillFileId = input.stillFileId ?? null;
  const files = await lockStepFiles(
    tx,
    instruction,
    stillFileId ? [input.fileId, stillFileId] : [input.fileId],
  );
  if (!files.has(input.fileId)) {
    throw new HTTPException(400, {
      message:
        "model.fileId: The file does not belong to this work instruction",
    });
  }
  const still = stillFileId ? files.get(stillFileId) : null;
  if (stillFileId && (!still || mediaKind(still.mimeType) !== "image")) {
    throw new HTTPException(400, {
      message: "model.stillFileId: Not a picture of this work instruction",
    });
  }
  return { fileId: input.fileId, stillFileId, ...cleanStepModel(input) };
}

async function stepValues(
  tx: Transaction,
  instruction: InstructionRow,
  input: StepInput,
  current?: StepRow,
) {
  const before = current
    ? stepCheckOf(current)
    : {
        checkKind: null,
        checkLabel: null,
        min: null,
        max: null,
        unit: null,
        options: [],
      };
  const pick = <K extends keyof typeof before>(field: K) =>
    input[field] === undefined
      ? before[field]
      : (input[field] as (typeof before)[K]);
  return {
    ...(input.title === undefined ? {} : { title: input.title.trim() }),
    ...(input.content === undefined
      ? {}
      : { content: cleanContent(input.content) }),
    ...(input.videoUrl === undefined
      ? {}
      : { videoUrl: cleanVideoUrl(input.videoUrl) }),
    ...(input.media === undefined
      ? {}
      : { media: await stepMedia(tx, instruction, input.media) }),
    ...(input.required === undefined ? {} : { required: input.required }),
    ...(input.model === undefined
      ? {}
      : { model: await stepModel(tx, instruction, input.model) }),
    ...cleanCheck({
      checkKind: pick("checkKind"),
      checkLabel: pick("checkLabel"),
      min: pick("min"),
      max: pick("max"),
      unit: pick("unit"),
      options: pick("options"),
    }),
  };
}

/** The list shows when a draft was last worked on. */
const touch = (tx: Transaction, versionId: string) =>
  tx
    .update(workInstructionVersionTable)
    .set({ updatedAt: new Date() })
    .where(eq(workInstructionVersionTable.id, versionId));

async function withDraft<T>(
  ref: DraftRef,
  run: (tx: Transaction, instruction: InstructionRow) => Promise<T>,
): Promise<T> {
  const { result, instruction } = await db.transaction(async (tx) => {
    const { instruction, version } = await lockDraft(
      tx,
      ref.workspaceId,
      ref.instructionId,
      ref.versionId,
    );
    const result = await run(tx, instruction);
    await touch(tx, version.id);
    return { result, instruction };
  });
  await announce(instruction);
  return result;
}

async function loadStep(tx: Transaction, versionId: string, stepId: string) {
  const [step] = await tx
    .select()
    .from(workInstructionStepTable)
    .where(
      and(
        eq(workInstructionStepTable.id, stepId),
        eq(workInstructionStepTable.versionId, versionId),
      ),
    )
    .limit(1);
  if (!step) throw new HTTPException(404, { message: STEP_NOT_FOUND });
  return step;
}

export function addStep(ref: DraftRef, input: StepInput & { title: string }) {
  return withDraft(ref, async (tx, instruction) => {
    const [stats] = await tx
      .select({ n: count(), last: max(workInstructionStepTable.position) })
      .from(workInstructionStepTable)
      .where(eq(workInstructionStepTable.versionId, ref.versionId));
    if ((stats?.n ?? 0) >= MAX_STEPS) {
      throw new HTTPException(422, {
        message: `A work instruction holds at most ${MAX_STEPS} steps`,
      });
    }
    const [row] = await tx
      .insert(workInstructionStepTable)
      .values({
        ...(await stepValues(tx, instruction, input)),
        title: input.title.trim(),
        workspaceId: instruction.workspaceId,
        versionId: ref.versionId,
        position: (stats?.last ?? -1) + 1,
      })
      .returning({ id: workInstructionStepTable.id });
    return { id: row?.id ?? "" };
  });
}

export function updateStep(
  ref: DraftRef & { stepId: string },
  input: StepInput,
) {
  return withDraft(ref, async (tx, instruction) => {
    const step = await loadStep(tx, ref.versionId, ref.stepId);
    await tx
      .update(workInstructionStepTable)
      .set(await stepValues(tx, instruction, input, step))
      .where(eq(workInstructionStepTable.id, step.id));
    return { id: step.id };
  });
}

export function deleteStep(ref: DraftRef & { stepId: string }) {
  return withDraft(ref, async (tx) => {
    const step = await loadStep(tx, ref.versionId, ref.stepId);
    await tx
      .delete(workInstructionStepTable)
      .where(eq(workInstructionStepTable.id, step.id));
    return { id: step.id };
  });
}

/** The whole new order: every step once, or 409 when the list is stale. */
export function orderSteps(ref: DraftRef, ids: readonly string[]) {
  return withDraft(ref, async (tx) => {
    const current = await tx
      .select({
        id: workInstructionStepTable.id,
        position: workInstructionStepTable.position,
      })
      .from(workInstructionStepTable)
      .where(eq(workInstructionStepTable.versionId, ref.versionId));
    const places = new Map(current.map((step) => [step.id, step.position]));
    if (
      new Set(ids).size !== ids.length ||
      ids.length !== places.size ||
      ids.some((id) => !places.has(id))
    ) {
      throw new HTTPException(409, {
        message: "The steps changed meanwhile. Reload and try again.",
      });
    }
    for (const [position, id] of ids.entries()) {
      if (places.get(id) === position) continue;
      await tx
        .update(workInstructionStepTable)
        .set({ position })
        .where(eq(workInstructionStepTable.id, id));
    }
    return { ids: [...ids] };
  });
}
