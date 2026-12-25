import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WhoCanSection } from "./who-can-section";

const m = vi.hoisted(() => ({
  calls: [] as Array<string | null>,
  result: {} as Record<string, unknown>,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  }),
}));
vi.mock("@/lib/format", () => ({
  formatRelativeTime: () => "recently",
}));
vi.mock("@/hooks/queries/role-report/use-who-can", () => ({
  useWhoCan: (_workspaceId: string, permission: string | null) => {
    m.calls.push(permission);
    return m.result;
  },
}));

function renderSection() {
  return render(
    <WhoCanSection
      workspaceId="w1"
      hiddenResources={new Set(["team"])}
      resourceLabel={(resource) => `R(${resource})`}
      permissionLabel={(resource, action) => `P(${resource}:${action})`}
    />,
  );
}

afterEach(() => {
  cleanup();
  m.calls = [];
});

describe("WhoCanSection", () => {
  it("asks for a permission first and hides hidden resources", () => {
    m.result = {};
    renderSection();
    expect(screen.getByText("settings:whoCan.prompt")).toBeTruthy();
    expect(screen.queryByText("R(team)")).toBeNull();
    expect(screen.getByRole("button", { name: "P(task:delete)" })).toBeTruthy();
  });

  it("filters the permissions by search", () => {
    m.result = {};
    renderSection();
    fireEvent.change(screen.getByLabelText("settings:whoCan.search"), {
      target: { value: "task:del" },
    });
    expect(
      screen
        .getAllByRole("button")
        .filter((b) => b.hasAttribute("aria-pressed")),
    ).toHaveLength(1);
    fireEvent.change(screen.getByLabelText("settings:whoCan.search"), {
      target: { value: "zzz-nothing" },
    });
    expect(screen.getByText("settings:whoCan.noMatch")).toBeTruthy();
  });

  it("finds a permission by its action and what it is about", () => {
    m.result = {};
    renderSection();
    fireEvent.change(screen.getByLabelText("settings:whoCan.search"), {
      target: { value: "Delete R(task)" },
    });
    expect(
      screen
        .getAllByRole("button")
        .filter((b) => b.hasAttribute("aria-pressed"))
        .map((b) => b.textContent),
    ).toEqual(["P(task:delete)"]);
  });

  it("shows members and roles for the picked permission", () => {
    m.result = {
      isError: false,
      data: {
        permission: "task:delete",
        roles: [
          { role: "admin", grants: true, memberCount: 1 },
          { role: "viewer", grants: false, memberCount: 3 },
        ],
        members: [
          {
            id: "u1",
            name: "Ada Lane",
            email: null,
            image: null,
            kind: "person",
            role: "admin",
            projectsOnly: false,
          },
        ],
        apiKeys: [
          {
            id: "k1",
            name: "Nightly sync",
            ownerId: "u1",
            access: "custom",
            projectsOnly: true,
            lastUsedAt: null,
            expiresAt: null,
          },
        ],
      },
    };
    renderSection();
    fireEvent.click(screen.getByRole("button", { name: "P(task:delete)" }));
    expect(m.calls.at(-1)).toBe("task:delete");
    expect(screen.getByText("Ada Lane")).toBeTruthy();
    expect(screen.getByText(/settings:whoCan.via/)).toBeTruthy();
    expect(screen.getByText("settings:whoCan.doesNotGrant")).toBeTruthy();
    expect(screen.getByText("Nightly sync")).toBeTruthy();
    expect(
      screen.getByText(
        /settings:whoCan.keyOwner.*Ada Lane.*settings:whoCan.keyAccess.custom · settings:whoCan.keyProjectsOnly · settings:whoCan.keyNeverUsed/,
      ),
    ).toBeTruthy();
  });

  it("says when nobody has it", () => {
    m.result = {
      isError: false,
      data: { permission: "task:delete", roles: [], members: [] },
    };
    renderSection();
    fireEvent.click(screen.getByRole("button", { name: "P(task:delete)" }));
    expect(screen.getByText("settings:whoCan.nobody")).toBeTruthy();
  });
});
