import { z } from "../openapi";
import {
  MAX_OFFLINE_MINUTES,
  MAX_REQUEST_MINUTES,
  MAX_SIGNAL_ID,
  MAX_SIGNAL_NOTE,
  MAX_SIGNALS_PER_PUSH,
  REPORTED_STATES,
} from "./types";

const id = z.string().min(1).max(64);

export const workspaceParam = z.object({ workspaceId: z.string() });
export const sourceParam = workspaceParam.extend({ sourceId: z.string() });
export const machineParam = workspaceParam.extend({ workCenterId: z.string() });
export const timeParam = workspaceParam.extend({ timeId: z.string() });

export const machineStateSchema = z.enum(REPORTED_STATES).openapi({
  description:
    "running: it works; idle: it is on and waits; down: it reports a fault; offline: nothing is heard from it.",
});

// --- signals ----------------------------------------------------------------

export const signalSchema = z
  .strictObject({
    id: z.string().trim().min(1).max(MAX_SIGNAL_ID).openapi({
      description:
        "Your own id of this signal. Send the same id again after a failed request: a repeat changes nothing.",
      example: "press-4-000127",
    }),
    state: machineStateSchema,
    at: z.iso.datetime({ offset: true }).nullish().openapi({
      description:
        "When it happened; left out, it is the moment the signal arrives. Up to 3 days ago and at most 2 minutes ahead of the server.",
    }),
    note: z.string().max(MAX_SIGNAL_NOTE).nullish().openapi({
      description: "Shown in the history, for example an alarm code.",
    }),
  })
  .openapi("MachineSignal");

export const pushBody = z
  .union([
    signalSchema,
    z
      .strictObject({
        signals: z.array(signalSchema).min(1).max(MAX_SIGNALS_PER_PUSH),
      })
      .openapi("MachineSignalBatch"),
  ])
  .openapi({ description: "One signal, or up to 100 in `signals`." });

// --- sources ----------------------------------------------------------------

const settings = {
  name: z.string().max(240),
  offlineAfterMinutes: z
    .number()
    .int()
    .min(1)
    .max(MAX_OFFLINE_MINUTES)
    .openapi({
      description: "Offline after this long without a signal.",
    }),
  attributeTime: z.boolean().openapi({
    description:
      "Record running time as machine time of the operation loaded on the work center. Needs the Production app.",
  }),
  requestAfterMinutes: z
    .number()
    .int()
    .min(1)
    .max(MAX_REQUEST_MINUTES)
    .nullable()
    .openapi({
      description:
        "Raise a maintenance request after a fault of this long; null for never. Needs the request project of the Maintenance settings.",
    }),
};

export const createSourceBody = z
  .strictObject({
    workCenterId: id,
    name: settings.name,
    offlineAfterMinutes: settings.offlineAfterMinutes.optional(),
    attributeTime: settings.attributeTime.optional(),
    requestAfterMinutes: settings.requestAfterMinutes.optional(),
  })
  .openapi("CreateMachineSource");

export const updateSourceBody = z
  .strictObject({
    name: settings.name.optional(),
    offlineAfterMinutes: settings.offlineAfterMinutes.optional(),
    attributeTime: settings.attributeTime.optional(),
    requestAfterMinutes: settings.requestAfterMinutes.optional(),
    active: z.boolean().optional().openapi({
      description: "false: its signals are refused until it is turned on.",
    }),
  })
  .openapi("UpdateMachineSource");

export const historyQuery = z.object({
  days: z.coerce.number().int().min(1).max(31).default(7).openapi({
    description: "How many days back, today included.",
  }),
});

// --- running time without an operation --------------------------------------

export const timeQuery = z.object({
  status: z.enum(["open", "decided"]).default("open"),
  workCenterId: id.optional(),
});
export const operationsQuery = z.object({
  q: z.string().max(200).optional().openapi({
    description: "Part of an order number, an operation or an item.",
  }),
});
export const assignBody = z
  .strictObject({ operationId: id })
  .openapi("AssignMachineTime");
export const dismissBody = z
  .strictObject({ reason: z.string().trim().min(1).max(500) })
  .openapi("DismissMachineTime");
