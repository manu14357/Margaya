import { describe, expect, it } from "vitest";
import { downTransitions } from "../../../apps/api/src/maintenance/down-state";
import {
  bucketOf,
  meanTimeToRepair,
  previousPeriod,
} from "../../../apps/api/src/maintenance/kpis";
import {
  downTargetProblem,
  windowProblem,
} from "../../../apps/api/src/maintenance/orders";
import { processWorkCenterProblem } from "../../../apps/api/src/maintenance/processes";
import {
  allowedOrderActions,
  lockedFieldsIn,
  orderStatusOf,
  stampActuals,
} from "../../../apps/api/src/maintenance/status";
import { parseWorkCenterCsv } from "../../../apps/api/src/maintenance/work-center-csv";
import { referenceList } from "../../../apps/api/src/maintenance/work-centers";

const at = (iso: string) => new Date(iso);

describe("order status", () => {
  it("follows the task's column group and assignee", () => {
    expect(orderStatusOf("not-started" as never, false)).toBe("open");
    expect(orderStatusOf("not-started" as never, true)).toBe("assigned");
    expect(orderStatusOf("started", false)).toBe("in_progress");
    expect(orderStatusOf("completed", true)).toBe("completed");
    expect(orderStatusOf("cancelled", true)).toBe("cancelled");
  });

  it("stamps the start once, on the first move to in progress", () => {
    const first = stampActuals(
      { actualStart: null, actualEnd: null },
      "open",
      "in_progress",
      at("2026-12-01T10:00:00Z"),
      at("2026-12-01T08:00:00Z"),
    );
    expect(first.actualStart).toEqual(at("2026-12-01T10:00:00Z"));
    const again = stampActuals(
      first,
      "assigned",
      "in_progress",
      at("2026-12-01T12:00:00Z"),
      at("2026-12-01T08:00:00Z"),
    );
    expect(again.actualStart).toEqual(at("2026-12-01T10:00:00Z"));
  });

  it("on completion without a start, counts from when the order was raised", () => {
    const done = stampActuals(
      { actualStart: null, actualEnd: null },
      "open",
      "completed",
      at("2026-12-01T12:00:00Z"),
      at("2026-12-01T08:00:00Z"),
    );
    expect(done).toEqual({
      actualStart: at("2026-12-01T08:00:00Z"),
      actualEnd: at("2026-12-01T12:00:00Z"),
    });
  });

  it("clears the end when a completed order is reopened, and cancel stamps nothing", () => {
    const reopened = stampActuals(
      {
        actualStart: at("2026-12-01T08:00:00Z"),
        actualEnd: at("2026-12-01T12:00:00Z"),
      },
      "completed",
      "in_progress",
      at("2026-12-02T08:00:00Z"),
      at("2026-12-01T08:00:00Z"),
    );
    expect(reopened.actualEnd).toBeNull();
    expect(reopened.actualStart).toEqual(at("2026-12-01T08:00:00Z"));
    const cancelled = stampActuals(
      { actualStart: null, actualEnd: null },
      "open",
      "cancelled",
      at("2026-12-02T08:00:00Z"),
      at("2026-12-01T08:00:00Z"),
    );
    expect(cancelled).toEqual({ actualStart: null, actualEnd: null });
  });

  it("closed orders keep only actuals editable", () => {
    expect(
      allowedOrderActions("completed", { update: true, delete: false }),
    ).toEqual(["edit_actuals"]);
    expect(allowedOrderActions("open", { update: true, delete: true })).toEqual(
      ["edit", "edit_actuals", "delete"],
    );
    expect(
      allowedOrderActions("open", { update: false, delete: false }),
    ).toEqual([]);
    expect(
      lockedFieldsIn({ actualEnd: new Date(), actualFailureModeId: "f" }),
    ).toEqual([]);
    expect(
      lockedFieldsIn({
        impact: "down",
        actualEnd: undefined,
        title: undefined,
      }),
    ).toEqual(["impact"]);
  });
});

describe("down state transitions", () => {
  it("reports only changes between the cache and the derived state", () => {
    const since = at("2026-12-01T00:00:00Z");
    expect(
      downTransitions(
        [
          { id: "a", downSince: null },
          { id: "b", downSince: since },
          { id: "c", downSince: since },
          { id: "d", downSince: null },
        ],
        new Set(["a", "c"]),
      ),
    ).toEqual([
      { workCenterId: "a", down: true },
      { workCenterId: "b", down: false },
    ]);
  });
});

