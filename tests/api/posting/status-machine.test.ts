import { HTTPException } from "hono/http-exception";
import { describe, expect, it } from "vitest";
import {
  allowedActions,
  assertTransition,
  canTransition,
  defineStatusMachine,
  inGroup,
  STATUS_CONFLICT_CODE,
  statusGroups,
} from "../../../apps/api/src/utils/posting/status-machine";

const machine = defineStatusMachine({
  name: "order",
  states: ["draft", "released", "done", "cancelled"] as const,
  groups: { open: ["draft", "released"], closed: ["done", "cancelled"] },
  actions: {
    release: { from: ["draft"], to: "released" },
    complete: { from: ["released"], to: "done" },
    cancel: {
      from: ["draft", "released"],
      to: "cancelled",
      permission: { order: ["cancel"] },
    },
  },
});

describe("status machine", () => {
  it("refuses a definition that names an unknown state", () => {
    expect(() =>
      defineStatusMachine({
        name: "bad",
        states: ["a"] as const,
        actions: { go: { from: ["a"], to: "b" as "a" } },
      }),
    ).toThrow(/unknown state b/);
  });

  it("knows groups and moves", () => {
    expect(statusGroups(machine, "released")).toEqual(["open"]);
    expect(inGroup(machine, "done", "closed")).toBe(true);
    expect(canTransition(machine, "draft", "release")).toBe(true);
    expect(canTransition(machine, "done", "release")).toBe(false);
  });

  it("lists only allowed actions, and permission actions only when allowed", () => {
    expect(allowedActions(machine, "draft")).toEqual(["release"]);
    expect(allowedActions(machine, "draft", () => true)).toEqual([
      "release",
      "cancel",
    ]);
    expect(allowedActions(machine, "done", () => true)).toEqual([]);
  });

  it("answers 409 STATUS_CONFLICT with what is allowed now", async () => {
    expect(assertTransition(machine, "released", "complete")).toBe("done");
    try {
      assertTransition(machine, "done", "release");
      throw new Error("expected a throw");
    } catch (error) {
      expect(error).toBeInstanceOf(HTTPException);
      const response = (error as HTTPException).getResponse();
      expect(response.status).toBe(409);
      const body = await response.json();
      expect(body).toMatchObject({
        code: STATUS_CONFLICT_CODE,
        status: "done",
        action: "release",
        allowedActions: [],
      });
    }
  });
});
