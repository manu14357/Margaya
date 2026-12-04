import { client } from "@margaya/libs";
import { HttpError } from "@/lib/http-error";

/** The note a request-form reporter sees on their status link. */
async function setIntakeReporterNote(id: string, note: string) {
  const response = await client.intake.item[":id"]["reporter-note"].$put({
    param: { id },
    json: { note },
  });

  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }

  return response.json();
}

export default setIntakeReporterNote;
