import { z } from "../openapi";
import { SHARED_RECORD_TYPES } from "./records";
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
    recipientName: z.string().trim().max(200).nullish(),
    recipientEmail: z
      .email()
      .max(320)
      .nullish()
      .openapi({ description: "Who the link is for; nothing is sent." }),
    expiresInDays: z.number().int().min(1).max(MAX_LINK_DAYS).optional(),
  })
  .openapi("CreateShareLink");
