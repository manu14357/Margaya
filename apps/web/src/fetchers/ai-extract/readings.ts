import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { ok } from "@/fetchers/ai/ai";
import { HttpError } from "@/lib/http-error";

// Reading a document with AI: a person uploads a supplier's invoice or a
// customer's order, checks what was read beside the page, and only then
// makes a draft through the record's own form route.

const readings = () => client["ai-extract"][":workspaceId"].readings;
const reading = () => readings()[":readingId"];

export type DocumentReading = InferResponseType<
  ReturnType<typeof reading>["$get"],
  200
>;
export type DocumentReadingKind = DocumentReading["kind"];
export type ReadValue = DocumentReading["fields"][number];
export type ReadPlace = NonNullable<ReadValue["place"]>;
export type UnfinishedReading = InferResponseType<
  ReturnType<typeof readings>["$get"],
  200
>["readings"][number];
export type DocumentMatch = InferResponseType<
  ReturnType<typeof reading>["match"]["$post"],
  200
>;
export type MatchInput = InferRequestType<
  ReturnType<typeof reading>["match"]["$post"]
>["json"];
export type DraftInput = InferRequestType<
  ReturnType<typeof reading>["draft"]["$post"]
>["json"];
export type DraftResult = InferResponseType<
  ReturnType<typeof reading>["draft"]["$post"],
  200
>;

export async function listUnfinishedReadings(workspaceId: string) {
  const response = await readings().$get({ param: { workspaceId } });
  return ok(response);
}

export async function getReading(workspaceId: string, readingId: string) {
  const response = await reading().$get({ param: { workspaceId, readingId } });
  return ok(response);
}

/**
 * A WebP picture as a PNG, which the document reader takes. Anything else,
 * and a picture the browser can't open, goes as it is.
 */
export async function readableUpload(file: File): Promise<File> {
  const webp = file.type === "image/webp" || /\.webp$/i.test(file.name);
  if (!webp || typeof createImageBitmap !== "function") return file;
  try {
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    return blob
      ? new File([blob], file.name.replace(/(\.webp)?$/i, ".png"), {
          type: "image/png",
        })
      : file;
  } catch {
    return file;
  }
}

/** The file is the raw request body, as the API reads it. */
export async function uploadDocument(
  workspaceId: string,
  { kind, file: picked }: { kind: DocumentReadingKind; file: File },
) {
  const file = await readableUpload(picked);
  const response = await readings().$post(
    {
      param: { workspaceId },
      query: { kind, fileName: file.name },
    },
    {
      init: {
        body: new Blob([file], { type: "application/octet-stream" }),
      },
    },
  );
  return ok(response);
}

/** A file already on a record: nothing is uploaded again. */
export async function readingFromFile(
  workspaceId: string,
  input: { kind: DocumentReadingKind; fileId: string },
) {
  const response = await readings()["from-file"].$post({
    param: { workspaceId },
    json: input,
  });
  return ok(response);
}

export async function readDocument(workspaceId: string, readingId: string) {
  const response = await reading().read.$post({
    param: { workspaceId, readingId },
  });
  return ok(response);
}

export async function matchReading(
  workspaceId: string,
  readingId: string,
  input: MatchInput,
) {
  const response = await reading().match.$post({
    param: { workspaceId, readingId },
    json: input,
  });
  return ok(response);
}

export async function draftFromReading(
  workspaceId: string,
  readingId: string,
  input: DraftInput,
) {
  const response = await reading().draft.$post({
    param: { workspaceId, readingId },
    json: input,
  });
  return ok(response);
}

export async function undoReadingDraft(
  workspaceId: string,
  readingId: string,
  reason: string | null,
) {
  const response = await reading().undo.$post({
    param: { workspaceId, readingId },
    json: { reason },
  });
  return ok(response);
}

export async function deleteReading(workspaceId: string, readingId: string) {
  const response = await reading().$delete({
    param: { workspaceId, readingId },
  });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

/** A page as a picture; fetched, so a bearer token signs it in too. */
export async function getReadingPage(
  workspaceId: string,
  readingId: string,
  page: number,
) {
  const response = await reading().pages[":page"].$get({
    param: { workspaceId, readingId, page: String(page) },
  });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return response.blob();
}
