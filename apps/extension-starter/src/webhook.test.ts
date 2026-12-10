import assert from "node:assert/strict";
import { test } from "node:test";
import { createDeliveryLog, signDelivery, verifyDelivery } from "./webhook.ts";

const now = new Date("2026-12-09T12:00:00Z");
const timestamp = String(Math.floor(now.getTime() / 1000));
const rawBody = '{"event":"task.created"}';

test("accepts a delivery signed with the secret", () => {
  const signature = `v1=${signDelivery("s3cret", timestamp, rawBody)}`;
  assert.deepEqual(
    verifyDelivery({ secret: "s3cret", timestamp, signature, rawBody, now }),
    { ok: true },
  );
});

test("accepts either signature during a secret rotation", () => {
  const signature = [
    `v1=${signDelivery("new", timestamp, rawBody)}`,
    `v1=${signDelivery("old", timestamp, rawBody)}`,
  ].join(",");
  assert.equal(
    verifyDelivery({ secret: "old", timestamp, signature, rawBody, now }).ok,
    true,
  );
});

test("refuses a changed body, an old timestamp or no headers", () => {
  const signature = `v1=${signDelivery("s3cret", timestamp, rawBody)}`;
  assert.deepEqual(
    verifyDelivery({
      secret: "s3cret",
      timestamp,
      signature,
      rawBody: `${rawBody} `,
      now,
    }),
    { ok: false, reason: "mismatch" },
  );
  assert.deepEqual(
    verifyDelivery({
      secret: "s3cret",
      timestamp,
      signature,
      rawBody,
      now: new Date(now.getTime() + 10 * 60 * 1000),
    }),
    { ok: false, reason: "stale" },
  );
  assert.deepEqual(
    verifyDelivery({
      secret: "s3cret",
      timestamp: undefined,
      signature,
      rawBody,
      now,
    }),
    { ok: false, reason: "missing" },
  );
});

test("remembers delivery ids", () => {
  const log = createDeliveryLog(2);
  assert.equal(log.firstTime("a"), true);
  assert.equal(log.firstTime("a"), false);
  log.firstTime("b");
  log.firstTime("c");
  assert.equal(log.firstTime("a"), true);
});
