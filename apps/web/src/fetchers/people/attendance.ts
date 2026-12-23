import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";
import { fileNameFromDisposition } from "@/lib/task-export/file-name";

// Clocking in and out, and everybody's hours. The server's clock counts:
// nothing here sends the time of this device.

const people = () => client.people[":workspaceId"];
const attendance = () => people().attendance;
type People = ReturnType<typeof people>;
type Attendance = ReturnType<typeof attendance>;

export type Clock = InferResponseType<People["clock"]["$get"], 200>;
export type ClockInput = InferRequestType<
  People["clock"]["in"]["$post"]
>["json"];
export type AttendanceNow = InferResponseType<Attendance["now"]["$get"], 200>;
export type PersonNow = AttendanceNow["people"][number];
export type AttendanceList = InferResponseType<Attendance["$get"], 200>;
export type AttendanceEntry = AttendanceList["entries"][number];
export type AttendanceQuery = InferRequestType<Attendance["$get"]>["query"];
export type AttendanceWeek = InferResponseType<Attendance["week"]["$get"], 200>;
export type PersonWeek = AttendanceWeek["people"][number];
export type WeekQuery = InferRequestType<Attendance["week"]["$get"]>["query"];
export type HoursHistory = InferResponseType<
  Attendance[":attendanceId"]["history"]["$get"],
  200
>;
export type AddHoursInput = InferRequestType<Attendance["$post"]>["json"];
export type CorrectHoursInput = InferRequestType<
  Attendance[":attendanceId"]["$patch"]
>["json"];

export async function json<T>(response: {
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

export async function getClock(workspaceId: string) {
  return json<Clock>(await people().clock.$get({ param: { workspaceId } }));
}

export async function clockIn(workspaceId: string, input: ClockInput) {
  return json<Clock>(
    await people().clock.in.$post({ param: { workspaceId }, json: input }),
  );
}

export async function clockOut(workspaceId: string, input: ClockInput) {
  return json<Clock>(
    await people().clock.out.$post({ param: { workspaceId }, json: input }),
  );
}

export async function getAttendanceNow(
  workspaceId: string,
  departmentId?: string,
) {
  return json<AttendanceNow>(
    await attendance().now.$get({
      param: { workspaceId },
      query: departmentId ? { departmentId } : {},
    }),
  );
}

export async function getAttendance(
  workspaceId: string,
  query: AttendanceQuery,
) {
  return json<AttendanceList>(
    await attendance().$get({ param: { workspaceId }, query }),
  );
}

export async function getAttendanceWeek(workspaceId: string, query: WeekQuery) {
  return json<AttendanceWeek>(
    await attendance().week.$get({ param: { workspaceId }, query }),
  );
}

export async function getAttendanceHistory(
  workspaceId: string,
  attendanceId: string,
) {
  return json<HoursHistory>(
    await attendance()[":attendanceId"].history.$get({
      param: { workspaceId, attendanceId },
    }),
  );
}

export async function addHours(workspaceId: string, input: AddHoursInput) {
  return json<{ id: string }>(
    await attendance().$post({ param: { workspaceId }, json: input }),
  );
}

export async function correctHours(
  workspaceId: string,
  attendanceId: string,
  input: CorrectHoursInput,
) {
  return json<{ id: string }>(
    await attendance()[":attendanceId"].$patch({
      param: { workspaceId, attendanceId },
      json: input,
    }),
  );
}

export async function voidHours(
  workspaceId: string,
  attendanceId: string,
  reason: string,
) {
  return json<{ id: string }>(
    await attendance()[":attendanceId"].void.$post({
      param: { workspaceId, attendanceId },
      json: { reason },
    }),
  );
}

export async function restoreHours(
  workspaceId: string,
  attendanceId: string,
  reason: string,
) {
  return json<{ id: string }>(
    await attendance()[":attendanceId"].restore.$post({
      param: { workspaceId, attendanceId },
      json: { reason },
    }),
  );
}

export async function reviewHours(
  workspaceId: string,
  attendanceIds: string[],
) {
  return json<{ reviewed: string[] }>(
    await attendance().review.$post({
      param: { workspaceId },
      json: { attendanceIds },
    }),
  );
}

export async function exportAttendance(
  workspaceId: string,
  query: InferRequestType<People["attendance.csv"]["$get"]>["query"],
) {
  const response = await people()["attendance.csv"].$get({
    param: { workspaceId },
    query,
  });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return {
    blob: await response.blob(),
    fileName: fileNameFromDisposition(
      response.headers.get("Content-Disposition"),
      `attendance-${query.from}-${query.to}.csv`,
    ),
    truncated: response.headers.get("X-Margaya-Truncated") === "true",
  };
}
