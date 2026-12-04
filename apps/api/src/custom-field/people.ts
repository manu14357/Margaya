import { HTTPException } from "hono/http-exception";
import { projectPeople } from "../project/visibility";

export const PERSON_NOT_ALLOWED =
  "Only workspace members who can see this project can be chosen";

/**
 * 400 unless every id is a workspace member who can see the project. Ids in
 * `kept` (already on the task) pass even after their member left, so a value
 * can be edited without first removing a former member.
 */
export async function assertPeopleAllowed(
  projectId: string,
  ids: readonly string[],
  kept: readonly string[] = [],
): Promise<void> {
  const keep = new Set(kept);
  const added = ids.filter((id) => !keep.has(id));
  if (added.length === 0) return;
  const people = new Set((await projectPeople(projectId)).map((p) => p.id));
  if (added.some((id) => !people.has(id))) {
    throw new HTTPException(400, { message: PERSON_NOT_ALLOWED });
  }
}
