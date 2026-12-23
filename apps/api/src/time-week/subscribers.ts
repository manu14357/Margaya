import { recordAudit, trackAudit } from "../audit-log/record";
import { subscribeToEvent } from "../events";
import { tellAboutWeek } from "./notices";
import {
  TIME_WEEK_EVENTS,
  TIME_WEEK_RECORD_TYPE,
  type TimeWeekEvent,
} from "./types";

// Handing in, deciding on and correcting a week is written to the audit log:
// whose week and what it came to, never a note or a reason.

for (const name of Object.values(TIME_WEEK_EVENTS)) {
  void subscribeToEvent<TimeWeekEvent>(name, async (data) => {
    if (!data?.workspaceId || !data.weekId) return;
    await trackAudit(() =>
      recordAudit({
        workspaceId: data.workspaceId,
        action: name,
        target: {
          type: TIME_WEEK_RECORD_TYPE,
          id: data.weekId,
          label: data.weekStart,
        },
        metadata: {
          personId: data.personId,
          minutes: data.minutes,
          ...(data.timeEntryId ? { timeEntryId: data.timeEntryId } : {}),
        },
        actor: { userId: data.userId },
      }),
    );
    await tellAboutWeek(name, data);
  });
}
