import { and, asc, count, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  machineSignalTable,
  machineSourceTable,
  siteTable,
  workCenterTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { getSettings } from "../maintenance/failure-modes";
import {
  assertWorkCenters,
  bad,
  cleanName,
  isUniqueViolation,
} from "../maintenance/refs";
import { isProductionAppOn } from "../production/platform";
import { withSafePosting } from "../utils/posting";
import { createMachineKey } from "./key";
import { announceState, stopListening } from "./receive";
import { releaseTimer } from "./settle";
import { lockSource, type MachineSourceRow } from "./source-row";
import {
  DEFAULT_OFFLINE_MINUTES,
  MACHINE_EVENTS,
  MAX_SOURCES,
  type MachineSourceEvent,
} from "./types";

// The senders of machine signals: who may speak for a work center, and what
// its signals do. The key leaves this file once, in the answer to the person
// who made it.

export const SOURCE_NOT_FOUND =
  "Machine not found, or not in a workspace you can reach";
const ONE_PER_WORK_CENTER =
  "This work center already has a machine that sends signals. Turn that one off first.";

export type SourceSettings = {
  name: string;
  offlineAfterMinutes: number;
  attributeTime: boolean;
  requestAfterMinutes: number | null;
};

const sourceRows = (workspaceId: string, sourceId?: string) =>
  db
    .select({
      source: machineSourceTable,
      workCenter: {
        id: workCenterTable.id,
        name: workCenterTable.name,
        active: workCenterTable.active,
      },
      siteName: siteTable.name,
    })
    .from(machineSourceTable)
    .innerJoin(
      workCenterTable,
      eq(workCenterTable.id, machineSourceTable.workCenterId),
    )
    .leftJoin(siteTable, eq(siteTable.id, workCenterTable.siteId))
    .where(
      and(
        eq(machineSourceTable.workspaceId, workspaceId),
        sourceId ? eq(machineSourceTable.id, sourceId) : undefined,
      ),
    )
    .orderBy(asc(workCenterTable.name), asc(machineSourceTable.createdAt));

type SourceListRow = Awaited<ReturnType<typeof sourceRows>>[number];

/** Never the hash; the key's first characters only for who may manage it. */
function shape(
  { source, workCenter, siteName }: SourceListRow,
  manage: boolean,
) {
  return {
    id: source.id,
    name: source.name,
    workCenter: { ...workCenter, siteName },
    active: source.active,
    state: source.state,
    since: source.stateSince,
    lastSignalAt: source.lastSignalAt,
    offlineAfterMinutes: source.offlineAfterMinutes,
    attributeTime: source.attributeTime,
    requestAfterMinutes: source.requestAfterMinutes,
    keyPrefix: manage ? source.keyPrefix : null,
    problem:
      manage && source.lastProblem && source.lastProblemAt
        ? { kind: source.lastProblem, at: source.lastProblemAt }
        : null,
    createdAt: source.createdAt,
  };
}

export async function listSources(
  workspaceId: string,
  manage: boolean,
  workCenterId?: string,
) {
  const rows = await sourceRows(workspaceId);
  return rows
    .filter((row) => !workCenterId || row.workCenter.id === workCenterId)
    .map((row) => shape(row, manage));
}

async function readSource(workspaceId: string, id: string) {
  const [row] = await sourceRows(workspaceId, id);
  if (!row) throw new HTTPException(404, { message: SOURCE_NOT_FOUND });
  return shape(row, true);
}

/** A setting that could never do anything is refused, not stored. */
async function checkSettings(
  workspaceId: string,
  turnedOn: { attributeTime: boolean; requests: boolean },
) {
  if (turnedOn.attributeTime && !(await isProductionAppOn(workspaceId))) {
    bad("Turn on the Production app to record machine time on operations.");
  }
  if (turnedOn.requests && !(await getSettings(workspaceId)).requestProjectId) {
    bad(
      "Pick a project for requests in the Maintenance settings first, then turn on requests here.",
    );
  }
}

const publish = (
  event: (typeof MACHINE_EVENTS)[keyof typeof MACHINE_EVENTS],
  source: Pick<
    MachineSourceRow,
    "id" | "workspaceId" | "workCenterId" | "name"
  >,
  userId: string,
  changed?: string[],
) => {
  const data: MachineSourceEvent = {
    workspaceId: source.workspaceId,
    sourceId: source.id,
    workCenterId: source.workCenterId,
    name: source.name,
    ...(changed && { changed }),
    userId,
  };
  return publishEvent(event, data);
};

/** Two sources on one work center would contradict each other. */
async function onePerWorkCenter<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HTTPException(409, { message: ONE_PER_WORK_CENTER });
    }
    throw error;
  }
}

