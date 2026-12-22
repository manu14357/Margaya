import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LabelTemplate } from "@/fetchers/printing/printing";

const state = vi.hoisted(() => ({
  template: null as unknown,
  mutate: vi.fn(),
  options: null as unknown,
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: () => null,
  useNavigate: () => vi.fn(),
}));
vi.mock("@/components/settings-layout", () => ({
  SettingsPage: ({
    actions,
    children,
  }: Record<"actions" | "children", React.ReactNode>) => (
    <div>
      {actions}
      {children}
    </div>
  ),
  SettingsGroup: () => null,
  SettingsGroupMessage: () => null,
  SettingsReadOnlyNotice: () => null,
}));
vi.mock("@/hooks/queries/printing/use-printing", () => ({
  useLabelTemplate: () => ({ data: state.template }),
  useLabelTemplates: () => ({
    data: { kinds: [{ kind: "item", fields: ["number"], sample: {} }] },
  }),
  usePrintOptions: () => ({ data: state.options }),
}));
vi.mock("@/hooks/mutations/printing/use-printing-mutations", () => ({
  useUpdateLabelTemplate: () => ({ mutate: state.mutate, isPending: false }),
  useDeleteLabelTemplate: () => ({ mutate: vi.fn(), isPending: false }),
  usePrintLabel: () => ({ mutate: state.mutate, isPending: false }),
  usePrintLabels: () => ({ mutate: state.mutate, isPending: false }),
}));

import { LabelDesigner } from "./label-designer";
import { PrintLabelDialog } from "./print-label-button";

const template = (over: Partial<LabelTemplate> = {}): LabelTemplate => ({
  id: "t1",
  name: "Bin label",
  kind: "item",
  widthMm: 100,
  heightMm: 50,
  isDefault: true,
  updatedAt: "2026-12-15T10:00:00.000Z",
  elements: [
    { id: "a", type: "text", x: 60, y: 10, w: 30, h: 8, text: "Hello" },
    { id: "b", type: "box", x: 2, y: 2, w: 20, h: 10 },
  ],
  ...over,
});

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  state.template = template();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const designer = () => (
  <LabelDesigner workspaceId="w" templateId="t1" canManage />
);
const input = (label: string) =>
  screen.getByLabelText(`printing:designer.${label}`) as HTMLInputElement;
const type = (label: string, value: string) =>
  fireEvent.change(input(label), { target: { value } });
const save = () => {
  fireEvent.click(screen.getByText("printing:designer.save"));
  return state.mutate.mock.lastCall as [
    { json: LabelTemplate },
    { onSuccess: (row: LabelTemplate) => void },
  ];
};

describe("label designer", () => {
  it("keeps what is typed when a colleague saves, and takes the rest", () => {
    const { rerender } = render(designer());
    type("name", "My name");
    state.template = template({
      heightMm: 40,
      updatedAt: "2026-12-15T10:05:00.000Z",
    });
    rerender(designer());
    expect(input("name").value).toBe("My name");
    expect(input("height").value).toBe("40");
    expect(screen.queryByText("printing:changedElsewhere")).toBeNull();
    expect(save()[0].json).toMatchObject({ name: "My name", heightMm: 40 });
  });

  it("says so when both changed the same thing", () => {
    const { rerender } = render(designer());
    type("name", "My name");
    state.template = template({ name: "Their name", updatedAt: "later" });
    rerender(designer());
    expect(input("name").value).toBe("My name");
    expect(screen.getByText("printing:changedElsewhere")).toBeTruthy();
  });

  it("takes a colleague's save while nothing is typed", () => {
    const { rerender } = render(designer());
    state.template = template({ name: "Their name", updatedAt: "later" });
    rerender(designer());
    expect(input("name").value).toBe("Their name");
  });

  it("keeps an edit made while a save was on its way", () => {
    const { rerender } = render(designer());
    type("name", "First");
    const [, { onSuccess }] = save();
    type("name", "Second");
    state.template = template({ name: "First", updatedAt: "later" });
    rerender(designer());
    act(() => onSuccess(template({ name: "First", updatedAt: "later" })));
    expect(input("name").value).toBe("Second");
    expect(screen.queryByText("printing:changedElsewhere")).toBeNull();
    expect(save()[0].json.name).toBe("Second");
  });

  it("does not squash elements while a width is typed", () => {
    render(designer());
    for (const value of ["1", "15", "150"]) type("width", value);
    fireEvent.blur(input("width"));
    const { json } = save()[0];
    expect(json.widthMm).toBe(150);
    expect(json.elements[0]).toMatchObject({ x: 60, w: 30 });
    // A label that really is smaller still pulls them inside.
    type("width", "50");
    fireEvent.blur(input("width"));
    expect(save()[0].json.elements[0]).toMatchObject({ x: 20, w: 30 });
  });

  it("selects an element with the keyboard, moves and removes it", () => {
    render(designer());
    const element = screen.getByRole("button", {
      name: "printing:designer.types.text: Hello",
    });
    act(() => element.focus());
    expect(element.getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyDown(element, { key: "ArrowRight" });
    expect(save()[0].json.elements[0]?.x).toBe(61);
    fireEvent.keyDown(element, { key: "Delete" });
    expect(save()[0].json.elements).toHaveLength(1);
    expect(document.activeElement).toBe(screen.getByTestId("label-canvas"));
  });
});

describe("print dialog", () => {
  const dialog = (templates: unknown[]) => {
    state.options = { templates, printers: [], suggestedPrinterId: null };
    render(
      <PrintLabelDialog
        workspaceId="w"
        kind="item"
        recordId="r"
        onClose={vi.fn()}
      />,
    );
  };

  it("offers a single design that is not the default", () => {
    dialog([{ id: "t1", name: "Bin label", isDefault: false }]);
    expect(screen.getByLabelText("printing:print.design")).toBeTruthy();
    expect(screen.getByText("printing:print.standardDesign")).toBeTruthy();
  });

  it("asks nothing when the only design is the default", () => {
    dialog([{ id: "t1", name: "Bin label", isDefault: true }]);
    expect(screen.queryByLabelText("printing:print.design")).toBeNull();
  });
});
