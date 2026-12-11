import { describe, expect, it, vi } from "vitest";
import {
  type AppRecordSummary,
  projectVisibleTo,
  type RecordViewer,
  visibleSummaries,
} from "../../../apps/api/src/app-record/registry";

const viewer: RecordViewer = {
  userId: "u1",
  workspaceId: "ws1",
  hiddenProjectIds: new Set(["secret"]),
};

const summary = (id: string, projectId?: string | null): AppRecordSummary => ({
  id,
  number: `QI-${id}`,
  title: `Record ${id}`,
  status: "open",
  path: `quality/issues/${id}`,
  projectId,
});

const permissions = { read: { quality: ["read"] }, update: {} } as const;

describe("app record visibility", () => {
  it("hides records of projects whose role withholds reading them", async () => {
    const cappedProjectIds = vi.fn(async () => new Set(["capped"]));
    const visible = await visibleSummaries(
      { permissions },
      { ...viewer, cappedProjectIds },
      [summary("a"), summary("b", "capped"), summary("c", "open-project")],
    );
    expect(visible.map((record) => record.id)).toEqual(["a", "c"]);
    expect(cappedProjectIds).toHaveBeenCalledWith(permissions.read);
  });

  it("hides records of projects hidden from the viewer", () => {
    expect(projectVisibleTo(viewer, summary("a"))).toBe(true);
    expect(projectVisibleTo(viewer, summary("b", null))).toBe(true);
    expect(projectVisibleTo(viewer, summary("c", "open-project"))).toBe(true);
    expect(projectVisibleTo(viewer, summary("d", "secret"))).toBe(false);
  });

  it("applies the project check, then the type's own canView", async () => {
    const canView = vi.fn(
      async (_viewer: RecordViewer, ids: readonly string[]) =>
        new Set(ids.filter((id) => id !== "b")),
    );
    const visible = await visibleSummaries({ canView, permissions }, viewer, [
      summary("a"),
      summary("b"),
      summary("c", "secret"),
    ]);
    expect(visible.map((record) => record.id)).toEqual(["a"]);
    // canView only hears about records that passed the project check.
    expect(canView).toHaveBeenCalledWith(viewer, ["a", "b"]);
  });

  it("asks canView nothing when nothing is left", async () => {
    const canView = vi.fn(async () => new Set<string>());
    expect(
      await visibleSummaries({ canView, permissions }, viewer, [
        summary("x", "secret"),
      ]),
    ).toEqual([]);
    expect(canView).not.toHaveBeenCalled();
  });
});
