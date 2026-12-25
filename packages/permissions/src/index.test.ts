import { describe, expect, it } from "vitest";
import {
  ac,
  admin,
  areaOfResource,
  builtInRoles,
  DEFAULT_ROLE_NAMES,
  defaultRolePayloads,
  grantsWithin,
  guest,
  isGuestRole,
  member,
  mergeStatements,
  owner,
  PERMISSION_AREAS,
  resourceAreas,
  roleTemplates,
  statement,
  viewer,
} from "./index";

describe("@margaya/permissions statement surface", () => {
  it("exposes Margaya's resource statements alongside better-auth defaults", () => {
    expect(statement.project).toEqual([
      "create",
      "read",
      "update",
      "delete",
      "share",
      "hold",
    ]);
    expect(statement.task).toEqual([
      "create",
      "read",
      "update",
      "delete",
      "assign",
    ]);
    expect(statement.label).toEqual(["create", "read", "update", "delete"]);
    expect(statement.workspace).toEqual([
      "read",
      "update",
      "delete",
      "manage_settings",
    ]);
    expect(statement.cycle).toEqual(["create", "read", "update", "delete"]);
    expect(statement.module).toEqual(["create", "read", "update", "delete"]);
    expect(statement.view).toEqual(["create", "read", "update", "delete"]);
    expect(statement.intake).toEqual(["create", "read", "triage"]);
    expect(statement.analytics).toEqual(["read"]);
    expect(statement.page).toEqual(["create", "read", "update", "delete"]);
    expect(statement.whiteboard).toEqual([
      "create",
      "read",
      "update",
      "delete",
    ]);
    // The organization plugin's defaults must still be present so we can
    // reuse them in member/admin/owner roles without breaking better-auth
    // checks like organization:update.
    expect(statement.organization).toBeDefined();
    expect(statement.member).toBeDefined();
  });

  it("returns the same `ac` instance for downstream consumers", () => {
    expect(ac).toBeDefined();
    expect(typeof ac.newRole).toBe("function");
  });
});

