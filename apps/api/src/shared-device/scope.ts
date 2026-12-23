// What a person can do on a shared device. Their own role still applies; this
// is a ceiling on top of it, checked by every requireWorkspacePermission
// (the device session carries it in the shape of a scoped API key).
// Routine work only: no deleting work (see DEVICE_DELETES), no settings,
// members, roles, invitations, analytics, audit log or AI.
export const SHARED_DEVICE_PERMISSIONS: Record<string, string[]> = {
  project: ["read"],
  task: ["create", "read", "update", "assign"],
  // Only to show the request a task came from: the intake queue itself and
  // triage stay off the device's routes.
  intake: ["read"],
  label: ["read"],
  workspace: ["read"],
  cycle: ["read"],
  module: ["read"],
  view: ["read"],
  // The asset and location register, read only (a QR code on a machine
  // opens its page); linking tasks to assets needs asset:update, not here.
  asset: ["read"],
  // The Maintenance app's floor side: see orders and which machines are down,
  // and report a problem. An order's work (start, stop, notes, photos, time)
  // is its task's, above. Changing the record, plans, lists and settings is
  // not floor work.
  maintenance: ["read", "create"],
  work_center: ["read"],
  // The Inventory app's floor Scan page: look stock up, move it between bins
  // and record count results. The routes below name what that takes; never
  // stock:adjust, so nothing on a device adjusts stock or posts a count.
  stock: ["read", "move", "count"],
  // The Production app's floor side: see the queue and an operation, time
  // and report work there, and follow its instruction. Never planning,
  // releasing, completing or costing an order. The routes below name it.
  work_order: ["read", "report"],
  work_instruction: ["read", "run"],
  // The controlled documents in force for an operation. The operation names
  // them; the route below opens the text of one.
  controlled_document: ["read"],
  // The schedule as the floor reads it: what comes next and when. The route
  // below names it; the plan itself, staffing and capacity stay off.
  schedule: ["read"],
  // The Service app's floor side: find or make a job, do its work, time it
  // and say what it took. Never planning visits, the estimate, the invoice,
  // costs or prices, and no cancelling or deleting. The routes below name it.
  service_job: ["create", "read", "update"],
  // The People app's clock: clocking in and out, for oneself. The routes
  // below name it; nobody's profile, hours or absences open on a device.
  people: ["read"],
  // An operation's inspection lot: reading it and recording its readings,
  // which the API asks quality_issue:create for. The routes below name
  // exactly those two; deciding, reviewing, cancelling, opening an NCR and
  // every other quality route stay off, so a device never decides a lot.
  inspection_plan: ["read"],
  quality_issue: ["create"],
};

export type SharedDeviceRef = {
  id: string;
  name: string;
  workspaceId: string;
  projectIds: string[] | null;
};

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

// Deleting on a device. A device is a tablet anyone can pick up while it is
// unlocked, so it deletes nothing that records work or that someone else put
// on: no tasks, comments, attachments, time entries, links or relations
// between tasks, repeat rules, labels, views, fields or projects, the
// person's own included (they do that from their own account, or a
// supervisor does it for a floor operator). It may only take back what is
// the person's own by nature: their reaction, their subscription, and an
// inspection run they started that was never signed off (the API keeps
// signed-off runs and, on a device, lets only the performer delete). Every
// other DELETE answers 403 here, before the route's own checks.
const DEVICE_DELETES = [
  /^\/api\/reaction\/(?:task|comment)\/[^/]+\/[^/]+$/,
  /^\/api\/subscription\/task\/[^/]+$/,
  /^\/api\/inspection\/run\/[^/]+$/,
];

/** Whether a device session may make this DELETE (see DEVICE_DELETES). */
export function sharedDeviceDeleteAllowed(path: string): boolean {
  return DEVICE_DELETES.some((pattern) => pattern.test(path));
}

