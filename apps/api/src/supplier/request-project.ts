import { eq, sql } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { projectTable, purchasingSettingsTable } from "../database/schema";
import { publishEvent } from "../events";
import {
  createProjectInTransaction,
  publishProjectCreated,
  workspaceClock,
} from "../project/controllers/create-project";
import { lockWorkspaceProjects } from "../project/slug";
import { prepareTemplate } from "../project-template/apply";
import { findTemplate } from "../project-template/catalog";
import { requestLocale } from "../project-template/create";
import { resolveTemplate } from "../project-template/resolve";
import { templateTextSource } from "../project-template/text";
import type { Transaction } from "../utils/posting";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { liveProject, loadPurchasingSettings } from "./settings";

// "Set up purchase requests" without a project to choose: a normal project
// from the Procurement template, with its statuses, fields and ready-made
// request form. The form starts closed; opening it to people without an
// account stays a choice in the project's Intake settings.

const TEMPLATE_ID = "procurement";
/** Most key suffixes tried before giving up (PUR, PUR2 ... PUR50). */
const MAX_SLUG_TRIES = 50;

/** `base`, or `base2`, `base3` … when projects use it already. */
export async function freeSlug(
  tx: Transaction,
  workspaceId: string,
  base: string,
) {
  const rows = await tx
    .select({ slug: sql<string>`lower(${projectTable.slug})` })
    .from(projectTable)
    .where(eq(projectTable.workspaceId, workspaceId));
  const taken = new Set(rows.map((row) => row.slug));
  for (let index = 1; index <= MAX_SLUG_TRIES; index++) {
    const slug = index === 1 ? base : `${base}${index}`;
    if (!taken.has(slug.toLowerCase())) return slug;
  }
  throw new HTTPException(409, {
    message: `No free project key. Free one of the ${base} keys and try again.`,
  });
}

/**
 * The project purchase requests go to, created when none is set. Two people
 * at once get one project: the workspace's project lock is taken first.
 */
export async function createRequestProject(
  c: Context,
  input: { workspaceId: string; userId: string },
): Promise<{ id: string; name: string; created: boolean }> {
  const { workspaceId, userId } = input;
  const definition = findTemplate(TEMPLATE_ID);
  if (!definition) throw new Error("The procurement template is missing");
  const locale = await requestLocale(c, undefined);
  const resolved = resolveTemplate(definition, locale, templateTextSource());
  const prepared = prepareTemplate(resolved);
  const clock = await workspaceClock(workspaceId);
  const canCreateLabels = await hasWorkspacePermission(c, {
    label: ["create"],
  });

  const outcome = await db.transaction(async (tx) => {
    await lockWorkspaceProjects(tx, workspaceId);
    const settings = await loadPurchasingSettings(tx, workspaceId);
    const current = await liveProject(
      tx,
      workspaceId,
      settings.requestProjectId,
    );
    if (current) return { project: current, created: null };
    const created = await createProjectInTransaction(tx, {
      workspaceId,
      name: resolved.name,
      icon: definition.icon,
      slug: await freeSlug(tx, workspaceId, definition.suggestedKey),
      userId,
      options: {
        visibility: "open",
        template: {
          prepared,
          canCreateLabels,
          sampleData: false,
          recurringTasks: false,
        },
      },
      clock,
    });
    await tx
      .insert(purchasingSettingsTable)
      .values({
        workspaceId,
        requestProjectId: created.project.id,
        updatedBy: userId,
      })
      .onConflictDoUpdate({
        target: purchasingSettingsTable.workspaceId,
        set: {
          requestProjectId: created.project.id,
          updatedBy: userId,
          updatedAt: new Date(),
        },
      });
    return { project: created.project, created };
  });
  if (outcome.created) {
    await publishProjectCreated(outcome.created.project, {
      workspaceId,
      userId,
      labelsInserted: outcome.created.labelsInserted,
    });
    await publishEvent("purchasing.settings_changed", {
      workspaceId,
      userId,
      changed: ["requestProjectId"],
    });
  }
  return {
    id: outcome.project.id,
    name: outcome.project.name,
    created: outcome.created !== null,
  };
}
