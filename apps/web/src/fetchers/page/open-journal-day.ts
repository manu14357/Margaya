import { client } from "@margaya/libs";
import { HttpError } from "@/lib/http-error";

/** The caller's journal entry for `date` in the project, created if needed. */
async function openJournalDay(
  projectId: string,
  json: { date: string; title?: string },
) {
  const response = await client["page-journal"].project[":projectId"].$post({
    param: { projectId },
    json,
  });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return response.json();
}

export default openJournalDay;
