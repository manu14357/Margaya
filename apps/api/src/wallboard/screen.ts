import { and, asc, eq, inArray, isNull, lt, or } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { loadFeedAccess } from "../calendar-feed/access";
import db from "../database";
import {
  projectTable,
  savedViewTable,
  wallboardTable,
  wallboardTileTable,
} from "../database/schema";
import { PLANNED_STATUS } from "../task/scope";
import { addDays, zonedDay } from "../task-query/dates";
import { CUSTOM_FIELD_VALUE_PREFIX, NONE_GROUP } from "../task-query/group";
import type { TaskQueryRow } from "../task-query/hydrate";
import type { TaskQueryMeta } from "../task-query/meta";
import {
  runTaskQuery,
  TASK_QUERY_TIMEOUT,
  type TaskQueryResult,
} from "../task-query/run";
import type {
  FilterNode,
  GroupByKey,
  TaskQueryInclude,
  TaskQueryRequest,
} from "../task-query/schema";
import {
  readViewDisplay,
  readViewDisplayProperties,
  readViewFilters,
} from "../view/normalize";
import type { ViewDisplay, ViewDisplayProperties } from "../view/types";
import { canShowMaintenance, maintenanceSlide } from "./maintenance-slide";
import { canShowSchedule, scheduleSlide } from "./schedule-slide";
import { tileStatus, tileValues } from "./tiles";
import { hashWallboardToken, isWallboardTokenShape } from "./token";
import type { WALLBOARD_LAYOUTS, WallboardSlide } from "./types";
import { slideWorkCenters, workCenterQueue } from "./work-center";

// What a screen shows (no session; the token is the only credential). Every
// request re-resolves the token and re-checks the owner's access, so a
// revoked or rotated link, a trashed or archived project, an owner who left
// or lost the right to read tasks, and a project hidden from the owner all
// answer the same 404 at once. Reads run as the owner, never wider.

export const SCREEN_NOT_FOUND =
  "Unknown or turned-off screen link, or the wallboard can't be shown";
export const SLIDE_NOT_FOUND = "This slide is no longer available";
export const SCREEN_TOO_SLOW = "The wallboard took too long to load";

export const SCREEN_REFRESH_SECONDS = 30;
const ROWS_PER_GROUP = 15;
const MAX_GROUPS = 12;
const CALENDAR_DAYS = 14;
const CALENDAR_ROWS = 200;
const LAST_SEEN_STEP_MS = 60_000;
const CACHE_TTL_MS = 10_000;
const CACHE_MAX = 200;

export type ScreenLayout = (typeof WALLBOARD_LAYOUTS)[number];
type ScreenField =
  | "key"
  | "status"
  | "priority"
  | "assignee"
  | "labels"
  | "startDate"
  | "dueDate";
const SCREEN_FIELDS: readonly ScreenField[] = [
  "key",
  "status",
  "priority",
  "assignee",
  "labels",
  "startDate",
  "dueDate",
];
const BOARD_FIELDS: readonly ScreenField[] = [
  "key",
  "priority",
  "assignee",
  "labels",
  "dueDate",
];

// --- a tiny in-process cache: many screens on one wallboard share reads ---

const cache = new Map<string, { value: unknown; expiresAt: number }>();

async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.expiresAt > now) return hit.value as T;
  const value = await load();
  cache.delete(key);
  cache.set(key, { value, expiresAt: now + CACHE_TTL_MS });
  while (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  return value;
}

/** Test hook. */
export function clearScreenCache() {
  cache.clear();
}

function notFound(message = SCREEN_NOT_FOUND): never {
  throw new HTTPException(404, { message });
}

export type ResolvedScreen = {
  wallboard: typeof wallboardTable.$inferSelect;
  ownerId: string;
  projectName: string;
  viewsEnabled: boolean;
  timeZone: string;
};

