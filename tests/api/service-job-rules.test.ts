import { describe, expect, it, vi } from "vitest";

vi.mock("../../apps/api/src/database", () => ({ default: {}, schema: {} }));

const { jobActions } = await import("../../apps/api/src/service-job/status");
const { columnForStatus } = await import(
  "../../apps/api/src/service-job/task-card"
);
const { mixedCost } = await import("../../apps/api/src/service-job/used");

type Facts = Parameters<typeof jobActions>[0];
const facts = (over: Partial<Facts> = {}): Facts => ({
  status: "open",
  estimateStatus: "none",
  coverage: "billable",
  estimateLines: 0,
  invoiced: false,
  touched: false,
  ...over,
});
const allows =
  (...rights: string[]) =>
  (permission: Record<string, string[]>) =>
    Object.entries(permission).every(([area, actions]) =>
      actions.every((action) => rights.includes(`${area}:${action}`)),
    );
const everything = allows(
  "service_job:update",
  "service_job:bill",
  "service_job:dispatch",
  "service_job:delete",
  "sales_price:read",
);

describe("what may be done with a service job", () => {
  it("offers nothing to change to someone who only reads", () => {
    expect(jobActions(facts(), allows())).toEqual([]);
  });

  it("follows the status, and finishes nothing twice", () => {
    expect(jobActions(facts(), everything)).toEqual(
      expect.arrayContaining(["start", "hold", "complete", "cancel", "delete"]),
    );
    const done = jobActions(facts({ status: "completed" }), everything);
    expect(done).toEqual(expect.arrayContaining(["reopen", "invoice"]));
    expect(done).not.toContain("update");
    expect(done).not.toContain("complete");
    expect(done).not.toContain("assign");
  });

  it("keeps a billed job from being opened again or billed twice", () => {
    const billed = jobActions(
      facts({ status: "completed", invoiced: true }),
      everything,
    );
    expect(billed).not.toContain("reopen");
    expect(billed).not.toContain("invoice");
    expect(
      jobActions(
        facts({ status: "completed", coverage: "warranty" }),
        everything,
      ),
    ).not.toContain("invoice");
  });

  it("locks a sent estimate until a new version", () => {
    const sent = jobActions(
      facts({ estimateStatus: "sent", estimateLines: 2 }),
      everything,
    );
    expect(sent).toEqual(
      expect.arrayContaining(["answer_estimate", "revise_estimate"]),
    );
    expect(sent).not.toContain("change_estimate");
    expect(sent).not.toContain("send_estimate");
    const draft = jobActions(
      facts({ estimateStatus: "draft", estimateLines: 2 }),
      allows("service_job:update", "sales_price:read"),
    );
    // Sending names prices: it needs the billing right.
    expect(draft).toContain("change_estimate");
    expect(draft).not.toContain("send_estimate");
  });

  it("hides estimate and invoice work from someone who can't see prices", () => {
    const noPrices = allows(
      "service_job:update",
      "service_job:bill",
      "service_job:dispatch",
      "service_job:delete",
    );
    const draft = jobActions(
      facts({ estimateStatus: "draft", estimateLines: 2 }),
      noPrices,
    );
    expect(draft).not.toContain("change_estimate");
    expect(draft).not.toContain("send_estimate");
    expect(draft).toContain("update");
    expect(jobActions(facts({ status: "completed" }), noPrices)).not.toContain(
      "invoice",
    );
  });

  it("deletes only a job nothing happened on", () => {
    expect(jobActions(facts({ touched: true }), everything)).not.toContain(
      "delete",
    );
    expect(
      jobActions(facts({ status: "in_progress" }), everything),
    ).not.toContain("delete");
  });
});

describe("the job's card", () => {
  const columns = [
    { id: "done", position: 3, group: "completed" },
    { id: "todo", position: 1, group: "unstarted" },
    { id: "doing", position: 2, group: "started" },
    { id: "gone", position: 4, group: "cancelled" },
  ] as never;

  it("moves with the job's status and stays where it is on hold", () => {
    expect(columnForStatus(columns, "in_progress")).toMatchObject({
      id: "doing",
    });
    expect(columnForStatus(columns, "cancelled")).toMatchObject({ id: "gone" });
    expect(columnForStatus(columns, "on_hold")).toBeNull();
  });
});

describe("the cost of a part used twice", () => {
  it("is the mix of what each lot cost", () => {
    expect(
      mixedCost(
        { quantity: "2", unitCost: "10" },
        { quantity: "2", unitCost: "20" },
      ),
    ).toBe("15");
    expect(
      mixedCost(
        { quantity: "0", unitCost: "10" },
        { quantity: "1", unitCost: "7" },
      ),
    ).toBe("7");
    expect(
      mixedCost(
        { quantity: "1", unitCost: null },
        { quantity: "1", unitCost: "7" },
      ),
    ).toBe("7");
  });
});
