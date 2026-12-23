import type { HTTPException } from "hono/http-exception";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

import { AUDIT_ACTIONS } from "../../../apps/api/src/audit-log/actions";
import { triggerMatches } from "../../../apps/api/src/automation-rule/evaluate";
import {
  assertDraftStage,
  assertExpectedStage,
  CHANGE_FROZEN_CODE,
  pgCode,
  STAGE_CONFLICT_CODE,
} from "../../../apps/api/src/change-request/core";
import {
  decimal,
  diffRows,
  diffSequence,
  diffValues,
  movedKeys,
  stepText,
  withOccurrence,
} from "../../../apps/api/src/change-request/diff";
import { printedFields } from "../../../apps/api/src/change-request/records";
import {
  listNames,
  parentsKeepingOld,
  releaseOrder,
} from "../../../apps/api/src/change-request/release";
import {
  changeRequestActions,
  changeRequestMachine,
  isDeletable,
  isEngineeringEditable,
  isFrozen,
  isWorkflowEditable,
  STAGE_ROUTE_ACTIONS,
} from "../../../apps/api/src/change-request/stages";
import {
  CHANGE_REQUEST_STAGES,
  STAGE_COLUMN_SLUGS,
} from "../../../apps/api/src/change-request/types";
import {
  WEBHOOK_EVENT_NAMES,
  WEBHOOK_EXCLUDED_EVENTS,
} from "../../../apps/api/src/webhook/catalog";

async function rejection(run: () => unknown) {
  try {
    await run();
  } catch (error) {
    return error as HTTPException;
  }
  throw new Error("expected a rejection");
}

async function codeOf(error: HTTPException) {
  const body = (await error.getResponse().json()) as { code?: string };
  return body.code;
}

describe("change request stages", () => {
  it("has the five pinned stages", () => {
    expect([...CHANGE_REQUEST_STAGES]).toEqual([
      "draft",
      "in_review",
      "approved",
      "released",
      "cancelled",
    ]);
  });

  it("freezes engineering content in review and approved only", () => {
    expect(CHANGE_REQUEST_STAGES.filter(isFrozen)).toEqual([
      "in_review",
      "approved",
    ]);
    expect(CHANGE_REQUEST_STAGES.filter(isEngineeringEditable)).toEqual([
      "draft",
    ]);
    expect(isWorkflowEditable("released")).toBe(false);
    expect(isWorkflowEditable("approved")).toBe(true);
    expect(CHANGE_REQUEST_STAGES.filter(isDeletable)).toEqual([
      "draft",
      "cancelled",
    ]);
  });

  it("reaches approved only from in review, and released only from approved", () => {
    const into = (stage: string) =>
      Object.entries(changeRequestMachine.actions)
        .filter(([, action]) => action.to === stage)
        .map(([name, action]) => ({ name, from: [...action.from] }));
    expect(into("approved")).toEqual([
      { name: "approve", from: ["in_review"] },
    ]);
    expect(into("released")).toEqual([{ name: "release", from: ["approved"] }]);
    // Released is final: no move leaves it.
    for (const action of Object.values(changeRequestMachine.actions)) {
      expect(action.from).not.toContain("released");
    }
  });

  it("never lets the stage route approve or release", () => {
    expect(STAGE_ROUTE_ACTIONS).not.toContain("approve");
    expect(STAGE_ROUTE_ACTIONS).not.toContain("release");
    // Even a caller with every right is never offered approve.
    for (const stage of CHANGE_REQUEST_STAGES) {
      expect(
        changeRequestActions(stage, { update: true, release: true }),
      ).not.toContain("approve");
    }
  });

  it("offers moves by stage and rights", () => {
    const all = { update: true, release: true };
    expect(changeRequestActions("draft", all).sort()).toEqual([
      "cancel",
      "submit",
    ]);
    expect(changeRequestActions("in_review", all).sort()).toEqual([
      "back_to_draft",
      "cancel",
    ]);
    expect(changeRequestActions("approved", all).sort()).toEqual([
      "back_to_draft",
      "cancel",
      "release",
    ]);
    expect(changeRequestActions("cancelled", all)).toEqual(["reopen"]);
    expect(changeRequestActions("released", all)).toEqual([]);
    expect(
      changeRequestActions("approved", { update: false, release: true }),
    ).toEqual(["release"]);
    expect(
      changeRequestActions("approved", { update: true, release: false }),
    ).not.toContain("release");
    expect(
      changeRequestActions("draft", { update: false, release: false }),
    ).toEqual([]);
  });

  it("maps every stage to a column of the template", () => {
    for (const stage of CHANGE_REQUEST_STAGES) {
      expect(STAGE_COLUMN_SLUGS[stage]).toBeTruthy();
    }
  });
});

