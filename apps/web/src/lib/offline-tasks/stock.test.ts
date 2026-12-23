import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http-error";
import { chainKeys, classifyFailure, createOutbox } from "./outbox";
import { sendStockChange, sendStockOrQueue } from "./stock";
import { createMemoryStore, type OutboxItem } from "./store";

// Stock writes without a connection: each kind reaches its own route with
// the outbox key in the body, they replay in the order they were made, and
// a refusal on replay keeps the server's own sentence.

const m = vi.hoisted(() => ({
  issueMaterial: vi.fn(),
  returnMaterial: vi.fn(),
  moveStock: vi.fn(),
  recordCountEntry: vi.fn(),
  setPickingLine: vi.fn(),
  receiveOrder: vi.fn(),
  /** What sendOrQueue does: queue, or send with an outbox key. */
  outboxKey: undefined as string | undefined,
  queue: false,
  changes: [] as { kind: string; payload: Record<string, unknown> }[],
}));

vi.mock("@/fetchers/production/materials", () => ({
  issueMaterial: m.issueMaterial,
  returnMaterial: m.returnMaterial,
}));
vi.mock("@/fetchers/inventory/counts", () => ({
  moveStock: m.moveStock,
  recordCountEntry: m.recordCountEntry,
}));
vi.mock("@/fetchers/inventory/picking", () => ({
  setPickingLine: m.setPickingLine,
}));
vi.mock("@/fetchers/purchasing/orders", () => ({
  receiveOrder: m.receiveOrder,
}));
vi.mock("./runtime", () => ({
  sendOrQueue: async ({
    change,
    direct,
  }: {
    change: { kind: string; payload: Record<string, unknown> };
    direct: (key?: string) => Promise<unknown>;
  }) => {
    m.changes.push(change);
    return m.queue
      ? { queued: true, item: {} }
      : { queued: false, data: await direct(m.outboxKey) };
  },
}));

const item = (
  kind: OutboxItem["kind"],
  payload: Record<string, unknown>,
): OutboxItem => ({
  id: "i1",
  userId: "u1",
  seq: 1,
  kind,
  payload,
  idempotencyKey: "outbox-key-1",
  workspaceId: "w1",
  projectId: null,
  taskId: null,
  summary: "",
  state: "waiting",
  attempts: 0,
  nextAttemptAt: 0,
  error: null,
  result: null,
  progress: null,
  createdAt: 0,
  syncedAt: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  m.outboxKey = undefined;
  m.queue = false;
  m.changes = [];
});

