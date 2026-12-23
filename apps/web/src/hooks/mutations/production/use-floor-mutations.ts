import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef } from "react";
import { submissionKey } from "@/components/inventory/count-errors";
import { useAuth } from "@/components/providers/auth-provider/hooks/use-auth";
import {
  answerOperationStep,
  type DispatchInput,
  dispatchOperation,
  type EarlierWorkInput,
  endShift,
  enterEarlierWork,
  explainStop,
  type FinishedOperation,
  type FinishInput,
  type FloorOperation,
  type FloorQueue,
  type FloorWorkCenters,
  finishOperation,
  markMachineDown,
  pauseOperation,
  type ReportInput,
  reopenOperation,
  reportPieces,
  reverseReport,
  type StepAnswerInput,
  type StopReasonInput,
  startOperation,
  type TimerKind,
} from "@/fetchers/production/floor";
import { invalidateTimeEntries } from "@/hooks/mutations/time-entry/invalidate-time-entries";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { floorKeys } from "@/hooks/queries/production/use-floor";
import { HttpError } from "@/lib/http-error";
import { lockSharedDevice } from "@/lib/lock-shared-device";
import { sendOrQueue } from "@/lib/offline-tasks/runtime";
import type { OutboxKind } from "@/lib/offline-tasks/store";
import {
  movedCards,
  QUEUED_STOP,
  serverNow,
  withPause,
  withReport,
  withStart,
  withStopReason,
} from "@/lib/production-floor";
import { isSharedDeviceMode } from "@/lib/shared-device";

// What people do at the floor. Each action carries the time of the tap and a
// key, so it counts once: now, or later from the outbox of a device that has
// no connection. A refusal in the outbox "needs attention" there.

/** The server's answer, or null while the action waits on this device. */
export type Sent<T> = { queued: boolean; data: T | null };

type Dated = { occurredAt?: string };
type Action<Input, T> = {
  kind: OutboxKind & `floor.${string}`;
  operation?: FloorOperation;
  /** Of the outbox: what it is about, in words. */
  summary: string;
  input: Input;
  stepId?: string;
  send: (input: Input, key: string) => Promise<T>;
  /** How the operation looks until the server has it. */
  show?: (operation: FloorOperation, at: string) => FloorOperation;
};

function useFloorSender(workspaceId: string) {
  const queryClient = useQueryClient();
  // An answer lost on bad wifi may have been a success: the same action sent
  // again carries the same key and the same time.
  const open = useRef<{ content: string; key: string; at: string } | null>(
    null,
  );

  const refresh = useCallback(
    (operation?: FloorOperation) => {
      void queryClient.invalidateQueries({
        queryKey: ["production", workspaceId],
      });
      invalidateTimeEntries(queryClient, operation ? [operation.taskId] : []);
      if (operation) {
        void queryClient.invalidateQueries({
          queryKey: appRecordKeys.history("work_order", operation.order.id),
        });
      }
    },
    [queryClient, workspaceId],
  );

  const send = useCallback(
    async <Input extends Dated, T>(
      action: Action<Input, T>,
    ): Promise<Sent<T>> => {
      const { operation, kind, stepId } = action;
      const content = JSON.stringify([
        kind,
        operation?.id,
        stepId,
        action.input,
      ]);
      if (open.current?.content !== content) {
        open.current = { content, key: submissionKey(), at: serverNow() };
      }
      const { key, at } = open.current;
      const input = { ...action.input, occurredAt: at };
      const { show } = action;
      const queryKey =
        operation && floorKeys.operation(workspaceId, operation.id);
      const seenAt =
        queryKey && queryClient.getQueryState(queryKey)?.dataUpdatedAt;
      // What the button did shows at once; the server's answer follows. Not
      // on top of an answer that came in meanwhile, which has it already.
      const showNow = () => {
        if (!queryKey || !show) return;
        if (queryClient.getQueryState(queryKey)?.dataUpdatedAt !== seenAt) {
          return;
        }
        queryClient.setQueryData<FloorOperation>(
          queryKey,
          (shown) => shown && show(shown, at),
        );
      };
      try {
        const outcome = await sendOrQueue({
          change: {
            kind,
            workspaceId,
            projectId: operation?.project.id,
            summary: action.summary,
            payload: {
              workspaceId,
              ...(operation && { operationId: operation.id }),
              ...(stepId && { stepId }),
              input,
            },
          },
          direct: (idempotencyKey) => action.send(input, idempotencyKey ?? key),
        });
        open.current = null;
        showNow();
        if (!outcome.queued) {
          refresh(operation);
          return { queued: false, data: outcome.data };
        }
        return { queued: true, data: null };
      } catch (error) {
        if (error instanceof HttpError && error.status < 500) {
          open.current = null;
          // Someone else may have moved it on.
          refresh(operation);
        }
        throw error;
      }
    },
    [queryClient, refresh, workspaceId],
  );
  return { send, refresh };
}

