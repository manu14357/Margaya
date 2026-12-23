import { WORK_ORDER_PRIORITIES } from "../database/schema";
import { machineNowSchema } from "../machine-signal/response";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import {
  WALLBOARD_GOOD_WHEN,
  WALLBOARD_LAYOUTS,
  WALLBOARD_SLIDE_SOURCES,
  WALLBOARD_THEMES,
  WALLBOARD_TILE_KINDS,
} from "./types";

const tileStatus = z.enum(["good", "warn", "alert", "neutral"]).openapi({
  description:
    "The tile's colour from its thresholds: good (green), warn (amber), alert (red), or neutral without a value or thresholds.",
});

export const wallboardSlideSchema = z
  .object({
    source: z.enum(WALLBOARD_SLIDE_SOURCES),
    viewId: z.string().nullable(),
    workCenterId: z.string().optional().openapi({
      description: "Only for source work_center.",
    }),
    dwellSeconds: z.number().int(),
  })
  .openapi("WallboardSlide");

export const wallboardTileSchema = z
  .object({
    id: z.string(),
    label: z.string(),
    kind: z.enum(WALLBOARD_TILE_KINDS),
    columnId: z.string().nullable(),
    labelName: z.string().nullable(),
    value: z.number().nullable().openapi({
      description: "A manual tile's stored value; null for computed tiles.",
    }),
    valueUpdatedAt: nullableResponseTimestamp,
    unit: z.string(),
    target: z.number().nullable(),
    goodWhen: z.enum(WALLBOARD_GOOD_WHEN),
    warnAt: z.number().nullable(),
    alertAt: z.number().nullable(),
  })
  .openapi("WallboardTile");

