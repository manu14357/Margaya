import type { AuditAction } from "../audit-log/actions";
import { recordAudit, trackAudit } from "../audit-log/record";
import { subscribeToEvent } from "../events";
import { notifySystem } from "../notification/system";
import { canSeeProject } from "../project/visibility";
import { memberIdsWith } from "../utils/member-ids-with";
import { hintRecordReaders } from "../ws/record-hints";
import { findRisk } from "./service";
import {
  FMEA_EVENTS,
  FMEA_RECORD_TYPE,
  type FmeaEvent,
  RISK_EVENTS,
  RISK_RECORD_TYPE,
  RISK_REVIEW_DUE_TYPE,
  type RiskEvent,
} from "./types";

// Side effects of risks and FMEAs: the hint that refreshes open Quality
// screens (ids only, to members who may read risks and, for a risk about a
// project, see it), audit entries for deletions, and the owner's notice
// when a review falls due.

const READERS = { risk: ["read"] } as const;

for (const name of Object.values(RISK_EVENTS)) {
  void subscribeToEvent<RiskEvent>(name, async (data) => {
    if (!data?.workspaceId || !data.riskId) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "QUALITY_CHANGED",
        recordType: RISK_RECORD_TYPE,
        recordId: data.riskId,
        projectId: data.projectId ?? null,
      },
      READERS,
    );
  });
}

for (const name of Object.values(FMEA_EVENTS)) {
  void subscribeToEvent<FmeaEvent>(name, async (data) => {
    if (!data?.workspaceId || !data.fmeaId) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "QUALITY_CHANGED",
        recordType: FMEA_RECORD_TYPE,
        recordId: data.fmeaId,
      },
      READERS,
    );
  });
}

function audit(
  action: AuditAction,
  data: { workspaceId: string; userId: string | null; number: string },
  target: { type: string; id: string },
) {
  return trackAudit(() =>
    recordAudit({
      workspaceId: data.workspaceId,
      action,
      target: { ...target, label: data.number },
      actor: { userId: data.userId },
    }),
  );
}

void subscribeToEvent<RiskEvent>(RISK_EVENTS.deleted, async (data) => {
  if (!data?.workspaceId || !data.riskId) return;
  await audit("quality.risk_deleted", data, {
    type: RISK_RECORD_TYPE,
    id: data.riskId,
  });
});
void subscribeToEvent<FmeaEvent>(FMEA_EVENTS.deleted, async (data) => {
  if (!data?.workspaceId || !data.fmeaId) return;
  await audit("quality.fmea_deleted", data, {
    type: FMEA_RECORD_TYPE,
    id: data.fmeaId,
  });
});

// The owner hears once per review date; only while they may read risks
// and see the risk's project.
void subscribeToEvent<RiskEvent>(RISK_EVENTS.reviewDue, async (data) => {
  if (!data?.workspaceId || !data.riskId) return;
  const risk = await findRisk(data.riskId);
  if (!risk?.ownerId || risk.status === "closed") return;
  const readers = await memberIdsWith(data.workspaceId, READERS);
  if (!readers.includes(risk.ownerId)) return;
  if (risk.projectId && !(await canSeeProject(risk.ownerId, risk.projectId)))
    return;
  await notifySystem({
    userId: risk.ownerId,
    type: RISK_REVIEW_DUE_TYPE,
    // English fallbacks for email and digests; the web renders the type.
    title: `Risk review due: ${risk.number} ${risk.title}`,
    content:
      "Review the risk's scores and actions, then set the next review date.",
    eventData: {
      workspaceId: data.workspaceId,
      riskId: risk.id,
      number: risk.number,
      title: risk.title,
    },
    resourceId: data.workspaceId,
    resourceType: "workspace",
    actorId: null,
  });
});
