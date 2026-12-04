import { and, count, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  intakeFormPresetTable,
  intakeFormTable,
  registerItemTable,
} from "../database/schema";
import {
  MAX_PRESET_NAME,
  MAX_PRESETS_PER_PROJECT,
  presetPath,
} from "../intake-form/presets";
import { linkItemToTask, loadTaskRef } from "./links";

// "Report a problem" labels: a prefilled link of the project's request form
// that carries an asset. The asset is locked in: whatever the reporter sends,
// the request's task is linked to it. One link per asset and project is
// reused, so printing labels again never piles up links.

export const MAX_REPORT_LINKS = 200;

function presetName(item: { code: string; name: string }) {
  return `${item.code} · ${item.name}`.slice(0, MAX_PRESET_NAME);
}

export async function ensureReportLinks(input: {
  projectId: string;
  workspaceId: string;
  userId: string;
  itemIds: string[];
}) {
  const ids = [...new Set(input.itemIds)];
  if (ids.length === 0) return { formEnabled: false, links: [] };
  if (ids.length > MAX_REPORT_LINKS) {
    throw new HTTPException(400, {
      message: `Make at most ${MAX_REPORT_LINKS} labels at once`,
    });
  }
  const [form] = await db
    .select({ token: intakeFormTable.token, enabled: intakeFormTable.enabled })
    .from(intakeFormTable)
    .where(eq(intakeFormTable.projectId, input.projectId))
    .limit(1);
  if (!form) {
    throw new HTTPException(404, {
      message: "Save the project's request form before printing report labels",
    });
  }
  const items = await db
    .select({
      id: registerItemTable.id,
      code: registerItemTable.code,
      name: registerItemTable.name,
      workspaceId: registerItemTable.workspaceId,
      projectIds: registerItemTable.projectIds,
    })
    .from(registerItemTable)
    .where(inArray(registerItemTable.id, ids));
  if (
    items.length !== ids.length ||
    items.some((item) => item.workspaceId !== input.workspaceId)
  ) {
    throw new HTTPException(404, { message: "Asset or location not found" });
  }
  if (
    items.some(
      (item) =>
        (item.projectIds ?? []).length > 0 &&
        !(item.projectIds ?? []).includes(input.projectId),
    )
  ) {
    throw new HTTPException(400, {
      message: "An asset or location isn't offered in this project",
    });
  }

  const existing = await db
    .select({
      id: intakeFormPresetTable.id,
      registerItemId: intakeFormPresetTable.registerItemId,
    })
    .from(intakeFormPresetTable)
    .where(
      and(
        eq(intakeFormPresetTable.projectId, input.projectId),
        inArray(intakeFormPresetTable.registerItemId, ids),
      ),
    );
  const presetOf = new Map<string, string>();
  for (const row of existing) {
    if (row.registerItemId && !presetOf.has(row.registerItemId)) {
      presetOf.set(row.registerItemId, row.id);
    }
  }
  const missing = items.filter((item) => !presetOf.has(item.id));
  if (missing.length > 0) {
    const [total] = await db
      .select({ value: count() })
      .from(intakeFormPresetTable)
      .where(eq(intakeFormPresetTable.projectId, input.projectId));
    if ((total?.value ?? 0) + missing.length > MAX_PRESETS_PER_PROJECT) {
      throw new HTTPException(400, {
        message: `A form can have at most ${MAX_PRESETS_PER_PROJECT} prefilled links`,
      });
    }
    const inserted = await db
      .insert(intakeFormPresetTable)
      .values(
        missing.map((item) => ({
          projectId: input.projectId,
          name: presetName(item),
          values: {},
          lockedFieldIds: [],
          registerItemId: item.id,
          createdBy: input.userId,
        })),
      )
      .returning({
        id: intakeFormPresetTable.id,
        registerItemId: intakeFormPresetTable.registerItemId,
      });
    for (const row of inserted) {
      if (row.registerItemId) presetOf.set(row.registerItemId, row.id);
    }
  }
  return {
    formEnabled: form.enabled,
    links: ids.flatMap((id) => {
      const presetId = presetOf.get(id);
      return presetId
        ? [{ assetId: id, presetId, path: presetPath(form.token, presetId) }]
        : [];
    }),
  };
}

/**
 * After a request comes in through a report label: link its task to the
 * label's asset. Never fails the submission; a link the asset no longer
 * allows (moved to other projects) is skipped.
 */
export async function linkReportedAsset(
  registerItemId: string | null | undefined,
  taskId: string,
) {
  if (!registerItemId) return;
  try {
    const task = await loadTaskRef(taskId);
    if (task) await linkItemToTask(task, registerItemId, null);
  } catch (error) {
    if (!(error instanceof HTTPException)) {
      console.error("Failed to link a reported asset:", error);
    }
  }
}
