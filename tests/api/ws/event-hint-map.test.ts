import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Every event the API publishes either reaches open screens as a WebSocket
// hint, or is on the commented PRIVATE list below. The list of events is read
// from the code itself: every literal publishEvent name and every event-like
// constant in a types.ts. Each is then published for real, with every
// subscriber loaded, and what reaches a reader's user socket and a project
// socket is recorded. Audiences come from the database, which is faked here;
// ws/audience, member-ids-with and project visibility answer "this reader".
//
// The same run checks that no hint carries more than ids: the payload holds
// money, notes and reasons, and none of it may come out.

const SRC = path.resolve(__dirname, "../../../apps/api/src");

vi.mock("../../../apps/api/src/database", () => {
  // Any query chain resolves to no rows; a transaction runs on the same fake.
  const handler: ProxyHandler<() => void> = {
    get(_target, prop) {
      if (prop === "then")
        return (
          resolve: (value: unknown) => unknown,
          reject: (error: unknown) => unknown,
        ) => Promise.resolve([]).then(resolve, reject);
      if (prop === "transaction")
        return async (fn: (tx: unknown) => unknown) => fn(proxy);
      return proxy;
    },
    apply() {
      return proxy;
    },
  };
  const proxy: unknown = new Proxy(() => {}, handler);
  return { default: proxy, schema: {}, getDatabase: () => proxy };
});
vi.mock("../../../apps/api/src/utils/member-ids-with", () => ({
  memberIdsWith: async () => ["reader"],
}));
vi.mock("../../../apps/api/src/ws/audience", () => ({
  workspaceMemberIds: async () => ["reader"],
  coMemberIds: async () => ["reader"],
  entityReferenceHolders: async (_type: string, ids: readonly string[]) =>
    ids.length ? [{ userId: "reader", workspaceId: "w1" }] : [],
}));
vi.mock("../../../apps/api/src/project/visibility", async (original) => ({
  ...(await original<object>()),
  usersWhoCanSeeProject: async (_projectId: string, ids: string[]) =>
    new Set(ids),
  mayStayConnected: async () => true,
}));

import { registerAppRecordType } from "../../../apps/api/src/app-record/registry";
import { publishEvent } from "../../../apps/api/src/events";
import {
  addConnection,
  addUserConnection,
  initializeWebSocketAdapter,
  removeConnection,
  removeUserConnection,
  shutdownWebSocketAdapter,
} from "../../../apps/api/src/ws/index";
import { clearRecordHints } from "../../../apps/api/src/ws/record-hints";

const subscriberModules = import.meta.glob(
  "../../../apps/api/src/**/subscribers.ts",
);
// Files outside subscribers.ts that turn events into hints.
const hintModules = import.meta.glob([
  "../../../apps/api/src/ws/workspace-hints.ts",
  "../../../apps/api/src/ws/settings-hints.ts",
  "../../../apps/api/src/workspace/members-realtime.ts",
  "../../../apps/api/src/ai-agent/events.ts",
  "../../../apps/api/src/workspace-security/events.ts",
]);

/**
 * Events that reach no socket, on purpose. Each says why; anything new that
 * changes what a screen shows needs a hint instead.
 */
