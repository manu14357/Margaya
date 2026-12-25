import { describe, expect, it } from "vitest";
import {
  getFlowAnomalyTarget,
  getGaugeNotificationTarget,
  getHoursTarget,
  getLotsExpiringTarget,
  getNoticeLink,
  getNotificationActorName,
  getNotificationContent,
  getNotificationPreview,
  getNotificationTitle,
  getNotificationVerb,
  getPageMentionTitle,
  getPageNotificationTarget,
  isSystemNotification,
  type NotificationTextSource,
  pageNotificationSearch,
} from "./notification-text";

const t = (key: string, options?: Record<string, unknown>) => {
  if (key === "lots:list.notice.content") {
    return `${options?.count}: ${options?.lotNumber} ${options?.day}`;
  }
  if (key === "notifications:reminderLeadTime.days") {
    return `${options?.count} days`;
  }
  if (key === "notifications:events.due_date_reminder.content") {
    return `${options?.taskTitle} is due in ${options?.leadTime}`;
  }
  if (key === "notifications:events.task_comment.title") {
    return `${options?.commenterName} commented`;
  }
  if (key === "notifications:events.task_comment.content") {
    return `New comment on ${options?.taskTitle}: ${options?.commentPreview}`;
  }
  const values = Object.entries(options ?? {})
    .filter(
      ([name, value]) =>
        ["newValue", "oldValue", "leadTime", "pageTitle"].includes(name) &&
        value !== null,
    )
    .map(([name, value]) => `${name}=${value}`);
  return values.length > 0 ? `${key}(${values.join(",")})` : key;
};

function notification(
  type: string,
  eventData: Record<string, unknown>,
  actor: { name: string } | null = null,
): NotificationTextSource {
  return { type, title: null, content: null, eventData, actor };
}

describe("lots that expire soon", () => {
  const notice = (eventData: Record<string, unknown>) =>
    notification("lots_expiring", {
      lotNumber: "L-7",
      expiresOn: "2026-12-20",
      ...eventData,
    });

  it("name the lot and its day as people write it", () => {
    const text = getNotificationContent(notice({ count: 1, lotId: "l1" }), t);
    expect(text).toContain("1: L-7");
    expect(text).toContain("2026");
    expect(text).not.toContain("2026-12-20");
  });

  it("open the one lot, or the list when there are more", () => {
    expect(getLotsExpiringTarget(notice({ lotId: "l1" }))).toEqual({
      lotId: "l1",
    });
    expect(getLotsExpiringTarget(notice({ lotId: null, count: 3 }))).toEqual({
      lotId: null,
    });
    expect(getLotsExpiringTarget(notification("task_comment", {}))).toBeNull();
  });
});

describe("gauge notifications", () => {
  it("open the gauge they are about", () => {
    for (const type of ["gauge_due", "gauge_failed"]) {
      expect(
        getGaugeNotificationTarget(
          notification(type, { registerItemId: "gauge-1" }),
        ),
      ).toEqual({ gaugeId: "gauge-1" });
    }
  });

  it("have no target without a gauge, and other notices are not theirs", () => {
    expect(
      getGaugeNotificationTarget(notification("gauge_due", {})),
    ).toBeNull();
    expect(
      getGaugeNotificationTarget(
        notification("task_comment", { registerItemId: "gauge-1" }),
      ),
    ).toBeNull();
  });
});

