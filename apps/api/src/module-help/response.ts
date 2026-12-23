import { nullableResponseTimestamp, z } from "../openapi";

export const moduleSetupSchema = z
  .object({
    appKey: z.string(),
    steps: z
      .array(
        z.object({
          key: z.string().openapi({
            description:
              "The step's stable key within the module, for example workCenter or firstItem",
          }),
          done: z.boolean(),
        }),
      )
      .openapi({ description: "The module's first steps, in order" }),
    sampleData: z.object({
      available: z
        .boolean()
        .openapi({ description: "Whether the module offers sample data" }),
      loaded: z.boolean(),
      loadedAt: nullableResponseTimestamp,
      recordCount: z.number().int().openapi({
        description: "Records the load created that are still tracked",
      }),
    }),
  })
  .openapi("ModuleSetup");

export const removedSampleDataSchema = z
  .object({
    removed: z.number().int(),
    kept: z.number().int().openapi({
      description:
        "Sample records kept because people's own work uses them now; they stay as ordinary records",
    }),
    setup: moduleSetupSchema,
  })
  .openapi("RemovedModuleSampleData");

export const samplePlantSchema = z
  .object({
    loaded: z.boolean(),
    loadedAt: nullableResponseTimestamp,
    recordCount: z.number().int().openapi({
      description: "Records the load created that are still tracked",
    }),
    workOrderId: z.string().nullable().openapi({
      description:
        "The sample work order while it still exists (Production on at load)",
    }),
    itemId: z.string().nullable().openapi({
      description: "The sample finished product while it still exists",
    }),
  })
  .openapi("SamplePlant");

export const removedSamplePlantSchema = z
  .object({
    removed: z.number().int(),
    kept: z.number().int().openapi({
      description:
        "Sample records kept because people's own work uses them now; they stay as ordinary records",
    }),
    state: samplePlantSchema,
  })
  .openapi("RemovedSamplePlant");
