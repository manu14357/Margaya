import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import type { geometryModelTable } from "../database/schema";
import { storageReadError } from "../storage/read-errors";
import { getPrivateObject } from "../storage/s3";
import { geometryKey } from "./files";
import type { ModelDimension, PartNode } from "./types";

type Stored = { tree: PartNode; pmi: ModelDimension[] };

const gunzipAsync = promisify(gunzip);

/** The model's stored parts tree or dimensions; null when it has none. */
export async function readStored<K extends keyof Stored>(
  model: typeof geometryModelTable.$inferSelect,
  file: K,
): Promise<Stored[K] | null> {
  const key = geometryKey(model, file);
  if (!key) return null;
  try {
    const { body } = await getPrivateObject(key);
    const bytes = Buffer.from(
      await new Response(body as BodyInit).arrayBuffer(),
    );
    return JSON.parse((await gunzipAsync(bytes)).toString("utf8"));
  } catch (error) {
    throw storageReadError(error, "The model's parts are not stored any more");
  }
}
