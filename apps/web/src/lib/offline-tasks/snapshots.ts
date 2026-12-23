import type { KeptProject, QuerySnapshot } from "./store";

// Which cached server answers belong to a project kept available offline,
// and how much of them the device keeps. The app's own query results are
// stored as they arrive (the same data the screens already show), so a kept
// project's board, tasks, comments and inspection checklists can be shown
// again while the server cannot be reached.

export const SNAPSHOT_LIMITS = {
  /** Projects chosen with "Keep available offline". */
  maxPinned: 10,
  /** Recently opened projects kept on top of those. */
  maxRecent: 3,
  /** A project whose data is larger is kept only partly (oldest go). */
  maxProjectBytes: 8 * 1024 * 1024,
  maxTotalBytes: 32 * 1024 * 1024,
  /** Snapshots not refreshed for this long are deleted. */
  maxAgeMs: 14 * 24 * 60 * 60 * 1000,
};

export type SnapshotLimits = typeof SNAPSHOT_LIMITS;

export type Owner = { projectId: string | null; workspaceId: string | null };

/** What is known about kept projects' tasks and inspection runs. */
export type SnapshotIndex = {
  kept: Map<string, KeptProject>;
  taskProject: Map<string, string>;
  runProject: Map<string, string>;
};

export function createSnapshotIndex(): SnapshotIndex {
  return { kept: new Map(), taskProject: new Map(), runProject: new Map() };
}

type TaskRow = { id?: unknown; projectId?: unknown };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function rowsOfBoard(data: unknown): TaskRow[] {
  if (!isRecord(data)) return [];
  const rows: TaskRow[] = [];
  const columns = Array.isArray(data.columns) ? data.columns : [];
  for (const column of columns) {
    if (isRecord(column) && Array.isArray(column.tasks)) {
      rows.push(...(column.tasks as TaskRow[]));
    }
  }
  for (const list of [data.plannedTasks, data.archivedTasks]) {
    if (Array.isArray(list)) rows.push(...(list as TaskRow[]));
  }
  return rows;
}

/** A task row of a cached board, to show its detail page offline. */
export function boardTask(data: unknown, taskId: string): unknown {
  return rowsOfBoard(data).find((row) => row.id === taskId);
}

function workspaceKept(index: SnapshotIndex, workspaceId: unknown) {
  if (typeof workspaceId !== "string") return false;
  for (const project of index.kept.values()) {
    if (project.workspaceId === workspaceId) return true;
  }
  return false;
}

function keptOwner(index: SnapshotIndex, projectId: unknown): Owner | null {
  if (typeof projectId !== "string") return null;
  const project = index.kept.get(projectId);
  return project
    ? { projectId: project.projectId, workspaceId: project.workspaceId }
    : null;
}

/**
 * The kept project (or workspace) a query result belongs to, or null when
 * it is not kept on the device.
 */
export function ownerOf(
  queryKey: readonly unknown[],
  data: unknown,
  index: SnapshotIndex,
): Owner | null {
  const [root, first, second] = queryKey;
  const taskOwner = (taskId: unknown) =>
    typeof taskId === "string"
      ? keptOwner(index, index.taskProject.get(taskId))
      : null;
  switch (root) {
    case "tasks":
    case "columns":
    case "custom-fields":
      return queryKey.length === 2 ? keptOwner(index, first) : null;
    case "projects":
      if (queryKey.length === 3) return keptOwner(index, second);
      return queryKey.length === 2 && workspaceKept(index, first)
        ? { projectId: null, workspaceId: first as string }
        : null;
    case "labels":
    case "active-workspace-users":
      if (workspaceKept(index, first)) {
        return { projectId: null, workspaceId: first as string };
      }
      // ["labels", taskId] holds one task's labels.
      return root === "labels" ? taskOwner(first) : null;
    case "custom-field-values":
      return keptOwner(index, first) ?? taskOwner(first);
    case "task":
    case "activities":
    case "task-attachments":
    case "task-relations":
      return taskOwner(first);
    case "inspections":
      if (first === "checklists") return keptOwner(index, second);
      if (first === "task") return taskOwner(second);
      if (first === "run") {
        if (typeof second === "string" && index.runProject.has(second)) {
          return keptOwner(index, index.runProject.get(second));
        }
        if (!isRecord(data)) return null;
        return keptOwner(index, data.projectId) ?? taskOwner(data.taskId);
      }
      return null;
    // The shop floor: an operation goes with the project of its order, one's
    // own work with the workspace.
    case "production": {
      if (typeof first !== "string" || !isRecord(data)) return null;
      // A run in hand, and where the instruction of an operation stands.
      if (second === "instruction-run" || second === "assigned-instruction") {
        const run = second === "instruction-run" ? data : data.open;
        const task = isRecord(run) ? run.task : null;
        return isRecord(task) ? keptOwner(index, task.projectId) : null;
      }
      if (second !== "floor") return null;
      if (queryKey[3] === "operation") {
        const project = data.project;
        return isRecord(project) ? keptOwner(index, project.id) : null;
      }
      return queryKey[3] === "mine" && workspaceKept(index, first)
        ? { projectId: null, workspaceId: first }
        : null;
    }
    // A technician's jobs: one job with its project, the list of one's own
    // jobs and the parts to pick from with the workspace.
    case "service": {
      if (typeof first !== "string" || !isRecord(data)) return null;
      if (second === "jobs" && queryKey[3] === "one") {
        const project = data.project;
        return isRecord(project) ? keptOwner(index, project.id) : null;
      }
      const mine =
        second === "jobs" &&
        queryKey[3] === "list" &&
        isRecord(queryKey[4]) &&
        queryKey[4].personId === "me";
      return (mine || second === "floor-parts") && workspaceKept(index, first)
        ? { projectId: null, workspaceId: first }
        : null;
    }
    default:
      return null;
  }
}