// The API areas a device session may call at all; anything else (account,
// keys, notifications across workspaces, admin, billing, integrations,
// imports and exports, AI, pages, whiteboards) answers 403. Each area below
// resolves its workspace through validateWorkspaceAccess, which keeps the
// session in the device's workspace, and its permissions through
// requireWorkspacePermission, which applies the ceiling above.
const WORK_AREAS = [
  "project",
  "task",
  "column",
  "activity",
  "comment",
  "label",
  "time-entry",
  "task-relation",
  "task-link",
  "task-attachment",
  "custom-field",
  "reaction",
  "subscription",
  "view",
  "task-query",
  "search",
];
const WORK_AREA = new RegExp(`^/api/(${WORK_AREAS.join("|")})(/|$)`);
// Moving data out of or into a project in bulk is not floor work.
const BULK_TRANSFER = /^\/api\/task\/(export|import)\//;
// Project and user sockets; not the page or whiteboard editors.
const SOCKET = /^\/api\/ws\/(?!page\/|whiteboard\/)[^/]+$/;

// Inspections: recording runs (start, answer, sign off, amend, follow-ups,
// discarding an unfinished run; the API keeps signed-off runs) and
// reading checklists. Not editing checklists, and no CSV exports: a file
// downloaded on a shared tablet stays there for the next person.
const INSPECTION = /^\/api\/inspection(\/|$)/;
const INSPECTION_CHECKLISTS =
  /^\/api\/inspection\/(?:checklist\/|project\/[^/]+\/checklists$)/;
const INSPECTION_EXPORT = /^\/api\/inspection\/project\/[^/]+\/runs\/export$/;

function inspectionAllowed(path: string, safe: boolean) {
  if (INSPECTION_EXPORT.test(path)) return false;
  if (INSPECTION_CHECKLISTS.test(path)) return safe;
  return true;
}

// The asset register: reading items, their history and a task's assets.
const ASSET_REGISTER = /^\/api\/asset-register(\/|$)/;
const ASSET_EXPORT = /\/export$/;

// A task's other panels: its repeat rule, its links to connected issue
// trackers (never the integration's settings) and the request it came from.
const TASK_PANEL_READS = /^\/api\/(?:external-link\/task|intake\/task)\/[^/]+$/;
const TASK_RECURRENCE = /^\/api\/task-recurrence\/[^/]+$/;

// Approvals: reading them, asking for one, withdrawing one's own request and
// deciding as a named approver. The decision stays the unlocked person's own
// act (task-approval/index.ts). Not reopening a locked task or changing the
// project's approval settings.
const TASK_APPROVAL = /^\/api\/task-approval(\/|$)/;
const TASK_APPROVAL_ACTION =
  /^\/api\/task-approval\/task\/[^/]+(?:\/(?:decision|cancel))?$/;

// The unlocked person's own notifications, read and triaged in the device's
// workspace; the inbox narrows them to its tasks
// (notification/resource-access.ts).
// Not the list across workspaces, deleting, or desktop alerts.
const NOTIFICATION_INBOX = /^\/api\/notification\/(?:inbox|counts)$/;
const NOTIFICATION_READ_ALL = "/api/notification/read-all";
const NOTIFICATION_STATE =
  /^\/api\/notification\/[^/]+\/(?:read|unread|archive|unarchive|snooze|unsnooze)$/;

// Maintenance: the orders, work centers, failure modes to pick from, whether
// floor reports are on and the scoreboard; and one write, the floor report.
// No raising office orders, plans, KPIs, editing or exports.
const MAINTENANCE_READS = [
  /^\/api\/maintenance\/workspace\/[^/]+\/(?:orders|work-centers|failure-modes|settings|scoreboard)$/,
  /^\/api\/maintenance\/(?:orders|task|work-centers)\/[^/]+$/,
  /^\/api\/maintenance\/(?:work-centers|assets)\/[^/]+\/summary$/,
];
const MAINTENANCE_REQUEST = /^\/api\/maintenance\/workspace\/[^/]+\/requests$/;

function maintenanceAllowed(upper: string, path: string, safe: boolean) {
  if (safe) return MAINTENANCE_READS.some((pattern) => pattern.test(path));
  return upper === "POST" && MAINTENANCE_REQUEST.test(path);
}

