import { eq } from "drizzle-orm";
import type { AuditAction } from "../audit-log/actions";
import { recordAudit, trackAudit } from "../audit-log/record";
import db from "../database";
import { supplierCarTable, supplierTable } from "../database/schema";
import { subscribeToEvent } from "../events";
import { notifySystem } from "../notification/system";
import { usersWhoCanSeeProject } from "../project/visibility";
import { memberIdsWith } from "../utils/member-ids-with";
import { hintRecordReaders } from "../ws/record-hints";
import {
  SCAR_ANSWERED_TYPE,
  SCAR_EVENTS,
  SCAR_RECORD_TYPE,
  type ScarEvent,
} from "./types";

// Side effects of SCAR events: the live hint that refreshes the Quality
// screens of people who may read NCRs and suppliers (and see the NCR's project), the audit
// entries for decisions, and the notice that the supplier answered. Ids,
// numbers and states only; never what was asked or answered.

const READERS = { quality_issue: ["read"], supplier: ["read"] } as const;

async function hint(data: {
  workspaceId?: string;
  scarId?: string;
  projectId?: string | null;
}) {
  if (!data?.workspaceId || !data.scarId) return;
  await hintRecordReaders(
    {
      workspaceId: data.workspaceId,
      type: "QUALITY_CHANGED",
      recordType: SCAR_RECORD_TYPE,
      recordId: data.scarId,
      projectId: data.projectId ?? null,
    },
    READERS,
  );
}

for (const name of [
  ...Object.values(SCAR_EVENTS),
  "quality.scar_links_changed",
]) {
  void subscribeToEvent<ScarEvent>(name, hint);
}

const AUDITED: Partial<Record<string, AuditAction>> = {
  [SCAR_EVENTS.sent]: "quality.scar_sent",
  [SCAR_EVENTS.accepted]: "quality.scar_accepted",
  [SCAR_EVENTS.rejected]: "quality.scar_rejected",
  [SCAR_EVENTS.closed]: "quality.scar_closed",
  [SCAR_EVENTS.deleted]: "quality.scar_deleted",
};

for (const [name, action] of Object.entries(AUDITED)) {
  if (!action) continue;
  void subscribeToEvent<ScarEvent>(name, async (data) => {
    if (!data?.workspaceId || !data.scarId) return;
    await trackAudit(async () =>
      recordAudit({
        workspaceId: data.workspaceId,
        action,
        target: { type: SCAR_RECORD_TYPE, id: data.scarId, label: data.number },
        metadata: {
          issueId: data.issueId,
          supplierId: data.supplierId,
          status: data.status,
        },
        actor: { userId: data.userId },
      }),
    );
  });
}

// Whoever sent the SCAR (else who made it) hears that the supplier answered,
// while they may still read NCRs.
void subscribeToEvent<ScarEvent>(SCAR_EVENTS.responded, async (data) => {
  if (!data?.workspaceId || !data.scarId) return;
  const [row] = await db
    .select({
      sentBy: supplierCarTable.sentBy,
      createdBy: supplierCarTable.createdBy,
      supplierName: supplierTable.name,
    })
    .from(supplierCarTable)
    .innerJoin(supplierTable, eq(supplierTable.id, supplierCarTable.supplierId))
    .where(eq(supplierCarTable.id, data.scarId))
    .limit(1);
  if (!row) return;
  const members = await memberIdsWith(data.workspaceId, READERS);
  const candidates = [row.sentBy, row.createdBy].filter(
    (id): id is string => !!id && members.includes(id),
  );
  // The NCR's project decides who may still see it.
  const seeing = data.projectId
    ? await usersWhoCanSeeProject(data.projectId, candidates)
    : new Set(candidates);
  const userId = candidates.find((id) => seeing.has(id));
  if (!userId) return;
  await notifySystem({
    userId,
    type: SCAR_ANSWERED_TYPE,
    // English fallbacks for email and digests; the web renders the type.
    title: `${row.supplierName} answered ${data.number}`,
    content: "Read the answer, then accept it or send it back.",
    eventData: {
      workspaceId: data.workspaceId,
      scarId: data.scarId,
      scarNumber: data.number,
      supplierName: row.supplierName,
    },
    resourceId: data.workspaceId,
    resourceType: "workspace",
    actorId: null,
  });
});
