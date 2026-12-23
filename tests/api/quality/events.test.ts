import { describe, expect, it, vi } from "vitest";

// Project lookups for inspection events: the stand-in db answers one row.
const projectRows: { workspaceId: string }[] = [{ workspaceId: "ws-1" }];
vi.mock("../../../apps/api/src/database", () => ({
  default: {
    select: () => ({
      from: () => ({ where: () => ({ limit: async () => projectRows }) }),
    }),
  },
}));
vi.mock("../../../apps/api/src/ws/workspace-hints", () => ({
  broadcastToWorkspace: vi.fn(),
}));
vi.mock("../../../apps/api/src/audit-log/record", () => ({
  recordAudit: vi.fn(),
  trackAudit: vi.fn(),
}));

const { QUALITY_AUDIT_EVENTS, QUALITY_HINT_EVENTS } = await import(
  "../../../apps/api/src/quality/subscribers"
);
const { AUDIT_ACTIONS } = await import(
  "../../../apps/api/src/audit-log/actions"
);
const { ageBucket, weekStart } = await import(
  "../../../apps/api/src/quality/dashboard"
);
const { triggerMatches } = await import(
  "../../../apps/api/src/automation-rule/evaluate"
);
const { automationTriggerSchema } = await import(
  "../../../apps/api/src/automation-rule/vocabulary"
);
const { webhookSourceFor, WEBHOOK_EXCLUDED_EVENTS } = await import(
  "../../../apps/api/src/webhook/catalog"
);

describe("Quality audit entries", () => {
  it("writes only known audit actions", async () => {
    for (const map of Object.values(QUALITY_AUDIT_EVENTS)) {
      const entry = await map({
        workspaceId: "ws-1",
        projectId: "p-1",
        issueId: "qi-1",
        runId: "run-1",
        registerItemId: "g-1",
        userId: "u-1",
      });
      expect(entry).not.toBeNull();
      expect(AUDIT_ACTIONS).toContain(entry?.action);
    }
  });

  it("finds an inspection's workspace through its project", async () => {
    const entry = await QUALITY_AUDIT_EVENTS["inspection.completed"]?.({
      projectId: "p-1",
      taskId: "t-1",
      runId: "run-1",
      userId: "u-1",
      checklistName: "Incoming",
      outcome: "fail",
      score: 50,
      failedCount: 2,
    });
    expect(entry).toEqual({
      workspaceId: "ws-1",
      action: "inspection.completed",
      target: { type: "inspection_run", id: "run-1", label: "Incoming" },
      metadata: { taskId: "t-1", outcome: "fail", score: 50, failedCount: 2 },
      actor: { userId: "u-1" },
    });
  });

  it("keeps free text out: an amendment's reason is not copied", async () => {
    const entry = await QUALITY_AUDIT_EVENTS["inspection.amended"]?.({
      projectId: "p-1",
      runId: "run-1",
      itemId: "i-1",
      reason: "operator typo",
    });
    expect(JSON.stringify(entry)).not.toContain("operator typo");
  });

  it("labels NCR entries with the number and skips events without ids", async () => {
    const entry = await QUALITY_AUDIT_EVENTS["quality.disposition_set"]?.({
      workspaceId: "ws-1",
      issueId: "qi-1",
      number: "QI-0007",
      lineId: "l-1",
      disposition: "scrap",
      previousDisposition: "pending",
    });
    expect(entry?.target).toEqual({
      type: "quality_issue",
      id: "qi-1",
      label: "QI-0007",
    });
    expect(entry?.metadata).toMatchObject({
      disposition: "scrap",
      previousDisposition: "pending",
    });
    expect(
      await QUALITY_AUDIT_EVENTS["quality.issue_closed"]?.({
        workspaceId: "ws-1",
      }),
    ).toBeNull();
  });

  it("refreshes the Quality screens on every Quality change", () => {
    expect(QUALITY_HINT_EVENTS).toContain("quality.issue_closed");
    expect(QUALITY_HINT_EVENTS).toContain("quality.calibration_recorded");
  });
});