/** The live wallboard behind a token, with its owner's current access. */
export async function resolveScreen(token: string): Promise<ResolvedScreen> {
  // The shape is checked before any query.
  if (!isWallboardTokenShape(token)) notFound();
  const [row] = await db
    .select({
      wallboard: wallboardTable,
      projectName: projectTable.name,
      viewsEnabled: projectTable.viewsEnabled,
      archivedAt: projectTable.archivedAt,
      deletedAt: projectTable.deletedAt,
    })
    .from(wallboardTable)
    .innerJoin(projectTable, eq(projectTable.id, wallboardTable.projectId))
    .where(eq(wallboardTable.tokenHash, hashWallboardToken(token)))
    .limit(1);
  if (!row || row.archivedAt || row.deletedAt) notFound();
  const { wallboard } = row;
  const ownerId = wallboard.ownerId;
  if (!ownerId) notFound();
  const access = await loadFeedAccess(ownerId, wallboard.workspaceId);
  if (!access || access.hiddenProjectIds.includes(wallboard.projectId)) {
    notFound();
  }

  // When a screen last loaded, to the minute (shown in settings).
  const now = new Date();
  if (
    !wallboard.lastSeenAt ||
    now.getTime() - wallboard.lastSeenAt.getTime() >= LAST_SEEN_STEP_MS
  ) {
    await db
      .update(wallboardTable)
      // Keeps updatedAt: a screen loading is not an edit.
      .set({ lastSeenAt: now, updatedAt: wallboard.updatedAt })
      .where(
        and(
          eq(wallboardTable.id, wallboard.id),
          or(
            isNull(wallboardTable.lastSeenAt),
            lt(
              wallboardTable.lastSeenAt,
              new Date(now.getTime() - LAST_SEEN_STEP_MS),
            ),
          ),
        ),
      );
  }

  return {
    wallboard,
    ownerId,
    projectName: row.projectName,
    viewsEnabled: row.viewsEnabled,
    timeZone: access.timezone,
  };
}

type SlideView = {
  name: string;
  filters: ReturnType<typeof readViewFilters>;
  display: ViewDisplay;
  properties: ViewDisplayProperties;
};

/** The shared views the slides name; private, moved or deleted ones drop out. */
async function slideViews(screen: ResolvedScreen) {
  const ids = screen.wallboard.slides
    .map((slide) => slide.viewId)
    .filter((id): id is string => Boolean(id));
  const views = new Map<string, SlideView>();
  if (ids.length === 0 || !screen.viewsEnabled) return views;
  const rows = await db
    .select()
    .from(savedViewTable)
    .where(
      and(
        inArray(savedViewTable.id, ids),
        eq(savedViewTable.projectId, screen.wallboard.projectId),
        eq(savedViewTable.access, "workspace"),
      ),
    );
  for (const row of rows) {
    views.set(row.id, {
      name: row.name,
      filters: readViewFilters(row.filters),
      display: readViewDisplay(row.display, "project"),
      properties: readViewDisplayProperties(row.displayProperties),
    });
  }
  return views;
}

function layoutOf(view: SlideView | null): ScreenLayout {
  if (!view) return "board";
  switch (view.display.layout) {
    case "board":
      return "board";
    case "calendar":
      return "calendar";
    case "spreadsheet":
      return "table";
    default:
      return "list";
  }
}

type AvailableSlide = {
  index: number;
  slide: WallboardSlide;
  view: SlideView | null;
  /** The name of the work center a "work_center" slide shows. */
  workCenter?: string;
};

async function availableSlides(
  screen: ResolvedScreen,
): Promise<AvailableSlide[]> {
  const { slides, workspaceId } = screen.wallboard;
  const owner = { workspaceId, ownerId: screen.ownerId };
  const [views, centers, schedule, maintenance] = await Promise.all([
    slideViews(screen),
    slideWorkCenters(slides, owner),
    canShowSchedule(slides, owner),
    canShowMaintenance(slides, {
      ...owner,
      projectId: screen.wallboard.projectId,
    }),
  ]);
  return slides.flatMap((slide, index): AvailableSlide[] => {
    if (slide.source === "board") return [{ index, slide, view: null }];
    if (slide.source === "schedule") {
      return schedule ? [{ index, slide, view: null }] : [];
    }
    if (slide.source === "maintenance") {
      return maintenance ? [{ index, slide, view: null }] : [];
    }
    if (slide.source === "work_center") {
      const workCenter = centers.get(slide.workCenterId ?? "");
      return workCenter ? [{ index, slide, view: null, workCenter }] : [];
    }
    const view = slide.viewId ? views.get(slide.viewId) : undefined;
    return view ? [{ index, slide, view }] : [];
  });
}

/** The summary a screen reloads every SCREEN_REFRESH_SECONDS. */
export async function getScreen(screen: ResolvedScreen) {
  const { wallboard } = screen;
  return cached(
    `summary:${wallboard.id}:${wallboard.updatedAt.getTime()}:${screen.ownerId}`,
    async () => {
      const [slides, tiles] = await Promise.all([
        availableSlides(screen),
        db
          .select()
          .from(wallboardTileTable)
          .where(eq(wallboardTileTable.wallboardId, wallboard.id))
          .orderBy(
            asc(wallboardTileTable.position),
            asc(wallboardTileTable.id),
          ),
      ]);
      const values = await tileValues(
        wallboard.projectId,
        tiles,
        screen.timeZone,
      );
      return {
        name: wallboard.name,
        project: { name: screen.projectName },
        theme: wallboard.theme,
        showClock: wallboard.showClock,
        timeZone: screen.timeZone,
        refreshSeconds: SCREEN_REFRESH_SECONDS,
        generatedAt: new Date(),
        slides: slides.map(({ index, slide, view, workCenter }) => ({
          index,
          source: slide.source,
          name: workCenter ?? view?.name ?? null,
          layout: workCenter
            ? ("queue" as const)
            : slide.source === "schedule"
              ? ("schedule" as const)
              : slide.source === "maintenance"
                ? ("scoreboard" as const)
                : layoutOf(view),
          dwellSeconds: slide.dwellSeconds,
        })),
        tiles: tiles.map((tile) => {
          const value = values.get(tile.id) ?? null;
          return {
            label: tile.label,
            kind: tile.kind,
            value,
            unit: tile.unit,
            target: tile.target,
            status: tileStatus(value, tile),
            valueUpdatedAt: tile.kind === "manual" ? tile.valueUpdatedAt : null,
          };
        }),
      };
    },
  );
}

