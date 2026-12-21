import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { csvFile } from "../lot/csv-file";
import {
  type ApiKey,
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { recordImportReportSchema } from "../record-import";
import { boundedRequestBody } from "../utils/bounded-request-body";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { canSeeMemberEmails } from "../workspace/member-emails";
import {
  ABSENCE_NOT_FOUND,
  createAbsence,
  deleteAbsence,
  listAbsences,
  updateAbsence,
} from "./absences";
import { peopleReader } from "./access";
import { exportPeople, importPeople } from "./csv";
import {
  createDepartment,
  DEPARTMENT_NOT_FOUND,
  type DepartmentInput,
  deleteDepartment,
  listDepartments,
  updateDepartment,
} from "./departments";
import {
  createMemberField,
  deleteMemberField,
  FIELD_NOT_FOUND,
  listMemberFields,
  updateMemberField,
} from "./fields";
import { requirePeopleApp } from "./platform";
import { listPeople, personDetail, updateProfile } from "./profiles";
import {
  absenceListSchema,
  absenceSchema,
  createdSchema,
  deletedSchema,
  departmentListSchema,
  memberFieldListSchema,
  peopleListSchema,
  peopleSettingsSchema,
  personDetailSchema,
  shiftListSchema,
  workCenterShiftListSchema,
} from "./response";
import {
  absenceParam,
  createAbsenceBody,
  createDepartmentBody,
  createFieldBody,
  createShiftBody,
  departmentParam,
  exportPeopleQuery,
  fieldParam,
  importBody,
  listAbsencesQuery,
  listPeopleQuery,
  personParam,
  shiftParam,
  updateAbsenceBody,
  updateDepartmentBody,
  updateFieldBody,
  updateProfileBody,
  updateSettingsBody,
  updateShiftBody,
  workCenterParam,
  workCenterShiftsBody,
  workspaceParam,
} from "./schema";
import { loadPeopleSettings, updatePeopleSettings } from "./settings";
import {
  createShift,
  deleteShift,
  listShifts,
  listWorkCenterShifts,
  SHIFT_NOT_FOUND,
  setWorkCenterShifts,
  updateShift,
  WORK_CENTER_NOT_FOUND,
} from "./shifts";
import { MAX_IMPORT_BYTES, PERSON_NOT_FOUND } from "./types";
import "./audit";
import "./records";
import contractorRoutes from "../contractor";
import suggestionRoutes from "../suggestion";

// The directory, profiles, departments, custom fields, shifts, days away and
// the settings of the People app. Mounted under /people. Every route needs
// the People app on. Who sees which field of a person is in access.ts.

const TAGS = ["People"];
type Variables = BaseVariables & { workspaceId: string };

const access = (permission: Record<string, string[]>) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  requirePeopleApp(),
];

/**
 * A person always reaches their own page and days, whatever their role says
 * about other people. An API key still needs its scope.
 */
export async function ownOrPeopleRead(c: Context, next: Next) {
  const scope = (c.get("apiKey") as ApiKey | undefined)?.permissions;
  const inScope = !scope || scope.people?.includes("read");
  const own = c.req.param("userId") ?? c.req.query("userId");
  if (inScope && own && own === c.get("userId")) return next();
  return requireWorkspacePermission({ people: ["read"] })(c, next);
}
const personAccess = [
  workspaceAccess.fromParam(),
  ownOrPeopleRead,
  requirePeopleApp(),
];

/**
 * What people may write about themselves and their own people needs no
 * permission, so a key made for something else has to be stopped here.
 */
async function keyMayUpdate(c: Context, next: Next) {
  const scope = (c.get("apiKey") as ApiKey | undefined)?.permissions;
  if (scope && !scope.people?.includes("update")) {
    throw new HTTPException(403, { message: "Insufficient permissions" });
  }
  return next();
}
const ownWrite = [
  workspaceAccess.fromParam(),
  keyMayUpdate,
  requirePeopleApp(),
];

const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const denied = (permission: string) =>
  errorResponse(
    `Missing ${permission}, or the People app is off in this workspace`,
  );
const invalid = errorResponse("An invalid field");
const READ = { people: ["read"] };
const UPDATE = { people: ["update"] };

