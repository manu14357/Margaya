import { z } from "../openapi";
import {
  DEFAULT_DWELL_SECONDS,
  MAX_DWELL_SECONDS,
  MAX_SLIDES,
  MAX_TILE_VALUE,
  MAX_TILES,
  MIN_DWELL_SECONDS,
  WALLBOARD_GOOD_WHEN,
  WALLBOARD_SLIDE_SOURCES,
  WALLBOARD_THEMES,
  WALLBOARD_TILE_KINDS,
} from "./types";

export const projectIdParam = z.object({ projectId: z.string() });

export const wallboardIdParam = z.object({ id: z.string() });

export const tileParam = z.object({ id: z.string(), tileId: z.string() });

export const wallboardTokenParam = z.object({
  token: z.string().openapi({
    description: "The wallboard's secret screen token, from its screen link",
  }),
});

export const slideParam = wallboardTokenParam.extend({
  index: z.coerce
    .number()
    .int()
    .min(0)
    .max(MAX_SLIDES - 1)
    .openapi({
      description: "The slide's index, from the wallboard's `slides`",
    }),
});

const tileNumber = z.number().min(-MAX_TILE_VALUE).max(MAX_TILE_VALUE);

export const wallboardSlideInput = z
  .object({
    source: z.enum(WALLBOARD_SLIDE_SOURCES).openapi({
      description:
        "board: the project's board (every column). view: a shared saved view of the project, shown in its own layout. work_center: what runs at a work center and what comes next, for the project's work orders (Production app). schedule: the same for every work center, with the times the plan starts them (Scheduling app). maintenance: the maintenance scoreboard of every work center, counting the project's maintenance orders (Maintenance app).",
    }),
    viewId: z.string().min(1).max(128).nullable().optional().openapi({
      description:
        "For source view: a view of this project shared with the workspace. Private views can't be shown.",
    }),
    workCenterId: z.string().min(1).max(128).nullable().optional().openapi({
      description: "For source work_center: an active work center.",
    }),
    dwellSeconds: z
      .number()
      .int()
      .min(MIN_DWELL_SECONDS)
      .max(MAX_DWELL_SECONDS)
      .default(DEFAULT_DWELL_SECONDS)
      .openapi({ description: "Seconds on screen before the next slide." }),
  })
  .strict()
  .openapi("WallboardSlideInput");

export const wallboardTileInput = z
  .object({
    id: z.string().min(1).max(128).optional().openapi({
      description:
        "An existing tile's id, to keep it (and its manual value) when updating; leave out for a new tile.",
    }),
    label: z.string().trim().min(1).max(60),
    kind: z.enum(WALLBOARD_TILE_KINDS).openapi({
      description:
        "manual: a number set here or pushed by a script. column: tasks in one column. overdue: open tasks past their due date. label: open tasks with a label.",
    }),
    columnId: z.string().min(1).max(128).nullable().optional().openapi({
      description: "For kind column: a column of this project.",
    }),
    labelName: z.string().trim().min(1).max(64).nullable().optional().openapi({
      description: "For kind label: the label's name.",
    }),
    value: tileNumber.nullable().optional().openapi({
      description:
        "For kind manual: the value to show. Left out, an existing tile keeps its value.",
    }),
    unit: z.string().trim().max(12).optional().openapi({
      description: 'A short unit shown after the value, such as "%" or "days".',
    }),
    target: tileNumber.nullable().optional().openapi({
      description: "A target shown under the value.",
    }),
    goodWhen: z.enum(WALLBOARD_GOOD_WHEN).optional().openapi({
      description:
        "above (default): higher is better, so values at or below the thresholds warn. below: lower is better.",
    }),
    warnAt: tileNumber.nullable().optional().openapi({
      description: "At this value the tile turns amber.",
    }),
    alertAt: tileNumber.nullable().optional().openapi({
      description: "At this value the tile turns red.",
    }),
  })
  .strict()
  .openapi("WallboardTileInput");

const name = z.string().trim().min(1).max(80);

export const createWallboardBody = z
  .object({
    name,
    theme: z.enum(WALLBOARD_THEMES).default("dark"),
    showClock: z.boolean().default(true),
    slides: z.array(wallboardSlideInput).max(MAX_SLIDES).default([]),
    tiles: z.array(wallboardTileInput).max(MAX_TILES).default([]),
  })
  .strict()
  .openapi("CreateWallboardBody");

export const updateWallboardBody = z
  .object({
    name: name.optional(),
    theme: z.enum(WALLBOARD_THEMES).optional(),
    showClock: z.boolean().optional(),
    slides: z.array(wallboardSlideInput).max(MAX_SLIDES).optional(),
    tiles: z.array(wallboardTileInput).max(MAX_TILES).optional().openapi({
      description:
        "The full tile list in display order: tiles without an id are added, existing tiles left out are removed.",
    }),
  })
  .strict()
  .openapi("UpdateWallboardBody");

export const tileValueBody = z
  .object({
    value: tileNumber.nullable().openapi({
      description: "The number to show; null clears it.",
      example: 128,
    }),
  })
  .strict()
  .openapi("WallboardTileValueBody");

export type WallboardSlideInput = z.infer<typeof wallboardSlideInput>;
export type WallboardTileInput = z.infer<typeof wallboardTileInput>;
export type CreateWallboardInput = z.infer<typeof createWallboardBody>;
export type UpdateWallboardInput = z.infer<typeof updateWallboardBody>;
