import { ALWAYS_SENT_NOTICES, APP_NOTICES, noticeApp } from "@margaya/apps";
import { describe, expect, it } from "vitest";
import { NOTIFICATION_TYPES } from "./notification-kind";

/** Types of the work side: their own switches, or none on purpose. */
const WORK =
  /^(?:task|page|whiteboard|intake|project_update|ai)_|^(?:time_entry_(?:created|changed|deleted)|due_date_reminder|workspace_created|cycle_rollover|flow_anomaly|automation_notice)$/;

describe("module notices", () => {
  it("puts every module notice under a module's switch or among those always sent", () => {
    const loose = NOTIFICATION_TYPES.filter(
      (type) =>
        !WORK.test(type) &&
        !noticeApp(type) &&
        !ALWAYS_SENT_NOTICES.includes(type),
    );
    expect(loose).toEqual([]);
  });

  it("names only types that exist, each once", () => {
    const listed = [
      ...Object.values(APP_NOTICES).flat(),
      ...ALWAYS_SENT_NOTICES,
    ];
    expect(listed.filter((type) => !NOTIFICATION_TYPES.includes(type))).toEqual(
      [],
    );
    expect(new Set(listed).size).toBe(listed.length);
  });
});