const PRIVATE: Record<string, string> = {
  // Downloads change nothing anyone sees; the audit log has them.
  "record.list_exported": "a CSV download",
  "costing.exported": "a ledger download (it still refreshes Costing)",
  "attendance.exported": "a download of hours",
  // Instance-wide, not a workspace's: the instance admin pages refetch on
  // open and the admin's own tab updates itself.
  "instance.admin_added": "instance admins only",
  "instance.admin_removed": "instance admins only",
  "instance.settings_updated": "instance settings, keys only",
  "mcp.authorization_code_issued": "an OAuth code; never sent anywhere",
  // Reminders and digests: the notification they create sends
  // NOTIFICATION_CREATED; the record itself did not change.
  "lot.expiring": "a reminder (notification)",
  "member_skill.expiring": "a reminder (notification)",
  "quality.gauge_due": "a reminder (notification); also refreshes Quality",
  "sales_order.late": "a reminder (notification)",
  "sales_invoice.overdue": "a reminder (notification)",
  "inventory.below_minimum":
    "for workspace rules; the stock change before it hints",
  "work_order.late": "a reminder; the schedule's own change hints",
  "work_order.back_on_time": "a reminder; the schedule's own change hints",
  // The workspace is new or going away: nobody has it open yet, or its
  // members are told by email and the deletion banner on next load.
  "workspace.created": "no one has the new workspace open yet",
  "workspace.deletion_scheduled": "email and banner; read-only from then",
  "workspace.deletion_cancelled": "email and banner",
  // Collaborative content travels on the page and board sockets (Yjs), and
  // publication rooms on their own channel.
  "whiteboard.content_saved": "the board's own socket carries the content",
  "publication.link_rotated": "the publication's own page",
  "publication.participant_blocked": "the publication's own page",
  "publication.participant_unblocked": "the publication's own page",
  "page.published": "public pages have no live readers",
  "page.unpublished": "public pages have no live readers",
  // Sample data loads and removes through the normal writes, each with its
  // own hint.
  "module.sample_data_loaded": "its writes send their own hints",
  "module.sample_data_removed": "its writes send their own hints",
  // A task copy publishes task.created for the copy.
  "task.copied": "the copy's task.created hints",
  // Time entries hint through their task (task.updated) and costs.
  "time-entry.created": "its task and cost entries hint",
  "custom_field.task_values_changed":
    "formula refreshes; custom_field.values_changed hints",
};

/**
 * Events whose every writer publishes the hinting event named here in the
 * same function, so they need no hint of their own (a second one would only
 * double the traffic). Checked by reading each writer; the test checks the
 * companion itself hints.
 */
const COMPANION: Record<string, string> = {
  "person.updated": "people.changed",
  "person.imported": "people.changed",
  "department.changed": "people.changed",
  "shift.changed": "people.changed",
  "people.settings_changed": "people.changed",
  "member_absence.created": "people.changed",
  "member_absence.updated": "people.changed",
  "member_absence.deleted": "people.changed",
  "skill.changed": "people.changed",
  "member_skill.granted": "people.changed",
  "member_skill.updated": "people.changed",
  "member_skill.removed": "people.changed",
  "skill_pass.granted": "people.changed",
  "contractor.created": "people.changed",
  "contractor.updated": "people.changed",
  "contractor.deleted": "people.changed",
  "contractor.skill_changed": "people.changed",
  "contractor.task_linked": "people.changed",
  "contractor.task_unlinked": "people.changed",
  "suggestion.created": "people.changed",
  "suggestion.answered": "people.changed",
  "suggestion.closed": "people.changed",
  "suggestion.reopened": "people.changed",
  "suggestion.converted": "people.changed",
  "suggestion.withdrawn": "people.changed",
  "training_course.created": "training.changed",
  "training_course.updated": "training.changed",
  "training_course.status_changed": "training.changed",
  "training_course.deleted": "training.changed",
  "training.assigned": "training.changed",
  "training.unassigned": "training.changed",
  "training.completed": "training.changed",
  "training.completion_removed": "training.changed",
  "planning.run_completed": "planning.changed",
  "planning.actions_decided": "planning.changed",
  "planning.settings_updated": "planning.changed",
  "inventory.settings_changed": "inventory.changed",
  "lot.created": "lots.changed",
  "lot.status_changed": "lots.changed",
  "inspection.completed": "inspection.changed",
  "inspection.failed": "inspection.changed",
  "inspection.amended": "inspection.changed",
  "quality.gauge_failed": "quality.calibration_recorded",
  "quality.measurement_recorded": "quality.inspection_lot_changed",
  "quality.issue_supplier_set": "quality.issue_updated",
  "supplier.status_changed": "purchasing.changed",
  "supplier_return.created": "purchasing.changed",
  "supplier_return.updated": "purchasing.changed",
  "supplier_return.shipped": "purchasing.changed",
  "supplier_return.unshipped": "purchasing.changed",
  "supplier_return.cancelled": "purchasing.changed",
  "supplier_return.reopened": "purchasing.changed",
  "sales_opportunity.outcome_changed": "sales.changed",
  "schedule.settings_updated": "schedule.changed",
  "task.approval_resolved": "task.approval_decided",
  "whiteboard.version_restored": "whiteboard.versions_changed",
};

