import {
  DRAWING_BALLOON_KINDS,
  DRAWING_FEATURES,
  DRAWING_UNITS,
} from "../database/schema";
import { createPlanBody } from "../inspection-plan/schema";
import { z } from "../openapi";
import { TOLERANCE_CLASSES } from "./tolerances";
import { MAX_BALLOONS, MAX_DRAWING_PAGES } from "./types";

const id = (description: string) => z.string().min(1).openapi({ description });
const text = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) => text(max).nullable().optional();
const size = z.number().finite().nullable().optional();
const share = z.number().min(0).max(1);
const page = z.number().int().min(1).max(MAX_DRAWING_PAGES);

export const workspaceIdParam = z.object({
  workspaceId: id("The workspace's id."),
});
export const drawingIdParam = z.object({ drawingId: id("The drawing's id.") });
export const balloonIdParam = drawingIdParam.extend({
  balloonId: id("The balloon's id."),
});

export const listDrawingsQuery = z.object({
  itemId: z.string().min(1).optional(),
  q: z.string().max(200).optional(),
});

const source = z
  .object({
    recordType: z.string().min(1).max(64),
    recordId: z.string().min(1).max(64),
    fileId: z.string().min(1).max(64),
  })
  .openapi("DrawingSourceFile", {
    description:
      "A file of another record to copy onto the drawing, for example an item's drawing. The caller needs to be able to open it there.",
  });

const drawingFields = {
  title: text(200).min(1),
  itemId: z.string().min(1).nullable().optional(),
  revisionLabel: optionalText(40).openapi({
    description: "The revision printed on the sheet.",
  }),
  unit: z.enum(DRAWING_UNITS).optional().openapi({
    description: "What a bare number on the sheet is measured in.",
  }),
  toleranceClass: z.enum(TOLERANCE_CLASSES).nullable().optional().openapi({
    description:
      "ISO 2768-1 class (f, m, c or v) for sizes without a tolerance. Read from the sheet when it names one and this is left out.",
  }),
};

export const createDrawingBody = z
  .object({ ...drawingFields, source: source.optional() })
  .openapi("CreateDrawing");

export const updateDrawingBody = z
  .object({ ...drawingFields, title: drawingFields.title.optional() })
  .openapi("UpdateDrawing");

export const setFileBody = z
  .object({
    fileId: id("One of the drawing's own record files (type `drawing`)."),
  })
  .openapi("SetDrawingFile");

export const reviseDrawingBody = z
  .object({
    revisionLabel: drawingFields.revisionLabel,
    source: source.optional(),
  })
  .openapi("ReviseDrawing");

const place = z
  .object({ page, x: share, y: share })
  .openapi("DrawingBalloonPlace", {
    description:
      "The balloon's middle, as shares (0 to 1) of the page's width and height from its top left corner.",
  });
const box = z
  .object({ page, x: share, y: share, width: share, height: share })
  .openapi("DrawingBox", {
    description: "Where the callout stands, as shares of its page.",
  });

const balloonFields = {
  place: place.nullable().optional(),
  boxes: z.array(box).max(50).optional(),
  text: text(500).optional().openapi({
    description: "The callout as written on the drawing.",
  }),
  name: optionalText(200),
  feature: z.enum(DRAWING_FEATURES).optional(),
  kind: z.enum(DRAWING_BALLOON_KINDS).optional().openapi({
    description:
      "number: measured against its limits. pass_fail: a gauge or a look decides.",
  }),
  quantity: z.number().int().min(1).max(10_000).optional(),
  nominal: size,
  lowerLimit: size,
  upperLimit: size,
  unit: optionalText(40),
  note: optionalText(2000),
};

export const createBalloonBody = z
  .object(balloonFields)
  .openapi("CreateDrawingBalloon");
export const updateBalloonBody = z
  .object({
    ...balloonFields,
    number: z.number().int().min(1).max(100_000).optional().openapi({
      description: "A number another balloon has is swapped with it.",
    }),
  })
  .openapi("UpdateDrawingBalloon");

const ids = z.array(z.string().min(1)).max(MAX_BALLOONS);

export const decideBody = z
  .object({
    accept: ids.optional().openapi({
      description:
        "Agree with what was found: keep the balloon, take its new sizes, or take a removed one off.",
    }),
    reject: ids.optional().openapi({
      description:
        "Disagree: dismiss the balloon, put its old sizes back, or keep the one said to be removed.",
    }),
    reopen: ids.optional().openapi({
      description:
        "Undo a decision: the balloon waits again. A balloon placed by hand that was taken off comes back.",
    }),
  })
  .openapi("DecideDrawingBalloons");

export const mergeBody = z
  .object({
    targetId: id("The balloon that stays, with its number."),
    otherIds: ids.min(1),
  })
  .openapi("MergeDrawingBalloons");

export const removeBody = z
  .object({ ids: ids.min(1) })
  .openapi("RemoveDrawingBalloons");

export const parseCalloutQuery = z.object({
  text: z.string().min(1).max(500),
});

const area = z
  .object({ x: share, y: share, width: share, height: share })
  .refine(
    (value) =>
      value.width >= 0.02 &&
      value.height >= 0.02 &&
      value.x + value.width <= 1.0001 &&
      value.y + value.height <= 1.0001,
    { message: "a part of the page, at least 2% wide and high" },
  );

export const readAiBody = z
  .object({
    page,
    area: area.optional().openapi({
      description:
        "Read only this part of the page (shares 0 to 1), in the same detail as a whole page. Good for large sheets.",
    }),
  })
  .openapi("ReadDrawingWithAi");

export const addToPlanBody = z
  .object({
    planId: z.string().min(1).optional().openapi({
      description:
        "The plan to add to: its draft, or a new draft revision when only an active one exists.",
    }),
    newPlan: createPlanBody
      .omit({ characteristics: true })
      .optional()
      .openapi({ description: "Make a new draft plan instead." }),
    dryRun: z.boolean().default(false).openapi({
      description: "Only return what would change.",
    }),
  })
  .refine((value) => Boolean(value.planId) !== Boolean(value.newPlan), {
    message: "give planId or newPlan",
  })
  .openapi("AddDrawingToPlan");

export const undoPlanBody = z
  .object({ undoToken: z.string().min(1).max(500_000) })
  .openapi("UndoAddDrawingToPlan");