describe("stage guards", () => {
  it("refuses engineering edits outside draft with CHANGE_FROZEN", async () => {
    expect(() => assertDraftStage("draft")).not.toThrow();
    for (const stage of [
      "in_review",
      "approved",
      "released",
      "cancelled",
    ] as const) {
      const error = await rejection(() => assertDraftStage(stage));
      expect(error.status).toBe(409);
      expect(await codeOf(error)).toBe(CHANGE_FROZEN_CODE);
    }
  });

  it("refuses a stale expected stage with STATUS_CONFLICT", async () => {
    expect(() => assertExpectedStage("approved", "approved")).not.toThrow();
    const error = await rejection(() =>
      assertExpectedStage("released", "approved"),
    );
    expect(error.status).toBe(409);
    expect(await codeOf(error)).toBe(STAGE_CONFLICT_CODE);
  });

  it("reads PostgreSQL error codes, also when wrapped", () => {
    expect(pgCode({ code: "55P03" })).toBe("55P03");
    expect(pgCode({ cause: { code: "23503" } })).toBe("23503");
    expect(pgCode(new Error("plain"))).toBeUndefined();
  });
});

describe("diff helpers", () => {
  it("keys repeated rows by occurrence", () => {
    const keyed = withOccurrence(["a", "b", "a", "a"], (row) => row);
    expect(keyed.map((entry) => entry.key)).toEqual(["a", "b", "a#2", "a#3"]);
  });

  it("finds added, removed and changed rows by key", () => {
    const before = [
      { key: "bolt", label: "Bolt", values: { quantity: "4", unit: "pcs" } },
      { key: "nut", label: "Nut", values: { quantity: "4", unit: "pcs" } },
    ];
    const after = [
      { key: "bolt", label: "Bolt", values: { quantity: "6", unit: "pcs" } },
      { key: "washer", label: "Washer", values: { quantity: "8", unit: null } },
    ];
    expect(diffRows(before, after)).toEqual([
      {
        kind: "changed",
        key: "bolt",
        label: "Bolt",
        fields: [{ field: "quantity", from: "4", to: "6" }],
      },
      {
        kind: "added",
        key: "washer",
        label: "Washer",
        fields: [{ field: "quantity", from: null, to: "8" }],
      },
      {
        kind: "removed",
        key: "nut",
        label: "Nut",
        fields: [
          { field: "quantity", from: "4", to: null },
          { field: "unit", from: "pcs", to: null },
        ],
      },
    ]);
  });

  it("reads a reordered list as no change", () => {
    const rows = [
      { key: "a", label: "A", values: { quantity: "1" } },
      { key: "b", label: "B", values: { quantity: "2" } },
    ];
    expect(diffRows(rows, [...rows].reverse())).toEqual([]);
  });

  it("treats empty and missing values alike", () => {
    expect(diffValues({ note: null }, { note: "" })).toEqual([]);
    expect(diffValues({}, { note: "x" })).toEqual([
      { field: "note", from: null, to: "x" },
    ]);
  });

  it("compares decimals without trailing zeros", () => {
    expect(decimal("2.000")).toBe("2");
    expect(decimal("2.500")).toBe("2.5");
    expect(decimal("10")).toBe("10");
    expect(decimal(null)).toBeNull();
    expect(decimal("abc")).toBe("abc");
  });
});

describe("operation order", () => {
  const row = (key: string) => ({ key, label: key, values: {} });

  it("marks only what really moved", () => {
    // One operation taken to the end: the others kept their order.
    expect([...movedKeys(["a", "b", "c"], ["b", "c", "a"])]).toEqual(["a"]);
    // Adding or removing an operation moves nothing.
    expect(movedKeys(["a", "b"], ["x", "a", "b"]).size).toBe(0);
    expect(movedKeys(["a", "b", "c"], ["a", "c"]).size).toBe(0);
    expect(movedKeys([], ["a"]).size).toBe(0);
  });

  it("shows a moved operation with its old and new number", () => {
    expect(
      diffSequence(
        ["cut", "drill", "paint"].map(row),
        ["drill", "paint", "cut"].map(row),
      ),
    ).toEqual([
      {
        kind: "changed",
        key: "cut",
        label: "cut",
        fields: [{ field: "position", from: "10", to: "30" }],
      },
    ]);
  });
});

