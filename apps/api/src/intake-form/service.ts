import { createHash } from "node:crypto";
import { isSmtpConfigured } from "@margaya/email";
import { and, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { linkReportedAsset } from "../asset-register/report-links";
import db from "../database";
import {
  customFieldDefinitionTable,
  intakeFormTable,
  projectTable,
} from "../database/schema";
import { submitIntakeItem } from "../intake/service";
import { publicBoardInstanceState } from "../public-board/instance-state";
import {
  sanitizeRequestDescription,
  sanitizeRequestTitle,
} from "../public-board/sanitize";
import { generateLinkToken, isLinkTokenFormat } from "../publication/token";
import {
  normalizeCustomFieldValue,
  validateCustomFieldValue,
} from "../task/validate-task-fields";
import { createRateLimiter } from "../utils/rate-limit";
import {
  type CheckedFormFile,
  formFileLimitBytes,
  formFilesAvailable,
  MAX_FORM_FILES,
  storeFormFiles,
} from "./files";
import {
  applyPresetValues,
  loadPreset,
  type PresetRow,
  publicPreset,
} from "./presets";
import { newStatusToken, reporterStatusPath } from "./reporter";

// The public request form (#8): settings for project admins, and the
// public read and submit. The public side shows only what the admin chose
// for the form: never the project, workspace, members or tasks.

export const FIELD_MODES = ["off", "optional", "required"] as const;
export type FieldMode = (typeof FIELD_MODES)[number];

export const FORM_NOT_FOUND = "This form doesn't exist or is closed";
export const MAX_FORM_TITLE = 200;
export const MAX_FORM_INTRO = 2_000;
export const MAX_FORM_CONFIRMATION = 1_000;
export const MAX_FORM_CUSTOM_FIELDS = 20;
export const MAX_CUSTOM_TEXT = 1_000;
export const MAX_NAME = 200;
// Bots fill a form in well under this; people don't.
export const MIN_FILL_MS = 2_000;

type Row = typeof intakeFormTable.$inferSelect;

export function publicFormPath(token: string) {
  return `/request-form/${token}`;
}

async function loadRow(projectId: string): Promise<Row | null> {
  const [row] = await db
    .select()
    .from(intakeFormTable)
    .where(eq(intakeFormTable.projectId, projectId))
    .limit(1);
  return row ?? null;
}

export async function toFormSettings(projectId: string, row: Row | null) {
  const instance = await publicBoardInstanceState();
  return {
    projectId,
    enabled: row?.enabled ?? false,
    path: row ? publicFormPath(row.token) : null,
    title: row?.title ?? null,
    intro: row?.intro ?? null,
    descriptionField: row?.descriptionField ?? "optional",
    emailField: row?.emailField ?? "required",
    nameField: row?.nameField ?? "optional",
    customFieldIds: row?.customFieldIds ?? [],
    confirmationMessage: row?.confirmationMessage ?? null,
    photoField: row?.photoField ?? "off",
    publicSharingAllowed: instance.publicBoards,
    filesAvailable: formFilesAvailable(),
    reporterEmailAvailable: isSmtpConfigured(),
  };
}

export async function getFormSettings(projectId: string) {
  return toFormSettings(projectId, await loadRow(projectId));
}

export type FormSettingsInput = {
  enabled?: boolean;
  title?: string | null;
  intro?: string | null;
  descriptionField?: FieldMode;
  emailField?: FieldMode;
  nameField?: FieldMode;
  customFieldIds?: string[];
  confirmationMessage?: string | null;
  photoField?: FieldMode;
};

function cleanText(value: string | null | undefined) {
  if (value === undefined) return undefined;
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

async function assertProjectFields(projectId: string, ids: string[]) {
  if (ids.length === 0) return;
  const rows = await db
    .select({
      id: customFieldDefinitionTable.id,
      type: customFieldDefinitionTable.type,
    })
    .from(customFieldDefinitionTable)
    .where(
      and(
        eq(customFieldDefinitionTable.projectId, projectId),
        inArray(customFieldDefinitionTable.id, ids),
      ),
    );
  if (rows.length !== ids.length) {
    throw new HTTPException(400, {
      message: "A custom field doesn't belong to this project",
    });
  }
  // A public form never lists the workspace's people, and formulas are
  // calculated, so neither can be asked for.
  if (rows.some((row) => !isFormFieldType(row.type))) {
    throw new HTTPException(400, {
      message: "Person and formula fields can't be on a public form",
    });
  }
}

export async function updateFormSettings(
  projectId: string,
  input: FormSettingsInput,
) {
  const instance = await publicBoardInstanceState();
  if (input.enabled && !instance.publicBoards) {
    throw new HTTPException(409, {
      message: "Public sharing is turned off on this server",
    });
  }
  const values: Partial<typeof intakeFormTable.$inferInsert> = {};
  if (input.enabled !== undefined) values.enabled = input.enabled;
  const title = cleanText(input.title);
  if (title !== undefined) values.title = title;
  const intro = cleanText(input.intro);
  if (intro !== undefined) values.intro = intro;
  const confirmation = cleanText(input.confirmationMessage);
  if (confirmation !== undefined) values.confirmationMessage = confirmation;
  if (input.descriptionField) values.descriptionField = input.descriptionField;
  if (input.emailField) values.emailField = input.emailField;
  if (input.nameField) values.nameField = input.nameField;
  if (input.photoField) values.photoField = input.photoField;
  if (input.customFieldIds) {
    const ids = [...new Set(input.customFieldIds)];
    await assertProjectFields(projectId, ids);
    values.customFieldIds = ids;
  }

  const existing = await loadRow(projectId);
  if (existing) {
    if (Object.keys(values).length > 0) {
      await db
        .update(intakeFormTable)
        .set(values)
        .where(eq(intakeFormTable.projectId, projectId));
    }
  } else {
    await db
      .insert(intakeFormTable)
      .values({ projectId, token: generateLinkToken(), ...values })
      .onConflictDoNothing({ target: intakeFormTable.projectId });
  }
  return getFormSettings(projectId);
}

export async function rotateFormLink(projectId: string) {
  if (!(await loadRow(projectId))) {
    throw new HTTPException(404, { message: "The form isn't set up" });
  }
  await db
    .update(intakeFormTable)
    .set({ token: generateLinkToken() })
    .where(eq(intakeFormTable.projectId, projectId));
  return getFormSettings(projectId);
}

export type PublicField = {
  id: string;
  name: string;
  type: (typeof FIELD_TYPES)[number];
  options: string[] | null;
  required: boolean;
};

export const FIELD_TYPES = [
  "text",
  "number",
  "date",
  "dropdown",
  "boolean",
  "multi_select",
  "url",
  "datetime",
] as const;

/** Types a public form may ask for (never person or formula). */
export function isFormFieldType(type: string): boolean {
  return (FIELD_TYPES as readonly string[]).includes(type);
}

function optionList(options: unknown): string[] | null {
  let list: unknown = options;
  if (typeof options === "string") {
    try {
      list = JSON.parse(options);
    } catch {
      return null;
    }
  }
  return Array.isArray(list)
    ? list.filter((value): value is string => typeof value === "string")
    : null;
}

/**
 * A live form by its token: enabled, public sharing on, project open with
 * Intake on. Anything else reads as the same 404.
 */
export async function resolvePublicForm(token: string) {
  if (!isLinkTokenFormat(token)) {
    throw new HTTPException(404, { message: FORM_NOT_FOUND });
  }
  const instance = await publicBoardInstanceState();
  if (!instance.publicBoards) {
    throw new HTTPException(404, { message: FORM_NOT_FOUND });
  }
  const [row] = await db
    .select({
      form: intakeFormTable,
      workspaceId: projectTable.workspaceId,
      intakeEnabled: projectTable.intakeEnabled,
      archivedAt: projectTable.archivedAt,
      deletedAt: projectTable.deletedAt,
    })
    .from(intakeFormTable)
    .innerJoin(projectTable, eq(projectTable.id, intakeFormTable.projectId))
    .where(eq(intakeFormTable.token, token))
    .limit(1);
  if (
    !row?.form.enabled ||
    !row.intakeEnabled ||
    row.archivedAt ||
    row.deletedAt
  ) {
    throw new HTTPException(404, { message: FORM_NOT_FOUND });
  }

  const fields = await loadFormFields(
    row.form.projectId,
    row.form.customFieldIds ?? [],
  );
  return { form: row.form, fields, workspaceId: row.workspaceId };
}

/** The form's custom fields, in the form's order, as the public sees them. */
export async function loadFormFields(
  projectId: string,
  ids: string[],
): Promise<PublicField[]> {
  const definitions =
    ids.length === 0
      ? []
      : await db
          .select({
            id: customFieldDefinitionTable.id,
            name: customFieldDefinitionTable.name,
            type: customFieldDefinitionTable.type,
            options: customFieldDefinitionTable.options,
            required: customFieldDefinitionTable.required,
          })
          .from(customFieldDefinitionTable)
          .where(
            and(
              eq(customFieldDefinitionTable.projectId, projectId),
              inArray(customFieldDefinitionTable.id, ids),
            ),
          );
  const byId = new Map(definitions.map((field) => [field.id, field]));
  return ids.flatMap((id) => {
    const field = byId.get(id);
    // A field that can't be on a public form is left out, never shown as
    // text.
    if (!field || !isFormFieldType(field.type)) return [];
    const type = field.type as PublicField["type"];
    return [
      {
        id: field.id,
        name: field.name,
        type,
        options:
          type === "dropdown" || type === "multi_select"
            ? optionList(field.options)
            : null,
        required: field.required,
      },
    ];
  });
}

export type ResolvedForm = Awaited<ReturnType<typeof resolvePublicForm>>;

/** Photos are on when the admin asked for them and storage is set up. */
function photoMode(form: ResolvedForm["form"]): FieldMode {
  return formFilesAvailable() ? form.photoField : "off";
}

export function toPublicForm(
  { form, fields }: ResolvedForm,
  preset: PresetRow | null = null,
) {
  return {
    title: form.title,
    intro: form.intro,
    fields: {
      description: form.descriptionField,
      email: form.emailField,
      name: form.nameField,
    },
    customFields: fields,
    confirmationMessage: form.confirmationMessage,
    photos: {
      mode: photoMode(form),
      maxFiles: MAX_FORM_FILES,
      maxFileBytes: formFileLimitBytes(),
    },
    reporterUpdates: isSmtpConfigured(),
    preset: preset ? publicPreset(fields, preset) : null,
  };
}

export type PublicSubmission = {
  title: string;
  description?: string;
  email?: string;
  name?: string;
  customFields?: Record<string, string>;
  website?: string;
  elapsedMs?: number;
  preset?: string;
  /** Send me an email when this is done. */
  wantsUpdates?: boolean;
  /** Where those emails go when the form doesn't ask for an email. */
  updatesEmail?: string;
  /** The reporter's language, for those emails. */
  locale?: string;
};

/** Honeypot filled or sent faster than a person types: drop it quietly. */
export function looksAutomated(input: PublicSubmission): boolean {
  if (input.website && input.website.trim() !== "") return true;
  return typeof input.elapsedMs === "number" && input.elapsedMs < MIN_FILL_MS;
}

const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;

function requireMode(mode: string, value: string, message: string) {
  if (mode === "required" && value === "") {
    throw new HTTPException(400, { message });
  }
}

/** Why a non-empty value doesn't fit the field, or null when it does. */
export function formFieldValueError(
  field: PublicField,
  value: string,
): string | null {
  if (field.type === "text") {
    return value.length > MAX_CUSTOM_TEXT
      ? `${field.name} can be at most 1,000 characters`
      : null;
  }
  return validateCustomFieldValue(
    value,
    field.type,
    field.name,
    field.options ?? undefined,
  );
}

/** The validated values of the form's custom fields. */
export function formCustomFieldValues(
  fields: ResolvedForm["fields"],
  given: Record<string, string> | undefined,
) {
  const values: { fieldId: string; value: string }[] = [];
  for (const field of fields) {
    const value = (given?.[field.id] ?? "").trim();
    if (value === "") {
      if (field.required) {
        throw new HTTPException(400, { message: `${field.name} is required` });
      }
      continue;
    }
    const error = formFieldValueError(field, value);
    if (error) throw new HTTPException(400, { message: error });
    values.push({
      fieldId: field.id,
      value: normalizeCustomFieldValue(value, field.type, field.options),
    });
  }
  return values;
}

const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/;

/** Requests one address may ask status emails for, a day, instance-wide. */
export const UPDATES_PER_ADDRESS_PER_DAY = 10;

// Nobody confirms the address a public form is given, so a stranger could
// sign someone else up; this caps how many requests' emails that can be.
export const updatesPerAddress = createRateLimiter({
  name: "public-form-updates-address",
  windowSeconds: 24 * 60 * 60,
  max: UPDATES_PER_ADDRESS_PER_DAY,
});

/** The limiter's subject for an address: a hash, so no addresses in keys. */
export function updatesAddressKey(email: string) {
  return createHash("sha256").update(email).digest("hex");
}

/**
 * Where status emails go, or null; refuses an invalid address and one that
 * already asked for updates on too many requests today.
 */
async function reporterEmailOf(
  form: ResolvedForm["form"],
  input: PublicSubmission,
  submitterEmail: string,
): Promise<string | null> {
  if (!input.wantsUpdates) return null;
  const email =
    form.emailField === "off"
      ? (input.updatesEmail ?? "").trim().toLowerCase()
      : submitterEmail;
  if (!email) {
    throw new HTTPException(400, {
      message: "Add your email address to get updates",
    });
  }
  if (!EMAIL.test(email) || email.length > 320) {
    throw new HTTPException(400, { message: "Enter a valid email address" });
  }
  const decision = await updatesPerAddress.consume(updatesAddressKey(email));
  if (decision && !decision.allowed) {
    throw new HTTPException(400, {
      message:
        "This email address already gets updates for many requests today. Send without updates, or try again tomorrow.",
    });
  }
  return email;
}

/**
 * Files a form submission into intake; returns the confirmation and the
 * reporter's private status link. `files` were checked by checkFormFiles.
 */
export async function submitPublicForm(
  resolved: ResolvedForm,
  input: PublicSubmission,
  files: CheckedFormFile[] = [],
) {
  const { form, fields } = resolved;
  const confirmation = {
    confirmationMessage: form.confirmationMessage,
    statusPath: null as string | null,
    filesSaved: 0,
  };
  // A bot gets the same answer as a person, minus a status link.
  if (looksAutomated(input)) return confirmation;

  const photos = photoMode(form);
  if (files.length > 0 && photos === "off") {
    throw new HTTPException(400, { message: "This form takes no files" });
  }
  if (photos === "required" && files.length === 0) {
    throw new HTTPException(400, { message: "Add a photo" });
  }

  const title = sanitizeRequestTitle(input.title);
  const description =
    form.descriptionField === "off"
      ? ""
      : sanitizeRequestDescription(input.description);
  requireMode(form.descriptionField, description, "Add a description");

  const email =
    form.emailField === "off" ? "" : (input.email ?? "").trim().toLowerCase();
  requireMode(form.emailField, email, "Add your email address");
  if (email && (!EMAIL.test(email) || email.length > 320)) {
    throw new HTTPException(400, { message: "Enter a valid email address" });
  }
  const name =
    form.nameField === "off"
      ? ""
      : (input.name ?? "").replace(/\s+/g, " ").trim();
  requireMode(form.nameField, name, "Add your name");
  if (name.length > MAX_NAME) {
    throw new HTTPException(400, {
      message: "Names can be at most 200 characters",
    });
  }

  // Locked preset values win over whatever was sent; a preset of another
  // project or one since deleted locks nothing.
  const preset = input.preset
    ? await loadPreset(form.projectId, input.preset)
    : null;
  const customFieldValues = formCustomFieldValues(
    fields,
    applyPresetValues(fields, input.customFields, preset),
  );
  const reporterEmail = await reporterEmailOf(form, input, email);
  const locale =
    input.locale && LOCALE.test(input.locale) ? input.locale : null;
  const statusToken = newStatusToken();

  const item = await submitIntakeItem({
    projectId: form.projectId,
    submittedBy: null,
    title,
    description,
    priority: "no-priority",
    source: "form",
    submitter:
      email || name ? { email: email || null, name: name || null } : undefined,
    customFieldValues,
    reporter: { statusToken, email: reporterEmail, locale },
  });
  // A "report a problem" label links the request to its asset.
  await linkReportedAsset(preset?.registerItemId, item.taskId);
  if (files.length > 0) {
    confirmation.filesSaved = await storeFormFiles({
      workspaceId: resolved.workspaceId,
      projectId: form.projectId,
      taskId: item.taskId,
      files,
    });
  }
  confirmation.statusPath = reporterStatusPath(statusToken);
  return confirmation;
}
