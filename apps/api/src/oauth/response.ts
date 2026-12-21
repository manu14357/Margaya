import { z } from "../openapi";

export const idTokenSchema = z
  .object({
    idToken: z.string().nullable().openapi({
      description:
        "The stored id_token for the user's `custom` OAuth account, or null when they have no such account.",
    }),
  })
  .openapi("OAuthIdToken");

export const appSessionSchema = z
  .object({
    user: z.object({
      id: z.string(),
      name: z.string(),
      email: z.string(),
      image: z.string().nullable(),
    }),
    workspace: z.object({ id: z.string(), name: z.string() }),
    write: z.boolean().openapi({
      description: "False while the person allowed reading only.",
    }),
  })
  .openapi("OAuthAppSession");
