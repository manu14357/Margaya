import { HTTPException } from "hono/http-exception";
import { z } from "../../openapi";

// Status machines on the server: one per status field, defined as data in
// the app's API folder. Every write that changes the status checks it; a
// refused move answers 409 with the current status. Every record response
// carries `allowedActions`: the moves the machine allows from the current
// status that the caller's permissions also allow. The web shows only those
// buttons; MCP tool descriptions use the same list.
//
//   export const orderMachine = defineStatusMachine({
//     name: "maintenance_order",
//     states: ["open", "in_progress", "done", "cancelled"],
//     groups: { open: ["open", "in_progress"], done: ["done", "cancelled"] },
//     actions: {
//       start: { from: ["open"], to: "in_progress" },
//       complete: { from: ["in_progress"], to: "done" },
//       reopen: { from: ["done"], to: "open", permission: { maintenance: ["update"] } },
//       cancel: { from: ["open", "in_progress"], to: "cancelled" },
//     },
//   });
//
// Keep reverse moves explicit: reopen goes only to an open state, cancel is
// refused once fulfilled, delete only for drafts.

export const STATUS_CONFLICT_CODE = "STATUS_CONFLICT";

type PermissionMap = Record<string, string[]>;

export type StatusAction<S extends string> = {
  from: readonly S[];
  to: S;
  /** Extra permission the move needs beyond the route's own. */
  permission?: PermissionMap;
};

export type StatusMachineDefinition<S extends string, A extends string> = {
  name: string;
  states: readonly S[];
  /** Named groups of states, for example open, locked and done. */
  groups?: Record<string, readonly S[]>;
  actions: Record<A, StatusAction<S>>;
};

export type StatusMachine<
  S extends string,
  A extends string,
> = StatusMachineDefinition<S, A> & {
  actionNames: readonly A[];
};

/** Checks the definition once, at startup, and returns the machine. */
export function defineStatusMachine<S extends string, A extends string>(
  definition: StatusMachineDefinition<S, A>,
): StatusMachine<S, A> {
  const states = new Set<string>(definition.states);
  const actionNames = Object.keys(definition.actions) as A[];
  for (const name of actionNames) {
    const action = definition.actions[name];
    for (const state of [...action.from, action.to]) {
      if (!states.has(state)) {
        throw new Error(
          `Status machine ${definition.name}: action ${name} names unknown state ${state}`,
        );
      }
    }
  }
  for (const [group, members] of Object.entries(definition.groups ?? {})) {
    for (const state of members as readonly string[]) {
      if (!states.has(state)) {
        throw new Error(
          `Status machine ${definition.name}: group ${group} names unknown state ${state}`,
        );
      }
    }
  }
  return { ...definition, actionNames };
}

export function isStatus<S extends string, A extends string>(
  machine: StatusMachine<S, A>,
  value: string,
): value is S {
  return (machine.states as readonly string[]).includes(value);
}

/** The group names that hold `status`. */
export function statusGroups<S extends string, A extends string>(
  machine: StatusMachine<S, A>,
  status: S,
): string[] {
  return Object.entries(machine.groups ?? {})
    .filter(([, members]) => (members as readonly string[]).includes(status))
    .map(([group]) => group);
}

export function inGroup<S extends string, A extends string>(
  machine: StatusMachine<S, A>,
  status: S,
  group: string,
): boolean {
  return (
    (machine.groups?.[group] as readonly string[] | undefined)?.includes(
      status,
    ) ?? false
  );
}

export function canTransition<S extends string, A extends string>(
  machine: StatusMachine<S, A>,
  status: S,
  action: A,
): boolean {
  return machine.actions[action]?.from.includes(status) ?? false;
}

/**
 * The actions the caller may take now: allowed from `status` by the machine,
 * and by `can` for actions with their own permission. Without `can`, actions
 * that need a permission are left out.
 */
export function allowedActions<S extends string, A extends string>(
  machine: StatusMachine<S, A>,
  status: S,
  can?: (permission: PermissionMap) => boolean,
): A[] {
  return machine.actionNames.filter((name) => {
    const action = machine.actions[name];
    if (!action.from.includes(status)) return false;
    if (!action.permission) return true;
    return can ? can(action.permission) : false;
  });
}

/**
 * The status after `action`, or a 409 (code STATUS_CONFLICT) carrying the
 * current status and the actions it allows. Call it on the status read
 * under the posting's row lock.
 */
export function assertTransition<S extends string, A extends string>(
  machine: StatusMachine<S, A>,
  status: S,
  action: A,
): S {
  if (canTransition(machine, status, action)) {
    return machine.actions[action].to;
  }
  const message = `Can't ${action} while the status is ${status}`;
  const allowed = machine.actionNames.filter((name) =>
    machine.actions[name].from.includes(status),
  );
  throw new HTTPException(409, {
    message,
    res: new Response(
      JSON.stringify({
        code: STATUS_CONFLICT_CODE,
        message,
        status,
        action,
        allowedActions: allowed,
      }),
      { status: 409, headers: { "Content-Type": "application/json" } },
    ),
  });
}

/** The response field every record with a status machine carries. */
export const allowedActionsField = z.array(z.string()).openapi({
  description:
    "Status moves the caller may make now: allowed from the current status and by the caller's permissions. Show only these.",
});
