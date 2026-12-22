import {
  createHash,
  generateKeyPairSync,
  type KeyObject,
  randomUUID,
  sign as signBytes,
} from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { auth } from "../../apps/api/src/auth";
import db from "../../apps/api/src/database";
import {
  accountTable,
  itemTable,
  passkeyTable,
  recordSignatureTable,
  registerItemTable,
  unitTable,
  verificationTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { verifyPasskeySignature } from "../../apps/api/src/signature/passkey";
import { hashPassword } from "../../apps/api/src/utils/password-hash";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// Electronic signatures on quality steps: closing an NCR, an MRB
// disposition, a calibration record and an inspection-lot decision. Off by
// default (nothing asked, nothing stored); turned on, each step asks the
// password again, refuses a wrong one, and stores the signature on the
// record (NCR, gauge, lot) with what it covers.

beforeEach(async () => {
  await resetTestDatabase();
});

type User = Awaited<ReturnType<typeof createWorkspaceMember>>["user"];
// biome-ignore lint/suspicious/noExplicitAny: answers read as plain JSON
type Json = Record<string, any>;

const PASSWORD = "Q-sign-pass!2026";
const KINDS = [
  "quality_issue_close",
  "quality_disposition",
  "calibration_record",
  "inspection_decision",
];

async function givePassword(user: User) {
  const now = new Date();
  await db.insert(accountTable).values({
    id: randomUUID(),
    accountId: user.id,
    providerId: "credential",
    userId: user.id,
    password: await hashPassword(PASSWORD),
    createdAt: now,
    updatedAt: now,
  });
}

async function scene() {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const workspaceId = workspace.id;
  await givePassword(owner);
  const viewer = await addWorkspaceMember(workspaceId, "viewer");
  const { user: stranger } = await createWorkspaceMember({ role: "owner" });
  for (const appKey of ["items", "quality"]) {
    await db
      .insert(workspaceAppTable)
      .values({ workspaceId, appKey, enabled: true, enabledBy: owner.id });
  }
  const { project } = await createProjectFixture({ workspaceId });
  const { app } = createApp();
  const request = async (
    as: User,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(as);
    const res = await app.request(`/api${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: Json = {};
    try {
      json = JSON.parse(text) as Json;
    } catch {
      json = { message: text };
    }
    return { status: res.status, json, text };
  };
  const issue = (
    await request(owner, "POST", `/quality/workspace/${workspaceId}/issues`, {
      projectId: project.id,
      title: "Burrs on the flange",
      lines: [{ description: "Flanges", quantity: 4 }],
    })
  ).json;
  const signatures = (recordType: string, recordId: string) =>
    db
      .select()
      .from(recordSignatureTable)
      .where(
        and(
          eq(recordSignatureTable.recordType, recordType),
          eq(recordSignatureTable.recordId, recordId),
        ),
      );
  const turnOn = async (kinds: string[]) => {
    const res = await request(
      owner,
      "PUT",
      `/signatures/workspace/${workspaceId}/settings`,
      { kinds },
    );
    expect(res.status, res.text).toBe(200);
  };
  const sign = (password = PASSWORD, meaning = "approved") => ({
    password,
    meaning,
  });
  return {
    owner,
    viewer,
    stranger,
    workspaceId,
    issue,
    request,
    signatures,
    turnOn,
    sign,
  };
}

describe("signatures on quality steps", () => {
  it("lists the four quality kinds, all off at first", async () => {
    const s = await scene();
    const res = await s.request(
      s.owner,
      "GET",
      `/signatures/workspace/${s.workspaceId}/settings`,
    );
    expect(res.status).toBe(200);
    for (const kind of KINDS) {
      expect(res.json.kinds).toContainEqual({
        kind,
        appKey: "quality",
        required: false,
      });
    }
  });

  it("asks nothing and stores nothing while off", async () => {
    const s = await scene();
    const line = s.issue.lineItems[0];
    const decided = await s.request(
      s.owner,
      "PUT",
      `/quality/issue/${s.issue.id}/lines/${line.id}/disposition`,
      { disposition: "use_as_is" },
    );
    expect(decided.status, decided.text).toBe(200);
    const closed = await s.request(
      s.owner,
      "POST",
      `/quality/issue/${s.issue.id}/close`,
      { acknowledgedWarnings: [] },
    );
    expect(closed.status, closed.text).toBe(200);
    expect(closed.json.closedAt).toBeTruthy();
    expect(await s.signatures("quality_issue", s.issue.id)).toEqual([]);
  });

  it("signs an MRB disposition and the NCR close", async () => {
    const s = await scene();
    await s.turnOn(KINDS);
    const line = s.issue.lineItems[0];
    const path = `/quality/issue/${s.issue.id}/lines/${line.id}/disposition`;

    // A viewer is refused before any signature is looked at.
    const viewer = await s.request(s.viewer, "PUT", path, {
      disposition: "scrap",
      signature: s.sign(),
    });
    expect(viewer.status).toBe(403);

    const unsigned = await s.request(s.owner, "PUT", path, {
      disposition: "use_as_is",
    });
    expect(unsigned.status).toBe(400);
    expect(unsigned.json.code).toBe("SIGNATURE_REQUIRED");
    const wrong = await s.request(s.owner, "PUT", path, {
      disposition: "use_as_is",
      signature: s.sign("not-it"),
    });
    expect(wrong.status).toBe(403);
    expect(wrong.json.code).toBe("SIGNATURE_INVALID");
    const meaning = await s.request(s.owner, "PUT", path, {
      disposition: "use_as_is",
      signature: s.sign(PASSWORD, "released"),
    });
    expect(meaning.status).toBe(400);
    expect(meaning.json.code).toBe("SIGNATURE_MEANING");
    // Nothing changed while refused.
    expect(await s.signatures("quality_issue", s.issue.id)).toEqual([]);

    const signed = await s.request(s.owner, "PUT", path, {
      disposition: "use_as_is",
      note: "Cosmetic only",
      signature: s.sign(),
    });
    expect(signed.status, signed.text).toBe(200);
    expect(signed.json.lineItems[0].disposition).toBe("use_as_is");

    // Taking the decision back is not signed.
    const back = await s.request(s.owner, "PUT", path, {
      disposition: "pending",
    });
    expect(back.status, back.text).toBe(200);
    const again = await s.request(s.owner, "PUT", path, {
      disposition: "use_as_is",
      signature: s.sign(),
    });
    expect(again.status, again.text).toBe(200);

    const close = `/quality/issue/${s.issue.id}/close`;
    const noSignature = await s.request(s.owner, "POST", close, {
      acknowledgedWarnings: [],
    });
    expect(noSignature.status).toBe(400);
    expect(noSignature.json.code).toBe("SIGNATURE_REQUIRED");
    const closed = await s.request(s.owner, "POST", close, {
      acknowledgedWarnings: [],
      signature: { ...s.sign(), comment: "MRB agreed" },
    });
    expect(closed.status, closed.text).toBe(200);
    expect(closed.json.closedAt).toBeTruthy();

    const rows = await s.signatures("quality_issue", s.issue.id);
    expect(rows.map((row) => row.kind).sort()).toEqual([
      "quality_disposition",
      "quality_disposition",
      "quality_issue_close",
    ]);
    const closing = rows.find((row) => row.kind === "quality_issue_close");
    expect(closing).toMatchObject({
      userId: s.owner.id,
      meaning: "approved",
      method: "password",
      comment: "MRB agreed",
    });
    expect(closing?.contentHash).toMatch(/^[0-9a-f]{64}$/);

    // The record's readers see them; another workspace does not.
    const list = `/signatures/workspace/${s.workspaceId}/records/quality_issue/${s.issue.id}`;
    const seen = await s.request(s.viewer, "GET", list);
    expect(seen.status, seen.text).toBe(200);
    expect(seen.json.signatures).toHaveLength(3);
    expect((await s.request(s.stranger, "GET", list)).status).toBe(403);
  });

  it("signs a calibration record on its gauge", async () => {
    const s = await scene();
    await s.turnOn(["calibration_record"]);
    const [asset] = await db
      .insert(registerItemTable)
      .values({
        workspaceId: s.workspaceId,
        kind: "asset",
        name: "Micrometer",
        code: "MIC-1",
      })
      .returning();
    const gauge = `/quality/gauge/${asset?.id}`;
    expect(
      (await s.request(s.owner, "PUT", gauge, { calibrationIntervalDays: 365 }))
        .status,
    ).toBe(200);
    const body = {
      calibratedAt: new Date().toISOString(),
      result: "pass",
      asFound: [{ label: "25 mm", nominal: 25, reading: 25.001, unit: "mm" }],
    };
    const unsigned = await s.request(
      s.owner,
      "POST",
      `${gauge}/calibrations`,
      body,
    );
    expect(unsigned.status).toBe(400);
    expect(unsigned.json.code).toBe("SIGNATURE_REQUIRED");
    expect(
      (await s.request(s.owner, "GET", `${gauge}/calibrations`)).json,
    ).toMatchObject({ records: [] });
    const signed = await s.request(s.owner, "POST", `${gauge}/calibrations`, {
      ...body,
      signature: s.sign(PASSWORD, "reviewed"),
    });
    expect(signed.status, signed.text).toBe(200);
    const rows = await s.signatures("gauge", asset?.id ?? "");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "calibration_record",
      meaning: "reviewed",
    });
    // A viewer has no gauge:update.
    expect(
      (
        await s.request(s.viewer, "POST", `${gauge}/calibrations`, {
          ...body,
          signature: s.sign(),
        })
      ).status,
    ).toBe(403);
  });

  it("signs an inspection-lot decision", async () => {
    const s = await scene();
    await s.turnOn(["inspection_decision"]);
    const [each] = await db
      .insert(unitTable)
      .values({
        workspaceId: s.workspaceId,
        code: "EA",
        name: "Each",
        dimension: "count",
      })
      .returning();
    const [item] = await db
      .insert(itemTable)
      .values({
        workspaceId: s.workspaceId,
        number: "Q-PIN",
        kind: "part",
        name: "Q pin",
        unitId: each?.id ?? "",
      })
      .returning();
    const plan = await s.request(
      s.owner,
      "POST",
      `/quality/workspace/${s.workspaceId}/inspection-plans`,
      {
        name: "Pin check",
        usage: "receipt",
        itemId: item?.id,
        samplingRule: "first_n",
        sampleCount: 2,
        characteristics: [{ name: "Cracks", kind: "pass_fail" }],
      },
    );
    expect(plan.status, plan.text).toBeLessThan(300);
    const active = await s.request(
      s.owner,
      "POST",
      `/quality/inspection-plan/${plan.json.id}/activate`,
      {},
    );
    expect(active.status, active.text).toBeLessThan(300);
    const opened = await s.request(
      s.owner,
      "POST",
      `/quality/workspace/${s.workspaceId}/inspection-lots`,
      { planId: active.json.id, lotSize: "20", reference: "Batch 4" },
    );
    expect(opened.status, opened.text).toBeLessThan(300);
    const decide = `/quality/inspection-lot/${opened.json.id}/decide`;
    const body = { result: "rejected", note: "Wrong supplier batch" };
    const unsigned = await s.request(s.owner, "POST", decide, body);
    expect(unsigned.status).toBe(400);
    expect(unsigned.json.code).toBe("SIGNATURE_REQUIRED");
    const wrong = await s.request(s.owner, "POST", decide, {
      ...body,
      signature: s.sign("nope"),
    });
    expect(wrong.status).toBe(403);
    const signed = await s.request(s.owner, "POST", decide, {
      ...body,
      signature: s.sign(),
    });
    expect(signed.status, signed.text).toBe(200);
    expect(signed.json.status).toBe("rejected");
    const rows = await s.signatures("inspection_lot", opened.json.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "inspection_decision",
      userId: s.owner.id,
    });
  });
});

// --- Passkey signing ----------------------------------------------------------

const CLIENT = new URL(
  process.env.MARGAYA_CLIENT_URL || "http://localhost:5173",
);
const sha256 = (data: Buffer | string) =>
  createHash("sha256").update(data).digest();

/** A software passkey: a P-256 key whose public half is stored as COSE. */
function softPasskey() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  const jwk = publicKey.export({ format: "jwk" });
  const x = Buffer.from(jwk.x ?? "", "base64url");
  const y = Buffer.from(jwk.y ?? "", "base64url");
  // CBOR map {1: 2, 3: -7, -1: 1, -2: x, -3: y}.
  const cose = Buffer.concat([
    Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
    x,
    Buffer.from([0x22, 0x58, 0x20]),
    y,
  ]);
  return {
    credentialId: randomUUID().replace(/-/g, ""),
    privateKey,
    publicKey: cose.toString("base64"),
  };
}

function answer(
  key: { credentialId: string; privateKey: KeyObject },
  challenge: string,
  options: { counter?: number; verified?: boolean; origin?: string } = {},
) {
  const flags = options.verified === false ? 0x01 : 0x05;
  const counter = Buffer.alloc(4);
  counter.writeUInt32BE(options.counter ?? 1);
  const authenticatorData = Buffer.concat([
    sha256(CLIENT.hostname),
    Buffer.from([flags]),
    counter,
  ]);
  const clientDataJSON = Buffer.from(
    JSON.stringify({
      type: "webauthn.get",
      challenge,
      origin: options.origin ?? CLIENT.origin,
    }),
  );
  const signature = signBytes(
    "sha256",
    Buffer.concat([authenticatorData, sha256(clientDataJSON)]),
    key.privateKey,
  );
  const id = Buffer.from(key.credentialId).toString("base64url");
  return {
    id,
    rawId: id,
    type: "public-key",
    response: {
      clientDataJSON: clientDataJSON.toString("base64url"),
      authenticatorData: authenticatorData.toString("base64url"),
      signature: signature.toString("base64url"),
    },
    clientExtensionResults: {},
  };
}

describe("signing with a passkey", () => {
  async function withPasskey() {
    const s = await scene();
    const key = softPasskey();
    const challenge = async () => {
      const res = await s.request(
        s.owner,
        "POST",
        "/signatures/passkey/challenge",
      );
      expect(res.status, res.text).toBe(200);
      return res.json.challenge as string;
    };
    const store = () =>
      db.insert(passkeyTable).values({
        userId: s.owner.id,
        publicKey: key.publicKey,
        credentialID: Buffer.from(key.credentialId).toString("base64url"),
        counter: 0,
        deviceType: "singleDevice",
        backedUp: false,
      });
    return { ...s, key, challenge, store };
  }

  it("refuses a challenge without a passkey, then signs with one", async () => {
    const s = await withPasskey();
    const none = await s.request(
      s.owner,
      "POST",
      "/signatures/passkey/challenge",
    );
    expect(none.status).toBe(400);
    expect(none.json.code).toBe("SIGNATURE_NO_PASSKEY");
    await s.store();
    const options = await s.request(
      s.owner,
      "POST",
      "/signatures/passkey/challenge",
    );
    expect(options.json).toMatchObject({
      rpId: CLIENT.hostname,
      userVerification: "required",
    });
    expect(options.json.allowCredentials).toHaveLength(1);

    await s.turnOn(["quality_disposition"]);
    const line = s.issue.lineItems[0];
    const path = `/quality/issue/${s.issue.id}/lines/${line.id}/disposition`;
    const challenge = options.json.challenge as string;
    const signed = await s.request(s.owner, "PUT", path, {
      disposition: "scrap",
      signature: { passkey: answer(s.key, challenge), meaning: "approved" },
    });
    expect(signed.status, signed.text).toBe(200);
    const rows = await s.signatures("quality_issue", s.issue.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ method: "passkey", userId: s.owner.id });
    // Storing the signature used the challenge up.
    expect(
      await db
        .select()
        .from(verificationTable)
        .where(
          eq(verificationTable.identifier, `signature-passkey:${challenge}`),
        ),
    ).toEqual([]);
    // The list shows how it was signed.
    const list = await s.request(
      s.owner,
      "GET",
      `/signatures/workspace/${s.workspaceId}/records/quality_issue/${s.issue.id}`,
    );
    expect(list.json.signatures[0].method).toBe("passkey");

    // The same answer again, for another decision: refused.
    const replay = await s.request(s.owner, "PUT", path, {
      disposition: "use_as_is",
      signature: {
        passkey: answer(s.key, challenge, { counter: 2 }),
        meaning: "approved",
      },
    });
    expect(replay.status).toBe(403);
    expect(replay.json.code).toBe("SIGNATURE_PASSKEY_INVALID");
  });

  it("refuses an answer without user verification, from elsewhere, or with both ways", async () => {
    const s = await withPasskey();
    await s.store();
    await s.turnOn(["quality_disposition"]);
    const line = s.issue.lineItems[0];
    const path = `/quality/issue/${s.issue.id}/lines/${line.id}/disposition`;
    const unverified = await s.request(s.owner, "PUT", path, {
      disposition: "scrap",
      signature: {
        passkey: answer(s.key, await s.challenge(), { verified: false }),
        meaning: "approved",
      },
    });
    expect(unverified.status).toBe(403);
    expect(unverified.json.code).toBe("SIGNATURE_PASSKEY_INVALID");
    const elsewhere = await s.request(s.owner, "PUT", path, {
      disposition: "scrap",
      signature: {
        passkey: answer(s.key, await s.challenge(), {
          origin: "https://evil.example",
        }),
        meaning: "approved",
      },
    });
    expect(elsewhere.status).toBe(403);
    // A challenge nobody issued.
    const forged = await s.request(s.owner, "PUT", path, {
      disposition: "scrap",
      signature: {
        passkey: answer(s.key, "bm90LWlzc3VlZA"),
        meaning: "approved",
      },
    });
    expect(forged.status).toBe(403);
    const both = await s.request(s.owner, "PUT", path, {
      disposition: "scrap",
      signature: {
        password: PASSWORD,
        passkey: answer(s.key, await s.challenge()),
        meaning: "approved",
      },
    });
    expect(both.status).toBe(400);
    expect(await s.signatures("quality_issue", s.issue.id)).toEqual([]);
  });

  it("stores one signature when the same answer is sent twice at once", async () => {
    const s = await withPasskey();
    await s.store();
    await s.turnOn(["calibration_record"]);
    const [asset] = await db
      .insert(registerItemTable)
      .values({
        workspaceId: s.workspaceId,
        kind: "asset",
        name: "Caliper",
        code: "CAL-1",
      })
      .returning();
    const gauge = `/quality/gauge/${asset?.id}`;
    await s.request(s.owner, "PUT", gauge, { calibrationIntervalDays: 365 });
    const body = {
      calibratedAt: new Date().toISOString(),
      result: "pass",
      signature: {
        passkey: answer(s.key, await s.challenge()),
        meaning: "approved",
      },
    };
    const [first, second] = await Promise.all([
      s.request(s.owner, "POST", `${gauge}/calibrations`, body),
      s.request(s.owner, "POST", `${gauge}/calibrations`, body),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 403]);
    expect(await s.signatures("gauge", asset?.id ?? "")).toHaveLength(1);
    const records = await s.request(s.owner, "GET", `${gauge}/calibrations`);
    expect(records.json.records).toHaveLength(1);
  });

  it("never signs for someone else in an impersonated session", async () => {
    const s = await withPasskey();
    await s.store();
    await s.turnOn(["quality_disposition"]);
    const now = new Date();
    vi.spyOn(auth.api, "getSession").mockResolvedValue({
      session: {
        id: `session-${s.owner.id}`,
        token: "impersonated",
        userId: s.owner.id,
        expiresAt: new Date(now.getTime() + 3_600_000),
        createdAt: now,
        updatedAt: now,
        ipAddress: null,
        userAgent: null,
        impersonatedBy: s.viewer.id,
      } as never,
      user: s.owner,
    });
    const { app } = createApp();
    const send = (path: string, body?: unknown) =>
      app.request(`/api${path}`, {
        method: body ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
    expect((await send("/signatures/passkey/challenge")).status).toBe(403);
    const line = s.issue.lineItems[0];
    const refused = await send(
      `/quality/issue/${s.issue.id}/lines/${line.id}/disposition`,
      { disposition: "scrap", signature: s.sign() },
    );
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as Json).code).toBe(
      "SIGNATURE_SESSION_REQUIRED",
    );
    expect(await s.signatures("quality_issue", s.issue.id)).toEqual([]);
  });

  it("accepts the same answer again only for the same step", async () => {
    const s = await withPasskey();
    await s.store();
    const challenge = await s.challenge();
    const reply = answer(s.key, challenge);
    const verify = (scope: string, sessionId = `session-${s.owner.id}`) =>
      verifyPasskeySignature({
        userId: s.owner.id,
        sessionId,
        // biome-ignore lint/suspicious/noExplicitAny: the wire shape
        answer: reply as any,
        scope,
      });
    // Another session of the same person can't use it.
    expect(await verify("step-a", "session-other")).toBeNull();
    const fresh = await s.challenge();
    const second = answer(s.key, fresh, { counter: 3 });
    const run = (scope: string) =>
      verifyPasskeySignature({
        userId: s.owner.id,
        sessionId: `session-${s.owner.id}`,
        // biome-ignore lint/suspicious/noExplicitAny: the wire shape
        answer: second as any,
        scope,
      });
    expect(await run("step-a")).toBe(`signature-passkey:${fresh}`);
    // Sent again after its warnings: the same step passes again.
    expect(await run("step-a")).toBe(`signature-passkey:${fresh}`);
    // Anything else uses it up.
    expect(await run("step-b")).toBeNull();
    expect(await run("step-a")).toBeNull();
  });
});
