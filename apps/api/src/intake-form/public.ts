import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
  responseTimestamp,
  z,
} from "../openapi";
import { perIpLimit, publicResponseHeaders } from "../public-board/gate";
import { clientIp, PUBLIC_LIMITS } from "../public-board/limits";
import { boundedRequestBody } from "../utils/bounded-request-body";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import { requestIssueMessage } from "../utils/request-issue";
import {
  checkFormFiles,
  formFilesAvailable,
  MAX_FORM_FILES,
  MAX_FORM_UPLOAD_BODY_BYTES,
} from "./files";
import { loadPreset } from "./presets";
import { readReporterStatus } from "./reporter";
import {
  FIELD_MODES,
  FIELD_TYPES,
  MAX_FORM_CUSTOM_FIELDS,
  resolvePublicForm,
  submitPublicForm,
  toPublicForm,
} from "./service";

// The public request form (#8, tag "Request forms"), mounted before the
// app-wide auth middleware: nobody signs in. Answers carry the admin's form
// copy and chosen fields only, never project or workspace data.

const TAGS = ["Request forms"];
const FORM_404 =
  "Unknown or closed form, Intake off, project archived, or public sharing off";
const BODY_LIMIT_BYTES = 64 * 1024;

const LIMITS = {
  ipHour: createRateLimiter({
    name: "public-form-ip",
    windowSeconds: 60 * 60,
    max: 10,
  }),
  ipDay: createRateLimiter({
    name: "public-form-ip-day",
    windowSeconds: 24 * 60 * 60,
    max: 30,
  }),
  formHour: createRateLimiter({
    name: "public-form",
    windowSeconds: 60 * 60,
    max: 100,
  }),
  // Sends with files, on top of the limits above.
  filesIpHour: createRateLimiter({
    name: "public-form-files-ip",
    windowSeconds: 60 * 60,
    max: 5,
  }),
  filesFormDay: createRateLimiter({
    name: "public-form-files",
    windowSeconds: 24 * 60 * 60,
    max: 200,
  }),
};

const tokenParam = z.object({ token: z.string().max(64) });
const fieldMode = z.enum(FIELD_MODES);

const publicFormSchema = z
  .object({
    title: z.string().nullable().openapi({
      description: "Null shows the app's default heading.",
    }),
    intro: z.string().nullable(),
    fields: z.object({
      description: fieldMode,
      email: fieldMode,
      name: fieldMode,
    }),
    customFields: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        type: z.enum(FIELD_TYPES).openapi({
          description:
            "multi_select takes a JSON array of options, url an http or https address, datetime ISO 8601 with an offset.",
        }),
        options: z.array(z.string()).nullable(),
        required: z.boolean(),
      }),
    ),
    confirmationMessage: z.string().nullable(),
    photos: z
      .object({
        mode: fieldMode.openapi({
          description: "off when the form takes no files.",
        }),
        maxFiles: z.number(),
        maxFileBytes: z.number(),
      })
      .openapi({
        description:
          "Photos and PDFs the reporter may add; send them with POST /public-form/{token}/with-files.",
      }),
    reporterUpdates: z.boolean().openapi({
      description:
        "Whether the server can email the reporter when the report is done.",
    }),
    preset: z
      .object({
        name: z.string(),
        values: z.record(z.string(), z.string()),
        lockedFieldIds: z.array(z.string()),
      })
      .nullable()
      .openapi({
        description:
          "The prefilled link's name, values and locked fields, when the `preset` query names one of this form's links; values that no longer fit the form are left out.",
      }),
  })
  .openapi("PublicIntakeForm");

const submissionBody = z
  .object({
    title: z.string().max(2_000),
    description: z.string().max(30_000).optional(),
    email: z.string().max(320).optional(),
    name: z.string().max(500).optional(),
    // Only the form's own fields are read (formCustomFieldValues); a form
    // has at most this many.
    customFields: z
      .record(z.string().max(64), z.string().max(2_000))
      .refine(
        (values) => Object.keys(values).length <= MAX_FORM_CUSTOM_FIELDS,
        `At most ${MAX_FORM_CUSTOM_FIELDS} fields`,
      )
      .optional(),
    website: z.string().max(2_000).optional().openapi({
      description:
        "Leave empty. A spam trap: the web form hides it from people.",
    }),
    elapsedMs: z.number().int().min(0).optional().openapi({
      description:
        "Milliseconds between showing the form and sending it; under two seconds is treated as automated.",
    }),
    preset: z.string().max(64).optional().openapi({
      description:
        "The prefilled link the form was opened with. Its locked values replace whatever is sent for those fields.",
    }),
    wantsUpdates: z.boolean().optional().openapi({
      description:
        "Email the reporter when the report is accepted, declined, done or closed. Uses `email`, or `updatesEmail` when the form doesn't ask for an email. The address isn't confirmed, so the emails hold the status and the status link but not the team's note, and one address can ask for updates on at most 10 requests a day (400 past that).",
    }),
    updatesEmail: z.string().max(320).optional().openapi({
      description:
        "Where status emails go when the form has no email field. Triagers don't see it.",
    }),
    locale: z.string().max(35).optional().openapi({
      description: "The reporter's language (BCP 47), for status emails.",
    }),
  })
  .openapi("PublicIntakeFormSubmission");

