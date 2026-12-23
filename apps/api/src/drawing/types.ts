import type { drawingBalloonTable, drawingTable } from "../database/schema";
import { registerSequence } from "../numbering/definitions";

export const DRAWING_RECORD_TYPE = "drawing" as const;

registerSequence({
  key: DRAWING_RECORD_TYPE,
  appKey: "quality",
  prefix: "DR-",
  padding: 4,
});

/** A drawing or its balloons changed. Ids and what happened, no sizes. */
export const DRAWING_CHANGED = "quality.drawing_changed" as const;

export type DrawingEvent = {
  workspaceId: string;
  userId: string | null;
  drawingId: string;
  number: string;
  change:
    | "created"
    | "updated"
    | "file_set"
    | "revised"
    | "balloons"
    | "added_to_plan"
    | "deleted";
};

export type DrawingRow = typeof drawingTable.$inferSelect;
export type BalloonRow = typeof drawingBalloonTable.$inferSelect;

/** Balloons on one drawing, dismissed ones included. */
export const MAX_BALLOONS = 300;
/** Pages of one file that can carry balloons. */
export const MAX_DRAWING_PAGES = 20;