const callerOf = (c: Context) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
});

// --- the directory ----------------------------------------------------------

const listRoute = createRoute({
  method: "get",
  operationId: "listPeople",
  path: "/{workspaceId}/people",
  tags: TAGS,
  summary: "List people",
  description:
    "The members of the workspace as colleagues, by name, 50 a page by default: title, department, manager, site, shift and whether they are away today. Guests and AI agents are not in it. Holds no private field. Needs people:read.",
  middleware: access(READ),
  request: { params: workspaceParam, query: listPeopleQuery },
  responses: {
    200: jsonResponse("A page of people", peopleListSchema),
    400: errorResponse("An invalid filter or cursor"),
    403: denied("people:read"),
  },
});

const exportRoute = createRoute({
  method: "get",
  operationId: "exportPeople",
  path: "/{workspaceId}/people/export",
  tags: TAGS,
  summary: "Export people as CSV",
  description:
    "Every person the filters match, with the columns the import reads, custom fields included. Holds no private notes. Needs people:update.",
  middleware: access(UPDATE),
  request: { params: workspaceParam, query: exportPeopleQuery },
  responses: {
    200: {
      description: "The CSV file",
      content: { "text/csv": { schema: { type: "string" as const } } },
    },
    403: denied("people:update"),
  },
});

const importRoute = createRoute({
  method: "post",
  operationId: "importPeople",
  path: "/{workspaceId}/people/import",
  tags: TAGS,
  summary: "Import people data from CSV",
  description:
    "Columns as the export. A row names a member by email, or by employee number; the import never invites anybody. A blank cell clears nothing. The whole file is checked first and nothing is written while any row has a problem; dryRun only reports. Needs people:update.",
  middleware: [
    workspaceAccess.fromParam(),
    boundedRequestBody(MAX_IMPORT_BYTES * 2 + 4096),
    requireWorkspacePermission(UPDATE),
    requirePeopleApp(),
  ] as const,
  request: { params: workspaceParam, body: json(importBody) },
  responses: {
    200: jsonResponse(
      "What was, or would be, written",
      recordImportReportSchema,
    ),
    403: denied("people:update"),
    413: errorResponse("The file is too large"),
  },
});

const getRoute = createRoute({
  method: "get",
  operationId: "getPerson",
  path: "/{workspaceId}/people/{userId}",
  tags: TAGS,
  summary: "Get a person",
  description:
    "A person's profile. Employee number, start date and weekly hours are for the person, their managers and people:update; private notes and private fields for people:update only. Needs people:read, except for the caller's own.",
  middleware: personAccess,
  request: { params: personParam },
  responses: {
    200: jsonResponse("The person", personDetailSchema),
    403: denied("people:read"),
    404: errorResponse(PERSON_NOT_FOUND),
  },
});

const updateRoute = createRoute({
  method: "patch",
  operationId: "updatePerson",
  path: "/{workspaceId}/people/{userId}",
  tags: TAGS,
  summary: "Update a person's profile",
  description:
    "Changes the fields sent. A manager who already works for this person is refused (422). Without people:update a person can change only their own phone number and the fields open to them.",
  middleware: ownWrite,
  request: { params: personParam, body: json(updateProfileBody) },
  responses: {
    200: jsonResponse("The person", personDetailSchema),
    400: invalid,
    403: denied("people:update"),
    404: errorResponse("The person, or something named, was not found"),
    409: errorResponse("Another person already has this employee number"),
    422: errorResponse("The person would be their own manager"),
  },
});

// --- departments ------------------------------------------------------------

const listDepartmentsRoute = createRoute({
  method: "get",
  operationId: "listDepartments",
  path: "/{workspaceId}/departments",
  tags: TAGS,
  summary: "List departments",
  description:
    "Every department with its lead and how many people are in it. parentId is the department it is inside. Needs people:read.",
  middleware: access(READ),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The departments", departmentListSchema),
    403: denied("people:read"),
  },
});