type Acknowledged = { acknowledgedWarnings?: string[] };

/** The actions of one operation's screen. */
export function useOperationActions(
  workspaceId: string,
  operation: FloorOperation,
) {
  const { send, refresh } = useFloorSender(workspaceId);
  const { user } = useAuth();
  const place = { workspaceId, operationId: operation.id };
  const about = `${operation.order.number} · ${operation.name}`;

  return {
    start: (kind: TimerKind, extra: Acknowledged = {}) =>
      send({
        kind: "floor.start",
        operation,
        summary: about,
        input: { kind, ...extra } as { kind: TimerKind } & Acknowledged & Dated,
        send: (input, key) => startOperation(place, input, key),
        show: (shown, at) =>
          withStart(
            shown,
            kind,
            user ? { id: user.id, name: user.name } : null,
            at,
          ),
      }),
    pause: (kind?: "machine") =>
      send({
        kind: "floor.pause",
        operation,
        summary: about,
        input: { ...(kind && { kind }) } as { kind?: "machine" } & Dated,
        send: (input, key) => pauseOperation(place, input, key),
        show: (shown, at) =>
          withPause(shown, kind, {
            user: user ? { id: user.id, name: user.name } : null,
            at,
          }),
      }),
    explainStop: (
      stop: { id: string },
      {
        reason,
        note,
      }: { reason: { id: string; name: string } | null; note: string | null },
    ) =>
      send({
        kind: "floor.stop_reason",
        operation,
        summary: `${about}: ${[reason?.name, note].filter(Boolean).join(": ")}`,
        input: {
          ...(stop.id !== QUEUED_STOP && { stopId: stop.id }),
          reasonId: reason?.id ?? null,
          note,
        } as StopReasonInput,
        send: (input, key) => explainStop(place, input, key),
        show: (shown) => withStopReason(shown, reason, note),
      }),
    report: (input: ReportInput, summary: string) =>
      send({
        kind: "floor.report",
        operation,
        summary: `${about}: ${summary}`,
        input,
        send: (body, key) => reportPieces(place, body, key),
        show: (shown) => withReport(shown, input.kind, input.quantity),
      }),
    finish: (input: FinishInput): Promise<Sent<FinishedOperation>> =>
      send({
        kind: "floor.finish",
        operation,
        summary: about,
        input,
        send: (body, key) => finishOperation(place, body, key),
        show: (shown) => ({
          ...(input.good ? withReport(shown, "good", input.good) : shown),
          running: [],
          stop: null,
          status: "done",
          finishedBy: user ? { id: user.id, name: user.name } : null,
        }),
      }),
    answer: (stepId: string, label: string, input: StepAnswerInput) =>
      send({
        kind: "floor.step",
        operation,
        stepId,
        summary: `${about}: ${label}`,
        input,
        send: (body, key) => answerOperationStep(place, stepId, body, key),
      }),
    reverse: useMutation({
      mutationFn: (input: { id: string; note?: string | null }) =>
        reverseReport(place, input.id, { note: input.note }),
      onSettled: () => refresh(operation),
    }),
    reopen: useMutation({
      mutationFn: (reason: string | null) => reopenOperation(place, { reason }),
      onSettled: () => refresh(operation),
    }),
  };
}