describe("notification display content", () => {
  it("renders configured due-date lead times", () => {
    const item = notification("due_date_reminder", {
      taskTitle: "Launch website",
      leadTimeMinutes: 2880,
    });

    expect(getNotificationTitle(item, t)).toBe(
      "notifications:events.due_date_reminder.title",
    );
    expect(getNotificationContent(item, t)).toBe(
      "Launch website is due in 2 days",
    );
  });

  it("renders comment notifications with their preview", () => {
    const item = notification("task_comment", {
      taskTitle: "Launch website",
      commenterName: "Mina",
      commentPreview: "Ready for review",
    });

    expect(getNotificationTitle(item, t)).toBe("Mina commented");
    expect(getNotificationContent(item, t)).toBe(
      "New comment on Launch website: Ready for review",
    );
    expect(getNotificationPreview(item)).toBe("Ready for review");
  });

  it("renders a reply's comment notification as a reply", () => {
    const item = notification("task_comment", {
      taskTitle: "Launch website",
      commenterName: "Mina",
      commentPreview: "Agreed",
      parentCommentId: "c1",
    });

    expect(getNotificationTitle(item, t)).toBe(
      "notifications:events.task_comment.titleReply",
    );
    expect(getNotificationContent(item, t)).toBe(
      "notifications:events.task_comment.contentReply",
    );
    expect(getNotificationPreview(item)).toBe("Agreed");
  });

  it("renders task_updated content per field", () => {
    expect(
      getNotificationContent(
        notification("task_updated", {
          field: "priority",
          oldValue: "low",
          newValue: "high",
        }),
        t,
      ),
    ).toBe(
      "notifications:events.task_updated.priority(oldValue=Low,newValue=High)",
    );
    expect(
      getNotificationContent(
        notification("task_updated", { field: "dueDate", newValue: null }),
        t,
      ),
    ).toBe("notifications:events.task_updated.dueDateCleared");
    expect(
      getNotificationContent(
        notification("task_updated", {
          field: "title",
          oldValue: "Old",
          newValue: "New",
        }),
        t,
      ),
    ).toBe(
      "notifications:events.task_updated.title_change(oldValue=Old,newValue=New)",
    );
    expect(
      getNotificationTitle(notification("task_updated", { field: "title" }), t),
    ).toBe("notifications:events.task_updated.title");
  });

  it("uses the comment wording for mentions in comments", () => {
    expect(
      getNotificationContent(
        notification("task_mention", { source: "comment" }),
        t,
      ),
    ).toBe("notifications:events.task_mention.contentComment");
    expect(
      getNotificationContent(
        notification("task_mention", { source: "description" }),
        t,
      ),
    ).toBe("notifications:events.task_mention.content");
  });

  it("renders cycle rollover summaries by outcome", () => {
    const moved = notification("cycle_rollover", {
      cycleName: "Sprint 1",
      targetCycleName: "Sprint 2",
      outcome: "moved",
      count: 3,
    });
    expect(getNotificationTitle(moved, t)).toBe(
      "notifications:events.cycle_rollover.title",
    );
    expect(getNotificationContent(moved, t)).toBe(
      "notifications:events.cycle_rollover.content",
    );
    expect(isSystemNotification(moved)).toBe(true);
    expect(
      getNotificationContent(
        notification("cycle_rollover", { outcome: "no_next_cycle", count: 2 }),
        t,
      ),
    ).toBe("notifications:events.cycle_rollover.contentNoNext");
  });

  it("renders flow anomaly alerts by metric and opens the project", () => {
    const alert = notification("flow_anomaly", {
      projectId: "p1",
      projectName: "Web",
      metric: "throughput",
      direction: "low",
      value: 2,
      baselineMedian: 14,
    });
    expect(getNotificationTitle(alert, t)).toBe(
      "notifications:events.flow_anomaly.title",
    );
    expect(getNotificationContent(alert, t)).toBe(
      "notifications:events.flow_anomaly.throughput_low",
    );
    expect(isSystemNotification(alert)).toBe(true);
    expect(getFlowAnomalyTarget(alert)).toEqual({ projectId: "p1" });
    expect(
      getFlowAnomalyTarget(notification("cycle_rollover", { projectId: "p1" })),
    ).toBeNull();
    const odd = notification("flow_anomaly", {
      metric: "wip",
      direction: "low",
    });
    expect(getNotificationContent({ ...odd, content: "stored" }, t)).toBe(
      "stored",
    );
  });

  it("falls back to the stored title and content for unknown types", () => {
    const item: NotificationTextSource = {
      type: "info",
      title: "Deploy finished",
      content: "All green",
      eventData: null,
    };
    expect(getNotificationTitle(item, t)).toBe("Deploy finished");
    expect(getNotificationContent(item, t)).toBe("All green");
    expect(getNotificationVerb(item, t)).toBe("Deploy finished");
  });
});