const createDepartmentRoute = createRoute({
  method: "post",
  operationId: "createDepartment",
  path: "/{workspaceId}/departments",
  tags: TAGS,
  summary: "Create a department",
  description: "Needs people:update.",
  middleware: access(UPDATE),
  request: { params: workspaceParam, body: json(createDepartmentBody) },
  responses: {
    200: jsonResponse("The new department", createdSchema),
    400: invalid,
    403: denied("people:update"),
    404: errorResponse("The department above it or the lead was not found"),
    409: errorResponse("The name is taken"),
    422: errorResponse("The workspace has as many departments as it can"),
  },
});

const updateDepartmentRoute = createRoute({
  method: "patch",
  operationId: "updateDepartment",
  path: "/{workspaceId}/departments/{departmentId}",
  tags: TAGS,
  summary: "Update a department",
  description:
    "Changes its name, its lead or the department it is inside. Needs people:update.",
  middleware: access(UPDATE),
  request: { params: departmentParam, body: json(updateDepartmentBody) },
  responses: {
    200: jsonResponse("The department", createdSchema),
    400: invalid,
    403: denied("people:update"),
    404: errorResponse(DEPARTMENT_NOT_FOUND),
    409: errorResponse("The name is taken"),
    422: errorResponse("The department would be inside itself"),
  },
});

const deleteDepartmentRoute = createRoute({
  method: "delete",
  operationId: "deleteDepartment",
  path: "/{workspaceId}/departments/{departmentId}",
  tags: TAGS,
  summary: "Delete a department",
  description:
    "Refused (409) while people or departments are in it, or an approval policy names it. Needs people:update.",
  middleware: access(UPDATE),
  request: { params: departmentParam },
  responses: {
    200: jsonResponse("The department was deleted", deletedSchema),
    403: denied("people:update"),
    404: errorResponse(DEPARTMENT_NOT_FOUND),
    409: errorResponse("The department is in use"),
  },
});

// --- custom fields ----------------------------------------------------------

const listFieldsRoute = createRoute({
  method: "get",
  operationId: "listPersonFields",
  path: "/{workspaceId}/fields",
  tags: TAGS,
  summary: "List custom fields of people",
  description:
    "The fields a workspace keeps about its people. Private ones are listed for people:update only. Needs people:read.",
  middleware: access(READ),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The fields", memberFieldListSchema),
    403: denied("people:read"),
  },
});

const createFieldRoute = createRoute({
  method: "post",
  operationId: "createPersonField",
  path: "/{workspaceId}/fields",
  tags: TAGS,
  summary: "Add a custom field of people",
  description: "Needs people:update.",
  middleware: access(UPDATE),
  request: { params: workspaceParam, body: json(createFieldBody) },
  responses: {
    200: jsonResponse("The new field", createdSchema),
    400: invalid,
    403: denied("people:update"),
    409: errorResponse("The name is taken"),
    422: errorResponse("The workspace has as many fields as it can"),
  },
});

const updateFieldRoute = createRoute({
  method: "patch",
  operationId: "updatePersonField",
  path: "/{workspaceId}/fields/{fieldId}",
  tags: TAGS,
  summary: "Update a custom field of people",
  description:
    "The type, and an option somebody has, stay once values exist (422). Needs people:update.",
  middleware: access(UPDATE),
  request: { params: fieldParam, body: json(updateFieldBody) },
  responses: {
    200: jsonResponse("The field", createdSchema),
    400: invalid,
    403: denied("people:update"),
    404: errorResponse(FIELD_NOT_FOUND),
    409: errorResponse("The name is taken"),
    422: errorResponse("People have values that would no longer fit"),
  },
});

const deleteFieldRoute = createRoute({
  method: "delete",
  operationId: "deletePersonField",
  path: "/{workspaceId}/fields/{fieldId}",
  tags: TAGS,
  summary: "Delete a custom field of people",
  description: "Its value goes from every profile. Needs people:update.",
  middleware: access(UPDATE),
  request: { params: fieldParam },
  responses: {
    200: jsonResponse("The field was deleted", deletedSchema),
    403: denied("people:update"),
    404: errorResponse(FIELD_NOT_FOUND),
  },
});

// --- shifts -----------------------------------------------------------------

const listShiftsRoute = createRoute({
  method: "get",
  operationId: "listShifts",
  path: "/{workspaceId}/shifts",
  tags: TAGS,
  summary: "List shifts",
  description:
    "Plain start and end times on chosen weekdays. An end at or before the start is on the next day. Needs people:read.",
  middleware: access(READ),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The shifts", shiftListSchema),
    403: denied("people:read"),
  },
});