/** Hints an event must send, for the events this lane wired. */
const EXPECTED: Record<string, string> = {
  "work_order.released": "PRODUCTION_CHANGED",
  "work_order.created": "PRODUCTION_CHANGED",
  "work_order.status_changed": "PRODUCTION_CHANGED",
  "work_instruction.published": "PRODUCTION_CHANGED",
  "production.changed": "PRODUCTION_CHANGED",
  "production.reasons_changed": "PRODUCTION_CHANGED",
  "inventory.stock_changed": "STOCK_CHANGED",
  "inventory.changed": "STOCK_CHANGED",
  "machine.state_changed": "MACHINES_CHANGED",
  "maintenance.work_center_down": "MAINTENANCE_CHANGED",
  "maintenance.work_center_up": "MAINTENANCE_CHANGED",
  "maintenance.order_created": "MAINTENANCE_CHANGED",
  "maintenance.order_status_changed": "MAINTENANCE_CHANGED",
  "maintenance.plan_changed": "MAINTENANCE_CHANGED",
  "maintenance.settings_updated": "MAINTENANCE_CHANGED",
  "asset.changed": "ASSETS_CHANGED",
  "sales_order.confirmed": "SALES_CHANGED",
  "sales_quote.sent": "SALES_CHANGED",
  "sales_invoice.paid": "SALES_CHANGED",
  "service_job.status_changed": "SERVICE_CHANGED",
  "service.settings_updated": "SERVICE_CHANGED",
  "customer.updated": "CUSTOMERS_CHANGED",
  "price_list.changed": "CUSTOMERS_CHANGED",
  "time_week.approved": "PEOPLE_CHANGED",
  "attendance.clocked_in": "PEOPLE_CHANGED",
  "workspace.settings_updated": "WORKSPACE_UPDATED",
  "workspace.company_profile_changed": "WORKSPACE_UPDATED",
  "workspace.kind_changed": "WORKSPACE_APPS_UPDATED",
  "workspace.app_enabled": "WORKSPACE_APPS_UPDATED",
  "workspace.app_disabled": "WORKSPACE_APPS_UPDATED",
  "workspace.roles_changed": "WORKSPACE_ROLES_UPDATED",
  "numbering.sequence_updated": "NUMBERING_UPDATED",
  "approval_policy.updated": "APPROVAL_POLICIES_UPDATED",
  "ai.settings_updated": "AI_SETTINGS_UPDATED",
  "custom_field.created": "CUSTOM_FIELDS_UPDATED",
  "record.fields_changed": "RECORD_FIELDS_CHANGED",
  "record.file_added": "RECORD_CHANGED",
  "record.task_linked": "RECORD_CHANGED",
  "inventory.document_posted": "STOCK_CHANGED",
  "inventory.count_posted": "STOCK_CHANGED",
  "lot.recall_closed": "LOTS_CHANGED",
  "handling_unit.moved": "HANDLING_UNITS_CHANGED",
  "supplier_bill.approved": "SUPPLIER_BILLS_UPDATED",
  "tool.checked_out": "MAINTENANCE_CHANGED",
  "workspace.security_changed": "WORKSPACE_SECURITY_UPDATED",
  "workspace.domain_changed": "WORKSPACE_DOMAINS_UPDATED",
  "oauth_app.changed": "OAUTH_APPS_UPDATED",
  "schedule.published": "SCHEDULE_CHANGED",
  "project.wallboards_updated": "WALLBOARDS_UPDATED",
  "costing.exchange_rates_changed": "EXCHANGE_RATES_UPDATED",
};

/** Names built at run time, which a scan of literals can't see. */
const COMPUTED_EVENTS = [
  "production.reasons_changed",
  "costing.exchange_rates_changed",
  "page.comment_created",
  "whiteboard.comment_created",
  "task-relation.created",
];

