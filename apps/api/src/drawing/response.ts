import {
  DRAWING_BALLOON_CHANGES,
  DRAWING_BALLOON_KINDS,
  DRAWING_BALLOON_SOURCES,
  DRAWING_BALLOON_STATES,
  DRAWING_FEATURES,
  DRAWING_UNITS,
  INSPECTION_CHARACTERISTIC_KINDS,
  INSPECTION_PLAN_STATUSES,
} from "../database/schema";
import { planItemRef } from "../inspection-plan/response";
import { responseTimestamp, z } from "../openapi";
import { TOLERANCE_CLASSES } from "./tolerances";

const size = z.number().nullable();

export const drawingListSchema = z
  .object({
    drawings: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        title: z.string(),
        revision: z.number(),
        revisionLabel: z.string().nullable(),
        item: planItemRef,
        fileName: z.string().nullable(),
        balloonCount: z.number(),
        openCount: z.number().openapi({
          description: "Balloons that wait for a person's decision.",
        }),
        updatedAt: responseTimestamp,
      }),
    ),
  })
  .openapi("DrawingList");

const box = z.object({
  page: z.number(),
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});

const facts = {
  text: z.string(),
  feature: z.enum(DRAWING_FEATURES),
  kind: z.enum(DRAWING_BALLOON_KINDS),
  quantity: z.number(),
  nominal: size,
  lowerLimit: size,
  upperLimit: size,
  unit: z.string().nullable(),
};

export const balloonSchema = z
  .object({
    id: z.string(),
    key: z.string().openapi({
      description:
        "Stays the same across revisions, and is the key of the inspection characteristic made from it.",
    }),
    number: z.number(),
    state: z.enum(DRAWING_BALLOON_STATES),
    source: z.enum(DRAWING_BALLOON_SOURCES),
    confidence: size,
    place: z
      .object({ page: z.number(), x: z.number(), y: z.number() })
      .nullable(),
    boxes: z.array(box),
    ...facts,
    name: z.string().nullable(),
    note: z.string().nullable(),
    change: z.enum(DRAWING_BALLOON_CHANGES).nullable().openapi({
      description:
        "Against the revision before: added, changed, removed, or check when nothing could be compared.",
    }),
    previous: z
      .object({ ...facts, restored: z.boolean().optional() })
      .nullable(),
  })
  .openapi("DrawingBalloon");

const planRef = z.object({
  id: z.string(),
  number: z.string(),
  name: z.string(),
  revision: z.number(),
  status: z.enum(INSPECTION_PLAN_STATUSES),
});

export const drawingSchema = z
  .object({
    id: z.string(),
    familyId: z.string(),
    number: z.string(),
    title: z.string(),
    revision: z.number(),
    revisionLabel: z.string().nullable(),
    newest: z.boolean().openapi({
      description: "Only the newest revision can be changed.",
    }),
    unit: z.enum(DRAWING_UNITS),
    toleranceClass: z.enum(TOLERANCE_CLASSES).nullable(),
    item: planItemRef,
    pages: z.array(z.object({ width: z.number(), height: z.number() })),
    file: z
      .object({
        id: z.string(),
        fileName: z.string(),
        mimeType: z.string(),
        size: z.number(),
        kind: z.enum(["pdf", "image", "model"]),
      })
      .nullable(),
    balloons: z.array(balloonSchema),
    revisions: z.array(
      z.object({
        id: z.string(),
        revision: z.number(),
        revisionLabel: z.string().nullable(),
        createdAt: responseTimestamp,
      }),
    ),
    plans: z.array(planRef.extend({ characteristicCount: z.number() })),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("Drawing");

export const deletedSchema = z.object({ deleted: z.literal(true) });

const dimension = z
  .object({
    ...facts,
    tolerance: z.enum(["stated", "fit", "general", "none"]).openapi({
      description:
        "Where the limits come from: written, an ISO 286 fit, the general tolerance class, or nowhere.",
    }),
    confidence: z.number(),
  })
  .openapi("DrawingDimension");

export const parsedCalloutSchema = z.object({
  dimension: dimension.nullable(),
});

export const sheetCalloutsSchema = z
  .object({
    hasText: z.boolean().openapi({
      description: "False for a scan, a photo and letters drawn as lines.",
    }),
    callouts: z.array(
      z.object({
        page: z.number(),
        box: box.omit({ page: true }),
        text: z.string(),
        confidence: z.number(),
        dimension: dimension.nullable(),
      }),
    ),
  })
  .openapi("DrawingCallouts");

const counts = {
  added: z.number(),
  same: z.number(),
  changed: z.number(),
  removed: z.number(),
  known: z.number().openapi({
    description: "Found, but on the drawing already or dismissed before.",
  }),
  leftOut: z.number(),
};

export const foundSchema = z
  .object({
    found: z.object({ ...counts, hasText: z.boolean() }),
    drawing: drawingSchema,
  })
  .openapi("DrawingReadResult");

export const planResultSchema = z
  .object({
    writes: z.enum(["draft", "new_revision", "new_plan"]),
    changes: z.array(
      z.object({
        action: z.enum(["add", "update", "same", "drop"]),
        number: z.number().nullable(),
        name: z.string(),
        kind: z.enum(INSPECTION_CHARACTERISTIC_KINDS),
        nominal: size,
        lowerLimit: size,
        upperLimit: size,
        unit: z.string().nullable(),
      }),
    ),
    plan: planRef.nullable(),
    undoToken: z.string().nullable().openapi({
      description: "For an hour, takes this change back.",
    }),
  })
  .openapi("DrawingPlanResult");

export const undoneSchema = z.object({ undone: z.literal(true) });