/** Learns task and run ids from a result, so their own queries are kept. */
export function learnFrom(
  queryKey: readonly unknown[],
  data: unknown,
  index: SnapshotIndex,
) {
  const [root, first, second] = queryKey;
  if (root === "tasks" && typeof first === "string" && queryKey.length === 2) {
    for (const row of rowsOfBoard(data)) {
      if (typeof row.id === "string") index.taskProject.set(row.id, first);
    }
    return;
  }
  if (root === "task" && isRecord(data)) {
    if (typeof data.id === "string" && typeof data.projectId === "string") {
      index.taskProject.set(data.id, data.projectId);
    }
    return;
  }
  if (root === "inspections" && first === "task" && isRecord(data)) {
    const projectId =
      typeof second === "string" ? index.taskProject.get(second) : undefined;
    if (!projectId || !Array.isArray(data.runs)) return;
    for (const run of data.runs) {
      if (isRecord(run) && typeof run.id === "string") {
        index.runProject.set(run.id, projectId);
      }
    }
  }
}

/** The projects a person's device keeps: every pinned one, a few recent. */
export function keptProjects(
  projects: KeptProject[],
  limits: SnapshotLimits = SNAPSHOT_LIMITS,
): KeptProject[] {
  const byRecent = [...projects].sort((a, b) => b.openedAt - a.openedAt);
  const pinned = byRecent
    .filter((project) => project.pinned)
    .slice(0, limits.maxPinned);
  const recent = byRecent
    .filter((project) => !project.pinned)
    .slice(0, limits.maxRecent);
  return [...pinned, ...recent];
}

/**
 * Snapshots to delete: another person's, those of projects no longer kept,
 * stale ones, then the oldest until each project and the total fit. A
 * recently opened project's data goes before a pinned one's.
 */
export function snapshotsToEvict(
  snapshots: QuerySnapshot[],
  userId: string,
  kept: KeptProject[],
  now: number,
  limits: SnapshotLimits = SNAPSHOT_LIMITS,
): string[] {
  const keptById = new Map(kept.map((project) => [project.projectId, project]));
  const keptWorkspaces = new Set(kept.map((project) => project.workspaceId));
  const doomed = new Set<string>();
  const live: QuerySnapshot[] = [];
  for (const snapshot of snapshots) {
    const stillKept = snapshot.projectId
      ? keptById.has(snapshot.projectId)
      : snapshot.workspaceId !== null &&
        keptWorkspaces.has(snapshot.workspaceId);
    if (
      snapshot.userId !== userId ||
      !stillKept ||
      now - snapshot.savedAt > limits.maxAgeMs
    ) {
      doomed.add(snapshot.key);
    } else {
      live.push(snapshot);
    }
  }

  const perProject = new Map<string, QuerySnapshot[]>();
  for (const snapshot of live) {
    const group = snapshot.projectId ?? `workspace:${snapshot.workspaceId}`;
    perProject.set(group, [...(perProject.get(group) ?? []), snapshot]);
  }
  for (const group of perProject.values()) {
    let bytes = group.reduce((sum, snapshot) => sum + snapshot.bytes, 0);
    for (const snapshot of [...group].sort((a, b) => a.savedAt - b.savedAt)) {
      if (bytes <= limits.maxProjectBytes) break;
      doomed.add(snapshot.key);
      bytes -= snapshot.bytes;
    }
  }

  const remaining = live.filter((snapshot) => !doomed.has(snapshot.key));
  let total = remaining.reduce((sum, snapshot) => sum + snapshot.bytes, 0);
  const pinnedFirst = (snapshot: QuerySnapshot) =>
    snapshot.projectId && keptById.get(snapshot.projectId)?.pinned ? 1 : 0;
  const order = [...remaining].sort(
    (a, b) => pinnedFirst(a) - pinnedFirst(b) || a.savedAt - b.savedAt,
  );
  for (const snapshot of order) {
    if (total <= limits.maxTotalBytes) break;
    doomed.add(snapshot.key);
    total -= snapshot.bytes;
  }
  return [...doomed];
}

/** Rough size of a result as stored. */
export function sizeOf(data: unknown): number {
  try {
    return JSON.stringify(data)?.length ?? 0;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}
