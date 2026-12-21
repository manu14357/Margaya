import { SIGNATURE_MEANINGS } from "../database/schema";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";

export const signatureSchema = z
  .object({
    id: z.string(),
    kind: z.string(),
    recordType: z.string(),
    recordId: z.string(),
    meaning: z.enum(SIGNATURE_MEANINGS),
    userId: z.string().nullable(),
    signerName: z.string(),
    method: z.enum(["password", "passkey"]),
    contentHash: z.string().openapi({
      description: "SHA-256 of the record's content when it was signed.",
    }),
    comment: z.string().nullable(),
    signedAt: responseTimestamp,
  })
  .openapi("RecordSignature");

export const signatureListSchema = z
  .object({ signatures: z.array(signatureSchema) })
  .openapi("RecordSignatureList");

export const signatureSettingsSchema = z
  .object({
    kinds: z.array(
      z.object({
        kind: z.string(),
        appKey: z.string(),
        required: z.boolean(),
      }),
    ),
    updatedAt: nullableResponseTimestamp,
  })
  .openapi("SignatureSettings");

export const signatureImageSchema = z
  .object({
    image: z
      .object({
        mimeType: z.string(),
        size: z.number().int(),
        updatedAt: responseTimestamp,
      })
      .nullable(),
  })
  .openapi("SignatureImage");
