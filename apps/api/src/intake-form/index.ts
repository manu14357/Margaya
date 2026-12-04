import { requireIntakeFeatureForProject } from "../intake/access";
import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
  responseTimestamp,
  z,
} from "../openapi";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  createPreset,
  deletePreset,
  listPresets,
  MAX_PRESET_NAME,
  updatePreset,
} from "./presets";
import {
  FIELD_MODES,
  getFormSettings,
  MAX_FORM_CONFIRMATION,
  MAX_FORM_CUSTOM_FIELDS,
  MAX_FORM_INTRO,
  MAX_FORM_TITLE,
  rotateFormLink,
  updateFormSettings,
} from "./service";
import "./subscribers";

// Request form settings (#8, tag "Request forms"). They need project:share,
// like publishing a board, and the project's Intake feature.

const TAGS = ["Request forms"];
const PROJECT_NOT_FOUND = "Project not found";
const FORBIDDEN =
  "No workspace access, missing project:share, or the Intake feature is off";

const middleware = [
  workspaceAccess.fromProject("projectId", {
    notFoundMessage: PROJECT_NOT_FOUND,
  }),
  requireWorkspacePermission({ project: ["share"] }),
  requireIntakeFeatureForProject,
] as const;

const projectIdParam = z.object({ projectId: z.string() });
const fieldMode = z.enum(FIELD_MODES);

const formSettingsSchema = z
  .object({
    projectId: z.string(),
    enabled: z.boolean(),
    path: z.string().nullable().openapi({
      description:
        "The form's path on the web app (/request-form/<token>); null until first saved.",
    }),
    title: z.string().nullable(),
    intro: z.string().nullable(),
    descriptionField: fieldMode,
    emailField: fieldMode,
    nameField: fieldMode,
    customFieldIds: z.array(z.string()),
    confirmationMessage: z.string().nullable(),
    photoField: fieldMode.openapi({
      description:
        "Photos and PDFs on the form (at most 5, each up to 10 MB). Has no effect while filesAvailable is false.",
    }),
    publicSharingAllowed: z.boolean().openapi({
      description: "False while the server turns public sharing off.",
    }),
    filesAvailable: z.boolean().openapi({
      description:
        "False when the server has no file storage, so the form can't take photos.",
    }),
    reporterEmailAvailable: z.boolean().openapi({
      description:
        "False when the server can't send email, so reporters get a status link but no status emails.",
    }),
  })
  .openapi("IntakeFormSettings");

const presetSchema = z
  .object({
    id: z.string(),
    name: z.string().openapi({
      description: "The label's title line, also shown on the form.",
    }),
    values: z.record(z.string(), z.string()).openapi({
      description: "Prefilled values by custom field id.",
    }),
    lockedFieldIds: z.array(z.string()).openapi({
      description: "Prefilled fields the reporter can't change.",
    }),
    path: z.string().openapi({
      description:
        "The prefilled form's path on the web app (/request-form/<token>?preset=<id>).",
    }),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("IntakeFormPreset");

const presetBody = z
  .object({
    name: z.string().min(1).max(MAX_PRESET_NAME),
    values: z
      .record(z.string().max(64), z.string().max(2_000))
      .refine(
        (record) => Object.keys(record).length <= MAX_FORM_CUSTOM_FIELDS,
        {
          message: "At most 20 fields",
        },
      )
      .openapi({
        description:
          "Values for some of the form's custom fields, checked like a submission.",
      }),
    lockedFieldIds: z
      .array(z.string().max(64))
      .max(MAX_FORM_CUSTOM_FIELDS)
      .default([])
      .openapi({ description: "Prefilled fields the reporter can't change." }),
  })
  .strict()
  .openapi("CreateIntakeFormPreset");

const presetPatchBody = z
  .object({
    name: z.string().min(1).max(MAX_PRESET_NAME).optional(),
    values: z
      .record(z.string().max(64), z.string().max(2_000))
      .refine(
        (record) => Object.keys(record).length <= MAX_FORM_CUSTOM_FIELDS,
        {
          message: "At most 20 fields",
        },
      )
      .optional(),
    lockedFieldIds: z
      .array(z.string().max(64))
      .max(MAX_FORM_CUSTOM_FIELDS)
      .optional(),
  })
  .strict()
  .openapi("UpdateIntakeFormPreset");

const presetParams = z.object({
  projectId: z.string(),
  presetId: z.string().max(64),
});

const updateFormBody = z
  .object({
    enabled: z.boolean().optional(),
    title: z.string().max(MAX_FORM_TITLE).nullable().optional(),
    intro: z.string().max(MAX_FORM_INTRO).nullable().optional(),
    descriptionField: fieldMode.optional(),
    emailField: fieldMode.optional(),
    nameField: fieldMode.optional(),
    customFieldIds: z
      .array(z.string().max(64))
      .max(MAX_FORM_CUSTOM_FIELDS)
      .optional()
      .openapi({
        description:
          "The project's custom fields the form asks for, in order. Their names and options become public.",
      }),
    confirmationMessage: z
      .string()
      .max(MAX_FORM_CONFIRMATION)
      .nullable()
      .optional(),
    photoField: fieldMode.optional().openapi({
      description: "Photos and PDFs on the form: off, optional or required.",
    }),
  })
  .strict()
  .openapi("UpdateIntakeFormSettings");

const getRoute = createRoute({
  method: "get",
  operationId: "getIntakeFormSettings",
  path: "/project/{projectId}",
  tags: TAGS,
  summary: "Get request form settings",
  description: "The project's public request form: its link, fields and copy.",
  middleware: [...middleware] as const,
  request: { params: projectIdParam },
  responses: {
    200: jsonResponse("The form", formSettingsSchema),
    403: errorResponse(FORBIDDEN),
    404: errorResponse(PROJECT_NOT_FOUND),
  },
});

const updateRoute = createRoute({
  method: "put",
  operationId: "updateIntakeFormSettings",
  path: "/project/{projectId}",
  tags: TAGS,
  summary: "Update request form settings",
  description:
    "Open or close the form and choose its fields and copy. The first save creates the link.",
  middleware: [...middleware] as const,
  request: {
    params: projectIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateFormBody } },
    },
  },
  responses: {
    200: jsonResponse("The form", formSettingsSchema),
    400: errorResponse("Invalid body, or a custom field of another project"),
    403: errorResponse(FORBIDDEN),
    404: errorResponse(PROJECT_NOT_FOUND),
    409: errorResponse("Public sharing is turned off on this server"),
  },
});

