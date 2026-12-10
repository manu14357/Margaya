import { and, eq, inArray, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  failureModeTable,
  inspectionChecklistTable,
  processTable,
  projectTable,
  registerItemTable,
  siteTable,
  workCenterTable,
} from "../database/schema";
import { MAX_DEPARTMENT, MAX_DESCRIPTION, MAX_NAME } from "./types";

// Input cleaning and same-workspace checks shared by the app's writes. Every
// id a caller sends is checked against the record's workspace; an id from
// another workspace reads as missing (400), never as a hint that it exists.

export function bad(message: string): never {
  throw new HTTPException(400, { message });
}

export function cleanName(raw: string, max = MAX_NAME): string {
  const name = raw.replace(/\s+/g, " ").trim();
  if (!name) bad("Add a name");
  if (name.length > max) bad(`Names can be at most ${max} characters`);
  return name;
}

/** Trimmed text, or null when blank. */
export function cleanText(
  raw: string | null | undefined,
  max = MAX_DESCRIPTION,
): string | null {
  if (raw == null) return null;
  const text = raw.trim();
  if (!text) return null;
  if (text.length > max) bad(`Text can be at most ${max} characters`);
  return text;
}

export function cleanDepartment(raw: string | null | undefined) {
  return cleanText(raw, MAX_DEPARTMENT);
}

export function isUniqueViolation(error: unknown): boolean {
  const cause = error as { code?: string; cause?: { code?: string } };
  return cause?.code === "23505" || cause?.cause?.code === "23505";
}

/** A row another table still references with `restrict` (23503). */
export function isForeignKeyViolation(error: unknown): boolean {
  const cause = error as { code?: string; cause?: { code?: string } };
  return cause?.code === "23503" || cause?.cause?.code === "23503";
}

export async function assertAsset(workspaceId: string, assetId: string) {
  const [row] = await db
    .select({ id: registerItemTable.id, kind: registerItemTable.kind })
    .from(registerItemTable)
    .where(
      and(
        eq(registerItemTable.id, assetId),
        eq(registerItemTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) bad("Asset not found in this workspace");
  if (row.kind !== "asset") bad("Pick an asset, not a location");
}

export async function assertSite(workspaceId: string, siteId: string) {
  const [row] = await db
    .select({ id: siteTable.id, archivedAt: siteTable.archivedAt })
    .from(siteTable)
    .where(
      and(eq(siteTable.id, siteId), eq(siteTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!row) bad("Site not found in this workspace");
  if (row.archivedAt) bad("That site is archived");
}

export async function assertWorkCenters(
  workspaceId: string,
  ids: readonly string[],
  options: { activeOnly?: boolean } = {},
) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return unique;
  const rows = await db
    .select({ id: workCenterTable.id, active: workCenterTable.active })
    .from(workCenterTable)
    .where(
      and(
        eq(workCenterTable.workspaceId, workspaceId),
        inArray(workCenterTable.id, unique),
      ),
    );
  if (rows.length !== unique.length)
    bad("Work center not found in this workspace");
  if (options.activeOnly && rows.some((row) => !row.active)) {
    bad("That work center is inactive");
  }
  return unique;
}

export async function assertProcesses(
  workspaceId: string,
  ids: readonly string[],
) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return unique;
  const rows = await db
    .select({ id: processTable.id })
    .from(processTable)
    .where(
      and(
        eq(processTable.workspaceId, workspaceId),
        inArray(processTable.id, unique),
      ),
    );
  if (rows.length !== unique.length) bad("Process not found in this workspace");
  return unique;
}

export async function assertFailureMode(workspaceId: string, id: string) {
  const [row] = await db
    .select({ id: failureModeTable.id })
    .from(failureModeTable)
    .where(
      and(
        eq(failureModeTable.id, id),
        eq(failureModeTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) bad("Failure mode not found in this workspace");
}

/** A live project of the workspace. */
export async function assertProject(workspaceId: string, projectId: string) {
  const [row] = await db
    .select({ id: projectTable.id, name: projectTable.name })
    .from(projectTable)
    .where(
      and(
        eq(projectTable.id, projectId),
        eq(projectTable.workspaceId, workspaceId),
        isNull(projectTable.deletedAt),
        isNull(projectTable.archivedAt),
      ),
    )
    .limit(1);
  if (!row) bad("Project not found in this workspace");
  return row;
}

/** An active checklist of the project. */
export async function assertChecklist(projectId: string, checklistId: string) {
  const [row] = await db
    .select({ id: inspectionChecklistTable.id })
    .from(inspectionChecklistTable)
    .where(
      and(
        eq(inspectionChecklistTable.id, checklistId),
        eq(inspectionChecklistTable.projectId, projectId),
        isNull(inspectionChecklistTable.archivedAt),
      ),
    )
    .limit(1);
  if (!row) bad("Checklist not found in the plan's project");
}
