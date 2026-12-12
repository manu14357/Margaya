import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IssueTemplate } from "@/fetchers/quality/quality";
import { IssueTemplatesSettings } from "./issue-templates-settings";

const m = vi.hoisted(() => ({
  list: {} as Record<string, unknown>,
  save: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, values?: object) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  }),
}));
vi.mock("@/hooks/queries/quality/use-quality", () => ({
  useIssueTemplates: () => m.list,
  useIssueTypes: () => ({ data: { types: [] } }),
}));
vi.mock("@/hooks/mutations/quality/use-quality-mutations", () => ({
  useSaveIssueTemplate: () => ({ mutate: m.save, isPending: false }),
  useDeleteIssueTemplate: () => ({ mutate: m.remove, isPending: false }),
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const template: IssueTemplate = {
  id: "t1",
  name: "Burr on cut edge",
  title: "Burr on cut edge",
  description: "Deburr and recheck",
  source: "internal",
  severity: "minor",
  issueTypeId: null,
  lineDescription: "Cut part",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

const show = () => render(<IssueTemplatesSettings workspaceId="w1" />);

beforeEach(() => {
  m.list = {
    isPending: false,
    isError: false,
    data: { templates: [template] },
  };
  m.save.mockReset();
  m.remove.mockReset();
});
afterEach(cleanup);

describe("NCR templates in Quality settings (E-5)", () => {
  it("shows loading, error and empty states", () => {
    m.list = { isPending: true };
    const { container } = show();
    expect(container.querySelector('[data-slot="skeleton"]')).not.toBeNull();
    cleanup();
    m.list = { isPending: false, isError: true, refetch: vi.fn() };
    show();
    expect(screen.queryByText("Burr on cut edge")).toBeNull();
    cleanup();
    m.list = { isPending: false, isError: false, data: { templates: [] } };
    show();
    expect(screen.getByText("quality:templates.empty")).toBeVisible();
  });

  it("lists templates and deletes one", () => {
    show();
    expect(
      screen.getByText("Burr on cut edge", { selector: "p" }),
    ).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", {
        name: 'quality:templates.deleteNamed {"name":"Burr on cut edge"}',
      }),
    );
    expect(m.remove).toHaveBeenCalledWith("t1", expect.anything());
  });

  it("saves a new template with what was left blank as not set", () => {
    show();
    fireEvent.click(
      screen.getByRole("button", { name: "quality:templates.add" }),
    );
    fireEvent.change(screen.getByLabelText("quality:templates.name"), {
      target: { value: " Wrong label " },
    });
    const form = screen
      .getByLabelText("quality:templates.name")
      .closest("form");
    if (form) fireEvent.submit(form);
    expect(m.save).toHaveBeenCalledWith(
      {
        id: undefined,
        body: {
          name: "Wrong label",
          title: null,
          description: null,
          severity: null,
          source: null,
          issueTypeId: null,
          lineDescription: null,
        },
      },
      expect.anything(),
    );
  });

  it("opens a template filled in to edit it", () => {
    show();
    fireEvent.click(
      screen.getByRole("button", {
        name: 'quality:templates.editNamed {"name":"Burr on cut edge"}',
      }),
    );
    expect(screen.getByLabelText("quality:templates.name")).toHaveValue(
      "Burr on cut edge",
    );
    const form = screen
      .getByLabelText("quality:templates.name")
      .closest("form");
    if (form) fireEvent.submit(form);
    expect(m.save.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        id: "t1",
        body: expect.objectContaining({
          severity: "minor",
          source: "internal",
        }),
      }),
    );
  });
});