// Stock: exactly the calls of the floor Scan page, in the device's own
// workspace. Reads: what a code names, what a bin holds, where an item is,
// the counts and their places, the picking lists. Writes: one move between
// bins, one count result and one picked line. Everything else of the
// Inventory and Purchasing apps answers 403, also where the person's own
// role could: documents, adjustments, voids,
// starting, finishing or posting a count, CSV files in or out (a download
// stays on the tablet for the next person), bins, rules and settings.
const STOCK_FLOOR_READS = [
  /^\/scan(?:\/(?:bins|items)\/[^/]+)?$/,
  /^\/counts(?:\/[^/]+(?:\/lines)?)?$/,
  // The floor's picking screen: the open lists and one list, line by line.
  /^\/picking-lists(?:\/[^/]+)?$/,
];
const STOCK_FLOOR_WRITES = [/^\/moves$/, /^\/counts\/[^/]+\/entries$/];
// One picked, short or not-found line of a picking list. Not making,
// assigning, finishing or voiding a list, nor taking a line back.
const STOCK_FLOOR_PUTS = [/^\/picking-lists\/[^/]+\/lines\/[^/]+$/];
// Stock belongs to no project. A device limited to some projects may still
// look up where an item is and bring it to the line, and nothing more: moving
// changes no total and leaves a transfer anyone can trace. It holds
// stock:move only, so every one of these answers without a quantity
// (inventory-count/floor.ts), refusals included. Counts stay off: their list
// is the stock of a whole site, and a result changes what the books say.
const PROJECT_LIMITED_STOCK = ["move"];
// Batches and inspection lots name no project either: a batch may hold
// orders of other projects, and a lot is found by its id. A device limited
// to projects gets neither; its ceiling drops the lot's rights too, so
// nothing else that reads them (search) finds Quality records.
const PROJECT_LIMITED_DROPPED = ["inspection_plan", "quality_issue"];
const STOCK_LOOKUPS =
  /^\/api\/inventory\/[^/]+\/scan(?:\/(?:bins|items)\/[^/]+)?$/;
const STOCK_MOVE = /^\/api\/inventory\/[^/]+\/moves$/;
// Which batches or serial numbers of one item there are, to say which move.
const LOT_CHOICE = /^\/api\/lots\/([^/]+)\/items\/[^/]+\/lots$/;

function stockAllowed(
  upper: string,
  path: string,
  safe: boolean,
  device: Pick<SharedDeviceRef, "workspaceId">,
) {
  const own = `/api/inventory/${device.workspaceId}`;
  if (!path.startsWith(`${own}/`)) return false;
  const route = path.slice(own.length);
  const routes = safe
    ? STOCK_FLOOR_READS
    : upper === "POST"
      ? STOCK_FLOOR_WRITES
      : upper === "PUT"
        ? STOCK_FLOOR_PUTS
        : [];
  return routes.some((pattern) => pattern.test(route));
}

// Production: the floor screens, in the device's own workspace. Each group is
// one screen's calls; everything else of the app answers 403, also where the
// person's own role could: the order list and its editing, dispatching,
// opening finished work again, finished goods, costs, settings, exports.
const FLOOR_ID = "[^/]+";
/** Reads that name no project; each narrows to the device's projects. */
const FLOOR_WORKSPACE_READS = [
  // My work, the station's queue and what a scanned label opens.
  /^\/api\/production\/[^/]+\/floor\/(?:queue|mine|work-centers|scan)$/,
  // The unit a scanned label opens.
  /^\/api\/production\/[^/]+\/floor\/units\/[^/]+$/,
];
const END_SHIFT = /^\/api\/production\/[^/]+\/floor\/end-shift$/;
// Marking a machine down: a work center belongs to no project.
const MACHINE_DOWN =
  /^\/api\/production\/[^/]+\/floor\/work-centers\/[^/]+\/down$/;