describe("inbox verbs", () => {
  it.each([
    ["task_created", {}, "notifications:inbox.verbs.task_created"],
    [
      "task_assignee_changed",
      {},
      "notifications:inbox.verbs.task_assignee_changed",
    ],
    ["task_comment", {}, "notifications:inbox.verbs.task_comment"],
    [
      "task_comment",
      { parentCommentId: "c1" },
      "notifications:inbox.verbs.task_comment_reply",
    ],
    ["time_entry_created", {}, "notifications:inbox.verbs.time_entry_created"],
    ["task_overdue", {}, "notifications:inbox.verbs.task_overdue"],
    ["task_mention", {}, "notifications:inbox.verbs.task_mention"],
    [
      "task_mention",
      { source: "comment" },
      "notifications:inbox.verbs.task_mention_comment",
    ],
    [
      "task_updated",
      { field: "priority", newValue: "urgent" },
      "notifications:inbox.verbs.task_updated.priority(newValue=Urgent)",
    ],
    [
      "task_updated",
      { field: "dueDate", newValue: null },
      "notifications:inbox.verbs.task_updated.dueDateCleared",
    ],
    [
      "task_updated",
      { field: "title", newValue: "New" },
      "notifications:inbox.verbs.task_updated.title",
    ],
    [
      "due_date_reminder",
      { leadTimeMinutes: 1440 },
      "notifications:inbox.verbs.due_date_reminder(leadTime=1 days)",
    ],
  ])("%s %j", (type, eventData, expected) => {
    expect(getNotificationVerb(notification(type, eventData), t)).toBe(
      expected,
    );
  });

  it("formats a new due date", () => {
    expect(
      getNotificationVerb(
        notification("task_updated", {
          field: "dueDate",
          newValue: "2026-10-02T12:00:00.000Z",
        }),
        t,
      ),
    ).toMatch(
      /^notifications:inbox\.verbs\.task_updated\.dueDate\(newValue=.*2026\)$/,
    );
  });

  it("names the mentioned page, falling back when the title is missing", () => {
    const named = notification("page_mention", { pageTitle: "Release plan" });
    expect(getNotificationVerb(named, t)).toBe(
      "notifications:inbox.verbs.page_mention_titled(pageTitle=Release plan)",
    );
    expect(getPageMentionTitle(named)).toBe("Release plan");

    for (const eventData of [{}, { pageTitle: "  " }, { pageTitle: 3 }]) {
      const untitled = notification("page_mention", eventData);
      expect(getNotificationVerb(untitled, t)).toBe(
        "notifications:inbox.verbs.page_mention",
      );
      expect(getPageMentionTitle(untitled)).toBeNull();
    }
    expect(
      getPageMentionTitle(notification("task_mention", { pageTitle: "X" })),
    ).toBeNull();
  });

  it("words a page comment and a page change, titled or not", () => {
    const comment = notification("page_comment", { pageTitle: "Plan" });
    expect(getNotificationVerb(comment, t)).toBe(
      "notifications:inbox.verbs.page_comment_titled(pageTitle=Plan)",
    );
    expect(getNotificationVerb(notification("page_comment", {}), t)).toBe(
      "notifications:inbox.verbs.page_comment",
    );
    const change = notification("page_updated", { pageTitle: "Plan" });
    expect(getNotificationVerb(change, t)).toBe(
      "notifications:inbox.verbs.page_updated_titled(pageTitle=Plan)",
    );
    expect(getNotificationVerb(notification("page_updated", {}), t)).toBe(
      "notifications:inbox.verbs.page_updated",
    );
    expect(getPageMentionTitle(change)).toBe("Plan");
    expect(isSystemNotification(comment)).toBe(false);
    expect(isSystemNotification(change)).toBe(false);
  });

  it("opens a page notification on the page, a comment on its panel", () => {
    const target = {
      ...notification("page_comment", { projectId: "p1" }),
      resourceType: "page",
      resourceId: "page_1",
    };
    expect(getPageNotificationTarget(target)).toEqual({
      projectId: "p1",
      pageId: "page_1",
    });
    expect(pageNotificationSearch(target)).toEqual({ panel: "comments" });
    expect(
      getPageNotificationTarget({ ...target, type: "page_updated" }),
    ).toEqual({ projectId: "p1", pageId: "page_1" });
    expect(pageNotificationSearch({ type: "page_updated" })).toEqual({});
  });
});

