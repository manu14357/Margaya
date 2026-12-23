import { client } from "@margaya/libs";
import { HttpError } from "@/lib/http-error";

async function getPlantSummary(workspaceId: string) {
  const response = await client.home.plant.$get({ query: { workspaceId } });

  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }

  return response.json();
}

export type PlantSummary = Awaited<ReturnType<typeof getPlantSummary>>;

export default getPlantSummary;
