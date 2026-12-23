import { beforeEach, describe, expect, it, vi } from "vitest";

// The maintenance order audit mappers: the order's number as the label,
// the task's project for visibility, and never the title.

const rows = vi.hoisted(() => ({ queue: [] as unknown[][] }));

vi.mock("../../../apps/api/src/database", () => {
  const chain = {
    select: () => chain,
    from: () => chain,
    where: () => chain,
    limit: async () => rows.queue.shift() ?? [],
  };
  return { default: chain };
});

const { MAINTENANCE_AUDIT_EVENTS } = await import(
  "../../../apps/api/src/maintenance/audit"
);

const base = {
  workspaceId: "w1",
  orderId: "o1",
  taskId: "t1",
  userId: "u1",
  title: "Replace the belt",
};

beforeEach(() => {
  rows.queue = [];
});

describe("maintenance order audit mappers", () => {
  it("labels an entry with the order's number and tags its project", async () => {
    rows.queue = [[{ number: "MO-0007" }], [{ projectId: "p1" }]];
    const entry = await MAINTENANCE_AUDIT_EVENTS["maintenance.order_created"]?.(
      { ...base, source: "reactive", impact: "down", fromFloor: true },
    );
    expect(entry).toEqual({
      workspaceId: "w1",
      action: "maintenance.order_created",
      target: { type: "maintenance_order", id: "o1", label: "MO-0007" },
      metadata: {
        taskId: "t1",
        projectId: "p1",
        source: "reactive",
        impact: "down",
        fromFloor: true,
      },
      actor: { userId: "u1" },
    });
    expect(JSON.stringify(entry)).not.toContain("Replace the belt");
  });

  it("names changed fields and status moves", async () => {
    rows.queue = [[{ number: "MO-1" }], [{ projectId: "p1" }]];
    const updated = await MAINTENANCE_AUDIT_EVENTS[
      "maintenance.order_updated"
    ]?.({ ...base, changed: ["impact", 3, "dueDate"] });
    expect(updated?.metadata).toMatchObject({ changed: ["impact", "dueDate"] });

    rows.queue = [[{ number: "MO-1" }], [{ projectId: "p1" }]];
    const moved = await MAINTENANCE_AUDIT_EVENTS[
      "maintenance.order_status_changed"
    ]?.({ ...base, from: "open", to: "assigned" });
    expect(moved?.metadata).toMatchObject({ from: "open", to: "assigned" });
  });

  it("labels a deleted order with the number its event carries", async () => {
    rows.queue = [[], [{ projectId: "p1" }]];
    const entry = await MAINTENANCE_AUDIT_EVENTS["maintenance.order_deleted"]?.(
      { ...base, number: "MO-0009" },
    );
    expect(entry?.target).toEqual({
      type: "maintenance_order",
      id: "o1",
      label: "MO-0009",
    });
    expect(entry?.metadata).toMatchObject({ projectId: "p1" });
  });

  it("skips events without a workspace or order", async () => {
    expect(
      await MAINTENANCE_AUDIT_EVENTS["maintenance.order_deleted"]?.({
        workspaceId: "w1",
      }),
    ).toBeNull();
  });
});