/** Every field a hint may carry: types, ids and harmless flags. */
const ALLOWED_FIELDS = new Set([
  "type",
  "workspaceId",
  "projectId",
  "taskId",
  "userId",
  "recordType",
  "recordId",
  "part",
  "itemId",
  "itemIds",
  "binIds",
  "lotIds",
  "pageId",
  "whiteboardId",
  "sourceTaskId",
  "targetTaskId",
  "notificationId",
  "notificationType",
  "originWindowId",
  "count",
  "runId",
  "approvalId",
  "conversationId",
  "status",
  "reply",
  "needsInput",
  "quiet",
]);

function walk(dir: string, out: string[] = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file, out);
    else if (file.endsWith(".ts") && !file.endsWith(".test.ts")) out.push(file);
  }
  return out;
}

const EVENT_NAME = /["']([a-z][a-z_-]*\.[a-z_]+)["']/g;

/** Literal publishEvent names, and event constants in every types.ts. */
function eventUniverse() {
  const names = new Set<string>(COMPUTED_EVENTS);
  for (const file of walk(SRC)) {
    const src = fs.readFileSync(file, "utf8");
    if (path.basename(file) === "types.ts") {
      for (const match of src.matchAll(EVENT_NAME)) names.add(match[1]);
    }
    for (const call of src.matchAll(
      /publishEvent(?:<[^>]*>)?\(\s*([^,)]+(?:\?[^,)]+:[^,)]+)?)/g,
    )) {
      for (const match of call[1].matchAll(EVENT_NAME)) names.add(match[1]);
    }
  }
  return [...names].sort();
}

// A record type each app's subscribers accept, by event prefix.
// Record services (files, fields, comments) need a registered record type;
// a stand-in keeps the apps' own definitions out of the run.
const TEST_RECORD_TYPE = "l_test_record";

const RECORD_TYPES: [RegExp, string][] = [
  [/^record\./, TEST_RECORD_TYPE],
  [/^production\./, "work_order"],
  [/^sales_quote\./, "sales_quote"],
  [/^sales_invoice\./, "sales_invoice"],
  [/^sales/, "sales_order"],
  [/^service_unit\./, "service_unit"],
  [/^service_return\./, "service_return"],
  [/^service_contract\./, "service_contract"],
  [/^service_plan\./, "service_plan"],
  [/^service/, "service_job"],
  [/^people\./, "people"],
  [/^schedule\./, "schedule"],
  [/^purchasing\./, "purchase_order"],
  [/^customer\./, "customer"],
  [/^configurator\.configuration_applied$/, "sales_quote_line"],
];

const SECRET = "SECRET-9.99";

function payloadFor(name: string, index: number) {
  const recordType =
    RECORD_TYPES.find(([pattern]) => pattern.test(name))?.[1] ?? "work_order";
  return {
    // A workspace of its own per event, so no throttle window carries over.
    workspaceId: `w${index}`,
    projectId: "p1",
    fromProjectId: "p1",
    toProjectId: "p1",
    taskId: "t1",
    userId: "actor",
    principalUserId: "reader",
    count: 2,
    recordType,
    recordId: "r1",
    itemId: "i1",
    itemIds: ["i1"],
    binIds: ["b1"],
    siteIds: ["s1"],
    lotIds: ["l1"],
    pageId: "pg1",
    whiteboardId: "wb1",
    cycleId: "c1",
    moduleId: "m1",
    viewId: "v1",
    fieldId: "f1",
    orderId: "o1",
    planId: "pl1",
    processId: "pr1",
    workCenterId: "wc1",
    instructionId: "in1",
    entryId: "e1",
    unitId: "hu1",
    documentId: "cd1",
    riskId: "rk1",
    fmeaId: "fm1",
    scarId: "sc1",
    billId: "bi1",
    toolId: "to1",
    workOrderId: "wo1",
    weekId: "wk1",
    personId: "pe1",
    policyId: "ap1",
    priceListId: "pli1",
    exchangeRateId: "xr1",
    appKey: "items",
    memberUserId: "reader",
    action: "visibility",
    holders: [{ userId: "reader", workspaceId: `w${index}` }],
    affectedPageIds: ["pg1"],
    record: { id: "r1", type: recordType, number: "N1", status: "s" },
    workOrder: { id: "wo1", number: "WO1", status: "s" },
    customer: { id: "cu1", number: "CU1", name: "C", status: "active" },
    // Never allowed out.
    amountMinor: 999,
    unitPrice: SECRET,
    total: SECRET,
    cost: SECRET,
    reason: SECRET,
    note: SECRET,
  };
}

