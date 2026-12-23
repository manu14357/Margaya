import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// When the workspace, its sites and its work centers are open, the days off,
// and what a plan has to respect.

const scheduling = () => client.scheduling[":workspaceId"];
const calendars = () => scheduling().calendars;
const site = () => calendars().sites[":siteId"];
const holiday = () => scheduling().holidays[":day"];
const settings = () => scheduling().settings;

export type WorkingCalendars = InferResponseType<
  ReturnType<typeof calendars>["$get"],
  200
>;
export type SiteCalendar = WorkingCalendars["sites"][number];
export type WorkCenterCalendar = WorkingCalendars["workCenters"][number];
export type WorkspaceHoursInput = InferRequestType<
  ReturnType<typeof calendars>["workspace"]["$patch"]
>["json"];
export type SiteCalendarInput = InferRequestType<
  ReturnType<typeof site>["$patch"]
>["json"];
export type HolidayList = InferResponseType<
  ReturnType<typeof scheduling>["holidays"]["$get"],
  200
>;
export type Holiday = HolidayList["holidays"][number];
export type ScheduleSettings = InferResponseType<
  ReturnType<typeof settings>["$get"],
  200
>;

async function json<T>(response: {
  ok: boolean;
  status: number;
  text: () => Promise<string>;
  json: () => Promise<unknown>;
}): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

export async function getCalendars(workspaceId: string) {
  return json<WorkingCalendars>(
    await calendars().$get({ param: { workspaceId } }),
  );
}

export async function updateWorkspaceHours(
  workspaceId: string,
  input: WorkspaceHoursInput,
) {
  return json<WorkingCalendars>(
    await calendars().workspace.$patch({ param: { workspaceId }, json: input }),
  );
}

/** Null in a field: as the workspace again. */
export async function updateSiteCalendar(
  workspaceId: string,
  siteId: string,
  input: SiteCalendarInput,
) {
  return json<WorkingCalendars>(
    await site().$patch({ param: { workspaceId, siteId }, json: input }),
  );
}

export async function getHolidays(workspaceId: string) {
  return json<HolidayList>(
    await scheduling().holidays.$get({ param: { workspaceId } }),
  );
}

/** Adds a day off or renames it; `siteId` null: everywhere. */
export async function putHoliday(
  workspaceId: string,
  { day, name, siteId }: { day: string; name: string; siteId: string | null },
) {
  return json<HolidayList>(
    await holiday().$put({
      param: { workspaceId, day },
      json: { name, siteId },
    }),
  );
}

export async function deleteHoliday(
  workspaceId: string,
  { day, siteId }: { day: string; siteId: string | null },
) {
  return json<HolidayList>(
    await holiday().$delete({
      param: { workspaceId, day },
      query: siteId ? { siteId } : {},
    }),
  );
}

export async function getScheduleSettings(workspaceId: string) {
  return json<ScheduleSettings>(
    await settings().$get({ param: { workspaceId } }),
  );
}

export async function updateScheduleSettings(
  workspaceId: string,
  input: Partial<ScheduleSettings>,
) {
  return json<ScheduleSettings>(
    await settings().$patch({ param: { workspaceId }, json: input }),
  );
}