export type OperationActions = ReturnType<typeof useOperationActions>;

/**
 * Work of the past days, entered on the order. It can complete the order,
 * which receives what was made. Online only.
 */
export function useEnterEarlierWork(
  workspaceId: string,
  order: { id: string; task: { id: string } },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (work: {
      operationId: string;
      input: EarlierWorkInput;
      key: string;
    }) =>
      enterEarlierWork(
        { workspaceId, operationId: work.operationId },
        work.input,
        work.key,
      ),
    onSettled: () => {
      for (const queryKey of [
        ["production", workspaceId],
        ["inventory", workspaceId],
        ["lots", workspaceId],
        ["maintenance", workspaceId],
        appRecordKeys.history("work_order", order.id),
      ]) {
        void queryClient.invalidateQueries({ queryKey });
      }
      invalidateTimeEntries(queryClient, [order.task.id]);
    },
  });
}

/** Says why a stop in an order's list happened. Not an offline action. */
export function useExplainStop(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (stop: { operationId: string; input: StopReasonInput }) =>
      explainStop({ workspaceId, operationId: stop.operationId }, stop.input),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ["production", workspaceId] }),
  });
}

/**
 * Stops all of one's own timers at the floor. On a shared device the person
 * is done there, so the device locks once the server has the end of shift.
 */
export function useEndShift(workspaceId: string) {
  const { send } = useFloorSender(workspaceId);
  return useMutation({
    networkMode: "always",
    mutationFn: (summary: string) =>
      send({
        kind: "floor.end_shift",
        summary,
        input: {} as Dated,
        send: (input, key) => endShift(workspaceId, input, key),
      }),
    onSuccess: (sent) => {
      // A device session has no outbox, so the end is never queued there;
      // a queued one waits on the person's own device, which stays open.
      if (!sent.queued && isSharedDeviceMode()) void lockSharedDevice();
    },
  });
}

/**
 * A queue card dropped on another status: the floor action that leads there,
 * with the same checks as its button. Online only.
 */
export function useMoveQueueCard(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      operationId: string;
      to: "in_progress" | "paused";
    }) => {
      const ref = { workspaceId, operationId: input.operationId };
      const key = submissionKey();
      if (input.to === "in_progress") {
        await startOperation(ref, { kind: "labour" }, key);
      } else {
        await pauseOperation(ref, {}, key);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: floorKeys.all(workspaceId),
      });
      invalidateTimeEntries(queryClient, []);
    },
  });
}

/**
 * Says the station's machine is down. Online only: maintenance has to hear
 * it now, and a repeat with the same key raises nothing new.
 */
export function useMarkMachineDown(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { workCenterId: string; note: string; key: string }) =>
      markMachineDown(
        workspaceId,
        input.workCenterId,
        { note: input.note },
        input.key,
      ),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: floorKeys.all(workspaceId) }),
  });
}

/**
 * Where, by whom and in which order work is done. The card moves at once;
 * the server's answer follows. Not an offline action.
 */
export function useDispatchOperation(workspaceId: string) {
  const queryClient = useQueryClient();
  const queues = {
    queryKey: ["production", workspaceId, "floor", "queue"] as const,
  };
  return useMutation({
    mutationFn: ({
      operationId,
      ...input
    }: DispatchInput & { operationId: string }) =>
      dispatchOperation({ workspaceId, operationId }, input),
    onMutate: async ({ operationId, workCenterId, position }) => {
      await queryClient.cancelQueries(queues);
      const center = queryClient
        .getQueryData<FloorWorkCenters>(floorKeys.workCenters(workspaceId))
        ?.workCenters.find(({ id }) => id === workCenterId);
      const workCenter =
        workCenterId === null
          ? null
          : center && { id: center.id, name: center.name };
      queryClient.setQueriesData<FloorQueue>(
        queues,
        (queue) =>
          queue && {
            ...queue,
            cards: movedCards(queue.cards, operationId, workCenter, position),
          },
      );
    },
    // After a refusal too: the cards go back to where they are.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ["production", workspaceId] }),
  });
}
