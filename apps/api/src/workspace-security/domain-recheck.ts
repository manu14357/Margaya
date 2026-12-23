import { and, asc, eq, isNotNull, isNull, lt, or } from "drizzle-orm";
import { recordAudit } from "../audit-log/record";
import db from "../database";
import { workspaceDomainTable } from "../database/schema";
import { notifySystem } from "../notification/system";
import { DAILY_JOB_HOLD_MS, withJobLease } from "../scheduler/leader-lock";
import { memberIdsWith } from "../utils/member-ids-with";
import { checkDomainRecord } from "./domains";
import { announceDomainChanged } from "./events";

// Once a day, the domains people join through are looked up again: a domain
// that changed hands must not keep letting its new owner's people in. A
// record missing (or different) for RECORD_GRACE_DAYS in a row turns joining
// off and tells the admins; a failed lookup says nothing either way. The
// domain stays verified, so nobody who joined is affected.

export const RECORD_GRACE_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;
const LEASE = "workspace-domain-recheck";
/** Looked up at once; a lookup takes 10 seconds at worst. */
const BATCH = 10;
/** A run checks at most this many, the longest unchecked first. */
const MAX_PER_RUN = 1000;

type DomainRow = typeof workspaceDomainTable.$inferSelect;

async function turnOff(row: DomainRow) {
  await recordAudit({
    workspaceId: row.workspaceId,
    action: "workspace.domain_settings_changed",
    target: { type: "workspace_domain", id: row.id, label: row.domain },
    metadata: {
      autoJoin: false,
      joinRole: row.joinRole,
      reason: "record_missing",
    },
  });
  const admins = await memberIdsWith(row.workspaceId, {
    workspace: ["manage_settings"],
  });
  for (const userId of admins) {
    await notifySystem({
      userId,
      type: "info",
      title: `People no longer join through ${row.domain}`,
      content: `Its DNS record has been missing for ${RECORD_GRACE_DAYS} days, so joining was turned off. Open Settings → Sign-in security to add the record again.`,
      eventData: { workspaceId: row.workspaceId },
      resourceId: row.workspaceId,
      resourceType: "workspace",
      actorId: null,
    }).catch((error) => {
      console.error("Telling an admin about a domain failed:", error);
    });
  }
}

/** Looks one domain up; true when joining through it was turned off. */
async function recheck(row: DomainRow, now: Date): Promise<boolean> {
  const error = await checkDomainRecord(row.domain, row.token);
  const missing = error !== null && error !== "DNS_ERROR";
  const missingSince = missing
    ? (row.missingSince ?? now)
    : error === null
      ? null
      : row.missingSince;
  const off =
    missing &&
    missingSince !== null &&
    now.getTime() - missingSince.getTime() >= RECORD_GRACE_DAYS * DAY_MS;
  const [updated] = await db
    .update(workspaceDomainTable)
    .set({
      lastCheckedAt: now,
      lastCheckError: error,
      missingSince,
      ...(off ? { autoJoin: false } : {}),
    })
    .where(
      and(
        eq(workspaceDomainTable.id, row.id),
        eq(workspaceDomainTable.autoJoin, true),
      ),
    )
    .returning({ id: workspaceDomainTable.id });
  if (!updated) return false;
  if (off) await turnOff(row);
  if (off || error !== row.lastCheckError) {
    await announceDomainChanged(row.workspaceId, row.id);
  }
  return off;
}

export async function recheckJoinDomains(now: Date = new Date()) {
  const outcome = { degraded: false, checked: 0, turnedOff: 0 };
  const due = await db
    .select()
    .from(workspaceDomainTable)
    .where(
      and(
        eq(workspaceDomainTable.autoJoin, true),
        isNotNull(workspaceDomainTable.verifiedAt),
        or(
          isNull(workspaceDomainTable.lastCheckedAt),
          lt(
            workspaceDomainTable.lastCheckedAt,
            new Date(now.getTime() - DAY_MS / 2),
          ),
        ),
      ),
    )
    .orderBy(asc(workspaceDomainTable.lastCheckedAt))
    .limit(MAX_PER_RUN);
  for (let at = 0; at < due.length; at += BATCH) {
    const results = await Promise.allSettled(
      due.slice(at, at + BATCH).map((row) => recheck(row, now)),
    );
    for (const result of results) {
      if (result.status === "rejected") {
        outcome.degraded = true;
        console.error("Re-checking a domain failed:", result.reason);
        continue;
      }
      outcome.checked += 1;
      if (result.value) outcome.turnedOff += 1;
    }
  }
  return outcome;
}

/** The scheduler entry: once a day, on one instance. */
export function runDomainRecheck(now: Date = new Date()) {
  return withJobLease(
    LEASE,
    () => recheckJoinDomains(now),
    () => ({ degraded: false, checked: 0, turnedOff: 0 }),
    { leaseMs: 30 * 60 * 1000, holdMs: DAILY_JOB_HOLD_MS },
  );
}
