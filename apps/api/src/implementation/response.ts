import { nullableResponseTimestamp, z } from "../openapi";

const step = z.object({
  key: z.string().openapi({
    description:
      "The step's stable key within its section, for example firstProject or a module's own step key",
  }),
  done: z.boolean(),
  manual: z.boolean().openapi({
    description:
      "Ticked by hand (training, go-live); the other steps tick themselves once the workspace has the thing.",
  }),
  checkedAt: nullableResponseTimestamp,
  owner: z
    .object({ id: z.string(), name: z.string(), image: z.string().nullable() })
    .nullable()
    .openapi({ description: "The member who looks after the step." }),
  dueOn: z.string().nullable().openapi({
    description: "The day the step should be done by, YYYY-MM-DD.",
  }),
});

export const implementationHubSchema = z
  .object({
    kind: z.enum(["projects", "manufacturing", "both"]),
    sections: z.array(
      z.object({
        key: z.string().openapi({
          description:
            "workspace, work, plant, golive, or app:<appKey> for a module that is on and that you may read",
        }),
        appKey: z.string().nullable(),
        steps: z.array(step),
      }),
    ),
    done: z.number().int(),
    total: z.number().int(),
  })
  .openapi("ImplementationHub");
