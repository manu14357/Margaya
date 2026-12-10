import { client } from "@margaya/libs";
import { HttpError } from "@/lib/http-error";

/**
 * Puts a project on hold (`held: true`, with an optional reason) or resumes
 * it. A held project refuses new time; everything else keeps working.
 */
async function holdProject({
  projectId,
  held,
  reason,
}: {
  projectId: string;
  held: boolean;
  reason?: string;
}) {
  const route = client.project[":id"];
  const response = held
    ? await route.hold.$post({
        param: { id: projectId },
        json: reason ? { reason } : {},
      })
    : await route.resume.$post({ param: { id: projectId } });

  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }

  return response.json();
}

export default holdProject;