const FLOOR_ROUTES: readonly { read: RegExp[]; write: RegExp[] }[] = [
  // One operation: its timers, pieces, steps and finish. Taking a report
  // back is for the person's own ones; the route checks whose it is.
  {
    // With the 3D models of the part it makes (production-floor/models.ts).
    read: [floorRoute(`floor/operations/${FLOOR_ID}(?:/models)?`)],
    write: [
      floorRoute(
        `floor/operations/${FLOOR_ID}/(?:start|pause|stop-reason|reports|finish)`,
      ),
      floorRoute(`floor/operations/${FLOOR_ID}/reports/${FLOOR_ID}/reverse`),
      floorRoute(`floor/operations/${FLOOR_ID}/steps/${FLOOR_ID}/answers`),
    ],
  },
  // What else applies to it (a newer instruction, its part scrap), asking the
  // warehouse for material and scrapping spoiled parts. Not taking scrap
  // back, accepting an instruction, outside work, batches or delivering.
  {
    read: [floorRoute(`operations/${FLOOR_ID}/extras`)],
    write: [
      floorRoute(`operations/${FLOOR_ID}/(?:material-requests|part-scrap)`),
    ],
  },
  // Its material: what the order needs, what a scanned code names, issuing
  // and returning it. Not adding or changing a line, and no picking lists.
  {
    read: [floorRoute(`orders/${FLOOR_ID}/materials(?:/scan)?`)],
    write: [floorRoute(`orders/${FLOOR_ID}/materials/(?:issue|return)`)],
  },
  // The batch an operation runs in: the list, starting it and reporting
  // and finishing it (work_order:report). Planning and cancelling a batch
  // need work_order:update and stay off.
  {
    read: [floorRoute("batches")],
    write: [floorRoute(`batches/${FLOOR_ID}/(?:start|finish)`)],
  },
];
function floorRoute(path: string) {
  return new RegExp(`^/api/production/[^/]+/${path}$`);
}

// Service: the floor screens, in the device's own workspace. Everything else
// of the app answers 403, also where the person's own role could: editing a
// job's record, its estimate, links and invoice, the dispatch board, costs,
// settings, units, returns, cancelling, deleting and opening a job again.
const SERVICE_WORKSPACE_READS = [
  /^\/api\/service\/[^/]+\/(?:jobs|floor\/find|floor\/parts)$/,
];
const SERVICE_JOB_READ = /^\/api\/service\/[^/]+\/jobs\/[^/]+$/;
const SERVICE_JOB_WRITES: Record<string, RegExp[]> = {
  POST: [
    /^\/api\/service\/[^/]+\/jobs$/,
    /^\/api\/service\/[^/]+\/jobs\/[^/]+\/(?:start|hold|resume|complete|parts|timer\/(?:start|stop)|parts\/[^/]+\/return)$/,
  ],
  // Findings, resolution and who signed.
  PUT: [/^\/api\/service\/[^/]+\/jobs\/[^/]+\/work$/],
};

function serviceAllowed(
  upper: string,
  path: string,
  safe: boolean,
  device: Pick<SharedDeviceRef, "workspaceId">,
) {
  if (path.split("/")[3] !== device.workspaceId) return false;
  const routes = safe
    ? [...SERVICE_WORKSPACE_READS, SERVICE_JOB_READ]
    : (SERVICE_JOB_WRITES[upper] ?? []);
  return routes.some((pattern) => pattern.test(path));
}

// The clock of the unlocked person: their state, in and out. Not attendance,
// corrections, weeks, absences or anything else of the People app, whatever
// their own role could do.
const CLOCK_READ = /^\/api\/people\/([^/]+)\/clock$/;
const CLOCK_WRITE = /^\/api\/people\/([^/]+)\/clock\/(?:in|out)$/;

function clockAllowed(
  upper: string,
  path: string,
  safe: boolean,
  device: Pick<SharedDeviceRef, "workspaceId">,
) {
  const route = safe
    ? CLOCK_READ.exec(path)
    : upper === "POST"
      ? CLOCK_WRITE.exec(path)
      : null;
  return route?.[1] === device.workspaceId;
}

// The floor's read-only schedule; nothing else of the Scheduling app.
const FLOOR_SCHEDULE = /^\/api\/scheduling\/([^/]+)\/floor$/;