export async function createSource(
  workspaceId: string,
  userId: string,
  input: { workCenterId: string } & Partial<SourceSettings>,
) {
  await assertWorkCenters(workspaceId, [input.workCenterId], {
    activeOnly: true,
  });
  await checkSettings(workspaceId, {
    attributeTime: input.attributeTime ?? false,
    requests: (input.requestAfterMinutes ?? null) !== null,
  });
  const [total] = await db
    .select({ value: count() })
    .from(machineSourceTable)
    .where(eq(machineSourceTable.workspaceId, workspaceId));
  if ((total?.value ?? 0) >= MAX_SOURCES) {
    bad(
      `A workspace can have at most ${MAX_SOURCES} machines that send signals.`,
    );
  }
  const { key, ...stored } = createMachineKey();
  // This server's clock, as for its signals: no signal from before the source
  // counts, and a database clock that runs ahead would refuse the first ones.
  const now = new Date();
  const [source] = await onePerWorkCenter(() =>
    db
      .insert(machineSourceTable)
      .values({
        workspaceId,
        workCenterId: input.workCenterId,
        name: cleanName(input.name ?? ""),
        ...stored,
        offlineAfterMinutes:
          input.offlineAfterMinutes ?? DEFAULT_OFFLINE_MINUTES,
        attributeTime: input.attributeTime ?? false,
        requestAfterMinutes: input.requestAfterMinutes ?? null,
        timeSettledAt: now,
        createdAt: now,
        createdBy: userId,
      })
      .returning(),
  );
  if (!source) throw new Error("machine source insert returned nothing");
  await publish(MACHINE_EVENTS.sourceCreated, source, userId);
  return { source: await readSource(workspaceId, source.id), key };
}

type Place = { workspaceId: string; sourceId: string; userId: string };

/** Runs a change of one source under its lock. */
async function change<Result>(
  { workspaceId, sourceId, userId }: Place,
  scope: string,
  run: (
    source: MachineSourceRow,
    context: Parameters<Parameters<typeof withSafePosting>[1]>[1],
  ) => Promise<Result>,
): Promise<Result> {
  const { result } = await withSafePosting(
    {
      workspaceId,
      userId,
      scope: `machine_source.${scope}`,
      recordType: "machine_source",
      recordId: sourceId,
      lock: async (tx) => {
        const source = await lockSource(tx, sourceId);
        return source?.workspaceId === workspaceId ? source : undefined;
      },
      notFoundMessage: SOURCE_NOT_FOUND,
    },
    run,
  );
  return result;
}

export async function updateSource(
  place: Place,
  input: Partial<SourceSettings> & { active?: boolean },
) {
  await onePerWorkCenter(() =>
    change(place, "update", async (source, context) => {
      const next = {
        name: input.name === undefined ? source.name : cleanName(input.name),
        offlineAfterMinutes:
          input.offlineAfterMinutes ?? source.offlineAfterMinutes,
        attributeTime: input.attributeTime ?? source.attributeTime,
        requestAfterMinutes:
          input.requestAfterMinutes === undefined
            ? source.requestAfterMinutes
            : input.requestAfterMinutes,
        active: input.active ?? source.active,
      };
      const changed = (Object.keys(next) as (keyof typeof next)[]).filter(
        (field) => next[field] !== source[field],
      );
      if (changed.length === 0) return;
      await checkSettings(place.workspaceId, {
        attributeTime: next.attributeTime && !source.attributeTime,
        requests:
          next.requestAfterMinutes !== null &&
          source.requestAfterMinutes === null,
      });
      const now = new Date();
      const stops = source.active && !next.active;
      if (next.active && !source.active) {
        const [center] = await context.tx
          .select({ active: workCenterTable.active })
          .from(workCenterTable)
          .where(eq(workCenterTable.id, source.workCenterId));
        if (!center?.active) bad("That work center is inactive");
      }
      if (stops || (source.attributeTime && !next.attributeTime)) {
        await releaseTimer(context, source, now);
      }
      if (stops) {
        const state = await stopListening(context.tx, source, now);
        context.afterCommit(() => announceState(state));
      }
      await context.tx
        .update(machineSourceTable)
        .set({
          ...next,
          // Running time from before the switch stays out of the review list.
          ...(next.attributeTime &&
            (!source.attributeTime || !source.active) && {
              timeSettledAt: now,
            }),
        })
        .where(eq(machineSourceTable.id, source.id));
      context.afterCommit(() =>
        publish(
          MACHINE_EVENTS.sourceUpdated,
          { ...source, name: next.name },
          place.userId,
          changed,
        ),
      );
    }),
  );
  return readSource(place.workspaceId, place.sourceId);
}

/** A new key; the old one stops working with the commit. */
export async function replaceKey(place: Place) {
  const { key, ...stored } = createMachineKey();
  await change(place, "key", async (source, context) => {
    await context.tx
      .update(machineSourceTable)
      .set(stored)
      .where(eq(machineSourceTable.id, source.id));
    context.afterCommit(() =>
      publish(MACHINE_EVENTS.keyReplaced, source, place.userId),
    );
  });
  return { source: await readSource(place.workspaceId, place.sourceId), key };
}

/** Only a source that never sent anything; the others have a history. */
export async function deleteSource(place: Place) {
  await change(place, "delete", async (source, context) => {
    const [heard] = await context.tx
      .select({ id: machineSignalTable.signalId })
      .from(machineSignalTable)
      .where(eq(machineSignalTable.sourceId, source.id))
      .limit(1);
    if (heard || source.lastSignalAt) {
      throw new HTTPException(409, {
        message:
          "This machine has sent signals, so its history stays. Turn it off instead.",
      });
    }
    await context.tx
      .delete(machineSourceTable)
      .where(eq(machineSourceTable.id, source.id));
    context.afterCommit(() =>
      publish(MACHINE_EVENTS.sourceDeleted, source, place.userId),
    );
  });
  return { id: place.sourceId };
}