describe("built-in role privileges", () => {
  it("viewer can read but cannot create or modify", () => {
    expect(viewer.statements.project).toEqual(["read"]);
    expect(viewer.statements.task).toEqual(["read"]);
    expect(viewer.statements.label).toEqual(["read"]);
    expect(viewer.statements.workspace).toEqual(["read"]);
    expect(viewer.statements.cycle).toEqual(["read"]);
    expect(viewer.statements.module).toEqual(["read"]);
    expect(viewer.statements.view).toEqual(["read"]);
    // Viewers may file intake requests and see the queue, not triage it.
    expect(viewer.statements.intake).toEqual(["create", "read"]);
    // Per-person numbers stay with members and up unless an admin grants them.
    expect(viewer.statements).not.toHaveProperty("analytics");
    expect(defaultRolePayloads.viewer).not.toHaveProperty("analytics");
  });

  it("grants pages by role: viewers read, members edit, admins manage", () => {
    expect(viewer.statements.page).toEqual(["read"]);
    expect(member.statements.page).toEqual(["create", "read", "update"]);
    expect(admin.statements.page).toEqual([
      "create",
      "read",
      "update",
      "delete",
    ]);
    expect(owner.statements.page).toEqual([
      "create",
      "read",
      "update",
      "delete",
    ]);
    expect(defaultRolePayloads.viewer.page).toEqual(["read"]);
    expect(defaultRolePayloads.member.page).toEqual([
      "create",
      "read",
      "update",
    ]);
    expect(defaultRolePayloads.admin.page).toEqual([
      "create",
      "read",
      "update",
      "delete",
    ]);
  });

  it("grants whiteboards like pages: viewers read, members edit, admins manage", () => {
    const all = ["create", "read", "update", "delete"];
    expect(viewer.statements.whiteboard).toEqual(["read"]);
    expect(member.statements.whiteboard).toEqual(["create", "read", "update"]);
    expect(admin.statements.whiteboard).toEqual(all);
    expect(owner.statements.whiteboard).toEqual(all);
    expect(defaultRolePayloads.viewer.whiteboard).toEqual(["read"]);
    expect(defaultRolePayloads.member.whiteboard).toEqual([
      "create",
      "read",
      "update",
    ]);
    expect(defaultRolePayloads.admin.whiteboard).toEqual(all);
  });

  it("member, admin and owner can read analytics", () => {
    expect(member.statements.analytics).toEqual(["read"]);
    expect(admin.statements.analytics).toEqual(["read"]);
    expect(owner.statements.analytics).toEqual(["read"]);
    expect(defaultRolePayloads.member.analytics).toEqual(["read"]);
    expect(defaultRolePayloads.admin.analytics).toEqual(["read"]);
  });

  it("member can create/read/update tasks but not delete or manage settings", () => {
    expect(member.statements.task).toContain("create");
    expect(member.statements.task).toContain("update");
    expect(member.statements.task).not.toContain("delete");
    expect(member.statements.project).toContain("create");
    expect(member.statements.project).not.toContain("delete");
    expect(member.statements.workspace).toEqual(["read"]);
    expect(member.statements.cycle).toEqual(["create", "read", "update"]);
    expect(member.statements.module).toEqual(["create", "read", "update"]);
    expect(member.statements.view).toEqual(["create", "read", "update"]);
    expect(member.statements.intake).toEqual(["create", "read", "triage"]);
  });

  it("admin can delete tasks and manage workspace settings but cannot delete the workspace", () => {
    expect(admin.statements.task).toContain("delete");
    expect(admin.statements.task).toContain("assign");
    expect(admin.statements.project).toContain("delete");
    expect(admin.statements.project).toContain("share");
    expect(admin.statements.workspace).toContain("manage_settings");
    expect(admin.statements.workspace).not.toContain("delete");
    expect(admin.statements.cycle).toEqual([
      "create",
      "read",
      "update",
      "delete",
    ]);
    expect(admin.statements.module).toEqual([
      "create",
      "read",
      "update",
      "delete",
    ]);
    expect(admin.statements.view).toEqual([
      "create",
      "read",
      "update",
      "delete",
    ]);
    expect(admin.statements.intake).toEqual(["create", "read", "triage"]);
  });

  it("owner has every Margaya resource action including workspace:delete", () => {
    expect(owner.statements.task).toEqual(
      expect.arrayContaining(["create", "read", "update", "delete", "assign"]),
    );
    expect(owner.statements.project).toEqual(
      expect.arrayContaining(["create", "read", "update", "delete", "share"]),
    );
    expect(owner.statements.workspace).toEqual(
      expect.arrayContaining(["read", "update", "delete", "manage_settings"]),
    );
    expect(owner.statements.cycle).toEqual(
      expect.arrayContaining(["create", "read", "update", "delete"]),
    );
    expect(owner.statements.module).toEqual(
      expect.arrayContaining(["create", "read", "update", "delete"]),
    );
    expect(owner.statements.view).toEqual(
      expect.arrayContaining(["create", "read", "update", "delete"]),
    );
    expect(owner.statements.intake).toEqual(
      expect.arrayContaining(["create", "read", "triage"]),
    );
  });

  it("groups the built-in roles under builtInRoles by name", () => {
    expect(Object.keys(builtInRoles).sort()).toEqual([
      "admin",
      "guest",
      "member",
      "owner",
      "viewer",
    ]);
    expect(builtInRoles.guest).toBe(guest);
    expect(builtInRoles.viewer).toBe(viewer);
    expect(builtInRoles.member).toBe(member);
    expect(builtInRoles.admin).toBe(admin);
    expect(builtInRoles.owner).toBe(owner);
  });
});

