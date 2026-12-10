import { and, eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { projectTable, registerItemTable } from "../database/schema";
import createProject from "../project/controllers/create-project";
import { prepareTemplate } from "../project-template/apply";
import { findTemplate } from "../project-template/catalog";
import { resolveTemplate } from "../project-template/resolve";
import {
  type AppLocale,
  DEFAULT_LOCALE,
  LOCALE_FILES,
  templateTextSource,
} from "../project-template/text";
import { trashProject } from "../trash/project-trash";
import { exists } from "./exists";

// Helpers the sample loaders share: the sample's own words in the loader's
// language, and a sample project made from one of the built-in templates.

/**
 * A sample text from the `setupChecklist.sample` keys of the locale file
 * (en-US when the locale lacks it). The web app never reads these keys;
 * scripts/i18n/report.mjs lists the prefix as read by the API.
 */
export function sampleText(locale: AppLocale, path: string): string {
  const read = (file: unknown) => {
    let node: unknown = (file as Record<string, unknown>)?.setupChecklist;
    for (const part of ["sample", ...path.split(".")]) {
      node = (node as Record<string, unknown> | undefined)?.[part];
    }
    return typeof node === "string" ? node : undefined;
  };
  return (
    read(LOCALE_FILES[locale]) ?? read(LOCALE_FILES[DEFAULT_LOCALE]) ?? path
  );
}

async function slugTaken(workspaceId: string, slug: string) {
  const [row] = await db
    .select({ id: projectTable.id })
    .from(projectTable)
    .where(
      and(
        eq(projectTable.workspaceId, workspaceId),
        sql`lower(${projectTable.slug}) = lower(${slug})`,
      ),
    )
    .limit(1);
  return Boolean(row);
}

/**
 * A new open project from a built-in template, with the template's columns
 * and settings but none of its example tasks (the loader adds its own
 * records). The key is `slugBase`, or the first free `slugBase2`…`9`.
 */
export async function createSampleProject(input: {
  workspaceId: string;
  userId: string;
  locale: AppLocale;
  templateId: string;
  name: string;
  slugBase: string;
}) {
  const definition = findTemplate(input.templateId);
  if (!definition) throw new Error(`Unknown template ${input.templateId}`);
  let slug: string | null = null;
  for (const candidate of [
    input.slugBase,
    ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${input.slugBase}${n}`),
  ]) {
    if (!(await slugTaken(input.workspaceId, candidate))) {
      slug = candidate;
      break;
    }
  }
  if (!slug) {
    throw new HTTPException(409, {
      message: `Project keys ${input.slugBase} to ${input.slugBase}9 are all taken`,
    });
  }
  const resolved = resolveTemplate(
    definition,
    input.locale,
    templateTextSource(),
  );
  return createProject(
    input.workspaceId,
    input.name,
    definition.icon,
    slug,
    input.userId,
    undefined,
    {
      template: {
        prepared: prepareTemplate(resolved),
        canCreateLabels: true,
        sampleData: false,
        recurringTasks: false,
      },
    },
  );
}

/**
 * Moves a sample project and its tasks to the trash (restoring it there is
 * the undo). Already trashed or purged counts as removed.
 */
export async function trashSampleProject(
  projectId: string,
  workspaceId: string,
  userId: string,
): Promise<"removed"> {
  try {
    await trashProject(projectId, workspaceId, userId);
  } catch (error) {
    if (!(error instanceof HTTPException && error.status === 404)) throw error;
  }
  return "removed";
}

/** `base`, or `base-2`, `base-3`… while an asset or location has the code. */
export async function freeAssetCode(workspaceId: string, base: string) {
  for (let n = 1; n < 50; n += 1) {
    const code = n === 1 ? base : `${base}-${n}`;
    const taken = await exists(
      registerItemTable,
      and(
        eq(registerItemTable.workspaceId, workspaceId),
        sql`lower(${registerItemTable.code}) = lower(${code})`,
      ),
    );
    if (!taken) return code;
  }
  return `${base}-${Date.now().toString(36)}`;
}