describe("order checks", () => {
  it("refuses windows that end before they start", () => {
    expect(
      windowProblem(
        at("2026-12-02T00:00:00Z"),
        at("2026-12-01T00:00:00Z"),
        "planned",
      ),
    ).toMatch(/planned end/);
    expect(
      windowProblem(
        at("2026-12-01T00:00:00Z"),
        at("2026-12-01T00:00:00Z"),
        "actual",
      ),
    ).toBeNull();
    expect(
      windowProblem(null, at("2026-12-01T00:00:00Z"), "actual"),
    ).toBeNull();
  });

  it("a down order must name what is down", () => {
    const none = { workCenterId: null, assetId: null, extraWorkCenterIds: [] };
    expect(downTargetProblem({ impact: "down", ...none })).not.toBeNull();
    expect(downTargetProblem({ impact: "impact", ...none })).toBeNull();
    expect(
      downTargetProblem({ impact: "down", ...none, assetId: "x" }),
    ).toBeNull();
    expect(
      downTargetProblem({ impact: "down", ...none, extraWorkCenterIds: ["w"] }),
    ).toBeNull();
  });
});

describe("process work centers", () => {
  it("outside processes run on no work center; active inside ones need one", () => {
    expect(processWorkCenterProblem("outside", true, 0)).toBeNull();
    expect(processWorkCenterProblem("outside", true, 1)).not.toBeNull();
    expect(processWorkCenterProblem("process", true, 0)).not.toBeNull();
    expect(processWorkCenterProblem("process", false, 0)).toBeNull();
    expect(processWorkCenterProblem("assembly", true, 2)).toBeNull();
  });
});

describe("work center safe delete", () => {
  it("lists only the references that block, in a stable order", () => {
    expect(referenceList({ orders: 0, plans: 0, processes: 0 })).toEqual([]);
    expect(referenceList({ processes: 2, orders: 3, plans: 0 })).toEqual([
      { key: "orders", count: 3 },
      { key: "processes", count: 2 },
    ]);
  });
});

describe("work center CSV", () => {
  it("parses rows, aliases, yes/no and processes", () => {
    const { rows, problems } = parseWorkCenterCsv(
      "﻿Work Center,Department,Machine,Time unit,Lights out,Processes\r\n" +
        "Press 1,Stamping,AS-0001,hours,yes,Stamp|Trim\r\n" +
        "Lathe 2,,,,,\r\n",
    );
    expect(problems).toEqual([]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      line: 2,
      name: "Press 1",
      department: "Stamping",
      assetCode: "AS-0001",
      defaultTimeUnit: "hours",
      alwaysOn: true,
      processes: ["Stamp", "Trim"],
    });
    expect(rows[1]).toMatchObject({
      name: "Lathe 2",
      department: null,
      assetCode: null,
      alwaysOn: null,
    });
  });

  it("reports bad rows with their line numbers", () => {
    const { problems } = parseWorkCenterCsv(
      "name;always_on;default_time_unit\nA;maybe;\nB;;days\na;;\n;;\n",
    );
    expect(problems.map((p) => p.row)).toEqual([2, 3, 4]);
  });

  it("names the header cells it ignores", () => {
    const { ignored, problems } = parseWorkCenterCsv(
      "name,Cost centre,department,,Notes\nPress 1,CC-1,Stamping,,x\n",
    );
    expect(problems).toEqual([]);
    expect(ignored).toEqual(["Cost centre", "Notes"]);
    expect(parseWorkCenterCsv("name\nA\n").ignored).toEqual([]);
  });

  it("needs a name column", () => {
    const { problems } = parseWorkCenterCsv("title\nA\n");
    expect(problems[0]?.message).toMatch(/name/);
  });

  it("undoes the export's formula guard", () => {
    const { rows } = parseWorkCenterCsv("name\n'=Cell\n");
    expect(rows[0]?.name).toBe("=Cell");
  });
});

describe("maintenance KPIs", () => {
  it("MTTR is the true mean of repair minutes", () => {
    expect(meanTimeToRepair([])).toBeNull();
    expect(
      meanTimeToRepair([
        { start: at("2026-12-01T00:00:00Z"), end: at("2026-12-01T01:00:00Z") },
        { start: at("2026-12-02T00:00:00Z"), end: at("2026-12-02T00:20:00Z") },
        { start: at("2026-12-03T00:10:00Z"), end: at("2026-12-03T00:00:00Z") },
      ]),
    ).toBe(40);
  });

  it("buckets by day or month and finds the period before", () => {
    expect(bucketOf("2026-12-09", false)).toBe("2026-12-09");
    expect(bucketOf("2026-12-09", true)).toBe("2026-12");
    expect(previousPeriod("2026-12-01", "2026-12-10")).toEqual({
      from: "2026-11-21",
      to: "2026-11-30",
    });
  });
});
