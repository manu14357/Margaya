import {
  MACHINE_TIME_STATUSES,
  WORK_ORDER_OPERATION_STATUSES,
} from "../database/schema";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { machineStateSchema } from "./schema";

const named = z.object({ id: z.string(), name: z.string() });

export const pushResultSchema = z
  .object({
    accepted: z.number().int(),
    repeated: z.number().int().openapi({
      description:
        "Signals whose id was already received; they change nothing.",
    }),
    late: z.number().int().openapi({
      description:
        "Signals from before the last one heard; the history stays as it is.",
    }),
    refused: z
      .array(
        z.object({
          id: z.string(),
          reason: z.enum(["clock_ahead", "too_old"]),
        }),
      )
      .openapi({ description: "Signals whose time can't be right." }),
    state: machineStateSchema,
    since: nullableResponseTimestamp,
    serverTime: responseTimestamp,
  })
  .openapi("MachineSignalResult");

/** What other screens show next to a work center; null without a sensor. */
export const machineNowSchema = z
  .object({ state: machineStateSchema, since: nullableResponseTimestamp })
  .nullable();

export const sourceSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    workCenter: named.extend({
      active: z.boolean(),
      siteName: z.string().nullable(),
    }),
    active: z.boolean(),
    state: machineStateSchema,
    since: nullableResponseTimestamp,
    lastSignalAt: nullableResponseTimestamp,
    offlineAfterMinutes: z.number().int(),
    attributeTime: z.boolean(),
    requestAfterMinutes: z.number().int().nullable(),
    keyPrefix: z.string().nullable().openapi({
      description:
        "The first characters of the key, to tell keys apart. Only with machine_signal:manage.",
    }),
    problem: z
      .object({
        kind: z.enum(["clock_ahead", "too_old"]),
        at: responseTimestamp,
      })
      .nullable()
      .openapi({
        description:
          "Why its last signals were refused. Only with machine_signal:manage.",
      }),
    createdAt: responseTimestamp,
  })
  .openapi("MachineSource");

export const sourceListSchema = z
  .object({
    items: z.array(sourceSchema),
    openTime: z.number().int().openapi({
      description:
        "Running times that wait for a decision. 0 without machine_signal:manage.",
    }),
    requestsPossible: z.boolean().openapi({
      description:
        "Whether the Maintenance settings name a project for requests.",
    }),
  })
  .openapi("MachineSourceList");

export const sourceKeySchema = z
  .object({
    source: sourceSchema,
    key: z.string().openapi({
      description: "The machine's key. This is the only time it is shown.",
    }),
  })
  .openapi("MachineSourceKey");

export const deletedSourceSchema = z
  .object({ id: z.string() })
  .openapi("DeletedMachineSource");

const minutesSchema = z.object({
  running: z.number().int(),
  idle: z.number().int(),
  down: z.number().int(),
  offline: z.number().int(),
});

export const historySchema = z
  .object({
    timezone: z.string().openapi({
      description: "Days begin at midnight in this time zone.",
    }),
    machine: sourceSchema.nullable(),
    days: z.array(
      z.object({
        date: z.string(),
        startsAt: responseTimestamp,
        endsAt: responseTimestamp,
        segments: z
          .array(
            z.object({
              state: machineStateSchema,
              from: responseTimestamp,
              to: responseTimestamp,
            }),
          )
          .openapi({ description: "In steps of 5 minutes, for a bar." }),
        minutes: minutesSchema,
      }),
    ),
    summary: z.object({
      minutes: minutesSchema,
      stops: z.number().int(),
      longestStopMinutes: z.number().int(),
      runningPercent: z.number().nullable().openapi({
        description: "Of the time the machine was heard.",
      }),
    }),
    stops: z
      .array(
        z.object({
          startedAt: responseTimestamp,
          endedAt: nullableResponseTimestamp,
          note: z.string().nullable(),
        }),
      )
      .openapi({ description: "The last 50 faults, newest first." }),
  })
  .openapi("MachineHistory");

const orderRef = z.object({ id: z.string(), number: z.string() });

export const timeListSchema = z
  .object({
    items: z.array(
      z.object({
        id: z.string(),
        workCenter: named,
        startedAt: responseTimestamp,
        endedAt: responseTimestamp,
        status: z.enum(MACHINE_TIME_STATUSES),
        operation: named.extend({ order: orderRef }).nullable().openapi({
          description:
            "Null while nobody gave it to one, or when you can't see its project.",
        }),
        note: z.string().nullable(),
        decidedBy: named.nullable(),
        decidedAt: nullableResponseTimestamp,
      }),
    ),
    total: z.number().int(),
  })
  .openapi("MachineTimeList");

export const timeOperationsSchema = z
  .object({
    operations: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        status: z.enum(WORK_ORDER_OPERATION_STATUSES),
        order: orderRef,
        item: z.object({ number: z.string(), name: z.string() }),
        workCenterName: z.string().nullable(),
        workedThen: z.boolean().openapi({
          description: "Someone worked on it at that time.",
        }),
      }),
    ),
  })
  .openapi("MachineTimeOperations");

export const timeDecisionSchema = z
  .object({ id: z.string(), status: z.enum(MACHINE_TIME_STATUSES) })
  .openapi("MachineTimeDecision");