const rotateRoute = createRoute({
  method: "post",
  operationId: "rotateIntakeFormLink",
  path: "/project/{projectId}/rotate",
  tags: TAGS,
  summary: "Change the form link",
  description: "Give the form a new link; the old one stops working.",
  middleware: [...middleware] as const,
  request: { params: projectIdParam },
  responses: {
    200: jsonResponse("The form", formSettingsSchema),
    403: errorResponse(FORBIDDEN),
    404: errorResponse("Project not found, or the form isn't set up"),
  },
});

const PRESET_404 = "Project or prefilled link not found";

const listPresetsRoute = createRoute({
  method: "get",
  operationId: "listIntakeFormPresets",
  path: "/project/{projectId}/presets",
  tags: TAGS,
  summary: "List prefilled form links",
  description:
    "The form's prefilled links (for QR labels), by name. Empty until the form is saved.",
  middleware: [...middleware] as const,
  request: { params: projectIdParam },
  responses: {
    200: jsonResponse(
      "The prefilled links",
      z.object({ presets: z.array(presetSchema) }),
    ),
    403: errorResponse(FORBIDDEN),
    404: errorResponse(PROJECT_NOT_FOUND),
  },
});

const createPresetRoute = createRoute({
  method: "post",
  operationId: "createIntakeFormPreset",
  path: "/project/{projectId}/presets",
  tags: TAGS,
  summary: "Add a prefilled form link",
  description:
    "A link that opens the form with some custom fields filled in and, optionally, locked: for example a QR label on a machine that fills in its name. Values must fit the form's fields; locked values are enforced on submit. At most 500 per form.",
  middleware: [...middleware] as const,
  request: {
    params: projectIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: presetBody } },
    },
  },
  responses: {
    200: jsonResponse("The prefilled link", presetSchema),
    400: errorResponse(
      "A field not on the form, an invalid value, a locked field without a value, or too many links",
    ),
    403: errorResponse(FORBIDDEN),
    404: errorResponse("Project not found, or the form isn't saved yet"),
  },
});

const updatePresetRoute = createRoute({
  method: "patch",
  operationId: "updateIntakeFormPreset",
  path: "/project/{projectId}/presets/{presetId}",
  tags: TAGS,
  summary: "Change a prefilled form link",
  description:
    "Rename it or change its values and locks. The link itself stays the same, so printed labels keep working.",
  middleware: [...middleware] as const,
  request: {
    params: presetParams,
    body: {
      required: true,
      content: { "application/json": { schema: presetPatchBody } },
    },
  },
  responses: {
    200: jsonResponse("The prefilled link", presetSchema),
    400: errorResponse("A field not on the form or an invalid value"),
    403: errorResponse(FORBIDDEN),
    404: errorResponse(PRESET_404),
  },
});

const deletePresetRoute = createRoute({
  method: "delete",
  operationId: "deleteIntakeFormPreset",
  path: "/project/{projectId}/presets/{presetId}",
  tags: TAGS,
  summary: "Delete a prefilled form link",
  description:
    "Its labels then open the plain form, with nothing filled in or locked.",
  middleware: [...middleware] as const,
  request: { params: presetParams },
  responses: {
    200: jsonResponse("Deleted", z.object({ id: z.string() })),
    403: errorResponse(FORBIDDEN),
    404: errorResponse(PRESET_404),
  },
});

const intakeForm = apiRouter()
  .openapi(getRoute, async (c) =>
    c.json(await getFormSettings(c.req.valid("param").projectId), 200),
  )
  .openapi(updateRoute, async (c) =>
    c.json(
      await updateFormSettings(
        c.req.valid("param").projectId,
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(rotateRoute, async (c) =>
    c.json(await rotateFormLink(c.req.valid("param").projectId), 200),
  )
  .openapi(listPresetsRoute, async (c) =>
    c.json({ presets: await listPresets(c.req.valid("param").projectId) }, 200),
  )
  .openapi(createPresetRoute, async (c) =>
    c.json(
      await createPreset(
        c.req.valid("param").projectId,
        c.get("userId"),
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(updatePresetRoute, async (c) => {
    const { projectId, presetId } = c.req.valid("param");
    return c.json(
      await updatePreset(projectId, presetId, c.req.valid("json")),
      200,
    );
  })
  .openapi(deletePresetRoute, async (c) => {
    const { projectId, presetId } = c.req.valid("param");
    return c.json(await deletePreset(projectId, presetId), 200);
  });

export default intakeForm;