describe("guest role", () => {
  it("grants project work only, with nothing at workspace level", () => {
    expect(guest.statements).toEqual({
      project: ["read"],
      task: ["create", "read", "update"],
      label: ["read"],
      cycle: ["read"],
      module: ["read"],
      view: ["read"],
      page: ["read"],
      whiteboard: ["read"],
    });
  });

  it("stays static: never seeded, so it can't be edited wider", () => {
    expect(DEFAULT_ROLE_NAMES).not.toContain("guest");
    expect(defaultRolePayloads).not.toHaveProperty("guest");
  });

  it("recognises a guest in a stored role, alone or in a list", () => {
    expect(isGuestRole("guest")).toBe(true);
    expect(isGuestRole("member, guest")).toBe(true);
    expect(isGuestRole("member")).toBe(false);
    expect(isGuestRole("guests")).toBe(false);
    expect(isGuestRole(null)).toBe(false);
    expect(isGuestRole(undefined)).toBe(false);
  });

  it("is within what members and admins may grant, not viewers", () => {
    expect(grantsWithin(guest.statements, member.statements)).toBe(true);
    expect(grantsWithin(guest.statements, admin.statements)).toBe(true);
    expect(grantsWithin(guest.statements, viewer.statements)).toBe(false);
  });
});

describe("default-role seed payloads", () => {
  it("names the seedable defaults but excludes owner (kept as static role)", () => {
    expect(DEFAULT_ROLE_NAMES).toEqual(["viewer", "member", "admin"]);
    expect(DEFAULT_ROLE_NAMES).not.toContain("owner");
    expect(Object.keys(defaultRolePayloads).sort()).toEqual([
      "admin",
      "member",
      "viewer",
    ]);
  });

  it("emits JSON-serializable payloads that mirror each role's compiled statements", () => {
    for (const name of DEFAULT_ROLE_NAMES) {
      const role = builtInRoles[name];
      const payload = defaultRolePayloads[name];

      // Every resource the compiled role declares must appear in the payload
      // with the same set of actions (order-insensitive). Otherwise a seeded
      // workspace_role row would silently drift from the static role.
      for (const [resource, actions] of Object.entries(role.statements)) {
        expect(payload[resource]).toBeDefined();
        expect([...payload[resource]].sort()).toEqual([...actions].sort());
      }

      // Round-trips through JSON without loss; the API stores these as text.
      const roundTripped = JSON.parse(JSON.stringify(payload));
      expect(roundTripped).toEqual(payload);
    }
  });

  it("returns a fresh mutable array per resource so callers can edit safely", () => {
    const memberPayload = defaultRolePayloads.member;
    memberPayload.task.push("__test_marker");
    // Re-import-equivalent check: the in-memory payload is mutable but the
    // role object's statements are decoupled (we only mutated the copy).
    expect(memberPayload.task).toContain("__test_marker");
    expect(member.statements.task).not.toContain("__test_marker");
  });
});

describe("grantsWithin (invitation role ceiling)", () => {
  it("orders the default roles viewer < member < admin < owner", () => {
    const order = [viewer, member, admin, owner].map((r) => r.statements);
    for (const [i, lower] of order.entries()) {
      for (const [j, higher] of order.entries()) {
        expect(grantsWithin(lower, higher)).toBe(i <= j);
      }
    }
  });

  it("treats a custom role as above you when it grants any action you lack", () => {
    const reporter = { task: ["read"], analytics: ["read"] };
    expect(grantsWithin(reporter, member.statements)).toBe(true);
    expect(grantsWithin(reporter, viewer.statements)).toBe(false);
    expect(grantsWithin({}, viewer.statements)).toBe(true);
  });

  it("merges the statements of several roles", () => {
    expect(
      mergeStatements({ task: ["read"] }, { task: ["read", "update"] }),
    ).toEqual({ task: ["read", "update"] });
  });
});

