import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Wallboards: managed in project settings (wallboard:manage), shown on a
// wall screen through a screen link. The link's token comes back only from
// create and from creating a new link; lists carry its first characters.

export type Wallboard = InferResponseType<
  (typeof client)["wallboard"]["project"][":projectId"]["$get"],
  200
>[number];

export type WallboardWithLink = InferResponseType<
  (typeof client)["wallboard"]["project"][":projectId"]["$post"],
  201
>;

export type WallboardInput = InferRequestType<
  (typeof client)["wallboard"]["project"][":projectId"]["$post"]
>["json"];

export type WallboardScreen = InferResponseType<
  (typeof client)["wallboard-screen"][":token"]["$get"],
  200
>;

export type WallboardSlideContent = InferResponseType<
  (typeof client)["wallboard-screen"][":token"]["slides"][":index"]["$get"],
  200
>;

async function ok(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function listWallboards(projectId: string) {
  const response = await client.wallboard.project[":projectId"].$get({
    param: { projectId },
  });
  await ok(response);
  return (await response.json()) as Wallboard[];
}

export async function createWallboard(input: {
  projectId: string;
  json: WallboardInput;
}) {
  const response = await client.wallboard.project[":projectId"].$post({
    param: { projectId: input.projectId },
    json: input.json,
  });
  await ok(response);
  return (await response.json()) as WallboardWithLink;
}

export async function updateWallboard(input: {
  id: string;
  json: Partial<WallboardInput>;
}) {
  const response = await client.wallboard[":id"].$patch({
    param: { id: input.id },
    json: input.json,
  });
  await ok(response);
  return (await response.json()) as Wallboard;
}

export async function deleteWallboard(id: string) {
  const response = await client.wallboard[":id"].$delete({ param: { id } });
  await ok(response);
  return response.json();
}

export async function rotateWallboardLink(id: string) {
  const response = await client.wallboard[":id"].link.$post({ param: { id } });
  await ok(response);
  return (await response.json()) as WallboardWithLink;
}

export async function revokeWallboardLink(id: string) {
  const response = await client.wallboard[":id"].link.$delete({
    param: { id },
  });
  await ok(response);
  return (await response.json()) as Wallboard;
}

export async function getWallboardScreen(token: string) {
  const response = await client["wallboard-screen"][":token"].$get({
    param: { token },
  });
  await ok(response);
  return (await response.json()) as WallboardScreen;
}

export async function getWallboardSlide(token: string, index: number) {
  const response = await client["wallboard-screen"][":token"].slides[
    ":index"
  ].$get({ param: { token, index: String(index) } });
  await ok(response);
  return (await response.json()) as WallboardSlideContent;
}
