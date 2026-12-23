import { promoteDueRevisions } from "../controlled-document/service";
import { HOURLY_JOB_HOLD_MS, withJobLease } from "../scheduler/leader-lock";
import { claimDueReviews } from "./service";

// Hourly, on one instance at a time (leader lease): approved document
// revisions whose effective day came take effect, and risks whose review
// day came tell their owner (once per review date). Each workspace's own
// calendar decides what "today" is.

export const QUALITY_DUE_LEASE = "quality-documents-risks";

export type QualityDueOutcome = {
  degraded: boolean;
  documents: number;
  reviews: number;
};

export function runQualityDueJobs(now: Date = new Date()) {
  return withJobLease<QualityDueOutcome>(
    QUALITY_DUE_LEASE,
    async () => ({
      degraded: false,
      documents: await promoteDueRevisions(now),
      reviews: await claimDueReviews(now),
    }),
    () => ({ degraded: true, documents: 0, reviews: 0 }),
    { leaseMs: 10 * 60 * 1000, holdMs: HOURLY_JOB_HOLD_MS },
  );
}
