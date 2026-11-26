import { z } from "../openapi";
import { PAGE_TAG_COLORS, PAGE_TAG_LIMITS } from "./types";

// Request schemas for /api/page-tag.

export const workspaceTagsParam = z.object({ workspaceId: z.string() });

export const pageTagParam = z.object({ id: z.string() });

export const pageTagAssignmentParam = z.object({
  pageId: z.string(),
  tagId: z.string(),
});

const tagName = z
  .string()
  .trim()
  .min(1, "Name the tag")
  .max(PAGE_TAG_LIMITS.nameLength, "Keep the tag name under 50 characters")
  .openapi({
    description:
      "1 to 50 characters after trimming, unique in the workspace ignoring case.",
  });

const tagColor = z.enum(PAGE_TAG_COLORS).openapi({
  description: "One of the label colors.",
});

export const createPageTagBody = z
  .object({ name: tagName, color: tagColor.optional() })
  .strict();

export const updatePageTagBody = z
  .object({ name: tagName.optional(), color: tagColor.optional() })
  .strict()
  .refine((body) => body.name !== undefined || body.color !== undefined, {
    message: "Provide a name or a color",
  });
