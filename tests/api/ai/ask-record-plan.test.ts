import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", async () => ({
  default: {},
  schema: await import("../../../apps/api/src/database/schema"),
}));

const { RECORD_FACT_TYPE_NAMES } = await import(
  "../../../apps/api/src/app-record/fact-types"
);
const { heuristicPlan, plannerSchemaWith } = await import(
  "../../../apps/api/src/ai-ask/plan"
);
const {
  recordPlanOf,
  recordPlannerProperties,
  taskPlanFor,
  withEarlierRecords,
  withPlannerRecords,
} = await import("../../../apps/api/src/ai-ask/record-plan");
const { factLines, numberSpellings, pickFacts } = await import(
  "../../../apps/api/src/app-record/facts"
);
const { agentRecordRouteAllowed } = await import(
  "../../../apps/api/src/ai-agent/record-routes"
);

const ALL = RECORD_FACT_TYPE_NAMES;
const plan = (question: string, types: readonly string[] = ALL) =>
  recordPlanOf(question, types);

describe("which records a question is about", () => {
  it("reads planning questions", () => {
    expect(plan("Why is SO-12 late?")).toMatchObject({
      planning: "why_late",
      codes: ["SO-12"],
      money: false,
    });
    expect(plan("What's holding up WO-7?")).toMatchObject({
      planning: "why_late",
      codes: ["WO-7"],
    });
    expect(plan("What can I build today?")).toMatchObject({
      planning: "can_build",
      quantity: null,
      terms: [],
    });
    expect(plan("Can we build 20 of the pump bracket?")).toMatchObject({
      planning: "can_build",
      quantity: "20",
      terms: ["pump", "bracket"],
    });
    expect(plan("What runs out next week?")).toMatchObject({
      planning: "runs_out",
      days: 14,
    });
    expect(plan("What will run short in 3 weeks?")?.days).toBe(21);
  });

  it("reads kinds and filters, one kind per phrase", () => {
    const of = (question: string) => {
      const found = plan(question);
      return found && [found.types, found.filter];
    };
    expect(of("Which purchase orders are late?")).toEqual([
      ["purchase_order"],
      "late",
    ]);
    expect(of("open supplier quotes")).toEqual([["supplier_quote"], "open"]);
    expect(of("Which machines are down?")).toEqual([
      ["maintenance_order"],
      "machine_down",
    ]);
    expect(of("critical NCRs")).toEqual([["quality_issue"], "critical"]);
    expect(of("What should we order?")).toEqual([["planning_action"], "order"]);
    expect(of("lots expiring soon")).toEqual([["lot"], "expiring"]);
    expect(of("BOM of BRACKET-1")).toEqual([["item_bom"], null]);
    expect(plan("Which orders are late, and why?")).toMatchObject({
      types: ["sales_order", "work_order", "purchase_order"],
      filter: "late",
      explain: true,
    });
    expect(plan("sales orders from Acme")?.terms).toEqual(["acme"]);
    expect(plan("What is the total value of SO-12?")?.money).toBe(true);
  });

  it("stays out of questions about tasks and of apps that are off", () => {
    expect(plan("What's overdue in Website?")).toBeNull();
    expect(plan("my open tasks")).toBeNull();
    expect(plan("lots of comments, so what?")).toBeNull();
    expect(plan("Which purchase orders are late?", ["item"])).toBeNull();
    expect(recordPlanOf("Why is SO-12 late?", [])).toBeNull();
  });

  it("keeps task filters out of a question about records only", () => {
    const question = "Which sales orders are late?";
    expect(taskPlanFor(heuristicPlan(question), plan(question))).toMatchObject({
      intents: new Set(),
      terms: ["sales"],
    });
    const both = "Which tasks and work orders are late?";
    expect([...taskPlanFor(heuristicPlan(both), plan(both)).intents]).toEqual([
      "overdue",
    ]);
    expect(taskPlanFor(heuristicPlan("my open tasks"), null).intents.size).toBe(
      2,
    );
  });
});

