import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// What was read from a 3D file: its parts, the sizes stored in it, and the
// BOM it proposes. A model's id comes with its file; every route opens it for
// whoever may open that file.

type ModelRoute = (typeof client)["geometry"]["models"][":modelId"];
// Read on use, so modules that mock @margaya/libs can still import this file.
const model = (): ModelRoute => client.geometry.models[":modelId"];

export type GeometryDetail = InferResponseType<ModelRoute["$get"], 200>;
export type GeometryPart = GeometryDetail["parts"][number];
export type ModelDimension = InferResponseType<
  ModelRoute["dimensions"]["$get"],
  200
>["dimensions"][number];
export type BomProposal = InferResponseType<
  ModelRoute["bom-proposal"]["$get"],
  200
>;
export type BomProposalLine = BomProposal["lines"][number];
export type BomLevels = NonNullable<
  InferRequestType<ModelRoute["bom-proposal"]["$get"]>["query"]["levels"]
>;
export type CreateDraftBomInput = InferRequestType<
  ModelRoute["draft-bom"]["$post"]
>["json"];
export type CreatedDraftBom = InferResponseType<
  ModelRoute["draft-bom"]["$post"],
  200
>;

export type InterferenceInput = InferRequestType<
  ModelRoute["interference"]["$post"]
>["json"];
export type Interference = InferResponseType<
  ModelRoute["interference"]["$post"],
  200
>;

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

export async function getGeometryModel(modelId: string) {
  return json<GeometryDetail>(await model().$get({ param: { modelId } }));
}

export async function listModelDimensions(modelId: string) {
  const { dimensions } = await json<{ dimensions: ModelDimension[] }>(
    await model().dimensions.$get({ param: { modelId } }),
  );
  return dimensions;
}

export async function proposeModelBom(
  modelId: string,
  query: { levels: BomLevels; itemId: string },
) {
  return json<BomProposal>(
    await model()["bom-proposal"].$get({ param: { modelId }, query }),
  );
}

export async function createDraftBom(
  modelId: string,
  body: CreateDraftBomInput,
) {
  return json<CreatedDraftBom>(
    await model()["draft-bom"].$post({ param: { modelId }, json: body }),
  );
}

/** Which parts overlap, at rest or along a straight move. */
export async function checkInterference(
  modelId: string,
  body: InterferenceInput,
) {
  return json<Interference>(
    await model().interference.$post({ param: { modelId }, json: body }),
  );
}