describe("audit log permission", () => {
  it("is granted to owners and admins only", () => {
    expect(statement.audit_log).toEqual(["read"]);
    expect(owner.statements.audit_log).toEqual(["read"]);
    expect(admin.statements.audit_log).toEqual(["read"]);
    expect(member.statements).not.toHaveProperty("audit_log");
    expect(viewer.statements).not.toHaveProperty("audit_log");
    expect(defaultRolePayloads.admin.audit_log).toEqual(["read"]);
    expect(defaultRolePayloads.member).not.toHaveProperty("audit_log");
  });
});

describe("AI permissions", () => {
  it("lets members use AI and admins and owners also manage it", () => {
    expect(statement.ai).toEqual(["use", "manage"]);
    expect(viewer.statements).not.toHaveProperty("ai");
    expect(member.statements.ai).toEqual(["use"]);
    expect(admin.statements.ai).toEqual(["use", "manage"]);
    expect(owner.statements.ai).toEqual(["use", "manage"]);
    expect(defaultRolePayloads.member.ai).toEqual(["use"]);
    expect(defaultRolePayloads.viewer).not.toHaveProperty("ai");
  });
});

describe("locked task permission", () => {
  it("lets owners and admins reopen locked tasks, nobody else by default", () => {
    expect(statement.locked_task).toEqual(["reopen"]);
    expect(owner.statements.locked_task).toEqual(["reopen"]);
    expect(admin.statements.locked_task).toEqual(["reopen"]);
    expect(member.statements).not.toHaveProperty("locked_task");
    expect(viewer.statements).not.toHaveProperty("locked_task");
    expect(guest.statements).not.toHaveProperty("locked_task");
    expect(defaultRolePayloads.admin.locked_task).toEqual(["reopen"]);
    expect(defaultRolePayloads.member).not.toHaveProperty("locked_task");
  });
});

describe("wallboard permission", () => {
  it("lets owners and admins manage wallboards and push tile values", () => {
    expect(statement.wallboard).toEqual(["manage", "push"]);
    expect(owner.statements.wallboard).toEqual(["manage", "push"]);
    expect(admin.statements.wallboard).toEqual(["manage", "push"]);
    expect(member.statements).not.toHaveProperty("wallboard");
    expect(viewer.statements).not.toHaveProperty("wallboard");
    expect(guest.statements).not.toHaveProperty("wallboard");
    expect(defaultRolePayloads.admin.wallboard).toEqual(["manage", "push"]);
    expect(defaultRolePayloads.member).not.toHaveProperty("wallboard");
  });
});

describe("asset permission", () => {
  it("lets everyone read the register, members edit it and admins delete", () => {
    const all = ["create", "read", "update", "delete"];
    expect(statement.asset).toEqual(all);
    expect(owner.statements.asset).toEqual(all);
    expect(admin.statements.asset).toEqual(all);
    expect(member.statements.asset).toEqual(["create", "read", "update"]);
    expect(viewer.statements.asset).toEqual(["read"]);
    // The register is workspace-wide; guests only reach their projects.
    expect(guest.statements).not.toHaveProperty("asset");
    expect(defaultRolePayloads.member.asset).toEqual([
      "create",
      "read",
      "update",
    ]);
    expect(defaultRolePayloads.viewer.asset).toEqual(["read"]);
  });
});

