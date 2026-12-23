import { z } from "zod";

// Machines that send signals (Maintenance app): read only. This file is kept
// byte-identical in apps/api/src/mcp/machine-tools.ts (the HTTP MCP server)
// and packages/mcp/src/tools/machine-tools.ts (the stdio package); it depends
// on zod only.
//
// The answer is built from the named fields below, so no key, key prefix or
// refused-signal detail leaves through it, whatever the API adds. No tool
// adds, changes or deletes a machine.

type JsonClient = {
  json(path: string, init?: RequestInit): Promise<unknown>;
};

type MachineToolRegistrar<Result> = <Schema extends z.ZodObject>(
  name: string,
  config: { description: string; inputSchema: Schema },
  callback: (args: z.output<Schema>) => Promise<Result>,
) => unknown;

export type MachineToolAdapters<Result> = {
  register: MachineToolRegistrar<Result>;
  client: JsonClient;
  /** Runs one API call and wraps its JSON (or its error) as a tool result. */
  run: (fn: () => Promise<unknown>) => Promise<Result>;
};

type Source = {
  id: string;
  name: string;
  workCenter: {
    id: string;
    name: string;
    active: boolean;
    siteName: string | null;
  };
  active: boolean;
  state: string;
  since: string | null;
  lastSignalAt: string | null;
  offlineAfterMinutes: number;
  requestAfterMinutes: number | null;
};

type Minutes = { running: number; idle: number; down: number; offline: number };

type History = {
  timezone?: string;
  machine?: Source | null;
  days?: { date: string; minutes: Minutes }[];
  summary?: {
    minutes: Minutes;
    stops: number;
    longestStopMinutes: number;
    runningPercent: number | null;
  };
  stops?: { startedAt: string; endedAt: string | null; note: string | null }[];
};

const id = z.string().trim().min(1).max(64);

const machineOf = (source: Source) => ({
  id: source.id,
  name: source.name,
  workCenter: {
    id: source.workCenter.id,
    name: source.workCenter.name,
    siteName: source.workCenter.siteName,
  },
  active: source.active,
  state: source.state,
  since: source.since,
  lastSignalAt: source.lastSignalAt,
  offlineAfterMinutes: source.offlineAfterMinutes,
  requestAfterMinutes: source.requestAfterMinutes,
});

const minutesOf = (minutes: Minutes) => ({
  running: minutes.running,
  idle: minutes.idle,
  down: minutes.down,
  offline: minutes.offline,
});

const machinesPath = (workspaceId: string) =>
  `/api/machine-signals/${encodeURIComponent(workspaceId)}/machines`;

export function registerMachineTools<Result>({
  register,
  client,
  run,
}: MachineToolAdapters<Result>) {
  register(
    "list_machines",
    {
      description:
        "List the machines that send signals, one per work center, with what each does now: state (running, idle, down: it reports a fault, offline: nothing is heard), since when, and when it was last heard. A machine that went down stays down until it reports running or idle again. Never returns keys. Needs machine_signal:read; the Maintenance app must be on.",
      inputSchema: z.object({ workspaceId: id }),
    },
    async ({ workspaceId }) =>
      run(async () => {
        const list = (await client.json(machinesPath(workspaceId), {
          method: "GET",
        })) as { items?: Source[] };
        return { machines: (list.items ?? []).map(machineOf) };
      }),
  );

  register(
    "get_machine_state",
    {
      description:
        "What a work center's machine does now and did over the last days: its state and since when, minutes running, idle, down and offline per day and in total, the number of stops, the longest stop and its latest faults with their notes. Days begin at midnight in the returned time zone. Never returns keys. Needs machine_signal:read; the Maintenance app must be on.",
      inputSchema: z.object({
        workspaceId: id,
        workCenterId: id.describe("The work center the machine belongs to"),
        days: z
          .number()
          .int()
          .min(1)
          .max(31)
          .optional()
          .describe("How many days back, today included (default 7)"),
      }),
    },
    async ({ workspaceId, workCenterId, days }) =>
      run(async () => {
        const query = days ? `?days=${days}` : "";
        const history = (await client.json(
          `${machinesPath(workspaceId)}/${encodeURIComponent(workCenterId)}/history${query}`,
          { method: "GET" },
        )) as History;
        return {
          timezone: history.timezone ?? null,
          machine: history.machine ? machineOf(history.machine) : null,
          days: (history.days ?? []).map((day) => ({
            date: day.date,
            minutes: minutesOf(day.minutes),
          })),
          summary: history.summary
            ? {
                minutes: minutesOf(history.summary.minutes),
                stops: history.summary.stops,
                longestStopMinutes: history.summary.longestStopMinutes,
                runningPercent: history.summary.runningPercent,
              }
            : null,
          stops: (history.stops ?? []).map((stop) => ({
            startedAt: stop.startedAt,
            endedAt: stop.endedAt,
            note: stop.note,
          })),
        };
      }),
  );
}
