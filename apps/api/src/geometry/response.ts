import { z } from "../openapi";
import { DIMENSION_KINDS, GEOMETRY_FAILURES, GEOMETRY_STATUSES } from "./types";

const vec3 = z.array(z.number()).length(3);
const box = z.object({ min: vec3, max: vec3 });

const state = {
  id: z.string().openapi({
    description: "The model's id in the /geometry routes.",
  }),
  status: z.enum(GEOMETRY_STATUSES),
  reason: z.enum(GEOMETRY_FAILURES).nullable().openapi({
    description:
      "Why the last try failed. A queued model with a reason is tried again by itself.",
  }),
  hasParts: z.boolean().openapi({
    description: "Whether the parts tree can be read.",
  }),
  dimensions: z.number().int().openapi({
    description: "Dimensions, tolerances, datums and notes in the model.",
  }),
};

export const geometryStateSchema = z.object(state).openapi("GeometryState");

const measures = {
  size: vec3.nullable().openapi({
    description: "Width, depth and height in mm, along the file's own axes.",
  }),
  area: z.number().nullable().openapi({ description: "Surface, in mm2." }),
  volume: z.number().nullable().openapi({
    description:
      "Volume in mm3, sub-parts included; null when a body isn't closed.",
  }),
};

export const geometryModelSchema = z
  .object({
    ...state,
    webUrl: z.string().nullable().openapi({
      description: "The optimised web model (binary glTF, metres, Y up).",
    }),
    webSize: z.number().nullable().openapi({
      description: "Bytes sent for the web model (gzip-compressed).",
    }),
    posterUrl: z.string().nullable().openapi({
      description: "A 512 px PNG of the model on a transparent background.",
    }),
    ...measures,
  })
  .openapi("GeometryModel");

export const geometryPartSchema = z
  .object({
    id: z.string().openapi({
      description:
        "Stays the same when the file is converted again or replaced by a new revision that keeps the names. The web model's nodes carry it as `partId`.",
    }),
    parentId: z.string().nullable(),
    assembly: z.boolean(),
    name: z.string(),
    color: z.string().nullable().openapi({ description: "#rrggbb" }),
    shape: z.string().nullable().openapi({
      description: "Equal for parts of the same shape.",
    }),
    count: z.number().int().openapi({
      description: "How many times the model holds this shape.",
    }),
    transform: z.array(z.number()).length(16).nullable().openapi({
      description: "Its place in the model: a column-major 4x4 matrix, in mm.",
    }),
    bounds: box.nullable(),
    volumeMm3: z.number().nullable(),
  })
  .openapi("GeometryPart");

export const geometryDetailSchema = z
  .object({
    model: geometryModelSchema,
    source: z.object({
      fileName: z.string(),
      recordType: z.string().nullable(),
      recordId: z.string().nullable(),
      fileId: z.string().nullable(),
      taskId: z.string().nullable(),
    }),
    centre: vec3.nullable().openapi({
      description: "Centre of gravity in mm, as if of one material.",
    }),
    triangles: z.number().int(),
    partCount: z.number().int(),
    format: z.string().nullable(),
    warnings: z.array(z.string()).openapi({
      description: "Codes of what could not be read from the file.",
    }),
    parts: z.array(geometryPartSchema).openapi({
      description:
        "Every part and sub-assembly, parents before their children. Empty when the model has no tree.",
    }),
  })
  .openapi("GeometryDetail");

export const modelDimensionSchema = z
  .object({
    id: z.string(),
    kind: z.enum(DIMENSION_KINDS),
    type: z.string().openapi({
      description: "diameter, flatness, position and so on.",
    }),
    text: z.string().openapi({ description: "As a drawing would print it." }),
    nominal: z.number().nullable(),
    upper: z.number().nullable().openapi({
      description:
        "The signed upper deviation; for a tolerance, the width of its zone.",
    }),
    lower: z.number().nullable().openapi({
      description: "The signed lower deviation.",
    }),
    unit: z.enum(["mm", "deg"]).nullable(),
    datums: z.array(z.string()),
    modifiers: z.array(z.string()),
    partIds: z.array(z.string()),
    position: vec3.nullable(),
  })
  .openapi("ModelDimension");

export const modelDimensionListSchema = z
  .object({ dimensions: z.array(modelDimensionSchema) })
  .openapi("ModelDimensionList");

export const bomProposalSchema = z
  .object({
    lines: z.array(
      z.object({
        key: z.string(),
        name: z.string(),
        assembly: z.boolean(),
        quantity: z.number().int(),
        partIds: z.array(z.string()),
        size: vec3.nullable(),
        volumeMm3: z.number().nullable(),
        item: z
          .object({
            id: z.string(),
            number: z.string(),
            revision: z.string(),
            name: z.string(),
            supply: z.enum(["make", "buy", "stock"]),
          })
          .nullable()
          .openapi({
            description:
              "The item with this number, reference or name; null when none or several have it.",
          }),
      }),
    ),
    truncated: z.boolean().openapi({
      description: "The model has more different parts than one BOM takes.",
    }),
  })
  .openapi("BomProposal");

export const draftBomSchema = z
  .object({
    methodId: z.string(),
    version: z.number().int(),
    createdItems: z.number().int(),
  })
  .openapi("CreatedDraftBom");

export const interferenceSchema = z
  .object({
    contacts: z.array(
      z.object({
        a: z.string(),
        b: z.string(),
        depthMm: z.number(),
        atMm: z.number().nullable().openapi({
          description: "How far the parts had moved; null at rest.",
        }),
      }),
    ),
    checkedPairs: z.number().int(),
    truncated: z.boolean(),
  })
  .openapi("InterferenceResult");
