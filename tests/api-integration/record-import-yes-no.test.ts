import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import { userTable } from "../../apps/api/src/database/schema";
import { resetTestDatabase } from "./helpers/database";
import { type Json, purchasingScene } from "./helpers/purchasing";

// P5-15: yes/no columns of a CSV import take the English words and the
// importing person's own language's words; text columns stay as they are.

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene(locale: string | null) {
  const s = await purchasingScene();
  await db
    .update(userTable)
    .set({ locale })
    .where(eq(userTable.id, s.owner.id));
  const supplierId = await s.supplier("A Supplier");
  await s.item("BOLT");
  await s.item("NUT");
  await s.item("PIN");
  const items = `${s.p}/suppliers/${supplierId}/items`;
  const run = async (csv: string) => {
    const answer = await s.request(s.owner, "POST", `${items}/import`, {
      csv,
    });
    expect(answer.status, answer.text).toBe(200);
    return answer.json;
  };
  const listed = async (number: string) =>
    ((await s.ok(s.owner, "GET", items)).items as Json[]).find(
      (row) => row.item.number === number,
    ) as Json;
  return { ...s, run, listed };
}

const HEADER = "item_number,supplier_part_number,preferred,active";

describe("yes and no in the importer's language", () => {
  it("takes German words from a German-speaking person, and English too", async () => {
    const s = await scene("de-DE");
    const report = await s.run(
      [HEADER, "BOLT,Ja,JA,nein", "NUT,Nein,Falsch,wahr", "PIN,,yes,no"].join(
        "\n",
      ),
    );
    expect(report).toMatchObject({ committed: true, problems: [] });
    // A text column keeps the word as it was written.
    expect(await s.listed("BOLT")).toMatchObject({
      supplierPartNumber: "Ja",
      preferred: true,
      active: false,
    });
    expect(await s.listed("NUT")).toMatchObject({
      supplierPartNumber: "Nein",
      preferred: false,
      active: true,
    });
    expect(await s.listed("PIN")).toMatchObject({
      preferred: true,
      active: false,
    });
  });

  it("refuses another language's words, and takes none from an English speaker", async () => {
    const german = await scene("de-DE");
    const report = await german.run([HEADER, "BOLT,,oui,"].join("\n"));
    expect(report.committed).toBe(false);
    expect(
      report.problems.map((problem: Json) => [problem.row, problem.column]),
    ).toEqual([[2, "preferred"]]);

    await resetTestDatabase();
    const english = await scene("en-US");
    const refused = await english.run([HEADER, "BOLT,,ja,"].join("\n"));
    expect(
      refused.problems.map((problem: Json) => [problem.row, problem.column]),
    ).toEqual([[2, "preferred"]]);
  });
});
