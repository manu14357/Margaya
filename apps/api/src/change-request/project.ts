import { and, eq, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { changeRequestSettingsTable, projectTable } from "../database/schema";
import {
  createProjectInTransaction,
  publishProjectCreated,
  workspaceClock,
} from "../project/controllers/create-project";
import { lockWorkspaceProjects } from "../project/slug";
import { prepareTemplate } from "../project-template/apply";
import { findTemplate } from "../project-template/catalog";
import { resolveTemplate } from "../project-template/resolve";
import { type AppLocale, templateTextSource } from "../project-template/text";
import { ENGINEERING_CHANGE_TEMPLATE_ID } from "./types";

// The "Engineering changes" project: every change request's task lives
// there. It is created from the engineering-change template the first time
// a change request is raised while the Items app is on, and recorded in
// change_request_settings. A project that was deleted, trashed or archived
// is replaced by a new one on the next raise; existing change requests keep
// their tasks where they are.

/** Most key suffixes tried before giving up (ECO, ECO2 ... ECO50). */
const MAX_SLUG_TRIES = 50;

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function liveProjectId(
  reader: Pick<Transaction, "select">,
  workspaceId: string,
): Promise<string | null> {
  const [row] = await reader
    .select({ projectId: projectTable.id })
    .from(changeRequestSettingsTable)
    .innerJoin(
      projectTable,
      eq(projectTable.id, changeRequestSettingsTable.projectId),
    )
    .where(
      and(
        eq(changeRequestSettingsTable.workspaceId, workspaceId),
        eq(projectTable.workspaceId, workspaceId),
        isNull(projectTable.deletedAt),
        isNull(projectTable.archivedAt),
      ),
    )
    .limit(1);
  return row?.projectId ?? null;
}

/** The project change requests are filed in now, without creating one. */
export function engineeringProjectId(workspaceId: string) {
  return liveProjectId(db, workspaceId);
}

/** The first free key of ECO, ECO2, ECO3 ... (trashed projects keep theirs). */
async function freeSlug(tx: Transaction, workspaceId: string, base: string) {
  const rows = await tx
    .select({ slug: sql<string>`lower(${projectTable.slug})` })
    .from(projectTable)
    .where(
      and(
        eq(projectTable.workspaceId, workspaceId),
        sql`lower(${projectTable.slug}) like ${`${base.toLowerCase()}%`}`,
      ),
    );
  const taken = new Set(rows.map((row) => row.slug));
  for (let index = 1; index <= MAX_SLUG_TRIES; index++) {
    const slug = index === 1 ? base : `${base}${index}`;
    if (!taken.has(slug.toLowerCase())) return slug;
  }
  throw new HTTPException(409, {
    message:
      "No free project key for the Engineering changes project. Free one of the ECO keys and try again.",
  });
}

/**
 * The live Engineering changes project, created from the template when there
 * is none. The workspace's project lock makes two first raises at once create
 * one project.
 */
export async function ensureEngineeringProject(input: {
  workspaceId: string;
  userId: string;
  locale: AppLocale;
  /** label:create: the template's labels may be added to the workspace. */
  canCreateLabels: boolean;
}): Promise<string> {
  const existing = await liveProjectId(db, input.workspaceId);
  if (existing) return existing;

  const definition = findTemplate(ENGINEERING_CHANGE_TEMPLATE_ID);
  if (!definition) {
    throw new HTTPException(500, {
      message: "The engineering change template is missing",
    });
  }
  // Outside the transaction: the zone read and the template preparation.
  const clock = await workspaceClock(input.workspaceId);
  const resolved = resolveTemplate(
    definition,
    input.locale,
    templateTextSource(),
  );
  const prepared = prepareTemplate(resolved);

  const outcome = await db.transaction(async (tx) => {
    await lockWorkspaceProjects(tx, input.workspaceId);
    const again = await liveProjectId(tx, input.workspaceId);
    if (again) return { projectId: again, created: null };
    const slug = await freeSlug(tx, input.workspaceId, definition.suggestedKey);
    const created = await createProjectInTransaction(tx, {
      workspaceId: input.workspaceId,
      name: resolved.name,
      icon: definition.icon,
      slug,
      userId: input.userId,
      options: {
        visibility: "open",
        template: {
          prepared,
          canCreateLabels: input.canCreateLabels,
          sampleData: false,
          recurringTasks: false,
        },
      },
      clock,
    });
    await tx
      .insert(changeRequestSettingsTable)
      .values({ workspaceId: input.workspaceId, projectId: created.project.id })
      .onConflictDoUpdate({
        target: changeRequestSettingsTable.workspaceId,
        set: { projectId: created.project.id, updatedAt: new Date() },
      });
    return { projectId: created.project.id, created };
  });

  if (outcome.created) {
    await publishProjectCreated(outcome.created.project, {
      workspaceId: input.workspaceId,
      userId: input.userId,
      labelsInserted: outcome.created.labelsInserted,
    });
  }
  return outcome.projectId;
}
