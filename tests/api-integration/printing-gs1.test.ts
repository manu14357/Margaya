import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import {
  itemGtinTable,
  lotTable,
  workOrderUnitTable,
} from "../../apps/api/src/database/schema";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember } from "./helpers/fixtures";
import { floorScene, ok, type User } from "./helpers/production-floor";

// GTINs on items and GS1 codes: an item keeps its GTINs as 14 digits, a
// scanned GS1 code answers its fields with the item and batch they name,
// and only people who may read (or change) the item see (or set) them. A
// record PDF takes a one-off note that prints on that copy only.

beforeEach(async () => {
  await resetTestDatabase();
  vi.restoreAllMocks();
});

const GTIN_13 = "4006381333931";
const GTIN_14 = "04006381333931";

async function gs1Scene() {
  const s = await floorScene({ serial: true, quantity: "2" });
  const gtins = `/printing/workspace/${s.workspaceId}/items/${s.itemId}/gtins`;
  const [unit] = await db
    .select({ number: lotTable.number, lotId: lotTable.id })
    .from(workOrderUnitTable)
    .innerJoin(lotTable, eq(lotTable.id, workOrderUnitTable.lotId))
    .where(eq(workOrderUnitTable.workOrderId, s.first.id))
    .orderBy(workOrderUnitTable.position)
    .limit(1);
  const scan = (as: User, code: string) =>
    s.request(
      as,
      "GET",
      `/workspace/${s.workspaceId}/scan/${encodeURIComponent(code)}`,
    );
  return { ...s, gtins, unit, scan };
}

describe("item GTINs", () => {
  it("stores GTINs as 14 digits, refuses bad ones, and replaces the list", async () => {
    const s = await gs1Scene();
    const saved = await ok(
      await s.request(s.owner, "PUT", s.gtins, { gtins: [GTIN_13] }),
    );
    expect(saved.gtins).toEqual([GTIN_14]);
    expect(await ok(await s.request(s.owner, "GET", s.gtins))).toEqual({
      gtins: [GTIN_14],
    });

    const bad = await s.request(s.owner, "PUT", s.gtins, {
      gtins: ["4006381333932"],
    });
    expect(bad.status).toBe(422);
    expect((await bad.json()).code).toBe("INVALID_GTIN");
    // A refused save keeps what was there.
    expect(await db.select().from(itemGtinTable)).toHaveLength(1);

    await ok(await s.request(s.owner, "PUT", s.gtins, { gtins: [] }));
    expect(await db.select().from(itemGtinTable)).toHaveLength(0);
  });

  it("keeps GTINs from people who may not read or change the item", async () => {
    const s = await gs1Scene();
    await ok(await s.request(s.owner, "PUT", s.gtins, { gtins: [GTIN_13] }));
    // Operators report work; items were never given to their role.
    const operator = (await addWorkspaceMember(
      s.workspaceId,
      "operator",
    )) as User;
    expect((await s.request(operator, "GET", s.gtins)).status).toBe(403);
    expect(
      (await s.request(operator, "PUT", s.gtins, { gtins: [] })).status,
    ).toBe(403);
    expect(await db.select().from(itemGtinTable)).toHaveLength(1);
  });
});

describe("scanning a GS1 code", () => {
  it("answers the fields with the item and serial they name", async () => {
    const s = await gs1Scene();
    await ok(await s.request(s.owner, "PUT", s.gtins, { gtins: [GTIN_13] }));
    const body = await ok(
      await s.scan(
        s.owner,
        `(01)${GTIN_14}(17)271231(21)${s.unit?.number ?? ""}`,
      ),
    );
    expect(body.gs1).toMatchObject({
      gtin: GTIN_14,
      serial: s.unit?.number,
      expiresOn: "2027-12-31",
      itemId: s.itemId,
      lotId: s.unit?.lotId,
    });
  });

  it("answers an unknown GTIN's fields without a match, and hides items from operators", async () => {
    const s = await gs1Scene();
    const unknown = await ok(await s.scan(s.owner, "(01)09506000134352(10)B7"));
    expect(unknown.matches).toEqual([]);
    expect(unknown.gs1).toMatchObject({
      gtin: "09506000134352",
      batch: "B7",
      itemId: null,
    });

    await ok(await s.request(s.owner, "PUT", s.gtins, { gtins: [GTIN_13] }));
    const operator = (await addWorkspaceMember(
      s.workspaceId,
      "operator",
    )) as User;
    const seen = await ok(await s.scan(operator, `(01)${GTIN_14}`));
    expect(seen.gs1.itemId).toBeNull();
    expect(
      (seen.matches as { recordType: string }[]).some(
        (match) => match.recordType === "item",
      ),
    ).toBe(false);
  });
});

describe("a one-off note on a record PDF", () => {
  it("prints the note on that copy and refuses one that is too long", async () => {
    const s = await gs1Scene();
    const path = `/workspace/${s.workspaceId}/records/work_order/${s.first.id}/pdf/traveler`;
    const plain = await s.request(s.owner, "GET", path);
    expect(plain.status).toBe(200);
    const noted = await s.request(
      s.owner,
      "GET",
      `${path}?note=${encodeURIComponent("Rush order, ship by Friday")}`,
    );
    expect(noted.status).toBe(200);
    expect(noted.headers.get("content-type")).toBe("application/pdf");
    const [a, b] = [
      Buffer.from(await plain.arrayBuffer()),
      Buffer.from(await noted.arrayBuffer()),
    ];
    expect(b.length).toBeGreaterThan(a.length);

    const long = await s.request(
      s.owner,
      "GET",
      `${path}?note=${"x".repeat(1001)}`,
    );
    expect(long.status).toBeGreaterThanOrEqual(400);
    expect(long.status).toBeLessThan(500);
  });
});
