import {
  and,
  asc,
  desc,
  eq,
  exists,
  inArray,
  isNull,
  ne,
  sql,
} from "drizzle-orm";
import db from "../database";
import {
  drawingBalloonTable,
  drawingTable,
  fmeaRowTable,
  fmeaTable,
  inspectionPlanCharacteristicTable,
  inspectionPlanTable,
  projectTable,
  qualityIssueLineTable,
  qualityIssueTable,
  taskTable,
} from "../database/schema";
import { notHiddenProject } from "../project/visibility";
import {
  canReadFile,
  loadRecordFile,
  memberRole,
} from "../record-file/service";
import { type Evidence, factLines, type PlantReader } from "./ask";
import { itemEvidence, ownerOfOperation } from "./routing";

// What the workspace already knows about an item's quality: its routing,
// past NCRs, FMEA rows, inspection characteristics and the callouts people
// kept on its drawing. Each part needs its own read right.

const MAX_NCRS = 12;

function byNumber<Row extends { number: string }>(rows: readonly Row[]) {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    groups.set(row.number, [...(groups.get(row.number) ?? []), row]);
  }
  return groups;
}

export async function qualityEvidence(
  reader: PlantReader,
  about: { itemId: string | null; operationId: string | null },
  skip: { fmeaId?: string; familyId?: string } = {},
): Promise<Evidence[]> {
  const { workspaceId, can } = reader;
  const evidence: Evidence[] = [];
  const { itemId } = about;
  if (!itemId) return evidence;
  if (can({ item: ["read"] })) {
    const mayRoute = can({ item_method: ["read"] });
    const { evidence: found } = await itemEvidence(workspaceId, itemId, {
      routing: mayRoute,
      operation:
        mayRoute && about.operationId
          ? {
              id: about.operationId,
              methodId: (await ownerOfOperation(workspaceId, about.operationId))
                .methodId,
            }
          : undefined,
    });
    evidence.push(...found);
  }

  if (can({ quality_issue: ["read"] })) {
    const hidden = await reader.leftOut({ quality_issue: ["read"] });
    const issues = await db
      .select({
        id: qualityIssueTable.id,
        number: qualityIssueTable.number,
        severity: qualityIssueTable.severity,
        title: taskTable.title,
        projectId: taskTable.projectId,
        lines: sql<
          string | null
        >`(select string_agg(${qualityIssueLineTable.description}, '; ') from ${qualityIssueLineTable} where ${qualityIssueLineTable.issueId} = ${qualityIssueTable.id})`,
      })
      .from(qualityIssueTable)
      .innerJoin(taskTable, eq(taskTable.id, qualityIssueTable.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .where(
        and(
          eq(qualityIssueTable.workspaceId, workspaceId),
          isNull(taskTable.deletedAt),
          isNull(projectTable.deletedAt),
          notHiddenProject(taskTable.projectId, hidden),
          exists(
            db
              .select({ id: qualityIssueLineTable.id })
              .from(qualityIssueLineTable)
              .where(
                and(
                  eq(qualityIssueLineTable.issueId, qualityIssueTable.id),
                  eq(qualityIssueLineTable.itemId, itemId),
                ),
              ),
          ),
        ),
      )
      .orderBy(desc(qualityIssueTable.createdAt))
      .limit(MAX_NCRS);
    evidence.push(
      ...issues.map((issue) => ({
        id: `ncr:${issue.number}`,
        projectId: issue.projectId,
        maxChars: 1_200,
        text: factLines({
          "Past non-conformance": issue.title,
          Severity: issue.severity,
          "What was wrong": issue.lines,
        }),
      })),
    );
  }

  if (can({ risk: ["read"] })) {
    const rows = await db
      .select({
        number: fmeaTable.number,
        failureMode: fmeaRowTable.failureMode,
        effect: fmeaRowTable.effect,
        cause: fmeaRowTable.cause,
        controls: fmeaRowTable.currentControls,
      })
      .from(fmeaRowTable)
      .innerJoin(fmeaTable, eq(fmeaTable.id, fmeaRowTable.fmeaId))
      .where(
        and(
          eq(fmeaTable.workspaceId, workspaceId),
          eq(fmeaTable.itemId, itemId),
          skip.fmeaId ? ne(fmeaTable.id, skip.fmeaId) : undefined,
        ),
      )
      .orderBy(desc(fmeaTable.updatedAt), asc(fmeaRowTable.position))
      .limit(40);
    for (const [number, own] of byNumber(rows)) {
      evidence.push({
        id: `fmea:${number}`,
        maxChars: 4_000,
        text: own
          .map(
            (row) =>
              `- ${row.failureMode}; effect: ${row.effect ?? "?"}; cause: ${row.cause ?? "?"}; controls: ${row.controls ?? "?"}`,
          )
          .join("\n"),
      });
    }
  }

  if (can({ inspection_plan: ["read"] })) {
    const checks = await db
      .select({
        number: inspectionPlanTable.number,
        name: inspectionPlanCharacteristicTable.name,
        nominal: inspectionPlanCharacteristicTable.nominal,
        lower: inspectionPlanCharacteristicTable.lowerLimit,
        upper: inspectionPlanCharacteristicTable.upperLimit,
        unit: inspectionPlanCharacteristicTable.unit,
        method: inspectionPlanCharacteristicTable.method,
      })
      .from(inspectionPlanCharacteristicTable)
      .innerJoin(
        inspectionPlanTable,
        eq(inspectionPlanTable.id, inspectionPlanCharacteristicTable.planId),
      )
      .where(
        and(
          eq(inspectionPlanTable.workspaceId, workspaceId),
          eq(inspectionPlanTable.itemId, itemId),
          eq(inspectionPlanTable.status, "active"),
          skip.familyId
            ? ne(inspectionPlanTable.familyId, skip.familyId)
            : undefined,
        ),
      )
      .orderBy(
        asc(inspectionPlanTable.number),
        asc(inspectionPlanCharacteristicTable.position),
      )
      .limit(60);
    for (const [number, own] of byNumber(checks)) {
      evidence.push({
        id: `plan:${number}`,
        maxChars: 4_000,
        text: own
          .map(
            (row) =>
              `- ${row.name}: nominal ${row.nominal ?? "?"}, from ${row.lower ?? "?"} to ${row.upper ?? "?"} ${row.unit ?? ""}${row.method ? `, method ${row.method}` : ""}`,
          )
          .join("\n"),
      });
    }

    const [newest] = await db
      .select({
        id: drawingTable.id,
        number: drawingTable.number,
        title: drawingTable.title,
        fileId: drawingTable.fileId,
      })
      .from(drawingTable)
      .where(
        and(
          eq(drawingTable.workspaceId, workspaceId),
          eq(drawingTable.itemId, itemId),
        ),
      )
      .orderBy(desc(drawingTable.revision), desc(drawingTable.createdAt))
      .limit(1);
    // The drawing's pages hide a drawing whose file this role may not open,
    // and so does the prompt.
    const file = newest?.fileId
      ? await loadRecordFile(workspaceId, newest.fileId)
      : null;
    const drawing =
      newest &&
      (!file || canReadFile(file, await memberRole(reader.userId, workspaceId)))
        ? newest
        : undefined;
    // Only what a person kept: a callout still proposed is not checked yet.
    const callouts = drawing
      ? await db
          .select({
            number: drawingBalloonTable.number,
            text: drawingBalloonTable.text,
            name: drawingBalloonTable.name,
            nominal: drawingBalloonTable.nominal,
            lower: drawingBalloonTable.lowerLimit,
            upper: drawingBalloonTable.upperLimit,
            unit: drawingBalloonTable.unit,
          })
          .from(drawingBalloonTable)
          .where(
            and(
              eq(drawingBalloonTable.drawingId, drawing.id),
              inArray(drawingBalloonTable.state, ["kept"]),
            ),
          )
          .orderBy(asc(drawingBalloonTable.number))
          .limit(80)
      : [];
    if (drawing && callouts.length > 0) {
      evidence.push({
        id: `drawing:${drawing.number}`,
        maxChars: 6_000,
        text: callouts
          .map(
            (row) =>
              `- (${row.number}) ${[row.name, row.text].filter(Boolean).join(" ")}: nominal ${row.nominal ?? "?"}, from ${row.lower ?? "?"} to ${row.upper ?? "?"} ${row.unit ?? ""}`,
          )
          .join("\n"),
      });
    }
  }
  return evidence;
}
