import { z } from "../openapi";

export const importProjectParam = z.object({
  projectId: z.string().min(1).max(64),
});

export const importRunParam = z.object({
  id: z.string().min(1).max(64),
});

const dryRun = z.enum(["true", "false"]).optional().openapi({
  description:
    "`true` reads everything and writes nothing: the report says what a real run would create. Default false.",
});

export const importFileQuery = z.object({
  dryRun,
  fileName: z.string().max(255).optional().openapi({
    description: "The file's name, shown in the import history.",
  }),
});

/** The raw file as the request body, for OpenAPI. */
export const binaryBody = z.string().openapi({ format: "binary" });
