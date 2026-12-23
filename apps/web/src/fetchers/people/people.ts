import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import type { RecordImportReport } from "@/components/record-import/record-import-dialog";
import { csv } from "@/fetchers/lots/lots";
import { json } from "./attendance";

// The directory, profiles, departments, own fields, shifts and absences of
// the People app. A value the reader may not see is null, and `sees` tells
// it from one that isn't filled in.

const api = () => client.people[":workspaceId"];
type Api = ReturnType<typeof api>;
type PersonApi = Api["people"][":userId"];

export type PeopleList = InferResponseType<Api["people"]["$get"], 200>;
export type PersonRow = PeopleList["people"][number];
export type PeopleQuery = Omit<
  InferRequestType<Api["people"]["$get"]>["query"],
  "limit" | "cursor"
>;
export type PersonDetail = InferResponseType<PersonApi["$get"], 200>;
export type PersonFieldValue = PersonDetail["fields"][number];
export type UpdatePersonInput = InferRequestType<PersonApi["$patch"]>["json"];

export type Department = InferResponseType<
  Api["departments"]["$get"],
  200
>["departments"][number];
export type DepartmentInput = InferRequestType<
  Api["departments"]["$post"]
>["json"];
export type PersonField = InferResponseType<
  Api["fields"]["$get"],
  200
>["fields"][number];
export type PersonFieldInput = InferRequestType<Api["fields"]["$post"]>["json"];
export type Shift = InferResponseType<
  Api["shifts"]["$get"],
  200
>["shifts"][number];
export type ShiftInput = InferRequestType<Api["shifts"]["$post"]>["json"];
export type WorkCenterShifts = InferResponseType<
  Api["work-center-shifts"]["$get"],
  200
>["workCenters"][number];

export type AbsenceList = InferResponseType<Api["absences"]["$get"], 200>;
export type Absence = AbsenceList["absences"][number];
export type Overtime = AbsenceList["overtime"][number];
export type AbsenceQuery = InferRequestType<Api["absences"]["$get"]>["query"];
export type CreateAbsenceInput = InferRequestType<
  Api["absences"]["$post"]
>["json"];
export type UpdateAbsenceInput = InferRequestType<
  Api["absences"][":absenceId"]["$patch"]
>["json"];
export type AbsenceKind = CreateAbsenceInput["kind"];

export type PeopleSettings = InferResponseType<Api["settings"]["$get"], 200>;
export type PeopleSettingsInput = InferRequestType<
  Api["settings"]["$patch"]
>["json"];

export async function listPeople(
  workspaceId: string,
  query: PeopleQuery,
  cursor?: string,
  limit?: number,
) {
  return json<PeopleList>(
    await api().people.$get({
      param: { workspaceId },
      query: {
        ...query,
        ...(cursor ? { cursor } : {}),
        ...(limit ? { limit: String(limit) } : {}),
      },
    }),
  );
}

export async function exportPeople(workspaceId: string, query: PeopleQuery) {
  return csv(await api().people.export.$get({ param: { workspaceId }, query }));
}

export async function importPeople(
  workspaceId: string,
  input: { csv: string; dryRun: boolean },
) {
  return json<RecordImportReport>(
    await api().people.import.$post({ param: { workspaceId }, json: input }),
  );
}

export async function getPerson(workspaceId: string, userId: string) {
  return json<PersonDetail>(
    await api().people[":userId"].$get({ param: { workspaceId, userId } }),
  );
}

export async function updatePerson(
  workspaceId: string,
  userId: string,
  input: UpdatePersonInput,
) {
  return json<PersonDetail>(
    await api().people[":userId"].$patch({
      param: { workspaceId, userId },
      json: input,
    }),
  );
}

export async function listDepartments(workspaceId: string) {
  const { departments } = await json<{ departments: Department[] }>(
    await api().departments.$get({ param: { workspaceId } }),
  );
  return departments;
}

