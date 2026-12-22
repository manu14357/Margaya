import { supplySchema } from "../item/schema";
import { MAX_NAME, MAX_NUMBER, MAX_WEIGHT_KG } from "../item/types";
import { z } from "../openapi";
import { acknowledgedWarningsField } from "../utils/posting";
import { MAX_BOM_LINES } from "./draft-bom";
import { BOM_LEVELS } from "./parts";

const id = z.string().min(1).max(64);
const partId = z.string().min(1).max(200);
const vec3 = z.array(z.number()).length(3);

export const modelParam = z.object({ modelId: z.string() });

export const bomProposalQuery = z.object({
  levels: z.enum(BOM_LEVELS).optional().openapi({
    description:
      "top (default): the direct sub-assemblies and parts; parts: every single part, whatever holds it.",
  }),
  itemId: id.optional().openapi({
    description: "The item the BOM is for; it is never proposed as a line.",
  }),
});

export const draftBomBody = z
  .object({
    itemId: id.openapi({ description: "The item that gets the draft method." }),
    lines: z
      .array(
        z
          .object({
            quantity: z.number().positive().max(1_000_000),
            itemId: id.optional().openapi({
              description: "The existing item this line uses.",
            }),
            newItem: z
              .object({
                name: z.string().trim().min(1).max(MAX_NAME),
                number: z
                  .string()
                  .max(MAX_NUMBER)
                  .nullable()
                  .optional()
                  .openapi({
                    description:
                      "Left out, the next number of the item sequence is taken.",
                  }),
                supply: supplySchema,
                weightKg: z
                  .number()
                  .positive()
                  .max(MAX_WEIGHT_KG)
                  .nullable()
                  .optional(),
              })
              .optional()
              .openapi({ description: "Creates a part for this line." }),
          })
          .refine((line) => Boolean(line.itemId) !== Boolean(line.newItem), {
            message: "Give itemId or newItem",
          }),
      )
      .min(1)
      .max(MAX_BOM_LINES),
    acknowledgedWarnings: acknowledgedWarningsField,
  })
  .openapi("CreateDraftBomRequest");

export const interferenceBody = z
  .object({
    pairs: z
      .array(z.array(partId).length(2))
      .min(1)
      .max(500)
      .optional()
      .openapi({
        description:
          "The parts to check against each other; all when left out.",
      }),
    motion: z
      .object({
        partIds: z.array(partId).min(1).max(500),
        direction: vec3.openapi({
          description: "Along the model's own axes; any length but zero.",
        }),
        distanceMm: z.number().positive().max(1_000_000),
      })
      .optional()
      .openapi({ description: "Moves these parts in a straight line." }),
  })
  .openapi("CheckInterferenceRequest");