describe("costing permissions", () => {
  it("keeps money, rates and expenses with owners and admins by default", () => {
    expect(statement.cost).toEqual(["read"]);
    expect(statement.cost_rate).toEqual(["read", "manage"]);
    expect(statement.expense).toEqual(["create", "read", "approve"]);
    for (const role of [owner, admin]) {
      expect(role.statements.cost).toEqual(["read"]);
      expect(role.statements.cost_rate).toEqual(["read", "manage"]);
      expect(role.statements.expense).toEqual(["create", "read", "approve"]);
    }
    for (const role of [member, viewer, guest]) {
      expect(role.statements).not.toHaveProperty("cost");
      expect(role.statements).not.toHaveProperty("cost_rate");
      expect(role.statements).not.toHaveProperty("expense");
    }
    expect(defaultRolePayloads.admin.cost).toEqual(["read"]);
    expect(defaultRolePayloads.member).not.toHaveProperty("cost");
    expect(defaultRolePayloads.member).not.toHaveProperty("expense");
    expect(defaultRolePayloads.viewer).not.toHaveProperty("cost_rate");
  });

  it("lets only owners and admins put a project on hold", () => {
    expect(owner.statements.project).toContain("hold");
    expect(admin.statements.project).toContain("hold");
    expect(member.statements.project).not.toContain("hold");
    expect(viewer.statements.project).not.toContain("hold");
    expect(guest.statements.project).not.toContain("hold");
    expect(defaultRolePayloads.admin.project).toContain("hold");
  });
});

describe("quality permissions", () => {
  it("lets everyone read NCRs, members raise and edit them, admins close", () => {
    expect(statement.quality_issue).toEqual([
      "read",
      "create",
      "update",
      "close",
    ]);
    for (const role of [owner, admin]) {
      expect(role.statements.quality_issue).toEqual([
        "read",
        "create",
        "update",
        "close",
      ]);
    }
    expect(member.statements.quality_issue).toEqual([
      "read",
      "create",
      "update",
    ]);
    expect(viewer.statements.quality_issue).toEqual(["read"]);
    // NCR lists are workspace-wide; guests only reach their projects.
    expect(guest.statements).not.toHaveProperty("quality_issue");
    expect(defaultRolePayloads.member.quality_issue).not.toContain("close");
  });

  it("keeps recording calibrations with owners and admins", () => {
    expect(statement.gauge).toEqual(["read", "update"]);
    expect(owner.statements.gauge).toEqual(["read", "update"]);
    expect(admin.statements.gauge).toEqual(["read", "update"]);
    expect(member.statements.gauge).toEqual(["read"]);
    expect(viewer.statements.gauge).toEqual(["read"]);
    expect(guest.statements).not.toHaveProperty("gauge");
    expect(defaultRolePayloads.admin.gauge).toEqual(["read", "update"]);
  });
});

describe("maintenance permissions", () => {
  it("lets members raise and work orders, admins delete and manage", () => {
    expect(statement.maintenance).toEqual([
      "create",
      "read",
      "update",
      "delete",
    ]);
    for (const role of [owner, admin]) {
      expect(role.statements.maintenance).toEqual([
        "create",
        "read",
        "update",
        "delete",
      ]);
    }
    expect(member.statements.maintenance).toEqual(["create", "read", "update"]);
    expect(viewer.statements.maintenance).toEqual(["read"]);
    // Order lists are workspace-wide; guests only reach their projects.
    expect(guest.statements).not.toHaveProperty("maintenance");
    expect(defaultRolePayloads.member.maintenance).not.toContain("delete");
  });

  it("keeps managing work centers and processes with owners and admins", () => {
    expect(statement.work_center).toEqual(["read", "manage"]);
    expect(owner.statements.work_center).toEqual(["read", "manage"]);
    expect(admin.statements.work_center).toEqual(["read", "manage"]);
    expect(member.statements.work_center).toEqual(["read"]);
    expect(viewer.statements.work_center).toEqual(["read"]);
    expect(guest.statements).not.toHaveProperty("work_center");
    expect(defaultRolePayloads.viewer.work_center).toEqual(["read"]);
  });
});