function fieldsOf(view: SlideView | null): ScreenField[] {
  if (!view) return [...BOARD_FIELDS];
  const flags = view.properties;
  return SCREEN_FIELDS.filter((field) => flags[field]);
}

/** The engine request for a slide, run with the owner's rights. */
export function slideQuery(
  workspaceId: string,
  projectId: string,
  view: SlideView | null,
  layout: ScreenLayout,
  fields: readonly ScreenField[],
  timeZone: string,
  today: string,
  withWindow = true,
): TaskQueryRequest {
  const include: TaskQueryInclude[] = [];
  if (fields.includes("labels")) include.push("labels");
  if (fields.includes("assignee")) include.push("assignees");
  let filters: FilterNode | null = view?.filters.root ?? null;
  if (layout === "calendar" && withWindow) {
    const window: FilterNode = {
      key: "dueDate",
      operator: "between",
      from: today,
      to: addDays(today, CALENDAR_DAYS - 1),
    };
    filters = filters ? { op: "and", children: [filters, window] } : window;
  }
  const groupBy: GroupByKey | null =
    layout === "calendar"
      ? null
      : layout === "board"
        ? (view?.display.groupBy ?? "status")
        : (view?.display.groupBy ?? null);
  return {
    workspaceId,
    scope: { projectIds: [projectId] },
    filters,
    archived: view?.filters.archived ?? "exclude",
    display: {
      groupBy,
      subGroupBy: null,
      orderBy:
        layout === "calendar"
          ? { field: "dueDate", direction: "asc" }
          : (view?.display.orderBy ?? { field: "manual", direction: "asc" }),
      showSubTasks: view?.display.showSubTasks ?? true,
      showEmptyGroups: view ? view.display.showEmptyGroups : true,
    },
    include,
    page: { limit: layout === "calendar" ? CALENDAR_ROWS : ROWS_PER_GROUP },
    context: { timeZone },
  };
}

/** A group's display name; null when the screen names it itself. */
export function groupName(
  groupBy: GroupByKey | null,
  key: string,
  meta: TaskQueryMeta,
): { name: string | null; color: string | null } {
  const none = { name: null, color: null };
  if (!groupBy || key === NONE_GROUP) return none;
  switch (groupBy) {
    case "status":
      if (key === PLANNED_STATUS) return none;
      return {
        name: meta.columns.find((column) => column.slug === key)?.name ?? key,
        color: null,
      };
    case "assignee":
    case "createdBy":
      return {
        name: meta.users.find((user) => user.id === key)?.name ?? null,
        color: null,
      };
    case "label": {
      const label = meta.labels.find((item) => item.key === key);
      return label ? { name: label.name, color: label.color } : none;
    }
    case "cycle":
      return {
        name: meta.cycles.find((cycle) => cycle.id === key)?.name ?? null,
        color: null,
      };
    case "module":
      return {
        name: meta.modules.find((item) => item.id === key)?.name ?? null,
        color: null,
      };
    case "estimate":
      return {
        name:
          meta.estimatePoints.find((point) => point.id === key)?.value ?? null,
        color: null,
      };
    case "project":
      return {
        name: meta.projects.find((project) => project.id === key)?.name ?? null,
        color: null,
      };
    case "priority":
    case "group":
      return none;
    default:
      return key.startsWith(CUSTOM_FIELD_VALUE_PREFIX)
        ? { name: key.slice(CUSTOM_FIELD_VALUE_PREFIX.length), color: null }
        : none;
  }
}