describe("a step in the diff", () => {
  const step = {
    label: "Diameter",
    required: true,
    min: "24.987000",
    max: "25.000000",
    unit: "mm",
    options: null,
  };

  it("shows the tolerance, so a wider one is a visible change", () => {
    expect(stepText(step)).toBe("Diameter [24.987 - 25 mm] *");
    expect(stepText({ ...step, max: "25.1" })).not.toBe(stepText(step));
  });

  it("shows options and whether it is required", () => {
    const list = {
      label: "Finish",
      required: false,
      min: null,
      max: null,
      unit: null,
      options: ["Ra 0.8", "Ra 1.6"],
    };
    expect(stepText(list)).toContain("Ra 0.8");
    expect(stepText({ ...list, required: true })).not.toBe(stepText(list));
  });
});

describe("the summary PDF's rows", () => {
  const added = {
    kind: "added",
    fields: [
      { field: "quantity", from: null, to: "6" },
      { field: "scrapPercent", from: null, to: "0" },
      { field: "parallel", from: null, to: "false" },
    ],
  };

  it("prints nothing on the empty side of an added row, and no defaults", () => {
    expect(printedFields(added, "from")).toEqual([]);
    expect(printedFields(added, "to").map((f) => f.field)).toEqual([
      "quantity",
    ]);
  });

  it("prints both sides of a changed row in full", () => {
    const changed = { ...added, kind: "changed" };
    expect(printedFields(changed, "from")).toHaveLength(3);
    expect(printedFields(changed, "to")).toHaveLength(3);
  });
});

describe("release warnings", () => {
  it("names a few items once and counts the rest", () => {
    expect(listNames(["A", "B", "A"])).toBe("A, B");
    expect(listNames(Array.from({ length: 50 }, (_, i) => `I${i}`))).toMatch(
      /^I0, I1, .*\(\+\d+\)$/,
    );
  });

  it("finds the parents that still use the replaced revision", () => {
    const uses = [
      { parentItemId: "p1", parent: "P1", status: "active", changeId: null },
      { parentItemId: "p2", parent: "P2", status: "active", changeId: null },
      { parentItemId: "p3", parent: "P3", status: "draft", changeId: "cr" },
      { parentItemId: "p4", parent: "P4", status: "draft", changeId: "other" },
    ];
    expect(
      parentsKeepingOld(uses, {
        id: "cr",
        // P2 is replaced by this change too, so its old method goes away.
        replacedItemIds: new Set(["p2"]),
      }),
    ).toEqual(["P1", "P3"]);
  });
});

describe("release order", () => {
  it("releases new parts first, then revisions, then versions", () => {
    const items = [
      { id: "v1", changeType: "version", position: 0 },
      { id: "r1", changeType: "revision", position: 1 },
      { id: "n2", changeType: "new_part", position: 3 },
      { id: "n1", changeType: "new_part", position: 2 },
    ];
    expect(releaseOrder(items).map((item) => item.id)).toEqual([
      "n1",
      "n2",
      "r1",
      "v1",
    ]);
    // The input is left alone.
    expect(items[0]?.id).toBe("v1");
  });
});

describe("events", () => {
  it("offers the stage and release events to webhooks and audits them", () => {
    for (const name of [
      "change_request.created",
      "change_request.stage_changed",
      "change_request.released",
      "change_request.deleted",
    ]) {
      expect(WEBHOOK_EVENT_NAMES.has(name)).toBe(true);
      expect(AUDIT_ACTIONS).toContain(name);
    }
    for (const name of [
      "change_request.updated",
      "change_request.items_changed",
      "change_request.categories_changed",
    ]) {
      expect(WEBHOOK_EXCLUDED_EVENTS[name]).toBeTruthy();
    }
  });

  it("starts automations on the stage a change request moved to", () => {
    const event = {
      projectId: "p",
      taskId: "t",
      type: "change_request_stage_changed" as const,
      stage: "approved",
    };
    const refs = { columnSlugs: new Map<string, string>() };
    expect(
      triggerMatches({ type: "change_request_stage_changed" }, event, refs),
    ).toBe(true);
    expect(
      triggerMatches(
        { type: "change_request_stage_changed", stages: ["approved"] },
        event,
        refs,
      ),
    ).toBe(true);
    expect(
      triggerMatches(
        { type: "change_request_stage_changed", stages: ["released"] },
        event,
        refs,
      ),
    ).toBe(false);
  });
});
