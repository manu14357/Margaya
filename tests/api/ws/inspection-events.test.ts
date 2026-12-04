import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eventContext, publishEvent } from "../../../apps/api/src/events";
import {
  addConnection,
  initializeWebSocketAdapter,
  removeConnection,
  shutdownWebSocketAdapter,
} from "../../../apps/api/src/ws/index";

type FakeWs = { send: ReturnType<typeof vi.fn> };

function makeFakeWs() {
  return {
    send: vi.fn(),
    close: vi.fn(),
    readyState: 1,
    raw: undefined,
    url: null,
    protocol: null,
  } as never;
}

const EVENTS = [
  "inspection.changed",
  "inspection.checklists_changed",
  "inspection.follow_up_created",
];

describe("inspection events on the project socket", () => {
  beforeEach(async () => {
    delete process.env.REDIS_URL;
    await initializeWebSocketAdapter();
  });

  afterEach(async () => {
    await shutdownWebSocketAdapter();
  });

  it.each(EVENTS)(
    "%s reaches other windows as a data-less INSPECTIONS_CHANGED",
    async (eventName) => {
      const initiator = makeFakeWs();
      const other = makeFakeWs();
      const elsewhere = makeFakeWs();
      const connections = [
        addConnection("proj-i", initiator, "user-1", "window-1"),
        addConnection("proj-i", other, "user-2", "window-2"),
        addConnection("proj-x", elsewhere, "user-3", "window-3"),
      ];

      await eventContext.run({ initiatorId: "window-1" }, () =>
        publishEvent(eventName, {
          projectId: "proj-i",
          taskId: "task-1",
          runId: "run-1",
          checklistId: "checklist-1",
          userId: "user-1",
        }),
      );

      await vi.waitFor(
        () => expect((other as FakeWs).send).toHaveBeenCalled(),
        { timeout: 300 },
      );
      expect(JSON.parse((other as FakeWs).send.mock.calls[0][0])).toEqual({
        type: "INSPECTIONS_CHANGED",
        projectId: "proj-i",
        taskId: "task-1",
      });
      expect((initiator as FakeWs).send).not.toHaveBeenCalled();
      expect((elsewhere as FakeWs).send).not.toHaveBeenCalled();

      removeConnection("proj-i", connections[0]);
      removeConnection("proj-i", connections[1]);
      removeConnection("proj-x", connections[2]);
    },
  );
});
