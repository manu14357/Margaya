import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Intake sources of a project (#8): the email settings and the public
// request form, plus the public form itself (no sign-in).

const emailRoute = () => client["intake-email"].project[":projectId"];
const formRoute = () => client["intake-form"].project[":projectId"];

export type IntakeEmailSettings = InferResponseType<
  ReturnType<typeof emailRoute>["$get"],
  200
>;
export type IntakeEmailSettingsPatch = InferRequestType<
  ReturnType<typeof emailRoute>["$put"]
>["json"];
export type IntakeFormSettings = InferResponseType<
  ReturnType<typeof formRoute>["$get"],
  200
>;
export type IntakeFormSettingsPatch = InferRequestType<
  ReturnType<typeof formRoute>["$put"]
>["json"];
export type PublicIntakeForm = InferResponseType<
  (typeof client)["public-form"][":token"]["$get"],
  200
>;
export type PublicIntakeFormSubmission = InferRequestType<
  (typeof client)["public-form"][":token"]["$post"]
>["json"];

export type IntakeFormPreset = InferResponseType<
  ReturnType<typeof formRoute>["presets"]["$post"],
  200
>;
export type IntakeFormPresetInput = InferRequestType<
  ReturnType<typeof formRoute>["presets"]["$post"]
>["json"];
export type IntakeFormPresetPatch = InferRequestType<
  ReturnType<typeof formRoute>["presets"][":presetId"]["$patch"]
>["json"];
export type PublicIntakeFormResult = InferResponseType<
  (typeof client)["public-form"][":token"]["$post"],
  200
>;
export type ReporterStatus = InferResponseType<
  (typeof client)["public-form"]["status"][":statusToken"]["$get"],
  200
>;

async function assertOk(response: {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function getIntakeEmailSettings(
  projectId: string,
  signal?: AbortSignal,
): Promise<IntakeEmailSettings> {
  const response = await emailRoute().$get(
    { param: { projectId } },
    { init: { signal } },
  );
  await assertOk(response);
  return (await response.json()) as IntakeEmailSettings;
}

export async function updateIntakeEmailSettings(
  projectId: string,
  patch: IntakeEmailSettingsPatch,
): Promise<IntakeEmailSettings> {
  const response = await emailRoute().$put({
    param: { projectId },
    json: patch,
  });
  await assertOk(response);
  return (await response.json()) as IntakeEmailSettings;
}

export async function rotateIntakeEmailAddress(
  projectId: string,
): Promise<IntakeEmailSettings> {
  const response = await emailRoute().rotate.$post({ param: { projectId } });
  await assertOk(response);
  return (await response.json()) as IntakeEmailSettings;
}

export async function testIntakeEmailMailbox(projectId: string) {
  const response = await emailRoute().test.$post({ param: { projectId } });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return response.json();
}

export async function getIntakeFormSettings(
  projectId: string,
  signal?: AbortSignal,
): Promise<IntakeFormSettings> {
  const response = await formRoute().$get(
    { param: { projectId } },
    { init: { signal } },
  );
  await assertOk(response);
  return (await response.json()) as IntakeFormSettings;
}

export async function updateIntakeFormSettings(
  projectId: string,
  patch: IntakeFormSettingsPatch,
): Promise<IntakeFormSettings> {
  const response = await formRoute().$put({
    param: { projectId },
    json: patch,
  });
  await assertOk(response);
  return (await response.json()) as IntakeFormSettings;
}

export async function rotateIntakeFormLink(
  projectId: string,
): Promise<IntakeFormSettings> {
  const response = await formRoute().rotate.$post({ param: { projectId } });
  await assertOk(response);
  return (await response.json()) as IntakeFormSettings;
}

export async function getPublicIntakeForm(
  token: string,
  preset?: string,
  signal?: AbortSignal,
): Promise<PublicIntakeForm> {
  const response = await client["public-form"][":token"].$get(
    { param: { token }, query: preset ? { preset } : {} },
    { init: { signal } },
  );
  await assertOk(response);
  return (await response.json()) as PublicIntakeForm;
}

export async function submitPublicIntakeForm(
  token: string,
  submission: PublicIntakeFormSubmission,
) {
  const response = await client["public-form"][":token"].$post({
    param: { token },
    json: submission,
  });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return response.json();
}

/**
 * Sends a submission with photos as multipart/form-data. The typed client
 * can't build repeated file parts, so this one request uses fetch with the
 * client's own URL.
 */
export async function submitPublicIntakeFormWithFiles(
  token: string,
  submission: PublicIntakeFormSubmission,
  files: File[],
): Promise<PublicIntakeFormResult> {
  const body = new FormData();
  body.set("payload", JSON.stringify(submission));
  for (const file of files) body.append("files", file, file.name);
  const url = client["public-form"][":token"]["with-files"].$url({
    param: { token },
  });
  const response = await fetch(url, {
    method: "POST",
    body,
    credentials: "omit",
  });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as PublicIntakeFormResult;
}

export async function getReporterStatus(
  statusToken: string,
  signal?: AbortSignal,
): Promise<ReporterStatus> {
  const response = await client["public-form"].status[":statusToken"].$get(
    { param: { statusToken } },
    { init: { signal } },
  );
  await assertOk(response);
  return (await response.json()) as ReporterStatus;
}

export async function listIntakeFormPresets(
  projectId: string,
  signal?: AbortSignal,
): Promise<IntakeFormPreset[]> {
  const response = await formRoute().presets.$get(
    { param: { projectId } },
    { init: { signal } },
  );
  await assertOk(response);
  const body = (await response.json()) as { presets: IntakeFormPreset[] };
  return body.presets;
}

export async function createIntakeFormPreset(
  projectId: string,
  input: IntakeFormPresetInput,
): Promise<IntakeFormPreset> {
  const response = await formRoute().presets.$post({
    param: { projectId },
    json: input,
  });
  await assertOk(response);
  return (await response.json()) as IntakeFormPreset;
}

export async function updateIntakeFormPreset(
  projectId: string,
  presetId: string,
  patch: IntakeFormPresetPatch,
): Promise<IntakeFormPreset> {
  const response = await formRoute().presets[":presetId"].$patch({
    param: { projectId, presetId },
    json: patch,
  });
  await assertOk(response);
  return (await response.json()) as IntakeFormPreset;
}

export async function deleteIntakeFormPreset(
  projectId: string,
  presetId: string,
) {
  const response = await formRoute().presets[":presetId"].$delete({
    param: { projectId, presetId },
  });
  await assertOk(response);
  return response.json();
}
