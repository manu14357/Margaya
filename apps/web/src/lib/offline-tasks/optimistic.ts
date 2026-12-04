import type { QueryClient } from "@tanstack/react-query";
import { boardQueryKey } from "@/lib/board-cache";
import type { ProjectWithTasks } from "@/types/project";
import type Task from "@/types/task";
import { isLocalRef, localRef } from "./outbox";
import type { OutboxItem } from "./store";

// What a queued change shows before it reaches the server: a task created
// offline appears on its board with a local id (`outbox:<id>`) and is
// replaced by the real one when the board reloads after it syncs.

/**
 * What a comment made offline returns: it is in the outbox, not
 * posted. Kept here, not in the hook, so code that mocks the hook still sees
 * it.
 */
export type QueuedComment = { queued: true; outboxId: string };

export function isQueuedComment(value: unknown): value is QueuedComment {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { queued?: unknown }).queued === true
  );
}

/** A task that only exists in the outbox so far. */
export function isQueuedTask(task: Pick<Task, "id"> | null | undefined) {
  return Boolean(task && isLocalRef(task.id));
}

export function queuedTask(
  item: OutboxItem,
  input: {
    title: string;
    description?: string;
    projectId: string;
    status: string;
    priority?: string | null;
    dueDate?: string | null;
    startDate?: string | null;
    assigneeIds?: string[];
    labels?: { name: string; color: string }[];
  },
): Task {
  return {
    id: localRef(item.id),
    title: input.title,
    number: null,
    description: input.description ?? "",
    status: input.status,
    priority: input.priority ?? "no-priority",
    startDate: input.startDate ?? null,
    dueDate: input.dueDate ?? null,
    position: null,
    createdAt: new Date(item.createdAt).toISOString(),
    userId: input.assigneeIds?.[0] ?? null,
    assigneeId: input.assigneeIds?.[0] ?? null,
    assigneeName: null,
    assigneeIds: input.assigneeIds ?? [],
    projectId: input.projectId,
    labels: (input.labels ?? []).map((label, index) => ({
      id: `${localRef(item.id)}:label:${index}`,
      name: label.name,
      color: label.color,
    })),
    customFieldValues: [],
  };
}

/** Shows a queued task at the top of its column on the cached board. */
export function addQueuedTaskToBoard(queryClient: QueryClient, task: Task) {
  queryClient.setQueryData<ProjectWithTasks>(
    boardQueryKey(task.projectId),
    (board) => {
      if (!board) return board;
      const index = (board.columns ?? []).findIndex(
        (column) => column.id === task.status,
      );
      if (index < 0) {
        return task.status === "planned"
          ? { ...board, plannedTasks: [task, ...(board.plannedTasks ?? [])] }
          : board;
      }
      return {
        ...board,
        columns: board.columns.map((column, position) =>
          position === index
            ? { ...column, tasks: [task, ...(column.tasks ?? [])] }
            : column,
        ),
      };
    },
  );
  queryClient.setQueryData(["task", task.id], task);
}

/**
 * A freshly loaded board with the tasks still waiting in the outbox, so a
 * reload before they sync doesn't hide them.
 */
export function withQueuedTasks<B extends ProjectWithTasks>(
  projectId: string,
  board: B,
  items: readonly OutboxItem[],
): B {
  const queued = items.filter(
    (item) =>
      item.kind === "task.create" &&
      item.projectId === projectId &&
      item.state !== "synced",
  );
  if (queued.length === 0) return board;
  let next: ProjectWithTasks = board;
  for (const item of queued) {
    const payload = item.payload as Parameters<typeof queuedTask>[1];
    const task = queuedTask(item, { ...payload, projectId });
    const shown = [
      ...next.columns.flatMap((column) => column.tasks),
      ...(next.plannedTasks ?? []),
    ].some((entry) => entry.id === task.id);
    if (shown) continue;
    const index = next.columns.findIndex((column) => column.id === task.status);
    if (index >= 0) {
      next = {
        ...next,
        columns: next.columns.map((column, position) =>
          position === index
            ? { ...column, tasks: [task, ...column.tasks] }
            : column,
        ),
      };
    } else if (task.status === "planned") {
      next = { ...next, plannedTasks: [task, ...(next.plannedTasks ?? [])] };
    }
  }
  return next as B;
}