// The text of a controlled document an operation names. The route answers on
// a device for the revision in force only. Never the list or a document.
const DOCUMENT_TEXT =
  /^\/api\/quality\/controlled-document\/[^/]+\/revisions\/[^/]+\/text$/;

// An operation's inspection lot: reading it, and putting its readings in.
// Never the lot list, deciding, review, cancelling or an NCR from it, nor a
// lot's PDF (a download stays on the tablet).
const INSPECTION_LOT_READ = /^\/api\/quality\/inspection-lot\/[^/]+$/;
const INSPECTION_LOT_READINGS =
  /^\/api\/quality\/inspection-lot\/[^/]+\/readings$/;

function inspectionLotAllowed(upper: string, path: string, safe: boolean) {
  if (safe) return INSPECTION_LOT_READ.test(path);
  return upper === "PUT" && INSPECTION_LOT_READINGS.test(path);
}

// The instruction of an operation or a task, followed step by step. Never
// writing one, or the list of them.
const INSTRUCTION_READ =
  /^\/api\/work-instructions\/[^/]+\/(?:operations|tasks|runs)\/[^/]+$/;
const INSTRUCTION_RUN =
  /^\/api\/work-instructions\/[^/]+\/(?:(?:operations|tasks)\/[^/]+\/runs|runs\/[^/]+\/(?:steps\/[^/]+|finish))$/;

function productionAllowed(
  upper: string,
  path: string,
  safe: boolean,
  device: Pick<SharedDeviceRef, "workspaceId">,
) {
  const [, , area, workspaceId] = path.split("/");
  if (workspaceId !== device.workspaceId) return false;
  if (area === "work-instructions") {
    return safe
      ? INSTRUCTION_READ.test(path)
      : (upper === "POST" || upper === "PUT") && INSTRUCTION_RUN.test(path);
  }
  if (safe) {
    return [
      ...FLOOR_WORKSPACE_READS,
      ...FLOOR_ROUTES.flatMap(({ read }) => read),
    ].some((pattern) => pattern.test(path));
  }
  return (
    upper === "POST" &&
    [
      END_SHIFT,
      MACHINE_DOWN,
      ...FLOOR_ROUTES.flatMap(({ write }) => write),
    ].some((pattern) => pattern.test(path))
  );
}

// Files on the floor: reading the ones of a work order, an operation, an
// instruction run and a service job, and adding a photo to the last three.
// The path of a file's bytes names no record: that route (record-file)
// checks the same types, and the pictures of an instruction's steps.
// An operation also takes notes: reading and adding, not changing one.
const FILE_RECORD_TYPES = [
  "work_order",
  "work_order_operation",
  "work_instruction_run",
  // A service job's photos from the floor.
  "service_job",
];
const RECORD_FILES = new RegExp(
  `^/api/workspace/([^/]+)/records/(${FILE_RECORD_TYPES.join("|")})/[^/]+/files(/upload)?$`,
);
const OPERATION_NOTES =
  /^\/api\/workspace\/([^/]+)\/records\/work_order_operation\/[^/]+\/comments$/;
const RECORD_FILE =
  /^\/api\/workspace\/([^/]+)\/record-files\/[^/]+(?:\/(?:model|poster))?$/;
// What was read from such a file's 3D model. The path names neither the
// workspace nor the record: geometry/access.ts opens the file by the same
// checks, so only the floor's own files answer.
const MODEL_READS =
  /^\/api\/geometry\/models\/[^/]+(?:\/(?:web|poster|dimensions))?$/;

/** Whether a shared device opens the files of this kind of record. */
export function deviceOpensFilesOf(recordType: string) {
  return FILE_RECORD_TYPES.includes(recordType);
}

function recordFileAllowed(
  upper: string,
  path: string,
  safe: boolean,
  device: Pick<SharedDeviceRef, "workspaceId">,
) {
  const notes = OPERATION_NOTES.exec(path);
  if (notes) {
    return notes[1] === device.workspaceId && (safe || upper === "POST");
  }
  const file = RECORD_FILE.exec(path);
  if (file) return safe && file[1] === device.workspaceId;
  const files = RECORD_FILES.exec(path);
  if (files?.[1] !== device.workspaceId) return false;
  if (safe) return !files[3];
  return upper === "POST" && files[2] !== "work_order";
}

