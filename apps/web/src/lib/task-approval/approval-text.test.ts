import { describe, expect, it } from "vitest";
import { approvalActivitySentence } from "@/components/activity/task-detail-activity";
import {
  getNotificationContent,
  getNotificationTitle,
  getNotificationVerb,
} from "@/lib/notification-text";

const t = (key: string, options?: Record<string, unknown>) =>
  options ? `${key} ${JSON.stringify(options)}` : key;

describe("approval notifications", () => {
  it("names the outcome the requester gets", () => {
    const notification = {
      type: "task_approval_resolved",
      title: "Approval rejected",
      content: null,
      eventData: { outcome: "rejected", taskTitle: "Line 3 setup" },
    };
    expect(getNotificationTitle(notification, t)).toContain(
      "notifications:events.task_approval_resolved.titleRejected",
    );
    expect(getNotificationContent(notification, t)).toContain(
      "notifications:events.task_approval_resolved.contentRejected",
    );
    expect(getNotificationVerb(notification, t)).toBe(
      "notifications:inbox.verbs.task_approval_rejected",
    );
  });

  it("quotes the reason to the approver when there is one", () => {
    const notification = {
      type: "task_approval_requested",
      title: "Approval requested",
      content: "Check it",
      eventData: { reason: "Check it", taskTitle: "Line 3 setup" },
    };
    expect(getNotificationContent(notification, t)).toContain(
      "task_approval_requested.contentWithReason",
    );
    expect(getNotificationVerb(notification, t)).toBe(
      "notifications:inbox.verbs.task_approval_requested",
    );
  });
});

describe("approval activity", () => {
  it("describes any-N requests and decisions with comments", () => {
    expect(
      approvalActivitySentence(
        "approval_requested",
        { approverCount: 3, requiredCount: 2, reason: "Sign off" },
        t,
      ),
    ).toContain("activity:approvalRequestedAny");
    expect(
      approvalActivitySentence(
        "approval_decided",
        { decision: "changes_requested", comment: "Fix step 4" },
        t,
      ),
    ).toBe("activity:approvalChangesRequested: Fix step 4");
    expect(
      approvalActivitySentence(
        "reopened",
        { fromColumnName: "Done", toColumnName: "To do", reason: "Rework" },
        t,
      ),
    ).toContain('"reason":"Rework"');
  });
});
