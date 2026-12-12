import { SHARE_LINK_KINDS } from "../database/schema";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";

export const shareLinkSchema = z
  .object({
    id: z.string(),
    kind: z.enum(SHARE_LINK_KINDS),
    showPrices: z.boolean().openapi({
      description:
        "Whether an order status page or a customer portal shows prices.",
    }),
    recipientName: z.string().nullable(),
    recipientEmail: z.string().nullable(),
    expiresAt: responseTimestamp,
    revokedAt: nullableResponseTimestamp,
    firstOpenedAt: nullableResponseTimestamp,
    lastOpenedAt: nullableResponseTimestamp,
    openCount: z.number().int(),
    answeredAt: nullableResponseTimestamp,
    createdAt: responseTimestamp,
  })
  .openapi("ShareLink");

export const shareLinkListSchema = z
  .object({ links: z.array(shareLinkSchema) })
  .openapi("ShareLinkList");

export const createdShareLinkSchema = z
  .object({
    id: z.string(),
    url: z.string().openapi({
      description:
        "The link, shown only in this answer. Margaya keeps a hash and can't show it again.",
    }),
    expiresAt: responseTimestamp,
  })
  .openapi("CreatedShareLink");

export const revokedShareLinkSchema = z
  .object({ revoked: z.boolean() })
  .openapi("RevokedShareLink");
