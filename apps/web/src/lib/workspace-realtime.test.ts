import type { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleWorkspaceUserMessage } from "./workspace-realtime";

const invalidateQueries = vi.fn(async (_arg: unknown) => {});
const queryClient = { invalidateQueries } as unknown as QueryClient;
const refresh = { session: vi.fn(), workspaces: vi.fn() };

function handle(message: Record<string, unknown>) {
  return handleWorkspaceUserMessage(queryClient, message, {
    currentUserId: "me",
    refresh,
  });
}

// The plant dashboard's and the Get started checklist's own keys are tested
// with them (plant-realtime, implementation-realtime).
const OWN_TESTS = ["plant-summary", "implementation"];
const keys = () =>
  invalidateQueries.mock.calls
    .map(([arg]) => (arg as { queryKey?: unknown }).queryKey ?? "predicate")
    .filter((key) => !(Array.isArray(key) && OWN_TESTS.includes(key[0])));

beforeEach(() => {
  invalidateQueries.mockClear();
  refresh.session.mockClear();
  refresh.workspaces.mockClear();
});

describe("handleWorkspaceUserMessage", () => {
  it("refreshes every place a teammate's name or avatar shows", () => {
    expect(handle({ type: "USER_PROFILE_UPDATED", userId: "bob" })).toBe(true);
    expect(keys()).toEqual(
      expect.arrayContaining([
        ["workspace-users"],
        ["active-workspace-users"],
        ["workspace-member"],
        ["project-audience"],
        ["tasks"],
        ["task"],
        ["activities"],
        ["comments"],
        ["notifications"],
        ["my-work"],
        "predicate",
      ]),
    );
    // Someone else's change leaves my session alone.
    expect(refresh.session).not.toHaveBeenCalled();
  });

  it("also reloads my session and time zone when the profile is mine", () => {
    handle({ type: "USER_PROFILE_UPDATED", userId: "me" });
    expect(refresh.session).toHaveBeenCalledOnce();
    expect(keys()).toContainEqual(["user", "timezone"]);
  });

  it("refreshes the workspace stores, members page and settings", () => {
    handle({ type: "WORKSPACE_UPDATED", workspaceId: "ws-1" });
    expect(refresh.workspaces).toHaveBeenCalledOnce();
    expect(keys()).toEqual([
      ["workspace", "full"],
      ["workspace-settings", "ws-1"],
      ["cycles"],
      ["company-profile", "ws-1"],
    ]);
  });

  it("refreshes every list of projects in the workspace", () => {
    handle({ type: "PROJECTS_UPDATED", workspaceId: "ws-1" });
    expect(keys()).toEqual([
      ["projects", "ws-1"],
      ["favorites", "ws-1"],
      ["recent-visits", "ws-1"],
      ["archives"],
      ["trash"],
    ]);
  });

  it("refreshes the workspace's apps, sites and units", () => {
    expect(
      handle({ type: "WORKSPACE_APPS_UPDATED", workspaceId: "ws-1" }),
    ).toBe(true);
    handle({ type: "SITES_UPDATED", workspaceId: "ws-1" });
    handle({ type: "UNITS_UPDATED", workspaceId: "ws-1" });
    expect(keys()).toEqual([
      ["workspace-apps", "ws-1"],
      ["module-setup", "ws-1"],
      ["sites", "ws-1"],
      ["units", "ws-1"],
    ]);
  });

  it("refreshes the idle lock, email domains and OAuth apps", () => {
    handle({ type: "WORKSPACE_SECURITY_UPDATED", workspaceId: "ws-1" });
    handle({ type: "WORKSPACE_DOMAINS_UPDATED", workspaceId: "ws-1" });
    handle({ type: "OAUTH_APPS_UPDATED", workspaceId: "ws-1" });
    expect(keys()).toEqual([
      ["workspace-security", "ws-1", "settings"],
      ["workspace-security", "ws-1", "domains"],
      ["workspace-security", "ws-1", "oauth-apps"],
    ]);
  });

  it("refreshes the workspace's Quality screens", () => {
    expect(handle({ type: "QUALITY_CHANGED", workspaceId: "ws-1" })).toBe(true);
    expect(keys()).toEqual([["quality", "ws-1"]]);
  });

  it("refreshes the workspace's Costing screens", () => {
    expect(handle({ type: "COSTING_UPDATED", workspaceId: "ws-1" })).toBe(true);
    expect(keys()).toEqual([["costing", "ws-1"]]);
  });

  it("refreshes label pickers and the labels shown on tasks", () => {
    handle({ type: "LABELS_UPDATED", workspaceId: "ws-1" });
    expect(keys()).toEqual(
      expect.arrayContaining([
        ["labels"],
        ["tasks"],
        ["task"],
        "predicate",
        ["my-work"],
      ]),
    );
  });

  it("refreshes workspace views with their favorites and recents", () => {
    handle({ type: "VIEWS_UPDATED", workspaceId: "ws-1" });
    expect(keys()).toEqual([
      ["views", "ws-1"],
      ["favorites", "ws-1"],
      ["recent-visits", "ws-1"],
    ]);
  });

  it("refreshes favorites and recents when something they show changed", () => {
    handle({ type: "REFERENCES_UPDATED", workspaceId: "ws-1" });
    expect(keys()).toEqual([
      ["favorites", "ws-1"],
      ["recent-visits", "ws-1"],
    ]);
  });

  it("refreshes page tags, page lists and open pages when tags change", () => {
    handle({ type: "PAGE_TAGS_UPDATED", workspaceId: "ws-1" });
    expect(keys()).toEqual([["page-tags", "ws-1"], ["pages"], ["page"]]);
  });

  it("refreshes the sidebar collections and open collections", () => {
    handle({ type: "PAGE_COLLECTIONS_UPDATED", workspaceId: "ws-1" });
    expect(keys()).toEqual([["page-collections"]]);
  });

  // Every record hint and settings hint the API sends (ws/record-hints.ts,
  // ws/settings-hints.ts and the apps' subscribers.ts), with what it makes
  // stale. A hint without a branch here would change nothing on screen.
  it.each([
    ["ITEMS_CHANGED", [["items", "ws-1"]]],
    [
      "STOCK_CHANGED",
      [
        ["inventory", "ws-1"],
        ["lots", "ws-1"],
      ],
    ],
    ["LOTS_CHANGED", [["lots", "ws-1"]]],
    [
      "PURCHASING_CHANGED",
      [
        ["purchasing", "ws-1"],
        ["costing", "ws-1"],
      ],
    ],
    [
      "PRODUCTION_CHANGED",
      [
        ["production", "ws-1"],
        ["maintenance", "oee", "ws-1"],
      ],
    ],
    ["CHANGE_REQUESTS_CHANGED", [["change-requests", "ws-1"]]],
    ["SALES_CHANGED", [["sales", "ws-1"]]],
    ["SERVICE_CHANGED", [["service", "ws-1"]]],
    ["PEOPLE_CHANGED", [["people", "ws-1"]]],
    ["SCHEDULE_CHANGED", [["scheduling", "ws-1"]]],
    [
      "CUSTOMERS_CHANGED",
      [
        ["customers", "ws-1"],
        ["sales", "ws-1"],
        ["service", "ws-1"],
      ],
    ],
    [
      "MACHINES_CHANGED",
      [
        ["maintenance", "machines", "ws-1"],
        ["maintenance", "scoreboard", "ws-1"],
        ["maintenance", "kpis", "ws-1"],
        ["maintenance", "oee", "ws-1"],
        ["production", "ws-1", "floor"],
      ],
    ],
    [
      "MAINTENANCE_CHANGED",
      [
        ["maintenance"],
        ["production", "ws-1", "floor"],
        ["scheduling", "ws-1"],
      ],
    ],
    ["ASSETS_CHANGED", [["assets"]]],
    [
      "WORKSPACE_ROLES_UPDATED",
      [
        ["workspace-roles", "ws-1"],
        ["workspace-capabilities", "ws-1"],
        ["who-can", "ws-1"],
        ["workspace-users", "ws-1"],
        ["project-rights"],
        ["project-audience"],
      ],
    ],
    ["NUMBERING_UPDATED", [["numbering", "ws-1"]]],
    ["APPROVAL_POLICIES_UPDATED", [["approval-policies", "ws-1"]]],
    [
      "AI_SETTINGS_UPDATED",
      [
        ["ai", "settings", "ws-1"],
        ["ai", "availability", "ws-1"],
      ],
    ],
    ["PAGE_TEMPLATES_UPDATED", [["page-templates"]]],
    ["WALLBOARDS_UPDATED", [["wallboards"]]],
    ["EXCHANGE_RATES_UPDATED", [["costing", "ws-1", "exchange-rates"]]],
  ])("refreshes what %s names", (type, expected) => {
    expect(handle({ type, workspaceId: "ws-1" })).toBe(true);
    expect(keys()).toEqual(expect.arrayContaining(expected));
  });

  it("refreshes only Maintenance for an order, not the floor or the plan", () => {
    handle({
      type: "MAINTENANCE_CHANGED",
      workspaceId: "ws-1",
      recordType: "maintenance_order",
      recordId: "o1",
    });
    expect(keys()).toContainEqual(["maintenance"]);
    expect(keys()).not.toContainEqual(["scheduling", "ws-1"]);
    expect(keys()).not.toContainEqual(["production", "ws-1", "floor"]);
  });

  it("leaves other messages to other handlers", () => {
    expect(handle({ type: "NOTIFICATION_CREATED" })).toBe(false);
    expect(handle({})).toBe(false);
    expect(invalidateQueries).not.toHaveBeenCalled();
  });
});
