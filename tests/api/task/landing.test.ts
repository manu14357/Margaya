import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const { landingOutsideApproval } = await import(
  "../../../apps/api/src/task/landing"
);

const columns = [
  {
    id: "c-review",
    slug: "review",
    position: 0,
    group: "unstarted" as const,
    requiresApproval: true,
  },
  {
    id: "c-todo",
    slug: "to-do",
    position: 1,
    group: "unstarted" as const,
    requiresApproval: false,
  },
  {
    id: "c-released",
    slug: "released",
    position: 2,
    group: "completed" as const,
    requiresApproval: true,
  },
];

describe("landingOutsideApproval", () => {
  it("keeps a column that does not require approval", () => {
    const landing = { status: "to-do", columnId: "c-todo", group: "unstarted" };
    expect(landingOutsideApproval(landing as never, columns)).toEqual(landing);
  });

  it("moves a new task out of a column that requires approval into the entry column", () => {
    expect(
      landingOutsideApproval(
        { status: "released", columnId: "c-released", group: "completed" },
        columns,
      ),
    ).toEqual({ status: "to-do", columnId: "c-todo", group: "unstarted" });
  });

  it("falls back to planned when every open column requires approval", () => {
    expect(
      landingOutsideApproval(
        { status: "review", columnId: "c-review", group: "unstarted" },
        columns.filter((column) => column.id !== "c-todo"),
      ),
    ).toEqual({ status: "planned", columnId: null, group: "backlog" });
  });

  it("leaves a landing without a column alone", () => {
    const planned = { status: "planned", columnId: null, group: "backlog" };
    expect(landingOutsideApproval(planned as never, columns)).toEqual(planned);
  });
});