function taskApprovalAllowed(upper: string, path: string, safe: boolean) {
  if (safe) return true;
  return upper === "POST" && TASK_APPROVAL_ACTION.test(path);
}

function notificationAllowed(
  upper: string,
  path: string,
  workspaceId: string | null | undefined,
  device: Pick<SharedDeviceRef, "workspaceId">,
) {
  const inDevice = workspaceId === device.workspaceId;
  if (NOTIFICATION_INBOX.test(path)) return upper === "GET" && inDevice;
  if (path === NOTIFICATION_READ_ALL) return upper === "PATCH" && inDevice;
  return NOTIFICATION_STATE.test(path) && upper === "PATCH";
}

/** Whether a device session may make this request at all. */
export function sharedDeviceRouteAllowed(
  method: string,
  path: string,
  device: Pick<SharedDeviceRef, "workspaceId">,
  query: { workspaceId?: string | null } = {},
): boolean {
  const upper = method.toUpperCase();
  const safe = SAFE.has(upper);
  if (upper === "DELETE") return sharedDeviceDeleteAllowed(path);
  if (path === "/api/shared-device/session") return true;
  if (path === "/api/config" || path.startsWith("/api/config/")) return safe;
  if (SOCKET.test(path)) return safe;
  if (WORK_AREA.test(path)) return !BULK_TRANSFER.test(path);
  if (INSPECTION.test(path)) return inspectionAllowed(path, safe);
  if (ASSET_REGISTER.test(path)) return safe && !ASSET_EXPORT.test(path);
  if (path.startsWith("/api/maintenance/")) {
    return maintenanceAllowed(upper, path, safe);
  }
  if (path.startsWith("/api/inventory/")) {
    return stockAllowed(upper, path, safe, device);
  }
  const lotChoice = LOT_CHOICE.exec(path);
  if (lotChoice) return safe && lotChoice[1] === device.workspaceId;
  if (
    path.startsWith("/api/production/") ||
    path.startsWith("/api/work-instructions/")
  ) {
    return productionAllowed(upper, path, safe, device);
  }
  if (path.startsWith("/api/service/")) {
    return serviceAllowed(upper, path, safe, device);
  }
  if (path.startsWith("/api/people/")) {
    return clockAllowed(upper, path, safe, device);
  }
  const schedule = FLOOR_SCHEDULE.exec(path);
  if (schedule) return safe && schedule[1] === device.workspaceId;
  if (DOCUMENT_TEXT.test(path)) return safe;
  if (path.startsWith("/api/quality/inspection-lot/")) {
    return inspectionLotAllowed(upper, path, safe);
  }
  if (recordFileAllowed(upper, path, safe, device)) return true;
  if (MODEL_READS.test(path)) return safe;
  if (TASK_PANEL_READS.test(path)) return safe;
  if (TASK_RECURRENCE.test(path)) return true;
  if (TASK_APPROVAL.test(path)) return taskApprovalAllowed(upper, path, safe);
  if (path.startsWith("/api/notification/")) {
    return notificationAllowed(upper, path, query.workspaceId, device);
  }
  // The device's own workspace: who is in it and what the person may do.
  const workspace =
    /^\/api\/workspace\/([^/]+)\/(members|permissions)(\/|$)/.exec(path);
  if (workspace) return safe && workspace[1] === device.workspaceId;
  // Which apps are on; not their settings.
  if (path === `/api/workspace/${device.workspaceId}/apps`) return safe;
  if (path === "/api/user/preferences" || path === "/api/user/timezone") {
    return safe;
  }
  return false;
}

