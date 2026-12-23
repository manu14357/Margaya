import { eq } from "drizzle-orm";
import type { Context } from "hono";
import db from "../database";
import { projectTable, salesSettingsTable } from "../database/schema";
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
import { freeSlug } from "../supplier/request-project";
import { liveProject } from "../supplier/settings";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { salesSettings, salesSettingsChanged } from "./settings";

const TEMPLATE_ID = "sales-pipeline";

/**
 * "Set up the pipeline" without a project to choose: a normal project from
 * the Sales pipeline template, with its Intake on so requests can arrive
 * there. Its form and address start closed. Two people at once get one
 * project: the workspace's project lock is taken first.
 */
export async function createPipelineProject(
  c: Context,
  input: { workspaceId: string; userId: string },
): Promise<{ id: string; name: string; created: boolean }> {
  const { workspaceId, userId } = input;
  const definition = findTemplate(TEMPLATE_ID);
  if (!definition) throw new Error("The sales pipeline template is missing");
  const locale = await requestLocale(c, undefined);
  const resolved = resolveTemplate(definition, locale, templateTextSource());
  const prepared = prepareTemplate(resolved);
  const clock = await workspaceClock(workspaceId);
  const canCreateLabels = await hasWorkspacePermission(c, {
    label: ["create"],
  });

  const outcome = await db.transaction(async (tx) => {
    await lockWorkspaceProjects(tx, workspaceId);
    const settings = await salesSettings(tx, workspaceId);
    const current = await liveProject(
      tx,
      workspaceId,
      settings.pipelineProjectId,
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
      .update(projectTable)
      .set({ intakeEnabled: true })
      .where(eq(projectTable.id, created.project.id));
    const values = { pipelineProjectId: created.project.id, updatedBy: userId };
    await tx
      .insert(salesSettingsTable)
      .values({ workspaceId, ...values })
      .onConflictDoUpdate({
        target: salesSettingsTable.workspaceId,
        set: { ...values, updatedAt: new Date() },
      });
    return { project: created.project, created };
  });
  if (outcome.created) {
    await publishProjectCreated(outcome.created.project, {
      workspaceId,
      userId,
      labelsInserted: outcome.created.labelsInserted,
    });
    await salesSettingsChanged({ workspaceId, userId }, ["pipelineProjectId"]);
  }
  return {
    id: outcome.project.id,
    name: outcome.project.name,
    created: outcome.created !== null,
  };
}
