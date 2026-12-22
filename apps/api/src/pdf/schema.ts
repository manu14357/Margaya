import { z } from "../openapi";

export const recordPdfParam = z.object({
  workspaceId: z.string(),
  recordType: z.string().max(64).openapi({
    description: "The app record type, for example item.",
  }),
  recordId: z.string().max(64),
  document: z.string().max(64).openapi({
    description:
      "The document of the record type, for example sheet or bom for an item.",
  }),
});

export const recordPdfQuery = z.object({
  paper: z.enum(["a4", "letter"]).optional().openapi({
    description:
      "Paper size. Letter for en-US and A4 for every other language when left out.",
  }),
  locale: z.string().max(35).optional().openapi({
    description:
      "Language to print in, for example de-DE. Your saved language, then the Accept-Language header, when left out.",
  }),
  note: z.string().trim().max(1000).optional().openapi({
    description:
      "Text printed under the heading of this copy only, for example a word for the shop floor. Not saved.",
  }),
});
