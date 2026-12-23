import { APP_KEYS } from "@margaya/apps";
import { z } from "../openapi";
import { appKeySchema } from "../workspace-app/schema";
import { HELP_PAGES, type HelpKey } from "./registry";

export const moduleParam = z.object({
  workspaceId: z.string(),
  appKey: appKeySchema,
});

const HELP_KEYS = [
  ...APP_KEYS,
  ...(Object.keys(HELP_PAGES) as (keyof typeof HELP_PAGES)[]),
] as [HelpKey, ...HelpKey[]];

export const helpParam = z.object({
  workspaceId: z.string(),
  appKey: z.enum(HELP_KEYS).openapi({
    description:
      "An app's stable key, or a page under an app that has its own intro card (configurator, under items)",
  }),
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