describe("the planner's record answers", () => {
  const question = "Welche Aufträge von Acme sind verspätet?";
  const answer = {
    recordTypes: ["sales_order", "salary"],
    recordFilter: "late",
    recordName: "Acme",
    planningQuestion: "none",
    asksPrices: false,
  };

  it("fills in what the rules missed, from known values only", () => {
    expect(withPlannerRecords(null, answer, question, ALL)).toMatchObject({
      types: ["sales_order"],
      filter: "late",
      terms: ["Acme"],
    });
    // A name that isn't in the question, a filter the kind doesn't have.
    expect(
      withPlannerRecords(
        null,
        { ...answer, recordName: "Globex", recordFilter: "expired" },
        question,
        ALL,
      ),
    ).toMatchObject({ terms: [], filter: null });
    expect(withPlannerRecords(null, answer, question, ["item"])).toBeNull();
    expect(
      withPlannerRecords(null, { recordTypes: 3 }, question, ALL),
    ).toBeNull();
    // What the rules found stays.
    const found = plan("Which purchase orders are late?");
    expect(withPlannerRecords(found, answer, question, ALL)).toBe(found);
  });

  it("asks the model only for kinds in use", () => {
    const schema = plannerSchemaWith(recordPlannerProperties(["item", "lot"]));
    expect(JSON.stringify(schema)).not.toContain("sales_order");
    expect(schema.required).toContain("planningQuestion");
  });

  it("carries the last answer's records into a follow-up, when few", () => {
    const last = { question: "?", answer: "Open [R:SO-00012] [T:WEB-1]" };
    expect(
      withEarlierRecords(null, "and why is it late?", true, last, ALL),
    ).toMatchObject({ codes: ["SO-00012"], planning: "why_late" });
    expect(withEarlierRecords(null, "why?", false, last, ALL)).toBeNull();
    const many = [1, 2, 3, 4].map((n) => `[R:SO-${n}]`).join(" ");
    expect(
      withEarlierRecords(
        null,
        "why is it late?",
        true,
        { question: "?", answer: many },
        ALL,
      ),
    ).toBeNull();
  });
});

describe("record facts", () => {
  it("passes on named fields only and drops empty ones", () => {
    const record = {
      number: "PO-1",
      total: "99",
      note: "",
      lines: [
        { item: { number: "A", cost: "5" }, unitPrice: "3", quantity: "2" },
      ],
    };
    const facts = pickFacts(record, [
      "number",
      "note",
      "lines.item.number",
      "lines.quantity",
    ]);
    expect(facts).toEqual({
      number: "PO-1",
      lines: [{ item: { number: "A" }, quantity: "2" }],
    });
    const text = factLines(facts);
    expect(text).toContain("number: PO-1");
    expect(text).not.toMatch(/99|cost|unitPrice/);
  });

  it("keeps a text of several lines on its own line", () => {
    expect(
      factLines({ rows: [{ name: "Bolt\nrelease: yes", quantity: "1" }] }),
    ).not.toMatch(/^release/m);
  });

  it("knows a number without its zeros", () => {
    expect(numberSpellings("SO-12")).toContain("SO-00012");
    expect(numberSpellings("SO-00012")).toContain("SO-12");
    expect(numberSpellings("Bracket")).toEqual(["Bracket"]);
  });
});

describe("routes a run may call for records", () => {
  it("allows reads and drafts, never a step that takes effect", () => {
    for (const [method, path] of [
      ["GET", "/api/purchasing/ws/orders/po1"],
      ["POST", "/api/purchasing/ws/orders"],
      ["GET", "/api/planning/ws/grid"],
    ] as const) {
      expect(agentRecordRouteAllowed(method, path), path).toBe(true);
    }
    for (const [method, path] of [
      ["POST", "/api/purchasing/ws/orders/po1/release"],
      ["POST", "/api/purchasing/ws/orders/po1/receipts"],
      ["POST", "/api/production/ws/orders/wo1/release"],
      ["POST", "/api/sales/ws/quotes/q1/send"],
      ["POST", "/api/planning/ws/runs"],
      ["POST", "/api/inventory/ws/documents"],
      ["GET", "/api/people/ws/absences"],
    ] as const) {
      expect(agentRecordRouteAllowed(method, path), path).toBe(false);
    }
  });
});
