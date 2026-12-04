import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const { reporterNoteOf, reporterState, shouldEmailReporter } = await import(
  "../../../apps/api/src/intake-form/reporter"
);

describe("reporter state", () => {
  it("maps intake status and task group to what the reporter sees", () => {
    const state = (status: string, group: string | null, taskDeleted = false) =>
      reporterState({ status, group, taskDeleted });
    expect(state("pending", "triage")).toBe("received");
    expect(state("snoozed", "triage")).toBe("received");
    expect(state("declined", "triage")).toBe("declined");
    expect(state("duplicate", "triage")).toBe("duplicate");
    expect(state("accepted", "started")).toBe("accepted");
    expect(state("accepted", "backlog")).toBe("accepted");
    expect(state("accepted", "completed")).toBe("done");
    expect(state("accepted", "cancelled")).toBe("closed");
    expect(state("accepted", "started", true)).toBe("closed");
  });

  it("emails each change once, and no step backwards after a final state", () => {
    expect(shouldEmailReporter("received", null)).toBe(false);
    expect(shouldEmailReporter("accepted", null)).toBe(true);
    expect(shouldEmailReporter("accepted", "accepted")).toBe(false);
    expect(shouldEmailReporter("done", "accepted")).toBe(true);
    expect(shouldEmailReporter("accepted", "done")).toBe(false);
    expect(shouldEmailReporter("closed", "done")).toBe(true);
    expect(shouldEmailReporter("declined", null)).toBe(true);
  });

  it("shows the team's note, else a decline reason, never other notes", () => {
    expect(
      reporterNoteOf({
        reporterNote: "Fixed",
        resolutionNote: "x",
        state: "done",
      }),
    ).toBe("Fixed");
    expect(
      reporterNoteOf({
        reporterNote: null,
        resolutionNote: "Not ours",
        state: "declined",
      }),
    ).toBe("Not ours");
    expect(
      reporterNoteOf({
        reporterNote: null,
        resolutionNote: "internal",
        state: "accepted",
      }),
    ).toBeNull();
  });
});