const createShiftRoute = createRoute({
  method: "post",
  operationId: "createShift",
  path: "/{workspaceId}/shifts",
  tags: TAGS,
  summary: "Create a shift",
  description: "Needs people:update.",
  middleware: access(UPDATE),
  request: { params: workspaceParam, body: json(createShiftBody) },
  responses: {
    200: jsonResponse("The new shift", createdSchema),
    400: invalid,
    403: denied("people:update"),
    404: errorResponse("Site not found"),
    409: errorResponse("The name is taken at this site"),
    422: errorResponse("The break is longer than the shift"),
  },
});

const updateShiftRoute = createRoute({
  method: "patch",
  operationId: "updateShift",
  path: "/{workspaceId}/shifts/{shiftId}",
  tags: TAGS,
  summary: "Update a shift",
  description:
    "Changes the fields sent. Moved to another site, it leaves the work centers of the old one. Needs people:update.",
  middleware: access(UPDATE),
  request: { params: shiftParam, body: json(updateShiftBody) },
  responses: {
    200: jsonResponse("The shift", createdSchema),
    400: invalid,
    403: denied("people:update"),
    404: errorResponse(SHIFT_NOT_FOUND),
    409: errorResponse("The name is taken at this site"),
    422: errorResponse("The break is longer than the shift"),
  },
});

const deleteShiftRoute = createRoute({
  method: "delete",
  operationId: "deleteShift",
  path: "/{workspaceId}/shifts/{shiftId}",
  tags: TAGS,
  summary: "Delete a shift",
  description:
    "Refused (409) while people, work centers or plans use it: turn it off instead. Needs people:update.",
  middleware: access(UPDATE),
  request: { params: shiftParam },
  responses: {
    200: jsonResponse("The shift was deleted", deletedSchema),
    403: denied("people:update"),
    404: errorResponse(SHIFT_NOT_FOUND),
    409: errorResponse("The shift is in use"),
  },
});

const listWorkCenterShiftsRoute = createRoute({
  method: "get",
  operationId: "listWorkCenterShifts",
  path: "/{workspaceId}/work-center-shifts",
  tags: TAGS,
  summary: "List the shifts of work centers",
  description:
    "Each active work center with the shifts it runs; none means every shift of its site. Needs people:read.",
  middleware: access(READ),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The work centers", workCenterShiftListSchema),
    403: denied("people:read"),
  },
});

/** Both the people office and whoever keeps the calendars set these. */
async function peopleOrCalendar(c: Context, next: Next) {
  if (await hasWorkspacePermission(c, UPDATE)) return next();
  return requireWorkspacePermission({ calendar: ["manage"] })(c, next);
}

const setWorkCenterShiftsRoute = createRoute({
  method: "put",
  operationId: "setWorkCenterShifts",
  path: "/{workspaceId}/work-center-shifts/{workCenterId}",
  tags: TAGS,
  summary: "Set the shifts of a work center",
  description:
    "Only shifts of its own site, or of every site. Needs people:update or calendar:manage.",
  middleware: [
    workspaceAccess.fromParam(),
    peopleOrCalendar,
    requirePeopleApp(),
  ],
  request: { params: workCenterParam, body: json(workCenterShiftsBody) },
  responses: {
    200: jsonResponse("The work centers", workCenterShiftListSchema),
    403: denied("people:update or calendar:manage"),
    404: errorResponse(WORK_CENTER_NOT_FOUND),
    422: errorResponse("A shift of another site"),
  },
});

// --- days away --------------------------------------------------------------

const listAbsencesRoute = createRoute({
  method: "get",
  operationId: "listAbsences",
  path: "/{workspaceId}/absences",
  tags: TAGS,
  summary: "List who is away",
  description:
    "Days away between two days, with planned overtime when Scheduling is on. Everyone sees who and when; the kind and the note are null except for the person, their managers and people:update. Needs people:read, except for the caller's own.",
  middleware: personAccess,
  request: { params: workspaceParam, query: listAbsencesQuery },
  responses: {
    200: jsonResponse("Days away and overtime", absenceListSchema),
    400: errorResponse("An invalid filter"),
    403: denied("people:read"),
  },
});