describe("a queued stock write", () => {
  it("reaches its own route with the outbox key in the body", async () => {
    const lines = [{ materialId: "m1", quantity: "2" }];
    await sendStockChange(
      item("stock.issue", {
        workspaceId: "w1",
        orderId: "o1",
        input: { lines },
      }),
    );
    expect(m.issueMaterial).toHaveBeenCalledWith(
      { workspaceId: "w1", orderId: "o1" },
      { lines, idempotencyKey: "outbox-key-1" },
    );
    await sendStockChange(
      item("stock.return", {
        workspaceId: "w1",
        orderId: "o1",
        input: { lines },
      }),
    );
    expect(m.returnMaterial).toHaveBeenCalledWith(
      { workspaceId: "w1", orderId: "o1" },
      { lines, idempotencyKey: "outbox-key-1" },
    );
    await sendStockChange(
      item("stock.move", { workspaceId: "w1", input: { itemId: "i1" } }),
    );
    expect(m.moveStock).toHaveBeenCalledWith("w1", {
      itemId: "i1",
      idempotencyKey: "outbox-key-1",
    });
    await sendStockChange(
      item("stock.count", {
        workspaceId: "w1",
        countId: "c1",
        input: { itemId: "i1", quantity: "4", mode: "first" },
      }),
    );
    expect(m.recordCountEntry).toHaveBeenCalledWith("w1", "c1", {
      itemId: "i1",
      quantity: "4",
      mode: "first",
      idempotencyKey: "outbox-key-1",
    });
    await sendStockChange(
      item("stock.pick", {
        workspaceId: "w1",
        documentId: "d1",
        lineId: "l1",
        input: { result: "short", quantity: "1" },
      }),
    );
    expect(m.setPickingLine).toHaveBeenCalledWith("w1", "d1", "l1", {
      result: "short",
      quantity: "1",
      idempotencyKey: "outbox-key-1",
    });
    await sendStockChange(
      item("stock.receipt", {
        workspaceId: "w1",
        orderId: "po1",
        input: { siteId: "s1", lines: [] },
      }),
    );
    expect(m.receiveOrder).toHaveBeenCalledWith(
      { workspaceId: "w1", orderId: "po1" },
      { siteId: "s1", lines: [], idempotencyKey: "outbox-key-1" },
    );
  });

  it("accepts the warnings a person read before sending it again", async () => {
    await sendStockChange(
      item("stock.move", {
        workspaceId: "w1",
        input: { itemId: "i1" },
        acknowledgedWarnings: ["below_minimum"],
      }),
    );
    expect(m.moveStock).toHaveBeenCalledWith("w1", {
      itemId: "i1",
      acknowledgedWarnings: ["below_minimum"],
      idempotencyKey: "outbox-key-1",
    });
  });

  it("keeps no key of the screen's own in what waits on the device", async () => {
    m.queue = true;
    const sent = await sendStockOrQueue({
      kind: "stock.move",
      summary: "2 of Bolt from A to B.",
      payload: {
        workspaceId: "w1",
        input: { itemId: "i1", idempotencyKey: "screen-key-1" } as never,
      },
    });
    expect(sent).toEqual({ queued: true, data: null });
    expect(m.changes[0]?.payload).toEqual({
      workspaceId: "w1",
      input: { itemId: "i1" },
    });
    expect(m.moveStock).not.toHaveBeenCalled();
  });

  it("goes out with the outbox key, or the screen's key where there is no outbox", async () => {
    m.moveStock.mockResolvedValue({ id: "d1", number: "T-1" });
    m.outboxKey = "outbox-key-2";
    const payload = { workspaceId: "w1", input: { itemId: "i1" } } as never;
    expect(
      await sendStockOrQueue({
        kind: "stock.move",
        summary: "",
        payload,
        idempotencyKey: "screen-key-1",
      }),
    ).toEqual({ queued: false, data: { id: "d1", number: "T-1" } });
    expect(m.moveStock).toHaveBeenLastCalledWith("w1", {
      itemId: "i1",
      idempotencyKey: "outbox-key-2",
    });
    // A shared device has no outbox: the screen's key guards a resend.
    m.outboxKey = undefined;
    await sendStockOrQueue({
      kind: "stock.move",
      summary: "",
      payload,
      idempotencyKey: "screen-key-1",
    });
    expect(m.moveStock).toHaveBeenLastCalledWith("w1", {
      itemId: "i1",
      idempotencyKey: "screen-key-1",
    });
  });

  it("can go out through the screen's own mutation", async () => {
    const send = vi.fn().mockResolvedValue({ number: "R-1" });
    m.outboxKey = "outbox-key-3";
    await sendStockOrQueue({
      kind: "stock.receipt",
      summary: "",
      payload: {
        workspaceId: "w1",
        orderId: "po1",
        input: { siteId: "s1", lines: [] } as never,
      },
      send,
    });
    expect(send).toHaveBeenCalledWith({
      siteId: "s1",
      lines: [],
      idempotencyKey: "outbox-key-3",
    });
    expect(m.receiveOrder).not.toHaveBeenCalled();
  });
});

describe("stock writes in the outbox", () => {
  it("replay in the order they were made, across kinds", () => {
    expect(
      chainKeys({
        kind: "stock.move",
        taskId: null,
        payload: { workspaceId: "w1" },
      }),
    ).toEqual(["stock:w1"]);
    expect(
      chainKeys({
        kind: "stock.issue",
        taskId: null,
        payload: { workspaceId: "w1", orderId: "o1" },
      }),
    ).toEqual(["stock:w1"]);
    // Floor actions are not held up by stock.
    expect(
      chainKeys({
        kind: "floor.start",
        taskId: null,
        payload: { workspaceId: "w1", operationId: "op1" },
      }),
    ).toEqual(["operation:op1"]);
  });

  it("holds a later move behind one the server refused", async () => {
    const sent: string[] = [];
    const outbox = createOutbox({
      store: createMemoryStore(),
      userId: "u1",
      send: async (queued) => {
        sent.push(queued.summary);
        if (queued.summary === "first") {
          throw new HttpError(
            409,
            JSON.stringify({
              code: "ALREADY_COUNTED",
              message: "Ben counted 12 here at 10:02.",
            }),
          );
        }
        return {};
      },
      now: () => 1,
      newId: (() => {
        let n = 0;
        return () => `item-${++n}`;
      })(),
      schedule: () => () => undefined,
    });
    for (const summary of ["first", "second"]) {
      await outbox.enqueue({
        kind: summary === "first" ? "stock.count" : "stock.move",
        workspaceId: "w1",
        summary,
        payload: { workspaceId: "w1", countId: "c1", input: {} },
      });
    }
    await outbox.process();
    expect(sent).toEqual(["first"]);
    const [first, second] = outbox.items();
    expect(first?.state).toBe("attention");
    // The server's own sentence, not its JSON.
    expect(first?.error?.message).toBe("Ben counted 12 here at 10:02.");
    expect(second?.state).toBe("waiting");
    expect(outbox.blockedBy(second as OutboxItem)?.id).toBe(first?.id);
  });

  it("calls stock gone a refusal, never a lost connection", () => {
    expect(
      classifyFailure(new HttpError(422, "Only 1 left in A-01")).type,
    ).toBe("rejected");
  });
});