/** One task as the screen draws it: only the fields the view shows. */
export function screenTask(
  row: TaskQueryRow,
  fields: readonly ScreenField[],
  meta: TaskQueryMeta,
  today: string,
  timeZone: string,
) {
  const has = (field: ScreenField) => fields.includes(field);
  const closed = row.group === "completed" || row.group === "cancelled";
  const users = new Map(meta.users.map((user) => [user.id, user.name]));
  return {
    ...(has("key") ? { key: row.key } : {}),
    title: row.title,
    ...(has("status")
      ? {
          status:
            meta.columns.find((column) => column.slug === row.status)?.name ??
            row.status,
        }
      : {}),
    statusGroup: row.group,
    ...(has("priority") ? { priority: row.priority } : {}),
    ...(has("startDate") ? { startDate: row.startDate } : {}),
    ...(has("dueDate") ? { dueDate: row.dueDate } : {}),
    overdue:
      !closed &&
      row.dueDate !== null &&
      zonedDay(row.dueDate, timeZone) < today,
    ...(has("assignee")
      ? {
          assignees: (row.assigneeIds ?? []).flatMap((id) => {
            const name = users.get(id);
            return name ? [name] : [];
          }),
        }
      : {}),
    ...(has("labels")
      ? {
          labels: (row.labels ?? []).map(({ name, color }) => ({
            name,
            color,
          })),
        }
      : {}),
  };
}

function mapEngineError(error: unknown): never {
  if (error instanceof HTTPException && error.message === TASK_QUERY_TIMEOUT) {
    throw new HTTPException(503, { message: SCREEN_TOO_SLOW });
  }
  throw error;
}

/** One slide's tasks, grouped as its view groups them. */
export async function getScreenSlide(screen: ResolvedScreen, index: number) {
  const { wallboard } = screen;
  return cached(
    `slide:${wallboard.id}:${wallboard.updatedAt.getTime()}:${screen.ownerId}:${index}`,
    async () => {
      const found = (await availableSlides(screen)).find(
        (slide) => slide.index === index,
      );
      if (!found) notFound(SLIDE_NOT_FOUND);
      const { view } = found;
      if (found.workCenter && found.slide.workCenterId) {
        const queue = await workCenterQueue(
          { ...wallboard, ownerId: screen.ownerId },
          found.slide.workCenterId,
        );
        return {
          index,
          name: found.workCenter,
          layout: "queue" as const,
          groupBy: null,
          today: zonedDay(new Date(), screen.timeZone),
          totalCount: queue.running.length + queue.waitingCount,
          columns: [],
          groups: [],
          queue,
        };
      }
      if (found.slide.source === "maintenance") {
        const { total, scoreboard } = await maintenanceSlide({
          ...wallboard,
          ownerId: screen.ownerId,
        });
        return {
          index,
          name: null,
          layout: "scoreboard" as const,
          groupBy: null,
          today: zonedDay(new Date(), screen.timeZone),
          totalCount: total,
          columns: [],
          groups: [],
          scoreboard,
        };
      }
      if (found.slide.source === "schedule") {
        const { total, schedule } = await scheduleSlide({
          ...wallboard,
          ownerId: screen.ownerId,
        });
        return {
          index,
          name: null,
          layout: "schedule" as const,
          groupBy: null,
          today: zonedDay(new Date(), screen.timeZone),
          totalCount: total,
          columns: [],
          groups: [],
          schedule,
        };
      }
      const layout = layoutOf(view);
      const fields = fieldsOf(view);
      const today = zonedDay(new Date(), screen.timeZone);
      const run = (withWindow: boolean) =>
        runTaskQuery(
          slideQuery(
            wallboard.workspaceId,
            wallboard.projectId,
            view,
            layout,
            fields,
            screen.timeZone,
            today,
            withWindow,
          ),
          { workspaceId: wallboard.workspaceId, userId: screen.ownerId },
        );
      let result: TaskQueryResult;
      try {
        result = await run(true);
      } catch (error) {
        // A view whose filters are already as deep as allowed can't take
        // the calendar window; read it whole and cut the window here.
        if (
          layout === "calendar" &&
          error instanceof HTTPException &&
          error.status === 400
        ) {
          result = await run(false).catch(mapEngineError);
        } else {
          mapEngineError(error);
        }
      }
      const last = addDays(today, CALENDAR_DAYS - 1);
      const groupBy = result.groupBy;
      const groups = result.groups.slice(0, MAX_GROUPS).map((group) => {
        const rows = (group.taskIds ?? []).flatMap((id) => {
          const row = result.tasks[id];
          if (!row) return [];
          if (layout === "calendar") {
            if (!row.dueDate) return [];
            const day = zonedDay(row.dueDate, screen.timeZone);
            if (day < today || day > last) return [];
          }
          return [screenTask(row, fields, result.meta, today, screen.timeZone)];
        });
        return {
          key: group.key,
          ...groupName(groupBy, group.key, result.meta),
          count: layout === "calendar" ? rows.length : group.count,
          tasks: rows,
        };
      });
      return {
        index,
        name: view?.name ?? null,
        layout,
        groupBy,
        today,
        totalCount:
          layout === "calendar"
            ? groups.reduce((sum, group) => sum + group.count, 0)
            : result.totalCount,
        columns: [...fields],
        groups,
      };
    },
  );
}
