import {
  MAX_CAPTURE_IMAGE_BASE64,
  MAX_CAPTURE_IMAGES,
} from "../ai-capture/images";
import { answerLocale, localeTag } from "../ai-translate/schema";
import { reportDay } from "../maintenance/report-period";
import { z } from "../openapi";
import { MAX_DRAFT_TEXT } from "./types";

// Request schemas of the production, quality and maintenance helpers.

const id = z.string().min(1).max(64);

export const workspaceParam = z.object({ workspaceId: id });
export const versionParam = z.object({
  workspaceId: id,
  instructionId: id,
  versionId: id,
});
export const issueParam = z.object({ issueId: id });
export const fmeaParam = z.object({ fmeaId: id });
export const inspectionPlanParam = z.object({ planId: id });
export const recordParam = z.object({ id });

export const answerBody = z
  .object({ locale: answerLocale })
  .openapi("AiPlantAnswerInput");

export const draftInstructionBody = z
  .object({
    locale: answerLocale,
    itemId: id.optional().openapi({
      description:
        "Draft from this item's routing. Needs item:read; the routing also item_method:read.",
    }),
    operationId: id.optional().openapi({
      description: "Only this operation of one of the item's make methods.",
    }),
    text: z.string().max(MAX_DRAFT_TEXT).optional().openapi({
      description: "Notes or an old document to draft from.",
    }),
    images: z
      .array(
        z.object({
          mediaType: z.enum(["image/png", "image/jpeg", "image/webp"]),
          data: z.string().min(1).max(MAX_CAPTURE_IMAGE_BASE64).openapi({
            description: "Base64 of the photo, at most 3.75 MB decoded.",
          }),
        }),
      )
      .max(MAX_CAPTURE_IMAGES)
      .default([])
      .openapi({ description: "Photos of the work, in order." }),
    draft: z.object({ instructionId: id, versionId: id }).optional().openapi({
      description:
        "A draft that already has steps: only the missing ones are proposed.",
    }),
  })
  .refine(
    (body) =>
      Boolean(body.itemId || body.operationId || body.text?.trim()) ||
      body.images.length > 0,
    { message: "Give an item, a text or a photo to draft from" },
  )
  .openapi("AiInstructionDraftInput");

export const translateInstructionBody = z
  .object({
    targetLocale: localeTag.optional().openapi({
      description:
        "The reader's language, such as de-DE. Default: the language saved in the caller's profile.",
    }),
  })
  .openapi("AiInstructionTranslateInput");

export const handoverBody = z
  .object({
    locale: answerLocale,
    hours: z.number().int().min(1).max(24).optional().openapi({
      description:
        "The last so many hours (default 8), when no shift is named.",
    }),
    shiftId: id.optional().openapi({
      description:
        "A shift (People app): the one going on now, else the last that ran.",
    }),
  })
  .openapi("AiShiftHandoverInput");

export const spcBody = z
  .object({
    locale: answerLocale,
    familyId: id.openapi({ description: "The plan's family id." }),
    key: id.openapi({ description: "The characteristic's key." }),
    lots: z.number().int().min(2).max(200).optional().openapi({
      description: "How many of the newest lots to look at (default 50).",
    }),
  })
  .openapi("AiSpcExplainInput");

export const oeeBody = z
  .object({
    locale: answerLocale,
    from: reportDay.optional(),
    to: reportDay.optional(),
    workCenterId: id.optional(),
    siteId: id.optional(),
  })
  .openapi("AiOeeExplainInput");

export const characteristicsBody = z
  .object({
    locale: answerLocale,
    current: z.array(z.string().max(200)).max(100).optional().openapi({
      description: "Names in the editor that are not saved yet.",
    }),
  })
  .openapi("AiCharacteristicProposalInput");