describe("items permissions", () => {
  it("lets members create and edit items, admins delete them", () => {
    expect(statement.item).toEqual(["create", "read", "update", "delete"]);
    for (const role of [owner, admin]) {
      expect(role.statements.item).toEqual([
        "create",
        "read",
        "update",
        "delete",
      ]);
    }
    expect(member.statements.item).toEqual(["create", "read", "update"]);
    expect(viewer.statements.item).toEqual(["read"]);
    // Items are workspace records outside every project.
    expect(guest.statements).not.toHaveProperty("item");
    expect(defaultRolePayloads.member.item).not.toContain("delete");
  });

  it("keeps item costs and item settings with owners and admins", () => {
    expect(statement.item_cost).toEqual(["update"]);
    expect(statement.item_settings).toEqual(["manage"]);
    for (const role of [owner, admin]) {
      expect(role.statements.item_cost).toEqual(["update"]);
      expect(role.statements.item_settings).toEqual(["manage"]);
    }
    for (const role of [member, viewer, guest]) {
      expect(role.statements).not.toHaveProperty("item_cost");
      expect(role.statements).not.toHaveProperty("item_settings");
    }
  });
});

describe("change request permissions", () => {
  it("lets members raise and edit change requests, admins release them", () => {
    expect(statement.change_request).toEqual([
      "create",
      "read",
      "update",
      "release",
    ]);
    for (const role of [owner, admin]) {
      expect(role.statements.change_request).toEqual([
        "create",
        "read",
        "update",
        "release",
      ]);
    }
    expect(member.statements.change_request).toEqual([
      "create",
      "read",
      "update",
    ]);
    expect(viewer.statements.change_request).toEqual(["read"]);
    expect(guest.statements).not.toHaveProperty("change_request");
    expect(defaultRolePayloads.member.change_request).not.toContain("release");
    expect(defaultRolePayloads.viewer.change_request).toEqual(["read"]);
  });
});

describe("item method permissions", () => {
  it("lets members edit draft methods and admins activate them", () => {
    expect(statement.item_method).toEqual(["read", "update", "release"]);
    for (const role of [owner, admin]) {
      expect(role.statements.item_method).toEqual([
        "read",
        "update",
        "release",
      ]);
    }
    expect(member.statements.item_method).toEqual(["read", "update"]);
    expect(viewer.statements.item_method).toEqual(["read"]);
    // Methods are workspace records outside every project.
    expect(guest.statements).not.toHaveProperty("item_method");
    expect(defaultRolePayloads.member.item_method).not.toContain("release");
    expect(defaultRolePayloads.viewer.item_method).toEqual(["read"]);
  });
});

describe("inventory and purchasing permissions", () => {
  it("lets members move and count stock, admins adjust it", () => {
    expect(statement.stock).toEqual(["read", "move", "count", "adjust"]);
    for (const role of [owner, admin]) {
      expect(role.statements.stock).toEqual([
        "read",
        "move",
        "count",
        "adjust",
      ]);
    }
    expect(member.statements.stock).toEqual(["read", "move", "count"]);
    expect(viewer.statements.stock).toEqual(["read"]);
    expect(guest.statements).not.toHaveProperty("stock");
  });

  it("keeps approving, releasing, closing and sending with admins", () => {
    for (const role of [owner, admin]) {
      expect(role.statements.supplier).toEqual([...statement.supplier]);
      expect(role.statements.purchase_order).toEqual([
        ...statement.purchase_order,
      ]);
      expect(role.statements.rfq).toEqual([...statement.rfq]);
    }
    expect(member.statements.supplier).toEqual(["create", "read", "update"]);
    expect(member.statements.purchase_order).toEqual([
      "create",
      "read",
      "update",
      "receive",
    ]);
    expect(member.statements.rfq).toEqual(["create", "read", "update"]);
    expect(viewer.statements.supplier).toEqual(["read"]);
    expect(viewer.statements.purchase_order).toEqual(["read"]);
    // Supplier quotes are prices: viewers don't get them by default.
    expect(viewer.statements).not.toHaveProperty("rfq");
    for (const resource of ["supplier", "purchase_order", "rfq"]) {
      expect(guest.statements).not.toHaveProperty(resource);
    }
  });
});