const submissionResultSchema = z
  .object({
    confirmationMessage: z.string().nullable(),
    statusPath: z.string().nullable().openapi({
      description:
        "The reporter's private status link (/request-status/<token>) on the web app: it shows the status and the team's note only.",
    }),
    filesSaved: z.number().openapi({
      description:
        "How many files were stored; fewer than sent when storage failed for some.",
    }),
  })
  .openapi("PublicIntakeFormResult");

const reporterStatusSchema = z
  .object({
    state: z
      .enum(["received", "accepted", "done", "closed", "declined", "duplicate"])
      .openapi({
        description:
          "received: waiting for the team. accepted: being worked on. done, closed, declined, duplicate: finished.",
      }),
    note: z.string().nullable().openapi({
      description:
        "The team's note for the reporter, or the reason given when declining.",
    }),
    submittedAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("PublicIntakeReporterStatus");

function submitLimits(withFiles = false): MiddlewareHandler {
  return async (c, next) => {
    const ip = clientIp(c);
    const token = c.req.param("token") ?? "";
    await enforceRateLimits([
      [LIMITS.ipHour, ip],
      [LIMITS.ipDay, ip],
      [LIMITS.formHour, token],
      ...(withFiles
        ? [
            [LIMITS.filesIpHour, ip] as [typeof LIMITS.ipHour, string],
            [LIMITS.filesFormDay, token] as [typeof LIMITS.ipHour, string],
          ]
        : []),
    ]);
    return next();
  };
}

const getFormRoute = createRoute({
  method: "get",
  operationId: "getPublicIntakeForm",
  path: "/{token}",
  tags: TAGS,
  summary: "Get a request form",
  description:
    "The form's heading, introduction, fields and confirmation. Works without signing in.",
  security: [],
  middleware: [publicResponseHeaders(), perIpLimit(PUBLIC_LIMITS.read)],
  request: {
    params: tokenParam,
    query: z.object({
      preset: z.string().max(64).optional().openapi({
        description:
          "A prefilled link of this form (from a QR label). Unknown ids are ignored.",
      }),
    }),
  },
  responses: {
    200: jsonResponse("The form", publicFormSchema),
    404: errorResponse(FORM_404),
    429: errorResponse("Too many requests; see Retry-After"),
  },
});

const submitFormRoute = createRoute({
  method: "post",
  operationId: "submitPublicIntakeForm",
  path: "/{token}",
  tags: TAGS,
  summary: "Send a request",
  description:
    "Files a request into the project's intake with source form. Limited to 10 an hour and 30 a day per IP address, and 100 an hour per form. Works without signing in; the answer holds only the confirmation message.",
  security: [],
  middleware: [
    publicResponseHeaders(),
    perIpLimit(PUBLIC_LIMITS.write),
    boundedRequestBody(BODY_LIMIT_BYTES),
    submitLimits(),
  ],
  request: {
    params: tokenParam,
    body: {
      required: true,
      content: { "application/json": { schema: submissionBody } },
    },
  },
  responses: {
    200: jsonResponse("Sent", submissionResultSchema),
    400: errorResponse("A missing or invalid field"),
    404: errorResponse(FORM_404),
    409: errorResponse("The project is archived"),
    413: errorResponse("Request body is too large"),
    429: errorResponse("Too many requests; see Retry-After"),
  },
});

const submitWithFilesRoute = createRoute({
  method: "post",
  operationId: "submitPublicIntakeFormWithFiles",
  path: "/{token}/with-files",
  tags: TAGS,
  summary: "Send a request with photos",
  description: `Like POST /public-form/{token}, as multipart/form-data: field \`payload\` holds the same JSON body, and up to ${MAX_FORM_FILES} \`files\` parts hold photos (JPEG, PNG, GIF, WebP, HEIC, AVIF) or PDFs, each at most 10 MB (less when the server's upload limit is lower). The type is read from each file's first bytes; anything else is refused. Files are attached to the new request only and are never listed publicly. Needs the form's photo field on and file storage set up. Also limited to 5 sends with files an hour per IP address and 200 a day per form.`,
  security: [],
  middleware: [
    publicResponseHeaders(),
    perIpLimit(PUBLIC_LIMITS.write),
    boundedRequestBody(MAX_FORM_UPLOAD_BODY_BYTES, 60_000),
    submitLimits(true),
  ],
  request: {
    params: tokenParam,
    body: {
      required: true,
      content: {
        "multipart/form-data": {
          schema: z
            .object({
              payload: z.string().openapi({
                description:
                  "The submission as JSON (PublicIntakeFormSubmission).",
              }),
              files: z.any().openapi({
                type: "array",
                items: { type: "string", format: "binary" },
              }),
            })
            .openapi("PublicIntakeFormUpload"),
        },
      },
    },
  },
  responses: {
    200: jsonResponse("Sent", submissionResultSchema),
    400: errorResponse(
      "A missing or invalid field, too many files, or a file that isn't a photo or PDF",
    ),
    404: errorResponse(FORM_404),
    409: errorResponse("The project is archived"),
    413: errorResponse("A file or the whole request is too large"),
    429: errorResponse("Too many requests; see Retry-After"),
  },
});

const statusRoute = createRoute({
  method: "get",
  operationId: "getPublicIntakeReporterStatus",
  path: "/status/{statusToken}",
  tags: TAGS,
  summary: "Get a report's status",
  description:
    "What the reporter's private status link shows: the status, the team's note and two dates. Nothing else about the request, its task or the project. Works without signing in.",
  security: [],
  middleware: [publicResponseHeaders(), perIpLimit(PUBLIC_LIMITS.read)],
  request: {
    params: z.object({ statusToken: z.string().max(64) }),
  },
  responses: {
    200: jsonResponse("The status", reporterStatusSchema),
    404: errorResponse("Unknown status link, or the request was deleted"),
    429: errorResponse("Too many requests; see Retry-After"),
  },
});

/** The multipart body's submission and files, checked before anything is filed. */
async function readUpload(raw: unknown) {
  const form = raw as Record<string, unknown>;
  let parsed: unknown;
  try {
    parsed = JSON.parse(typeof form.payload === "string" ? form.payload : "");
  } catch {
    throw new HTTPException(400, { message: "payload: expected JSON" });
  }
  const submission = submissionBody.safeParse(parsed);
  if (!submission.success) {
    const issue = submission.error.issues[0];
    throw new HTTPException(400, {
      message: `payload: ${issue?.path.join(".") || "body"}: ${issue ? requestIssueMessage(issue) : "invalid"}`,
    });
  }
  const given = form.files;
  const list = (Array.isArray(given) ? given : given ? [given] : []).filter(
    (item): item is File => item instanceof File,
  );
  if (list.length > MAX_FORM_FILES) {
    throw new HTTPException(400, {
      message: `Send at most ${MAX_FORM_FILES} files`,
    });
  }
  return { submission: submission.data, files: list };
}

const publicIntakeForm = apiRouter()
  .openapi(statusRoute, async (c) =>
    c.json(await readReporterStatus(c.req.valid("param").statusToken), 200),
  )
  .openapi(getFormRoute, async (c) => {
    const resolved = await resolvePublicForm(c.req.valid("param").token);
    const presetId = c.req.valid("query").preset;
    const preset = presetId
      ? await loadPreset(resolved.form.projectId, presetId)
      : null;
    return c.json(toPublicForm(resolved, preset), 200);
  })
  .openapi(submitWithFilesRoute, async (c) => {
    const resolved = await resolvePublicForm(c.req.valid("param").token);
    if (!formFilesAvailable()) {
      throw new HTTPException(400, { message: "This form takes no files" });
    }
    const { submission, files } = await readUpload(c.req.valid("form"));
    const checked = await checkFormFiles(files);
    return c.json(await submitPublicForm(resolved, submission, checked), 200);
  })
  .openapi(submitFormRoute, async (c) =>
    c.json(
      await submitPublicForm(
        await resolvePublicForm(c.req.valid("param").token),
        c.req.valid("json"),
      ),
      200,
    ),
  );

export default publicIntakeForm;
