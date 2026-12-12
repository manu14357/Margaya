import { z } from "../openapi";
import { appKeySchema } from "../workspace-app/schema";

export const moduleParam = z.object({
  workspaceId: z.string(),
  appKey: appKeySchema,
});

export const loadSampleDataBody = z
  .object({
    locale: z.string().max(20).optional().openapi({
      description:
        "Language of the sample names (a supported locale such as de-DE); the account's language when left out.",
    }),
  })
  .openapi("LoadModuleSampleData");

export const workspaceParam = z.object({ workspaceId: z.string() });

export const loadSamplePlantBody = z
  .object({
    locale: z.string().max(20).optional().openapi({
      description:
        "Language of the sample names (a supported locale such as de-DE); the account's language when left out.",
    }),
  })
  .openapi("LoadSamplePlant");
