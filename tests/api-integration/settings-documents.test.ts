import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import { workspaceTable } from "../../apps/api/src/database/schema";
import { renderPdf } from "../../apps/api/src/pdf/render";
import { workspacePrintInfo } from "../../apps/api/src/pdf/service";
import type { PdfSpec } from "../../apps/api/src/pdf/spec";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember } from "./helpers/fixtures";
import { purchasingScene } from "./helpers/purchasing";

// Settings → General holds the one company block and the paper every PDF
// prints on (decisions P3-1 and E-9): who may read and change them, and what
// the PDF engine gets.

beforeEach(async () => {
  await resetTestDatabase();
});

const spec: PdfSpec = {
  title: { t: "pdf.title" },
  blocks: [],
  fileName: "paper-check",
};

/** The page size a rendered PDF declares, in points. */
async function pageSize(workspaceId: string, locale = "de-DE") {
  const info = await workspacePrintInfo(workspaceId);
  const bytes = await renderPdf(spec, {
    locale,
    workspaceName: info.name,
    timeZone: info.timeZone,
    paper: info.paper ?? undefined,
  });
  const box = bytes
    .toString("latin1")
    .match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
  return box
    ? `${Math.round(Number(box[1]))}x${Math.round(Number(box[2]))}`
    : "";
}

const A4 = "595x842";
const LETTER = "612x792";

describe("the company block and paper size", () => {
  it("is read by everyone in the workspace and changed only with the right", async () => {
    const s = await purchasingScene();
    const path = `/workspace/${s.workspaceId}/company-profile`;
    const guest = await addWorkspaceMember(s.workspaceId, "guest");

    const first = await s.ok(s.viewer, "GET", path);
    expect(first).toMatchObject({ paperSize: null, paperSizeAuto: null });

    for (const who of [s.member, s.viewer]) {
      expect(
        (await s.request(who, "PATCH", path, { paperSize: "letter" })).status,
      ).toBe(403);
    }
    // Guests and outsiders are refused before the route (403 or 404).
    const refused = [
      (await s.request(guest, "PATCH", path, { paperSize: "letter" })).status,
      (await s.request(s.stranger, "GET", path)).status,
    ];
    for (const status of refused) expect([403, 404]).toContain(status);
    expect(
      (await s.request(s.owner, "PATCH", path, { paperSize: "legal" })).status,
    ).toBe(400);

    const saved = await s.ok(s.owner, "PATCH", path, {
      paperSize: "letter",
      legalName: "R Paper Works",
    });
    expect(saved).toMatchObject({
      paperSize: "letter",
      displayName: "R Paper Works",
    });
    expect((await s.ok(s.member, "GET", path)).paperSize).toBe("letter");

    // Back to automatic.
    expect(
      (await s.ok(s.owner, "PATCH", path, { paperSize: null })).paperSize,
    ).toBeNull();
  });

  it("prints every PDF on the chosen paper, whatever the reader's language", async () => {
    const s = await purchasingScene();
    const path = `/workspace/${s.workspaceId}/company-profile`;

    // Automatic, on UTC: no workspace locale yet, the reader decides.
    expect(await pageSize(s.workspaceId, "de-DE")).toBe(A4);
    expect(await pageSize(s.workspaceId, "en-US")).toBe(LETTER);

    await s.ok(s.owner, "PATCH", path, { paperSize: "letter" });
    expect(await pageSize(s.workspaceId, "de-DE")).toBe(LETTER);

    await s.ok(s.owner, "PATCH", path, { paperSize: "a4" });
    expect(await pageSize(s.workspaceId, "en-US")).toBe(A4);
  });

  it("takes automatic from the workspace time zone", async () => {
    const s = await purchasingScene();
    const path = `/workspace/${s.workspaceId}/company-profile`;
    await db
      .update(workspaceTable)
      .set({ timezone: "America/Chicago" })
      .where(eq(workspaceTable.id, s.workspaceId));

    expect((await s.ok(s.viewer, "GET", path)).paperSizeAuto).toBe("letter");
    expect(await pageSize(s.workspaceId, "de-DE")).toBe(LETTER);

    await db
      .update(workspaceTable)
      .set({ timezone: "Europe/Berlin" })
      .where(eq(workspaceTable.id, s.workspaceId));
    expect((await s.ok(s.viewer, "GET", path)).paperSizeAuto).toBe("a4");
    expect(await pageSize(s.workspaceId, "en-US")).toBe(A4);
  });

  it("prints a purchase order on the workspace's paper", async () => {
    const s = await purchasingScene();
    await s.ok(
      s.owner,
      "PATCH",
      `/workspace/${s.workspaceId}/company-profile`,
      {
        paperSize: "letter",
      },
    );
    const supplierId = await s.supplier("RPaper");
    const itemId = await s.item("R-PAPER-1");
    const order = await s.ok(s.owner, "POST", `${s.p}/orders`, {
      supplierId,
      lines: [{ itemId, quantity: "2", unitPrice: "1" }],
    });
    const res = await s.request(
      s.owner,
      "GET",
      `${s.p}/orders/${order.id}/pdf`,
      undefined,
      { "accept-language": "de-DE" },
    );
    expect(res.status, res.text.slice(0, 200)).toBe(200);
    const box = res.text.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
    expect(box?.slice(1).map((n) => Math.round(Number(n)))).toEqual([612, 792]);
  });
});
