import { pipeline, Readable } from "node:stream";
import type { ReadableStream } from "node:stream/web";
import { createGunzip } from "node:zlib";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { contentDisposition } from "../record-file/disposition";
import { storageReadError } from "../storage/read-errors";
import { getPrivateObject } from "../storage/s3";

// Sends what was made from a model file: its web model and its picture. The
// caller has checked that the file may be opened.

/** The headers of a made file, or `fresh` for a copy the client has. */
function madeFileHeaders(c: Context, version: string) {
  const etag = `"${version}"`;
  return {
    // A compressing proxy may mark the tag as weak.
    fresh: (c.req.header("If-None-Match") ?? "")
      .split(",")
      .some((tag) => tag.trim().replace(/^W\//, "") === etag),
    headers: {
      "Cache-Control": "private, max-age=120",
      ETag: etag,
      "X-Content-Type-Options": "nosniff",
    },
  };
}

type MadeFile = {
  /** Where it is stored; null when there is none. */
  key: string | null;
  /** Changes whenever the file is made again. */
  version: string;
  missing: string;
};

/** The web model: stored gzipped, unpacked for a client without gzip. */
export async function sendWebModel(
  c: Context,
  file: MadeFile & { fileName: string; download: boolean },
): Promise<Response> {
  if (!file.key) throw new HTTPException(404, { message: file.missing });
  const { fresh, headers } = madeFileHeaders(c, file.version);
  const vary = { ...headers, Vary: "Accept-Encoding" };
  if (fresh) return c.body(null, 304, vary);
  let object: Awaited<ReturnType<typeof getPrivateObject>>;
  try {
    object = await getPrivateObject(file.key);
  } catch (error) {
    throw storageReadError(error, file.missing);
  }
  const packed = /\bgzip\b/i.test(c.req.header("Accept-Encoding") ?? "");
  let body: unknown = object.body;
  if (!packed) {
    const gunzip = createGunzip();
    // `pipeline` ends both streams when either fails or the client leaves;
    // the reader of `gunzip` sees the error.
    pipeline(Readable.fromWeb(object.body as ReadableStream), gunzip, () => {});
    body = Readable.toWeb(gunzip);
  }
  return new Response(body as BodyInit, {
    headers: {
      ...vary,
      "Content-Type": "model/gltf-binary",
      "Content-Disposition": contentDisposition(
        `${file.fileName.replace(/\.[^.]+$/, "")}.glb`,
        !file.download,
      ),
      ...(packed
        ? {
            "Content-Encoding": "gzip",
            ...(object.contentLength
              ? { "Content-Length": String(object.contentLength) }
              : {}),
          }
        : {}),
    },
  });
}

/** The picture drawn of the model. */
export async function sendPoster(
  c: Context,
  file: MadeFile,
): Promise<Response> {
  if (!file.key) throw new HTTPException(404, { message: file.missing });
  const { fresh, headers } = madeFileHeaders(c, file.version);
  if (fresh) return c.body(null, 304, headers);
  const object = await getPrivateObject(file.key).catch((error) => {
    throw storageReadError(error, file.missing);
  });
  return new Response(object.body as BodyInit, {
    headers: { ...headers, "Content-Type": "image/png" },
  });
}
