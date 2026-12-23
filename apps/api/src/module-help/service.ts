import type { AppKey } from "@margaya/apps";
import { and, desc, eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { moduleSampleRecordTable } from "../database/schema";
import { publishEvent } from "../events";
import type { AppLocale } from "../project-template/text";
import { type HelpKey, moduleHelpProvider } from "./registry";

// The intro card's data: the module's setup checklist with each step's
// state, and whether its sample data is loaded; plus loading and removing
// that sample data. Routes check the module switch and permissions first.

/** The marker row of a load (see module_sample_record in schema.ts). */
const LOAD_MARKER = "load";

export const SAMPLE_ALREADY_LOADED =
  "This module's sample data is already loaded. Remove it first.";
export const NO_SAMPLE_DATA = "This module has no sample data loaded";

function ofModule(workspaceId: string, appKey: HelpKey) {
  return and(
    eq(moduleSampleRecordTable.workspaceId, workspaceId),
    eq(moduleSampleRecordTable.appKey, appKey),
  );
}

async function sampleState(workspaceId: string, appKey: HelpKey) {
  const [row] = await db
    .select({
      loadedAt:
        sql<Date | null>`min(${moduleSampleRecordTable.createdAt}) filter (where ${moduleSampleRecordTable.recordType} = ${LOAD_MARKER})`.mapWith(
          (value: string | Date | null) =>
            value === null ? null : new Date(value),
        ),
      records: sql<number>`(count(*) filter (where ${moduleSampleRecordTable.recordType} <> ${LOAD_MARKER}))::int`,
    })
    .from(moduleSampleRecordTable)
    .where(ofModule(workspaceId, appKey));
  return {
    loaded: Boolean(row?.loadedAt),
    loadedAt: row?.loadedAt ?? null,
    recordCount: row?.records ?? 0,
  };
}

export async function moduleSetup(workspaceId: string, appKey: HelpKey) {
  const provider = moduleHelpProvider(appKey);
  const steps = provider
    ? await Promise.all(
        provider.steps.map(async (step) => ({
          key: step.key,
          done: await step.done(workspaceId),
        })),
      )
    : [];
  return {
    appKey,
    steps,
    sampleData: {
      available: Boolean(provider?.sample),
      ...(await sampleState(workspaceId, appKey)),
    },
  };
}

/**
 * Loads the module's sample data. The marker row goes in first, so a second
 * load (or a concurrent one) is refused by the unique index rather than
 * doubling the records. A load that fails part way keeps what it tracked,
 * and "Remove sample data" clears it.
 */
export async function loadSampleData(input: {
  workspaceId: string;
  appKey: AppKey;
  userId: string;
  locale: AppLocale;
}) {
  const { workspaceId, appKey, userId } = input;
  const sample = moduleHelpProvider(appKey)?.sample;
  if (!sample) {
    throw new HTTPException(404, {
      message: "This module has no sample data",
    });
  }
  const [marker] = await db
    .insert(moduleSampleRecordTable)
    .values({
      workspaceId,
      appKey,
      recordType: LOAD_MARKER,
      recordId: appKey,
      createdBy: userId,
    })
    .onConflictDoNothing()
    .returning({ id: moduleSampleRecordTable.id });
  if (!marker) throw new HTTPException(409, { message: SAMPLE_ALREADY_LOADED });
  await sample.load({
    workspaceId,
    userId,
    locale: input.locale,
    track: async (recordType, recordId) => {
      await db
        .insert(moduleSampleRecordTable)
        .values({
          workspaceId,
          appKey,
          recordType,
          recordId,
          createdBy: userId,
        })
        .onConflictDoNothing();
    },
  });
  const setup = await moduleSetup(workspaceId, appKey);
  await publishEvent("module.sample_data_loaded", {
    workspaceId,
    appKey,
    userId,
    records: setup.sampleData.recordCount,
  });
  return setup;
}

/**
 * Removes what the load made, newest first, and forgets the load. A record
 * people now use (an order on a sample work center, a calibrated sample
 * gauge) is kept and counted; its tracking row goes too, so it is from then
 * on the workspace's own.
 */
export async function removeSampleData(input: {
  workspaceId: string;
  appKey: AppKey;
  userId: string;
}) {
  const { workspaceId, appKey, userId } = input;
  const provider = moduleHelpProvider(appKey);
  const rows = await db
    .select()
    .from(moduleSampleRecordTable)
    .where(ofModule(workspaceId, appKey))
    .orderBy(
      desc(moduleSampleRecordTable.createdAt),
      desc(moduleSampleRecordTable.id),
    );
  if (rows.length === 0) {
    throw new HTTPException(404, { message: NO_SAMPLE_DATA });
  }
  let removed = 0;
  let kept = 0;
  for (const row of rows) {
    if (row.recordType === LOAD_MARKER) continue;
    const outcome = provider?.sample
      ? await provider.sample.remove(
          { recordType: row.recordType, recordId: row.recordId },
          { workspaceId, userId },
        )
      : "removed";
    if (outcome === "kept") kept += 1;
    else removed += 1;
    await db
      .delete(moduleSampleRecordTable)
      .where(eq(moduleSampleRecordTable.id, row.id));
  }
  await db
    .delete(moduleSampleRecordTable)
    .where(
      and(
        ofModule(workspaceId, appKey),
        eq(moduleSampleRecordTable.recordType, LOAD_MARKER),
      ),
    );
  await publishEvent("module.sample_data_removed", {
    workspaceId,
    appKey,
    userId,
    removed,
    kept,
  });
  return {
    removed,
    kept,
    setup: await moduleSetup(workspaceId, appKey),
  };
}