describe("actors", () => {
  it("prefers the joined actor, then names in the event data", () => {
    expect(
      getNotificationActorName(
        notification(
          "task_comment",
          { commenterName: "Mina" },
          { name: "Ana" },
        ),
      ),
    ).toBe("Ana");
    expect(
      getNotificationActorName(
        notification("task_comment", {
          actorName: "Ben",
          commenterName: "Mina",
        }),
      ),
    ).toBe("Ben");
    expect(
      getNotificationActorName(
        notification("task_comment", { commenterName: "Mina" }),
      ),
    ).toBe("Mina");
    expect(
      getNotificationActorName(
        notification("task_mention", { mentionerName: "Lu" }),
      ),
    ).toBe("Lu");
    expect(getNotificationActorName(notification("task_created", {}))).toBe(
      null,
    );
  });

  it("treats reminders and unknown types as system rows", () => {
    expect(isSystemNotification(notification("due_date_reminder", {}))).toBe(
      true,
    );
    expect(isSystemNotification(notification("task_overdue", {}))).toBe(true);
    expect(isSystemNotification(notification("info", {}))).toBe(true);
    expect(isSystemNotification(notification("task_comment", {}))).toBe(false);
    // Someone gives out the work of an operation.
    expect(isSystemNotification(notification("operation_assigned", {}))).toBe(
      false,
    );
  });

  it("renders an agent's answer as the agent's own row, with its text", () => {
    const item: NotificationTextSource = {
      type: "ai_agent_reply",
      title: "Maya answered your request",
      content: "The login timeout is set in auth.ts.",
      eventData: { runId: "r1", agentName: "Maya" },
      actor: { name: "Maya" },
    };
    expect(isSystemNotification(item)).toBe(false);
    expect(getNotificationActorName(item)).toBe("Maya");
    expect(getNotificationVerb(item, t)).toBe("ai:agents.reply.verb");
    expect(getNotificationTitle(item, t)).toBe("ai:agents.reply.title");
    expect(getNotificationContent(item, t)).toBe(
      "The login timeout is set in auth.ts.",
    );
  });
});

describe("getNoticeLink", () => {
  const link = (type: string, eventData: unknown) =>
    getNoticeLink({ type, title: null, content: null, eventData }, "ws")?.href;

  it("opens what an automation, a stock notice or a rollover is about", () => {
    expect(link("automation_notice", { recordPath: "quality/issues/q1" })).toBe(
      "/dashboard/workspace/ws/quality/issues/q1",
    );
    expect(link("stock_adjustment_not_posted", { stockDocumentId: "d1" })).toBe(
      "/dashboard/workspace/ws/inventory/documents/d1",
    );
    expect(
      link("cycle_rollover", {
        projectId: "p1",
        cycleId: "c1",
        targetCycleId: "c2",
      }),
    ).toBe("/dashboard/workspace/ws/project/p1/cycles/c2");
    expect(link("ai_budget_warning", {})).toBe(
      "/dashboard/settings/workspace/ai",
    );
  });

  it("opens the rules when one was switched off, and never another site", () => {
    expect(link("automation_notice", { ruleName: "Late orders" })).toBe(
      "/dashboard/settings/workspace/automation",
    );
    expect(
      link("automation_notice", {
        recordId: "r1",
        recordPath: "//evil.test/x",
      }),
    ).toBeUndefined();
    // A project rule's notice opens its task.
    expect(link("automation_notice", { projectId: "p1" })).toBeUndefined();
  });
});

describe("getHoursTarget", () => {
  it("shows a person all their own ideas when one is answered", () => {
    expect(
      getHoursTarget({
        type: "suggestion_answered",
        title: null,
        content: null,
        eventData: { outcome: "closed" },
      }),
    ).toEqual({
      page: "tab",
      search: { tab: "suggestions", view: "mine", status: "any" },
    });
  });
});

describe("hours somebody else changed", () => {
  const said: [string, Record<string, unknown> | undefined][] = [];
  const spy = (key: string, options?: Record<string, unknown>) => {
    said.push([key, options]);
    return key;
  };
  const times = {
    taskTitle: "WO-1 Bracket",
    from: "2026-01-05T06:00:00.000Z",
    newFrom: "2026-01-05T07:00:00.000Z",
  };

  it("names the old and the new times, and who did it", () => {
    const changed = notification(
      "time_entry_changed",
      { ...times, newTo: "2026-01-05T12:00:00.000Z" },
      { name: "Sue" },
    );
    expect(getNotificationContent(changed, spy)).toBe(
      "notifications:events.time_entry_changed.content",
    );
    const options = said.at(-1)?.[1];
    expect(options?.taskTitle).toBe("WO-1 Bracket");
    for (const key of ["from", "newFrom", "newTo"]) {
      expect(options?.[key], key).toContain("2026");
    }
    expect(isSystemNotification(changed)).toBe(false);
    expect(getNotificationVerb(changed, spy)).toBe(
      "notifications:inbox.verbs.time_entry_changed",
    );
  });

  it("tells a timer that still runs and a deleted entry apart", () => {
    expect(
      getNotificationContent(
        notification("time_entry_changed", { ...times, newTo: null }),
        spy,
      ),
    ).toBe("notifications:events.time_entry_changed.contentRunning");
    expect(
      getNotificationContent(notification("time_entry_deleted", times), spy),
    ).toBe("notifications:events.time_entry_deleted.content");
  });
});
