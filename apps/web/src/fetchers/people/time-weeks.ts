import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { json } from "./attendance";

const weeks = () => client.people[":workspaceId"].weeks;
type Weeks = ReturnType<typeof weeks>;

export type TimeWeek = InferResponseType<
  Weeks[":userId"][":weekStart"]["$get"],
  200
>;
export type WeekRow = TimeWeek["rows"][number];
export type WeekEntry = WeekRow["entries"][number];
export type WeekStatusInfo = NonNullable<TimeWeek["week"]>;
export type TimeWeekList = InferResponseType<Weeks["$get"], 200>;
export type PersonWeekRow = TimeWeekList["people"][number];
export type WaitingWeeks = InferResponseType<Weeks["waiting"]["$get"], 200>;
export type WaitingWeek = WaitingWeeks["weeks"][number];
export type WeeksQuery = InferRequestType<Weeks["$get"]>["query"];
export type ApprovedWeeks = InferResponseType<Weeks["approve"]["$post"], 200>;

export async function getTimeWeek(
  workspaceId: string,
  userId: string,
  weekStart: string,
) {
  return json<TimeWeek>(
    await weeks()[":userId"][":weekStart"].$get({
      param: { workspaceId, userId, weekStart },
    }),
  );
}

export async function getTimeWeeks(workspaceId: string, query: WeeksQuery) {
  return json<TimeWeekList>(
    await weeks().$get({ param: { workspaceId }, query }),
  );
}

export async function getWaitingWeeks(workspaceId: string) {
  return json<WaitingWeeks>(
    await weeks().waiting.$get({ param: { workspaceId } }),
  );
}

export async function submitTimeWeek(
  workspaceId: string,
  input: { weekStart: string; note: string | null },
) {
  return json<{ id: string }>(
    await weeks().submit.$post({ param: { workspaceId }, json: input }),
  );
}

export async function approveTimeWeeks(workspaceId: string, weekIds: string[]) {
  return json<ApprovedWeeks>(
    await weeks().approve.$post({ param: { workspaceId }, json: { weekIds } }),
  );
}

type WeekRef = { workspaceId: string; weekId: string };

export async function withdrawTimeWeek(param: WeekRef) {
  return json<{ id: string }>(
    await weeks()[":weekId"].withdraw.$post({ param }),
  );
}

export async function approveTimeWeek(param: WeekRef) {
  return json<{ id: string }>(
    await weeks()[":weekId"].approve.$post({ param }),
  );
}

/** One that waits goes back to the person; an approved one is opened again. */
export async function returnTimeWeek(
  param: WeekRef,
  status: "submitted" | "approved",
  reason: string,
) {
  const week = weeks()[":weekId"];
  return json<{ id: string }>(
    status === "approved"
      ? await week.reopen.$post({ param, json: { reason } })
      : await week.return.$post({ param, json: { reason } }),
  );
}

export async function correctWeekEntry(
  param: { workspaceId: string; timeEntryId: string },
  input: { seconds: number; reason: string },
) {
  return json<unknown>(
    await weeks().entries[":timeEntryId"].correct.$post({ param, json: input }),
  );
}