type FakeWs = { send: ReturnType<typeof vi.fn> };
const fake = () =>
  ({
    send: vi.fn(),
    close: vi.fn(),
    readyState: 1,
    raw: undefined,
    url: null,
    protocol: null,
  }) as never;

const results = new Map<string, { types: string[]; bodies: string[] }>();

async function capture(name: string, index: number) {
  clearRecordHints();
  const sockets = [fake(), fake(), fake()];
  const userConns = [
    addUserConnection("reader", sockets[0]),
    addUserConnection("actor", sockets[1]),
  ];
  const projectConn = addConnection("p1", sockets[2], "reader", "window-x");
  try {
    await publishEvent(name, payloadFor(name, index), {
      waitForHandlers: true,
    });
    // Project hints go out in 100 ms batches.
    await new Promise((resolve) => setTimeout(resolve, 200));
  } finally {
    removeUserConnection("reader", userConns[0]);
    removeUserConnection("actor", userConns[1]);
    removeConnection("p1", projectConn);
  }
  const bodies = sockets.flatMap((ws) =>
    (ws as unknown as FakeWs).send.mock.calls.map((call) => String(call[0])),
  );
  const types = [
    ...new Set(bodies.map((body) => JSON.parse(body).type as string)),
  ];
  results.set(name, { types, bodies });
}

let universe: string[] = [];

beforeAll(async () => {
  delete process.env.REDIS_URL;
  registerAppRecordType({
    type: TEST_RECORD_TYPE,
    permissions: { read: { item: ["read"] } },
    load: async (_workspaceId: string, ids: readonly string[]) =>
      new Map(ids.map((id) => [id, { id, projectId: null }])),
  } as never);
  for (const load of [
    ...Object.values(subscriberModules),
    ...Object.values(hintModules),
  ]) {
    await load();
  }
  await initializeWebSocketAdapter();
  universe = eventUniverse();
  let index = 0;
  for (const name of universe) await capture(name, index++);
  if (process.env.HINT_MAP_DUMP) {
    fs.writeFileSync(
      process.env.HINT_MAP_DUMP,
      JSON.stringify(
        Object.fromEntries(
          [...results].map(([name, { types }]) => [name, types]),
        ),
        null,
        1,
      ),
    );
  }
}, 900_000);

afterAll(async () => {
  clearRecordHints();
  await shutdownWebSocketAdapter();
});

describe("every event maps to a hint or is private", () => {
  it("finds the events in the code", () => {
    expect(universe.length).toBeGreaterThan(250);
    expect(universe).toContain("work_order.released");
    expect(universe).toContain("workspace.roles_changed");
  });

  it("sends a hint for every event that is not private", () => {
    const silent = universe.filter(
      (name) =>
        !PRIVATE[name] &&
        !COMPANION[name] &&
        results.get(name)?.types.length === 0,
    );
    expect(silent).toEqual([]);
  });

  it("covers each companion event through a companion that hints", () => {
    const broken = Object.entries(COMPANION).filter(
      ([name, companion]) =>
        !universe.includes(name) || !results.get(companion)?.types.length,
    );
    expect(broken).toEqual([]);
  });

  it("keeps the private list honest: each entry is a real event", () => {
    const unknown = Object.keys(PRIVATE).filter(
      (name) => !universe.includes(name),
    );
    expect(unknown).toEqual([]);
  });

  it.each(Object.entries(EXPECTED))("%s sends %s", (name, type) => {
    expect(results.get(name)?.types).toContain(type);
  });

  it("never lets a price, a note or a reason out, and names ids only", () => {
    const leaks: string[] = [];
    for (const [name, { bodies }] of results) {
      for (const body of bodies) {
        if (body.includes(SECRET) || body.includes("999"))
          leaks.push(`${name}: ${body}`);
        for (const field of Object.keys(JSON.parse(body))) {
          if (!ALLOWED_FIELDS.has(field)) leaks.push(`${name}: ${field}`);
        }
      }
    }
    expect(leaks).toEqual([]);
  });
});
