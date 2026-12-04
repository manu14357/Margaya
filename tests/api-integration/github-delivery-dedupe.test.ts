import { randomUUID } from "node:crypto";
import { like, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  claimGithubDelivery,
  DELIVERY_DEDUPE_LIMITS,
} from "../../apps/api/src/plugins/github/delivery-dedupe";
import { resetTestDatabase } from "./helpers/database";

beforeEach(async () => {
  await resetTestDatabase();
});

async function rows() {
  return db
    .select()
    .from(schema.jobLeaseTable)
    .where(like(schema.jobLeaseTable.name, "github-delivery:%"));
}

describe("GitHub delivery dedupe", () => {
  it("lets one claim through per delivery id", async () => {
    const id = randomUUID();
    const first = await claimGithubDelivery(id);
    expect(first).not.toBeNull();
    // Still running: a concurrent redelivery is skipped too.
    expect(await claimGithubDelivery(id)).toBeNull();
    await first?.done();
    expect(await claimGithubDelivery(id)).toBeNull();
    // Another delivery is unaffected.
    expect(await claimGithubDelivery(randomUUID())).not.toBeNull();
  });

  it("remembers a handled delivery past GitHub's redelivery window", async () => {
    const id = randomUUID();
    await (await claimGithubDelivery(id))?.done();
    const [row] = await db
      .execute<{ left_ms: number }>(sql`
      SELECT extract(epoch FROM ("expires_at" - now())) * 1000 AS left_ms
      FROM job_lease WHERE "name" = ${`github-delivery:${id}`}
    `)
      .then((result) => result.rows);
    expect(Number(row?.left_ms)).toBeGreaterThan(3 * 24 * 60 * 60 * 1000);
    expect(Number(row?.left_ms)).toBeLessThanOrEqual(
      DELIVERY_DEDUPE_LIMITS.rememberMs,
    );
  });

  it("frees a failed delivery so a redelivery runs it", async () => {
    const id = randomUUID();
    await (await claimGithubDelivery(id))?.release();
    expect(await rows()).toHaveLength(0);
    expect(await claimGithubDelivery(id)).not.toBeNull();
  });

  it("takes over a claim left by a process that died mid-delivery", async () => {
    const id = randomUUID();
    const stale = await claimGithubDelivery(id);
    await db.execute(
      sql`UPDATE job_lease SET "expires_at" = now() - interval '1 second' WHERE "name" = ${`github-delivery:${id}`}`,
    );
    const fresh = await claimGithubDelivery(id);
    expect(fresh).not.toBeNull();
    // The old claim no longer owns the row: it cannot release the new one.
    await stale?.release();
    expect(await rows()).toHaveLength(1);
    expect(await claimGithubDelivery(id)).toBeNull();
  });

  it("does not track ids GitHub would never send", async () => {
    for (const id of ["", "x".repeat(101), "a b", "id'; drop"]) {
      const claim = await claimGithubDelivery(id);
      expect(claim).not.toBeNull();
      await claim?.done();
      expect(await claimGithubDelivery(id)).not.toBeNull();
    }
    expect(await rows()).toHaveLength(0);
  });
});