describe("production and lots permissions", () => {
  it("lets viewers read and nothing more", () => {
    for (const resource of ["work_order", "work_instruction", "lot"] as const)
      expect(viewer.statements[resource]).toEqual(["read"]);
  });

  it("lets members run the floor but not close, cancel, hold or recall", () => {
    expect(member.statements.work_order).toEqual([
      "create",
      "read",
      "update",
      "release",
      "report",
      "complete",
    ]);
    expect(member.statements.work_instruction).toEqual(["read", "run"]);
    expect(member.statements.lot).toEqual(["read", "update"]);
  });

  it("gives owners and admins everything, and guests nothing", () => {
    for (const resource of ["work_order", "work_instruction", "lot"] as const) {
      for (const role of [owner, admin])
        expect(role.statements[resource]).toEqual([...statement[resource]]);
      expect(guest.statements).not.toHaveProperty(resource);
    }
  });
});

describe("sales, service, people and scheduling permissions", () => {
  it("shows viewers records but no prices, attendance or invoices", () => {
    for (const resource of [
      "customer",
      "sales_quote",
      "sales_order",
      "service_job",
      "service_unit",
      "service_return",
      "people",
      "skill",
      "schedule",
      "machine_signal",
    ] as const)
      expect(viewer.statements[resource]).toEqual(["read"]);
    for (const resource of ["sales_price", "sales_invoice", "attendance"])
      expect(viewer.statements).not.toHaveProperty(resource);
  });

  it("lets members sell and service, not bill, close, dispatch or approve", () => {
    expect(member.statements.sales_quote).not.toContain("delete");
    expect(member.statements.sales_order).not.toContain("close");
    expect(member.statements.service_job).toEqual(["create", "read", "update"]);
    for (const resource of [
      "sales_invoice",
      "attendance",
      "time_week",
      "calendar",
    ])
      expect(member.statements).not.toHaveProperty(resource);
    expect(member.statements.machine_signal).toEqual(["read"]);
  });

  it("gives owners and admins everything, and guests nothing", () => {
    for (const resource of [
      "customer",
      "sales_price",
      "sales_quote",
      "sales_order",
      "sales_invoice",
      "service_job",
      "service_unit",
      "service_return",
      "people",
      "skill",
      "attendance",
      "time_week",
      "calendar",
      "schedule",
      "machine_signal",
    ] as const) {
      for (const role of [owner, admin])
        expect(role.statements[resource]).toEqual([...statement[resource]]);
      expect(guest.statements).not.toHaveProperty(resource);
    }
  });
});

describe("areas for the roles editor", () => {
  it("shows the People area only with one of its apps on", () => {
    const ungated = Object.entries(resourceAreas)
      .filter(([, { area, apps }]) => area === "people" && apps.length === 0)
      .map(([resource]) => resource);
    expect(ungated).toEqual([]);
  });

  it("puts every resource in a known area", () => {
    for (const resource of Object.keys(statement))
      expect(PERMISSION_AREAS).toContain(
        resourceAreas[resource as keyof typeof statement].area,
      );
  });

  it("files unknown resources under admin, shown always", () => {
    expect(areaOfResource("something_new")).toEqual({
      area: "admin",
      apps: [],
    });
    expect(areaOfResource("stock")).toEqual({
      area: "stock",
      apps: ["inventory"],
    });
  });
});

