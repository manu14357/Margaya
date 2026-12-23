import { SHARE_LINK_KINDS } from "../database/schema";
import { z } from "../openapi";
import { SHARED_RECORD_TYPES } from "./registry";
import { MAX_LINK_DAYS } from "./service";

const id = z.string().min(1).max(64);

export const workspaceIdParam = z.object({ workspaceId: id });
export const linkParam = z.object({ workspaceId: id, linkId: id });

const recordRef = {
  recordType: z.enum(SHARED_RECORD_TYPES),
  recordId: id,
};
export const listLinksQuery = z.object(recordRef);

export const createLinkBody = z
  .object({
    ...recordRef,
    kind: z.enum(SHARE_LINK_KINDS).optional().openapi({
      description:
        "Which page the link opens, for records with more than one; the record's usual page when left out.",
    }),
    recipientName: z.string().trim().max(200).nullish(),
    recipientEmail: z
      .email()
      .max(320)
      .nullish()
      .openapi({ description: "Who the link is for; nothing is sent." }),
    showPrices: z.boolean().optional().openapi({
      description:
        "Order status pages and customer portals only: show prices and totals on the page. Off when left out; needs sales_price:read.",
    }),
    expiresInDays: z.number().int().min(1).max(MAX_LINK_DAYS).optional(),
  })
  .openapi("CreateShareLink");
