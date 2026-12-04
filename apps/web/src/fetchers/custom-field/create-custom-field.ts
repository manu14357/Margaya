import { client } from "@margaya/libs";
import type { InferRequestType } from "hono/client";
import { HttpError } from "@/lib/http-error";

export type CreateCustomFieldRequest = InferRequestType<
  (typeof client)["custom-field"]["$post"]
>["json"];

async function createCustomField({
  projectId,
  name,
  type,
  required,
  defaultValue,
  options,
  formula,
}: CreateCustomFieldRequest) {
  const response = await client["custom-field"].$post({
    json: {
      projectId,
      name,
      type,
      required,
      defaultValue,
      options,
      formula,
    },
  });

  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }

  return response.json();
}

export default createCustomField;