const createAbsenceRoute = createRoute({
  method: "post",
  operationId: "createAbsence",
  path: "/{workspaceId}/absences",
  tags: TAGS,
  summary: "Add days away",
  description:
    "For the caller, for someone they manage, or for anybody with people:update. Days already away are refused (409).",
  middleware: ownWrite,
  request: { params: workspaceParam, body: json(createAbsenceBody) },
  responses: {
    200: jsonResponse("The absence", absenceSchema),
    400: invalid,
    403: denied("people:update"),
    404: errorResponse(PERSON_NOT_FOUND),
    409: errorResponse("Already away then"),
  },
});

const updateAbsenceRoute = createRoute({
  method: "patch",
  operationId: "updateAbsence",
  path: "/{workspaceId}/absences/{absenceId}",
  tags: TAGS,
  summary: "Change days away",
  description: "As adding them.",
  middleware: ownWrite,
  request: { params: absenceParam, body: json(updateAbsenceBody) },
  responses: {
    200: jsonResponse("The absence", absenceSchema),
    400: invalid,
    403: denied("people:update"),
    404: errorResponse(ABSENCE_NOT_FOUND),
    409: errorResponse("Already away then"),
  },
});

const deleteAbsenceRoute = createRoute({
  method: "delete",
  operationId: "deleteAbsence",
  path: "/{workspaceId}/absences/{absenceId}",
  tags: TAGS,
  summary: "Delete days away",
  description: "As adding them.",
  middleware: ownWrite,
  request: { params: absenceParam },
  responses: {
    200: jsonResponse("The absence was deleted", deletedSchema),
    403: denied("people:update"),
    404: errorResponse(ABSENCE_NOT_FOUND),
  },
});

// --- settings ---------------------------------------------------------------

const getSettingsRoute = createRoute({
  method: "get",
  operationId: "getPeopleSettings",
  path: "/{workspaceId}/settings",
  tags: TAGS,
  summary: "Get the People settings",
  description: "Needs people:read.",
  middleware: access(READ),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The settings", peopleSettingsSchema),
    403: denied("people:read"),
  },
});

const updateSettingsRoute = createRoute({
  method: "patch",
  operationId: "updatePeopleSettings",
  path: "/{workspaceId}/settings",
  tags: TAGS,
  summary: "Change the People settings",
  description: "Needs people:update.",
  middleware: access(UPDATE),
  request: { params: workspaceParam, body: json(updateSettingsBody) },
  responses: {
    200: jsonResponse("The settings", peopleSettingsSchema),
    400: invalid,
    403: denied("people:update"),
  },
});

const person = async (c: Context, userId: string) =>
  personDetail(await peopleReader(c), userId, await canSeeMemberEmails(c));

const department = ({
  leadId,
  ...rest
}: {
  name?: string;
  parentId?: string | null;
  leadId?: string | null;
}): Partial<DepartmentInput> => ({
  ...rest,
  ...(leadId !== undefined && { managerId: leadId }),
});

