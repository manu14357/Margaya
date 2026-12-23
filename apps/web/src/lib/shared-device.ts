import { useSyncExternalStore } from "react";

// Shared devices: a tablet enrolled in one workspace, where people unlock as
// themselves with a PIN. The API decides everything (the device cookie is
// HttpOnly and a device session is limited server-side); this file only
// recognises the state so the app can send people to the lock screen.

export const SHARED_DEVICE_PATH = "/shared-device";
export const SHARED_DEVICE_SETUP_PATH = "/shared-device/setup";

// Better Auth's own session tokens are letters and digits only; the API
// gives sessions opened on a shared device this prefix.
const DEVICE_SESSION_TOKEN_PREFIX = "mgys_";

// A hint, not a credential: it only picks the lock screen over the sign-in
// page when no one is unlocked. The device cookie is what the API checks.
const DEVICE_BROWSER_KEY = "margaya:shared-device";

type MaybeSession =
  | { session?: { token?: string | null } | null }
  | null
  | undefined;

/** Whether this session was opened on a shared device's lock screen. */
export function isSharedDeviceSession(session: MaybeSession): boolean {
  const token = session?.session?.token;
  return (
    typeof token === "string" && token.startsWith(DEVICE_SESSION_TOKEN_PREFIX)
  );
}

export function isSharedDeviceBrowser(): boolean {
  try {
    return window.localStorage.getItem(DEVICE_BROWSER_KEY) === "1";
  } catch {
    return false;
  }
}

export function markSharedDeviceBrowser(): void {
  try {
    window.localStorage.setItem(DEVICE_BROWSER_KEY, "1");
  } catch {
    // Private mode: the lock screen is still at /shared-device.
  }
}

export function forgetSharedDeviceBrowser(): void {
  try {
    window.localStorage.removeItem(DEVICE_BROWSER_KEY);
    window.localStorage.removeItem(RECENT_PEOPLE_KEY);
  } catch {
    // Nothing stored.
  }
}

/** The device an activity was recorded on, from its event data, or null. */
export function sharedDeviceOf(
  eventData: unknown,
): { id: string; name: string } | null {
  if (!eventData || typeof eventData !== "object") return null;
  const device = (eventData as { sharedDevice?: unknown }).sharedDevice;
  if (!device || typeof device !== "object") return null;
  const { id, name } = device as Record<string, unknown>;
  return typeof id === "string" && typeof name === "string"
    ? { id, name }
    : null;
}

// Who unlocked this device last, newest first. Ids only; the lock screen
// shows a name only while the API still lists the person.
const RECENT_PEOPLE_KEY = "margaya:shared-device-recent";
const MAX_RECENT_PEOPLE = 6;

