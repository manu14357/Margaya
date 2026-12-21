import { SIGNATURE_MEANINGS } from "../database/schema";
import { z } from "../openapi";
import { SIGNATURE_KIND_KEYS } from "./kinds";

/**
 * The signing step a route takes in its body (`signature`). Leave it out
 * while the workspace does not ask signatures for the record kind; a route
 * that needs one answers 400 with code SIGNATURE_REQUIRED.
 */
export const signatureBodySchema = z
  .object({
    password: z.string().min(1).max(512).openapi({
      description: "Your Margaya password, asked again to sign.",
    }),
    meaning: z.enum(SIGNATURE_MEANINGS).openapi({
      description: "What the signature means: approved, reviewed or released.",
    }),
    comment: z.string().trim().max(500).nullable().optional(),
  })
  .openapi("SignatureInput");

export type SignatureBody = z.infer<typeof signatureBodySchema>;

export const workspaceParam = z.object({ workspaceId: z.string() });

export const recordParam = z.object({
  workspaceId: z.string(),
  recordType: z.string().max(64),
  recordId: z.string().max(64),
});

export const updateSettingsBody = z
  .object({
    kinds: z
      .array(z.enum(SIGNATURE_KIND_KEYS as [string, ...string[]]))
      .max(SIGNATURE_KIND_KEYS.length),
  })
  .openapi("UpdateSignatureSettingsRequest");

export const signatureImageBody = z
  .object({
    contentType: z.enum(["image/png", "image/jpeg"]),
    data: z.string().min(1).max(400_000).openapi({
      description: "The picture, base64 encoded (a data URL is fine).",
    }),
  })
  .openapi("SignatureImageUpload");