const router = apiRouter<Variables>()
  .openapi(listRoute, async (c) =>
    c.json(
      await listPeople(
        await peopleReader(c),
        c.req.valid("query"),
        await canSeeMemberEmails(c),
      ),
      200,
    ),
  )
  .openapi(exportRoute, async (c) =>
    csvFile(
      "people",
      await exportPeople(
        await peopleReader(c),
        c.req.valid("query"),
        await canSeeMemberEmails(c),
      ),
      false,
    ),
  )
  .openapi(importRoute, async (c) =>
    c.json(await importPeople({ ...callerOf(c), ...c.req.valid("json") }), 200),
  )
  .openapi(getRoute, async (c) =>
    c.json(await person(c, c.req.valid("param").userId), 200),
  )
  .openapi(updateRoute, async (c) => {
    const { userId } = c.req.valid("param");
    await updateProfile(await peopleReader(c), userId, c.req.valid("json"));
    return c.json(await person(c, userId), 200);
  })
  .openapi(listDepartmentsRoute, async (c) =>
    c.json(
      { departments: await listDepartments(c.req.valid("param").workspaceId) },
      200,
    ),
  )
  .openapi(createDepartmentRoute, async (c) => {
    const body = c.req.valid("json");
    const id = await createDepartment(callerOf(c), {
      ...department(body),
      name: body.name,
    });
    return c.json({ id }, 200);
  })
  .openapi(updateDepartmentRoute, async (c) => {
    const { departmentId } = c.req.valid("param");
    await updateDepartment(
      callerOf(c),
      departmentId,
      department(c.req.valid("json")),
    );
    return c.json({ id: departmentId }, 200);
  })
  .openapi(deleteDepartmentRoute, async (c) => {
    await deleteDepartment(callerOf(c), c.req.valid("param").departmentId);
    return c.json({ success: true as const }, 200);
  })
  .openapi(listFieldsRoute, async (c) => {
    const [fields, manages] = await Promise.all([
      listMemberFields(db, c.req.valid("param").workspaceId),
      hasWorkspacePermission(c, UPDATE),
    ]);
    return c.json(
      { fields: fields.filter((field) => manages || !field.isPrivate) },
      200,
    );
  })
  .openapi(createFieldRoute, async (c) =>
    c.json(
      { id: await createMemberField(callerOf(c), c.req.valid("json")) },
      200,
    ),
  )
  .openapi(updateFieldRoute, async (c) => {
    const { fieldId } = c.req.valid("param");
    await updateMemberField(callerOf(c), fieldId, c.req.valid("json"));
    return c.json({ id: fieldId }, 200);
  })
  .openapi(deleteFieldRoute, async (c) => {
    await deleteMemberField(callerOf(c), c.req.valid("param").fieldId);
    return c.json({ success: true as const }, 200);
  })
  .openapi(listShiftsRoute, async (c) =>
    c.json({ shifts: await listShifts(c.req.valid("param").workspaceId) }, 200),
  )
  .openapi(createShiftRoute, async (c) =>
    c.json({ id: await createShift(callerOf(c), c.req.valid("json")) }, 200),
  )
  .openapi(updateShiftRoute, async (c) => {
    const { shiftId } = c.req.valid("param");
    await updateShift(callerOf(c), shiftId, c.req.valid("json"));
    return c.json({ id: shiftId }, 200);
  })
  .openapi(deleteShiftRoute, async (c) => {
    await deleteShift(callerOf(c), c.req.valid("param").shiftId);
    return c.json({ success: true as const }, 200);
  })
  .openapi(listWorkCenterShiftsRoute, async (c) =>
    c.json(
      {
        workCenters: await listWorkCenterShifts(
          c.req.valid("param").workspaceId,
        ),
      },
      200,
    ),
  )
  .openapi(setWorkCenterShiftsRoute, async (c) => {
    const { workspaceId, workCenterId } = c.req.valid("param");
    await setWorkCenterShifts(
      callerOf(c),
      workCenterId,
      c.req.valid("json").shiftIds,
    );
    return c.json(
      { workCenters: await listWorkCenterShifts(workspaceId) },
      200,
    );
  })
  .openapi(listAbsencesRoute, async (c) =>
    c.json(
      await listAbsences(await peopleReader(c), c.req.valid("query")),
      200,
    ),
  )
  .openapi(createAbsenceRoute, async (c) =>
    c.json(
      await createAbsence(await peopleReader(c), c.req.valid("json")),
      200,
    ),
  )
  .openapi(updateAbsenceRoute, async (c) =>
    c.json(
      await updateAbsence(
        await peopleReader(c),
        c.req.valid("param").absenceId,
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(deleteAbsenceRoute, async (c) => {
    await deleteAbsence(await peopleReader(c), c.req.valid("param").absenceId);
    return c.json({ success: true as const }, 200);
  })
  .openapi(getSettingsRoute, async (c) =>
    c.json(await loadPeopleSettings(db, c.req.valid("param").workspaceId), 200),
  )
  .openapi(updateSettingsRoute, async (c) =>
    c.json(await updatePeopleSettings(callerOf(c), c.req.valid("json")), 200),
  )
  // Contractors and partners, and the suggestion box.
  .route("/", contractorRoutes)
  .route("/", suggestionRoutes);

export default router;
