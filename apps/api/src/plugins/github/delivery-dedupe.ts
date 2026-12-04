import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import db from "../../database";

// GitHub resends a delivery with the same X-GitHub-Delivery id when someone
// presses "Redeliver" (possible for three days). A delivery id is claimed in
// the job_lease table, which every API instance shares, so a redelivery is
// acknowledged without running its handlers twice, on one instance or many,
// with or without Redis. A claim is a lease: short while the delivery runs
// (a process that dies mid-delivery frees it), long once it has run.

const NAME_PREFIX = "github-delivery:";
const DELIVERY_ID_PATTERN = /^[A-Za-z0-9-]{1,100}$/;

export const DELIVERY_DEDUPE_LIMITS = {
  /** How long a delivery that is still running stays claimed. */
  processingMs: 5 * 60 * 1000,
  /** How long a handled delivery is remembered; past GitHub's redelivery window. */
  rememberMs: 4 * 24 * 60 * 60 * 1000,
  /** Expired claims are swept at most this often per process. */
  sweepEveryMs: 10 * 60 * 1000,
};

let lastSweepAt = 0;

function leaseName(deliveryId: string) {
  return `${NAME_PREFIX}${deliveryId}`;
}

function millis(ms: number) {
  return sql`(${ms}::double precision * interval '1 millisecond')`;
}

function sweepExpired() {
  const now = Date.now();
  if (now - lastSweepAt < DELIVERY_DEDUPE_LIMITS.sweepEveryMs) return;
  lastSweepAt = now;
  void db
    .execute(
      sql`DELETE FROM job_lease WHERE "name" LIKE ${`${NAME_PREFIX}%`} AND "expires_at" < now()`,
    )
    .catch((error: unknown) => {
      console.warn("[GitHub Webhook] Delivery id sweep failed:", error);
    });
}

export type DeliveryClaim = {
  /** Marks the delivery handled, so a redelivery is skipped. */
  done: () => Promise<void>;
  /** Forgets the claim after a failure, so a redelivery runs it again. */
  release: () => Promise<void>;
};

const NO_OP_CLAIM: DeliveryClaim = {
  done: async () => undefined,
  release: async () => undefined,
};

/**
 * Claims a delivery id. Returns null when the delivery was already handled
 * or is being handled right now. An id GitHub would never send (missing or
 * malformed) is not tracked: the delivery runs as before.
 */
export async function claimGithubDelivery(
  deliveryId: string,
): Promise<DeliveryClaim | null> {
  if (!DELIVERY_ID_PATTERN.test(deliveryId)) return NO_OP_CLAIM;
  sweepExpired();

  const name = leaseName(deliveryId);
  const owner = `github-delivery:${randomUUID()}`;
  // Expiry on the database clock, like the scheduler's leases, so replicas
  // with skewed clocks agree on it.
  const claimed = await db.execute(sql`
    INSERT INTO job_lease ("name", "owner", "expires_at")
    VALUES (${name}, ${owner}, now() + ${millis(DELIVERY_DEDUPE_LIMITS.processingMs)})
    ON CONFLICT ("name") DO UPDATE
      SET "owner" = EXCLUDED."owner", "expires_at" = EXCLUDED."expires_at"
      WHERE job_lease."expires_at" < now()
    RETURNING "name";
  `);
  if ((claimed.rowCount ?? 0) === 0) return null;

  return {
    done: async () => {
      await db
        .execute(
          sql`UPDATE job_lease
              SET "expires_at" = now() + ${millis(DELIVERY_DEDUPE_LIMITS.rememberMs)}
              WHERE "name" = ${name} AND "owner" = ${owner}`,
        )
        .catch((error: unknown) => {
          // Handled already; only the protection against a redelivery is lost.
          console.warn("[GitHub Webhook] Could not keep a delivery id:", error);
        });
    },
    release: async () => {
      await db
        .execute(
          sql`DELETE FROM job_lease WHERE "name" = ${name} AND "owner" = ${owner}`,
        )
        .catch((error: unknown) => {
          console.warn(
            "[GitHub Webhook] Could not release a delivery id:",
            error,
          );
        });
    },
  };
}