// Workspace-wide reads (no project named) that a device limited to some
// projects may still make; each narrows its answer to the device's projects
// or holds nothing of any project. Anything else that names no project is
// refused, so a read that doesn't narrow fails closed.
const PROJECT_LIMITED_WORKSPACE_READS = [
  /^\/api\/project\/?$/,
  /^\/api\/project\/access\/mine$/,
  /^\/api\/task-approval\/mine$/,
  // Narrowed to the device's tasks (notification/resource-access.ts).
  /^\/api\/notification\/(?:inbox|counts)$/,
  /^\/api\/workspace\/[^/]+\/(?:members(?:\/[^/]+)?|permissions)$/,
  /^\/api\/label\/workspace\/[^/]+$/,
  /^\/api\/time-entry\/running$/,
  /^\/api\/search\/?$/,
  /^\/api\/activity\/(?:mine|member\/[^/]+)$/,
  /^\/api\/view\/built-in$/,
  /^\/api\/asset-register\/(?:workspace\/[^/]+|[^/]+(?:\/history)?)$/,
  /^\/api\/workspace\/[^/]+\/apps$/,
  // Orders and their counts narrow to the device's projects; work centers,
  // their down state and failure modes belong to no project, and the
  // settings name the request project only to whoever can see it.
  ...MAINTENANCE_READS,
  // Queues, own work and units leave out orders of other projects; the work
  // centers belong to no project and count only visible ones.
  ...FLOOR_WORKSPACE_READS,
  // Operations of other projects are left out, as in the queues.
  FLOOR_SCHEDULE,
  // Jobs of other projects are left out, and units and customers too; parts
  // belong to no project and name no stock.
  ...SERVICE_WORKSPACE_READS,
  // Where an item is and what a place holds, without quantities.
  STOCK_LOOKUPS,
  LOT_CHOICE,
  // The unlocked person's own clock; attendance belongs to no project.
  CLOCK_READ,
  // A text kept from another project's page is not found.
  DOCUMENT_TEXT,
  // A record of another project, and so its files, is not found.
  RECORD_FILES,
  RECORD_FILE,
  MODEL_READS,
  OPERATION_NOTES,
];

/**
 * Whether a device limited to projects may make a workspace-wide request. The
 * list of views passes for one of the device's own projects only.
 */
export function projectLimitedDeviceReadAllowed(
  method: string,
  path: string,
  query: { projectId?: string | null },
  device: Pick<SharedDeviceRef, "projectIds">,
): boolean {
  // The writes without a project in their path: the floor report looks its
  // project up and checks it against the device's projects itself, the end
  // of a shift stops only the person's own timers, the clock is the person's
  // own, a photo or a note goes on a record of the device's projects or on
  // none, and a move of stock is no project's.
  if (method.toUpperCase() === "POST") {
    return (
      MAINTENANCE_REQUEST.test(path) ||
      END_SHIFT.test(path) ||
      MACHINE_DOWN.test(path) ||
      CLOCK_WRITE.test(path) ||
      STOCK_MOVE.test(path) ||
      RECORD_FILES.test(path) ||
      OPERATION_NOTES.test(path)
    );
  }
  if (!SAFE.has(method.toUpperCase()) || method.toUpperCase() === "OPTIONS") {
    return false;
  }
  if (/^\/api\/view\/?$/.test(path)) {
    return Boolean(
      query.projectId && device.projectIds?.includes(query.projectId),
    );
  }
  return PROJECT_LIMITED_WORKSPACE_READS.some((pattern) => pattern.test(path));
}

/**
 * The scope a device session carries through the request, shaped like a
 * scoped API key so every check that limits keys limits it too. It has no
 * key row, hence the empty id; `sharedDevice` tells it apart.
 */
export function sharedDeviceKey(userId: string, device: SharedDeviceRef) {
  const projectIds = device.projectIds?.length ? device.projectIds : null;
  return {
    id: "",
    userId,
    enabled: true,
    permissions: projectIds
      ? {
          ...Object.fromEntries(
            Object.entries(SHARED_DEVICE_PERMISSIONS).filter(
              ([resource]) => !PROJECT_LIMITED_DROPPED.includes(resource),
            ),
          ),
          stock: PROJECT_LIMITED_STOCK,
        }
      : SHARED_DEVICE_PERMISSIONS,
    projectIds,
    readOnly: false,
    agentRun: null,
    sharedDevice: device,
  };
}