export async function saveDepartment(
  workspaceId: string,
  id: string | null,
  input: DepartmentInput,
) {
  return json<{ id: string }>(
    id
      ? await api().departments[":departmentId"].$patch({
          param: { workspaceId, departmentId: id },
          json: input,
        })
      : await api().departments.$post({ param: { workspaceId }, json: input }),
  );
}

export async function deleteDepartment(workspaceId: string, id: string) {
  return json(
    await api().departments[":departmentId"].$delete({
      param: { workspaceId, departmentId: id },
    }),
  );
}

export async function listPersonFields(workspaceId: string) {
  const { fields } = await json<{ fields: PersonField[] }>(
    await api().fields.$get({ param: { workspaceId } }),
  );
  return fields;
}

export async function savePersonField(
  workspaceId: string,
  id: string | null,
  input: PersonFieldInput,
) {
  return json<{ id: string }>(
    id
      ? await api().fields[":fieldId"].$patch({
          param: { workspaceId, fieldId: id },
          json: input,
        })
      : await api().fields.$post({ param: { workspaceId }, json: input }),
  );
}

export async function deletePersonField(workspaceId: string, id: string) {
  return json(
    await api().fields[":fieldId"].$delete({
      param: { workspaceId, fieldId: id },
    }),
  );
}

export async function listShifts(workspaceId: string) {
  const { shifts } = await json<{ shifts: Shift[] }>(
    await api().shifts.$get({ param: { workspaceId } }),
  );
  return shifts;
}

/** Creates one (every field) or changes some fields of one. */
export async function saveShift(
  workspaceId: string,
  id: string | null,
  input: Partial<ShiftInput>,
) {
  return json<{ id: string }>(
    id
      ? await api().shifts[":shiftId"].$patch({
          param: { workspaceId, shiftId: id },
          json: input,
        })
      : await api().shifts.$post({
          param: { workspaceId },
          json: input as ShiftInput,
        }),
  );
}

export async function deleteShift(workspaceId: string, id: string) {
  return json(
    await api().shifts[":shiftId"].$delete({
      param: { workspaceId, shiftId: id },
    }),
  );
}

export async function listWorkCenterShifts(workspaceId: string) {
  const { workCenters } = await json<{ workCenters: WorkCenterShifts[] }>(
    await api()["work-center-shifts"].$get({ param: { workspaceId } }),
  );
  return workCenters;
}

export async function setWorkCenterShifts(
  workspaceId: string,
  workCenterId: string,
  shiftIds: string[],
) {
  return json(
    await api()["work-center-shifts"][":workCenterId"].$put({
      param: { workspaceId, workCenterId },
      json: { shiftIds },
    }),
  );
}

export async function listAbsences(workspaceId: string, query: AbsenceQuery) {
  return json<AbsenceList>(
    await api().absences.$get({ param: { workspaceId }, query }),
  );
}

export async function createAbsence(
  workspaceId: string,
  input: CreateAbsenceInput,
) {
  return json<{ id: string }>(
    await api().absences.$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateAbsence(
  workspaceId: string,
  absenceId: string,
  input: UpdateAbsenceInput,
) {
  return json<{ id: string }>(
    await api().absences[":absenceId"].$patch({
      param: { workspaceId, absenceId },
      json: input,
    }),
  );
}

export async function deleteAbsence(workspaceId: string, absenceId: string) {
  return json(
    await api().absences[":absenceId"].$delete({
      param: { workspaceId, absenceId },
    }),
  );
}

export async function getPeopleSettings(workspaceId: string) {
  return json<PeopleSettings>(
    await api().settings.$get({ param: { workspaceId } }),
  );
}

export async function updatePeopleSettings(
  workspaceId: string,
  input: PeopleSettingsInput,
) {
  return json<PeopleSettings>(
    await api().settings.$patch({ param: { workspaceId }, json: input }),
  );
}