export const wallboardSchema = z
  .object({
    id: z.string(),
    projectId: z.string(),
    name: z.string(),
    theme: z.enum(WALLBOARD_THEMES),
    showClock: z.boolean(),
    slides: z.array(wallboardSlideSchema),
    tiles: z.array(wallboardTileSchema),
    owner: z.object({ id: z.string(), name: z.string() }).nullable().openapi({
      description:
        "Whose rights the screen reads with: the person who last saved the wallboard. Null once they are gone; the screen then shows nothing.",
    }),
    link: z
      .object({
        active: z.boolean(),
        tokenStart: z.string().nullable().openapi({
          description: "The link's first characters, never enough to use it.",
        }),
        createdAt: nullableResponseTimestamp,
        lastSeenAt: nullableResponseTimestamp.openapi({
          description: "When a screen last loaded it (to the minute).",
        }),
      })
      .openapi({
        description: "The screen link. The token is never returned.",
      }),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("Wallboard");

export const wallboardListSchema = z.array(wallboardSchema);

export const wallboardWithLinkSchema = z
  .object({
    wallboard: wallboardSchema,
    token: z.string().openapi({
      description: "The screen token. Shown only in this response.",
    }),
    path: z.string().openapi({
      description:
        "The web app path that opens the screen, such as /wallboard/<token>; prefix it with the web app's address.",
      example: "/wallboard/mgwb_...",
    }),
  })
  .openapi("WallboardWithLink");

export const deletedWallboardSchema = z
  .object({ id: z.string() })
  .openapi("DeletedWallboard");

// The screen (no session). Only what the display draws: names, counts and
// the fields the shown views display; no ids of tasks or people.

export const wallboardScreenTileSchema = z
  .object({
    label: z.string(),
    kind: z.enum(WALLBOARD_TILE_KINDS),
    value: z.number().nullable(),
    unit: z.string(),
    target: z.number().nullable(),
    status: tileStatus,
    valueUpdatedAt: nullableResponseTimestamp,
  })
  .openapi("WallboardScreenTile");

export const wallboardScreenSchema = z
  .object({
    name: z.string(),
    project: z.object({ name: z.string() }),
    theme: z.enum(WALLBOARD_THEMES),
    showClock: z.boolean(),
    timeZone: z.string().openapi({
      description: "The zone the clock and due dates use.",
    }),
    refreshSeconds: z.number().int().openapi({
      description: "How often the screen should reload this summary.",
    }),
    generatedAt: responseTimestamp,
    slides: z.array(
      z.object({
        index: z.number().int(),
        source: z.enum(WALLBOARD_SLIDE_SOURCES),
        name: z.string().nullable().openapi({
          description:
            "The view's or work center's name; null for the project board and the schedule.",
        }),
        layout: z.enum(WALLBOARD_LAYOUTS),
        dwellSeconds: z.number().int(),
      }),
    ),
    tiles: z.array(wallboardScreenTileSchema),
  })
  .openapi("WallboardScreen");

const screenTaskSchema = z
  .object({
    key: z.string().optional(),
    title: z.string(),
    status: z.string().optional().openapi({ description: "Column name" }),
    statusGroup: z.string(),
    priority: z.string().optional(),
    startDate: nullableResponseTimestamp.optional(),
    dueDate: nullableResponseTimestamp.optional(),
    overdue: z.boolean(),
    assignees: z.array(z.string()).optional().openapi({
      description: "Assignee names, when the view shows assignees.",
    }),
    labels: z
      .array(z.object({ name: z.string(), color: z.string() }))
      .optional(),
  })
  .openapi("WallboardScreenTask");

const queueCard = z.object({
  order: z.string(),
  operation: z.string(),
  item: z.string(),
  itemName: z.string(),
  unit: z.string(),
  good: z.string(),
  target: z.string(),
  dueDate: z.string().nullable(),
  late: z.boolean(),
  priority: z.enum(WORK_ORDER_PRIORITIES),
});

const workCenterQueueSchema = z
  .object({
    down: z.boolean(),
    maintained: z.boolean(),
    machine: machineNowSchema.openapi({
      description: "What its machine says; null without one that does.",
    }),
    running: z.array(
      queueCard.extend({
        since: nullableResponseTimestamp,
        people: z.array(z.string()),
      }),
    ),
    next: z.array(
      queueCard.extend({
        ready: z.boolean().openapi({
          description: "False while an earlier operation is not done.",
        }),
      }),
    ),
    waitingCount: z.number().int(),
  })
  .openapi("WallboardWorkCenterQueue");

const scheduleSlideSchema = z
  .object({
    plannedAt: nullableResponseTimestamp.openapi({
      description: "When the plan was made; null: there is none yet.",
    }),
    hiddenCount: z.number().int().openapi({
      description: "Work centers that have no room on the slide.",
    }),
    workCenters: z.array(
      z.object({
        name: z.string(),
        timeZone: z.string(),
        down: z.boolean(),
        maintained: z.boolean(),
        idle: z.boolean().openapi({
          description:
            "Nothing runs, waits or holds it down; idle ones come last.",
        }),
        running: z.array(queueCard),
        next: z.array(
          queueCard.extend({
            start: nullableResponseTimestamp.openapi({
              description: "When the plan starts it; null: not planned.",
            }),
            plannedLate: z.boolean().openapi({
              description: "Its order is projected to finish after it is due.",
            }),
          }),
        ),
        moreCount: z.number().int(),
      }),
    ),
  })
  .openapi("WallboardSchedule");

const scoreboardSlideSchema = z
  .object({
    hiddenCount: z.number().int().openapi({
      description: "Work centers that have no room on the slide.",
    }),
    workCenters: z.array(
      z.object({
        name: z.string(),
        down: z.boolean(),
        overdue: z.number().int(),
        dueToday: z.number().int(),
        dueSoon: z.number().int(),
        unplanned: z.number().int().openapi({
          description: "Repair orders raised in the last 30 days.",
        }),
        lastCompletedAt: nullableResponseTimestamp,
        state: z.enum(["alert", "good"]),
      }),
    ),
  })
  .openapi("WallboardMaintenanceScoreboard");

export const wallboardSlideContentSchema = z
  .object({
    index: z.number().int(),
    name: z.string().nullable(),
    layout: z.enum(WALLBOARD_LAYOUTS),
    groupBy: z.string().nullable(),
    today: z
      .string()
      .openapi({ description: "Today (YYYY-MM-DD) in timeZone" }),
    totalCount: z.number().int(),
    columns: z.array(z.string()).openapi({
      description:
        "The fields the view shows, in table order: key, status, priority, assignee, labels, startDate, dueDate.",
    }),
    groups: z.array(
      z.object({
        key: z.string(),
        name: z.string().nullable().openapi({
          description:
            "The group's display name; null when the screen names it (no value, a priority or a column group).",
        }),
        color: z.string().nullable(),
        count: z.number().int(),
        tasks: z.array(screenTaskSchema),
      }),
    ),
    queue: workCenterQueueSchema.optional().openapi({
      description: "Only for layout queue; groups is then empty.",
    }),
    schedule: scheduleSlideSchema.optional().openapi({
      description: "Only for layout schedule; groups is then empty.",
    }),
    scoreboard: scoreboardSlideSchema.optional().openapi({
      description: "Only for layout scoreboard; groups is then empty.",
    }),
  })
  .openapi("WallboardSlideContent");