describe("Quality dashboard helpers", () => {
  it("starts weeks on Monday, UTC", () => {
    expect(weekStart(new Date("2026-12-09T15:00:00Z")).toISOString()).toBe(
      "2026-12-07T00:00:00.000Z",
    );
    expect(weekStart(new Date("2026-12-13T23:59:00Z")).toISOString()).toBe(
      "2026-12-07T00:00:00.000Z",
    );
    expect(weekStart(new Date("2026-12-07T00:00:00Z")).toISOString()).toBe(
      "2026-12-07T00:00:00.000Z",
    );
  });

  it("buckets open NCR ages", () => {
    expect([0, 7, 8, 30, 31, 90, 91].map(ageBucket)).toEqual([
      "0-7",
      "0-7",
      "8-30",
      "8-30",
      "31-90",
      "31-90",
      "90+",
    ]);
  });
});

describe("inspection_failed automation trigger", () => {
  const refs = { columnSlugs: new Map<string, string>() };
  const event = {
    type: "inspection_failed" as const,
    projectId: "p-1",
    taskId: "t-1",
    checklistId: "cl-1",
    criticalFailed: false,
  };

  it("matches any failed inspection, or the chosen checklists", () => {
    expect(triggerMatches({ type: "inspection_failed" }, event, refs)).toBe(
      true,
    );
    expect(
      triggerMatches(
        { type: "inspection_failed", checklistIds: ["cl-1", "cl-2"] },
        event,
        refs,
      ),
    ).toBe(true);
    expect(
      triggerMatches(
        { type: "inspection_failed", checklistIds: ["cl-2"] },
        event,
        refs,
      ),
    ).toBe(false);
  });

  it("can wait for a critical item to fail", () => {
    const critical = { type: "inspection_failed" as const, criticalOnly: true };
    expect(triggerMatches(critical, event, refs)).toBe(false);
    expect(
      triggerMatches(critical, { ...event, criticalFailed: true }, refs),
    ).toBe(true);
  });

  it("is part of the rule vocabulary", () => {
    expect(
      automationTriggerSchema.safeParse({
        type: "inspection_failed",
        checklistIds: ["cl-1"],
        criticalOnly: true,
      }).success,
    ).toBe(true);
    expect(
      automationTriggerSchema.safeParse({ type: "inspection_failed", x: 1 })
        .success,
    ).toBe(false);
  });
});

describe("inspection and Quality webhooks", () => {
  it("publishes inspection results and NCR changes", () => {
    for (const name of [
      "inspection.completed",
      "inspection.amended",
      "inspection.failed",
      "quality.issue_created",
      "quality.issue_closed",
      "quality.disposition_set",
      "quality.calibration_recorded",
      "quality.gauge_due",
    ]) {
      expect(webhookSourceFor(name)?.event, name).toBe(name);
    }
    expect(WEBHOOK_EXCLUDED_EVENTS["inspection.completed"]).toBeUndefined();
    expect(webhookSourceFor("quality.settings_changed")).toBeNull();
  });

  it("sends ids and figures, never amendment reasons", () => {
    const source = webhookSourceFor("inspection.amended");
    const data = source?.payloadData?.({
      runId: "run-1",
      projectId: "p-1",
      taskId: "t-1",
      itemId: "i-1",
      reason: "operator typo",
    });
    expect(data).toMatchObject({ id: "run-1", taskId: "t-1", itemId: "i-1" });
    expect(JSON.stringify(data)).not.toContain("operator typo");
  });

  it("states a disposition change as old and new", () => {
    const source = webhookSourceFor("quality.disposition_set");
    expect(
      source?.changes({ previousDisposition: "pending", disposition: "scrap" }),
    ).toEqual({ disposition: { old: "pending", new: "scrap" } });
    // Placed by the NCR's task (its current project), not a payload copy.
    expect(
      source?.locate({ workspaceId: "ws-1", projectId: "p-1", taskId: "t-1" }),
    ).toEqual({ workspaceId: "ws-1", taskId: "t-1" });
    expect(source?.privacy).toContain("triage");
  });
});
