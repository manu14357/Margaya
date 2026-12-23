import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";
import { fileNameFromDisposition } from "@/lib/task-export/file-name";

// Drawings with numbered balloons, of the Quality app (inspection_plan:*).
// A drawing whose file the person may not open answers 404.

type Api = (typeof client)["drawings"];
// Read on use, so modules that mock @margaya/libs can still import this file.
const api = (): Api => client.drawings;
type Ws = Api["workspace"][":workspaceId"];
type One = Api[":drawingId"];
type Balloons = One["balloons"];

export type DrawingList = InferResponseType<Ws["$get"], 200>;
export type DrawingSummary = DrawingList["drawings"][number];
export type DrawingListQuery = InferRequestType<Ws["$get"]>["query"];
export type Drawing = InferResponseType<One["$get"], 200>;
export type Balloon = Drawing["balloons"][number];
export type DrawingFeature = Balloon["feature"];
export type DrawingBox = Balloon["boxes"][number];
export type CreateDrawingInput = InferRequestType<Ws["$post"]>["json"];
export type UpdateDrawingInput = InferRequestType<One["$patch"]>["json"];
export type ReviseDrawingInput = InferRequestType<
  One["revisions"]["$post"]
>["json"];
export type CreateBalloonInput = InferRequestType<Balloons["$post"]>["json"];
export type UpdateBalloonInput = InferRequestType<
  Balloons[":balloonId"]["$patch"]
>["json"];
export type DecideInput = InferRequestType<Balloons["decide"]["$post"]>["json"];
export type SheetCallouts = InferResponseType<One["callouts"]["$get"], 200>;
export type SheetCallout = SheetCallouts["callouts"][number];
export type Dimension = NonNullable<SheetCallout["dimension"]>;
export type ReadResult = InferResponseType<One["read"]["$post"], 200>;
export type AiArea = NonNullable<
  InferRequestType<One["read-ai"]["$post"]>["json"]["area"]
>;
export type AddToPlanInput = InferRequestType<One["plan"]["$post"]>["json"];
export type PlanResult = InferResponseType<One["plan"]["$post"], 200>;

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

const one = () => api()[":drawingId"];
const param = (drawingId: string) => ({ param: { drawingId } });

export async function listDrawings(
  workspaceId: string,
  query: DrawingListQuery,
) {
  return json<DrawingList>(
    await api().workspace[":workspaceId"].$get({
      param: { workspaceId },
      query,
    }),
  );
}

export async function createDrawing(
  workspaceId: string,
  body: CreateDrawingInput,
) {
  return json<Drawing>(
    await api().workspace[":workspaceId"].$post({
      param: { workspaceId },
      json: body,
    }),
  );
}

export async function getDrawing(drawingId: string) {
  return json<Drawing>(await one().$get(param(drawingId)));
}

export async function updateDrawing(
  drawingId: string,
  body: UpdateDrawingInput,
) {
  return json<Drawing>(await one().$patch({ ...param(drawingId), json: body }));
}

export async function deleteDrawing(drawingId: string) {
  return json<{ deleted: true }>(await one().$delete(param(drawingId)));
}

export async function setDrawingFile(drawingId: string, fileId: string) {
  return json<Drawing>(
    await one().file.$put({ ...param(drawingId), json: { fileId } }),
  );
}

export async function reviseDrawing(
  drawingId: string,
  body: ReviseDrawingInput,
) {
  return json<Drawing>(
    await one().revisions.$post({ ...param(drawingId), json: body }),
  );
}

export async function getDrawingCallouts(drawingId: string) {
  return json<SheetCallouts>(await one().callouts.$get(param(drawingId)));
}

export async function parseCallout(drawingId: string, text: string) {
  const { dimension } = await json<{ dimension: Dimension | null }>(
    await one().parse.$get({ ...param(drawingId), query: { text } }),
  );
  return dimension;
}

export async function readDrawing(drawingId: string) {
  return json<ReadResult>(await one().read.$post(param(drawingId)));
}

export async function readDrawingWithAi(
  drawingId: string,
  body: { page: number; area?: AiArea },
) {
  return json<ReadResult>(
    await one()["read-ai"].$post({ ...param(drawingId), json: body }),
  );
}

export async function createBalloon(
  drawingId: string,
  body: CreateBalloonInput,
) {
  return json<Balloon>(
    await one().balloons.$post({ ...param(drawingId), json: body }),
  );
}

export async function updateBalloon(
  drawingId: string,
  balloonId: string,
  body: UpdateBalloonInput,
) {
  return json<Balloon>(
    await one().balloons[":balloonId"].$patch({
      param: { drawingId, balloonId },
      json: body,
    }),
  );
}

export async function decideBalloons(drawingId: string, body: DecideInput) {
  return json<Drawing>(
    await one().balloons.decide.$post({ ...param(drawingId), json: body }),
  );
}

export async function mergeBalloons(
  drawingId: string,
  body: { targetId: string; otherIds: string[] },
) {
  return json<Drawing>(
    await one().balloons.merge.$post({ ...param(drawingId), json: body }),
  );
}

export async function removeBalloons(drawingId: string, ids: string[]) {
  return json<Drawing>(
    await one().balloons.remove.$post({ ...param(drawingId), json: { ids } }),
  );
}

export async function renumberBalloons(drawingId: string) {
  return json<Drawing>(await one().balloons.renumber.$post(param(drawingId)));
}

export async function addDrawingToPlan(
  drawingId: string,
  body: AddToPlanInput,
) {
  return json<PlanResult>(
    await one().plan.$post({ ...param(drawingId), json: body }),
  );
}

export async function undoAddDrawingToPlan(
  drawingId: string,
  undoToken: string,
) {
  return json<{ undone: true }>(
    await one().plan.undo.$post({ ...param(drawingId), json: { undoToken } }),
  );
}

/** The characteristics as a CSV file. */
export async function exportDrawingCsv(drawingId: string) {
  const response = await one().csv.$get(param(drawingId));
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return {
    blob: await response.blob(),
    fileName: fileNameFromDisposition(
      response.headers.get("Content-Disposition"),
      "drawing.csv",
    ),
  };
}
