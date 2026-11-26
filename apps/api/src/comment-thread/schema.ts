import { z } from "../openapi";
import { REACTION_EMOJI } from "../reaction/emoji";
import { THREAD_LIMITS } from "./rules";
import { ANCHOR_KINDS } from "./types";

// Request schemas for comment threads on pages and whiteboards.

export const threadTargetParam = z.object({ id: z.string() });

export const threadParam = z.object({
  id: z.string(),
  threadId: z.string(),
});

export const threadCommentParam = z.object({
  id: z.string(),
  threadId: z.string(),
  commentId: z.string(),
});

export const threadReactionParam = z.object({
  id: z.string(),
  threadId: z.string(),
  commentId: z.string(),
  emoji: z.string().openapi({
    description: `The reaction key, one of: ${REACTION_EMOJI.join(", ")}.`,
    example: "thumbs_up",
  }),
});

const content = z
  .string()
  .trim()
  .min(1)
  .max(THREAD_LIMITS.commentLength)
  .openapi({
    description:
      "Markdown, at most 20,000 characters. Mentioned workspace members are notified.",
  });

const relativePosition = z
  .string()
  .min(1)
  .max(THREAD_LIMITS.relativePositionLength)
  .regex(/^[A-Za-z0-9+/=_-]+$/, "Expected base64");

const coordinate = z.number().finite().min(-1e7).max(1e7);

export const threadAnchorSchema = z
  .object({
    kind: z.enum(ANCHOR_KINDS).openapi({
      description:
        "page, text or block on a page; board, element or point on a whiteboard.",
    }),
    start: relativePosition.optional().openapi({
      description:
        "text: the start of the range; block: a position in the block. A Yjs relative position into the page's document, base64.",
    }),
    end: relativePosition.optional().openapi({
      description: "text: the end of the range, like start.",
    }),
    elementId: z
      .string()
      .min(1)
      .max(THREAD_LIMITS.elementIdLength)
      .optional()
      .openapi({ description: "element: the board element's id." }),
    x: coordinate.optional().openapi({
      description: "element and point: the pin's board x coordinate.",
    }),
    y: coordinate.optional(),
    quote: z
      .string()
      .max(THREAD_LIMITS.quoteLength * 4)
      .optional()
      .openapi({
        description:
          "The selected text when the thread begins; cut to 500 characters.",
      }),
  })
  .superRefine((anchor, ctx) => {
    const need = (field: "start" | "end" | "elementId" | "x" | "y") => {
      if (anchor[field] === undefined) {
        ctx.addIssue({
          code: "custom",
          path: [field],
          message: `Required for a ${anchor.kind} anchor`,
        });
      }
    };
    if (anchor.kind === "text") {
      need("start");
      need("end");
    }
    if (anchor.kind === "block") need("start");
    if (anchor.kind === "element") {
      need("elementId");
      need("x");
      need("y");
    }
    if (anchor.kind === "point") {
      need("x");
      need("y");
    }
  });

export const createThreadBody = z.object({
  content,
  anchor: threadAnchorSchema.optional().openapi({
    description: "Where the thread sits. Left out: the whole page or board.",
  }),
});

export const threadCommentBody = z.object({ content });

export const updateThreadBody = z.object({
  resolved: z.boolean().openapi({
    description: "true resolves the thread, false reopens it.",
  }),
});
