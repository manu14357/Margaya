import { nullableResponseTimestamp, z } from "../openapi";

export const numberSequenceSchema = z
  .object({
    key: z.string(),
    appKey: z.string().openapi({ description: "The app that uses it." }),
    prefix: z.string(),
    suffix: z.string(),
    padding: z.number().int(),
    next: z.number().int().openapi({
      description: "The counter value the next number will carry.",
    }),
    preview: z.string().openapi({
      description:
        "The next number as it would read now. Showing it takes nothing; the number is taken when a record is saved, so another record may take it first.",
    }),
    updatedAt: nullableResponseTimestamp,
  })
  .openapi("NumberSequence");

export const numberSequenceListSchema = z
  .object({ sequences: z.array(numberSequenceSchema) })
  .openapi("NumberSequenceList");
