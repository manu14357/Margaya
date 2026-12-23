import { SIGNATURE_MEANINGS } from "../database/schema";
import { z } from "../openapi";
import { SIGNATURE_KIND_KEYS } from "./kinds";

/**
 * The signing step a route takes in its body (`signature`). Leave it out
 * while the workspace does not ask signatures for the record kind; a route
 * that needs one answers 400 with code SIGNATURE_REQUIRED.
 */
const base64url = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^[A-Za-z0-9_-]*$/);

/** The browser's WebAuthn answer to a signing challenge (base64url fields). */
export const passkeyAnswerSchema = z
  .object({
    id: base64url(1024),
    rawId: base64url(1024),
    type: z.literal("public-key"),
    response: z.object({
      clientDataJSON: base64url(8192),
      authenticatorData: base64url(8192),
      signature: base64url(2048),
      userHandle: base64url(1024).nullable().optional(),
    }),
    authenticatorAttachment: z.string().max(32).nullable().optional(),
    clientExtensionResults: z.record(z.string(), z.unknown()).optional(),
  })
  .openapi("SignaturePasskeyAnswer");

export const signatureBodySchema = z
  .object({
    password: z.string().min(1).max(512).optional().openapi({
      description:
        "Your Margaya password, asked again to sign. Give this or passkey.",
    }),
    passkey: passkeyAnswerSchema.optional().openapi({
      description:
        "Sign with a passkey instead: the browser's answer to the challenge from POST /signatures/passkey/challenge.",
    }),
    meaning: z.enum(SIGNATURE_MEANINGS).openapi({
      description: "What the signature means: approved, reviewed or released.",
    }),
    comment: z.string().trim().max(500).nullable().optional(),
  })
  .refine((body) => Boolean(body.password) !== Boolean(body.passkey), {
    message: "Sign with your password or a passkey, not both",
    path: ["password"],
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