describe("role templates", () => {
  it("has the nine plant templates, none named like a built-in role", () => {
    expect(roleTemplates.map((template) => template.key)).toEqual([
      "planner",
      "operator",
      "warehouse",
      "buyer",
      "sales",
      "technician",
      "quality_inspector",
      "finance",
      "plant_manager",
    ]);
    for (const template of roleTemplates) {
      expect(template.roleName).toBe(template.roleName.toLowerCase());
      expect(Object.keys(builtInRoles)).not.toContain(template.roleName);
    }
  });

  it("only names actions the vocabulary has", () => {
    const known = statement as Record<string, readonly string[]>;
    for (const template of roleTemplates)
      for (const [resource, actions] of Object.entries(template.permissions))
        for (const action of actions)
          expect(known[resource], `${template.key} ${resource}`).toContain(
            action,
          );
  });

  it("stays within what an admin may grant, and never holds admin rights", () => {
    for (const template of roleTemplates) {
      expect(grantsWithin(template.permissions, admin.statements)).toBe(true);
      for (const resource of ["member", "invitation", "organization"])
        expect(template.permissions[resource] ?? []).toEqual([]);
      expect(template.permissions.ac).toEqual(["read"]);
      expect(template.permissions.workspace).toEqual(["read"]);
      expect(template.permissions).not.toHaveProperty("cost_rate");
      expect(template.permissions).not.toHaveProperty("audit_log");
      expect(template.permissions.task).toContain("read");
    }
  });

  it("may use AI as a member does, and never manage it", () => {
    for (const template of roleTemplates)
      expect(template.permissions.ai, template.key).toEqual(["use"]);
  });

  it("lets only the sales template edit price lists", () => {
    const editors = roleTemplates
      .filter((template) =>
        template.permissions.sales_price?.includes("update"),
      )
      .map((template) => template.key);
    expect(editors).toEqual(["sales"]);
  });

  it("sees budgets in finance, and sets them only as a plant manager", () => {
    const holders = roleTemplates
      .filter((template) => template.permissions.budget)
      .map((template) => [template.key, template.permissions.budget]);
    expect(holders).toEqual([
      ["finance", ["read"]],
      ["plant_manager", ["read", "update"]],
    ]);
  });

  it("lets each role do its own daily work", () => {
    const can = (key: string, needs: Record<string, string[]>) =>
      grantsWithin(
        needs,
        roleTemplates.find((template) => template.key === key)?.permissions ??
          {},
      );
    // Clock in, take an assigned course, print a label, send in an idea.
    for (const { key } of roleTemplates)
      expect(
        can(key, {
          people: ["read"],
          training: ["read"],
          printing: ["read"],
          suggestion: ["create"],
        }),
        key,
      ).toBe(true);
    const record = { inspection_plan: ["read"], quality_issue: ["create"] };
    const ship = { sales_order: ["confirm"], stock: ["move"] };
    const receive = { purchase_order: ["receive"], stock: ["move"] };
    expect(can("operator", record)).toBe(true);
    expect(can("warehouse", { ...ship, ...receive })).toBe(true);
    expect(can("sales", ship)).toBe(true);
    expect(can("buyer", receive)).toBe(true);
    expect(
      can("planner", { planning: ["apply"], purchase_order: ["create"] }),
    ).toBe(true);
    expect(
      can("finance", { sales_invoice: ["send"], supplier_bill: ["approve"] }),
    ).toBe(true);
    // A plant manager sets the plant apps up and writes in its projects.
    expect(
      can("plant_manager", {
        item_settings: ["manage"],
        maintenance: ["delete"],
        page: ["create", "update"],
        whiteboard: ["create", "update"],
      }),
    ).toBe(true);
  });

  it("keeps money out of the roles that don't handle it", () => {
    const holders = (resource: string) =>
      roleTemplates
        .filter((template) => template.permissions[resource])
        .map((template) => template.key);
    expect(holders("cost")).toEqual(["finance", "plant_manager"]);
    expect(holders("supplier_bill")).toEqual(["finance"]);
    expect(holders("sales_price")).toEqual(["sales", "finance"]);
    expect(holders("attendance")).toEqual(["plant_manager"]);
  });

  it("never shares arrays with the vocabulary", () => {
    const buyer = roleTemplates.find((template) => template.key === "buyer");
    expect(buyer?.permissions.purchase_order).toEqual([
      ...statement.purchase_order,
    ]);
    expect(buyer?.permissions.purchase_order).not.toBe(
      statement.purchase_order,
    );
  });
});
