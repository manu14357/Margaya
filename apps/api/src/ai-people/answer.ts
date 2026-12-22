import { AiError } from "../ai/errors";
import { z } from "../openapi";

/** The JSON Schema a structured answer is asked for, from its Zod schema. */
export function answerJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _, ...json } = z.toJSONSchema(schema) as Record<
    string,
    unknown
  >;
  return json;
}

/** The answer, or AI_PROVIDER_ERROR when it has another shape. */
export function readAnswer<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  throw new AiError(
    "AI_PROVIDER_ERROR",
    "The AI model did not answer in the expected format",
  );
}