export function recentDevicePeople(): string[] {
  try {
    const stored: unknown = JSON.parse(
      window.localStorage.getItem(RECENT_PEOPLE_KEY) ?? "[]",
    );
    return Array.isArray(stored)
      ? stored.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}

export function rememberDevicePerson(id: string): void {
  try {
    const next = [id, ...recentDevicePeople().filter((item) => item !== id)];
    window.localStorage.setItem(
      RECENT_PEOPLE_KEY,
      JSON.stringify(next.slice(0, MAX_RECENT_PEOPLE)),
    );
  } catch {
    // Private mode: the list simply stays alphabetical.
  }
}

/** Milliseconds left before an idle device locks; 0 or less means now. */
export function idleRemainingMs(
  lastActivityAt: number,
  now: number,
  idleMinutes: number,
): number {
  return lastActivityAt + idleMinutes * 60_000 - now;
}

/**
 * Where a person lands after unlocking a device: the device's one project,
 * the shop floor where the plant has one, else the projects.
 */
export function sharedDeviceLandingPath(input: {
  workspaceId: string;
  projectId: string | null;
  /** Production is on. */
  floor?: boolean;
}): string {
  const workspace = `/dashboard/workspace/${encodeURIComponent(input.workspaceId)}`;
  if (input.floor && !input.projectId) return `${workspace}/production/floor`;
  return input.projectId
    ? `${workspace}/project/${encodeURIComponent(input.projectId)}/board`
    : `${workspace}/projects`;
}

// Device mode: set from the session on every navigation (the authenticated
// layout's beforeLoad), read by the shell to show only task work. The API
// refuses everything else anyway; this keeps the screen free of panels and
// buttons that could only fail.
let deviceMode = false;
const modeListeners = new Set<() => void>();

export function setSharedDeviceMode(on: boolean): void {
  if (deviceMode === on) return;
  deviceMode = on;
  for (const listener of [...modeListeners]) listener();
}

export function isSharedDeviceMode(): boolean {
  return deviceMode;
}

function subscribeMode(listener: () => void) {
  modeListeners.add(listener);
  return () => {
    modeListeners.delete(listener);
  };
}

/** Whether this tab is a person unlocked on a shared device. */
export function useSharedDeviceMode(): boolean {
  return useSyncExternalStore(
    subscribeMode,
    () => deviceMode,
    () => false,
  );
}

// The project pages a device shows: its task views, tasks and inspection
// runs. Pages, whiteboards, intake, cycles, modules, analytics, updates and
// archives call routes a device session can't use.
const DEVICE_PROJECT_PAGE =
  /^(?:|board|backlog|calendar|gantt|spreadsheet|views(?:\/.*)?|task\/[^/]+|inspections(?:\/[^/]+)?)$/;

// The Maintenance app's floor side: the orders, one order, reporting a
// problem and the wall scoreboard. Plans, lists, KPIs, work-center pages and
// settings are office screens.
const DEVICE_MAINTENANCE_PAGE =
  /^maintenance(?:\/(?:request|scoreboard|orders\/[^/]+))?$/;

// The Inventory app's floor side: the Scan page, where the app's own address
// leads on a device.
const DEVICE_INVENTORY_PAGE = /^inventory(?:\/scan)?$/;

// The Production app's floor side: the floor, one operation, the unit a label
// opens and an instruction's run. The app's own address leads to the floor.
const DEVICE_PRODUCTION_PAGE =
  /^production(?:\/floor(?:\/(?:operations|units|runs)\/[^/]+)?)?$/;

// Clocking in and out, for the person who is unlocked. Nothing else of the
// People app.
const DEVICE_PEOPLE_PAGE = /^people\/clock$/;

// The Service app's floor side: finding a job or a unit, and one job.
const DEVICE_SERVICE_PAGE = /^service\/floor(?:\/jobs\/[^/]+)?$/;

/**
 * Whether a device session may open this app path: the device workspace's
 * project list, search, asset pages (read-only there), the floor side of
 * Maintenance, Inventory, Production and Service, the clock, and its
 * projects' task views, tasks and inspection runs. Follows what the API
 * lets a device session call (apps/api/src/shared-device/scope.ts).
 */
export function sharedDevicePathAllowed(
  pathname: string,
  workspaceId: string,
): boolean {
  const prefix = `/dashboard/workspace/${workspaceId}/`;
  if (!pathname.startsWith(prefix)) return false;
  const rest = pathname.slice(prefix.length).replace(/\/$/, "");
  if (rest === "projects" || rest === "search") return true;
  // Workspace task views: All tasks and saved views.
  if (rest === "views" || rest.startsWith("views/")) return true;
  if (/^task\/[^/]+$/.test(rest)) return true;
  // The asset register, where a machine's QR label leads.
  if (/^assets(?:\/[^/]+)?$/.test(rest)) return true;
  if (DEVICE_MAINTENANCE_PAGE.test(rest)) return true;
  if (DEVICE_INVENTORY_PAGE.test(rest)) return true;
  if (DEVICE_PRODUCTION_PAGE.test(rest)) return true;
  if (DEVICE_PEOPLE_PAGE.test(rest)) return true;
  if (DEVICE_SERVICE_PAGE.test(rest)) return true;
  const project = /^project\/[^/]+(?:\/(.*))?$/.exec(rest);
  return project ? DEVICE_PROJECT_PAGE.test(project[1] ?? "") : false;
}
