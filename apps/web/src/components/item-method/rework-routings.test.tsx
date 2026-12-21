import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ItemMethodDetail } from "@/fetchers/item-method/item-method";
import { ReworkRoutingsSection } from "./rework-routings-section";

const saved = {
  name: "Grind",
  processId: "proc1",
  workCenterId: "wc1",
  setupMinutes: "5",
  runMinutes: "2",
  instruction: "Wear a mask",
};
const m = vi.hoisted(() => ({
  list: {} as Record<string, unknown>,
  options: undefined as unknown,
  update: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/queries/item-method/use-item-methods", () => ({
  useItemMethodOptions: () => ({ data: m.options }),
}));
// The browser's own select, so that a test can choose from it.
vi.mock("@/components/maintenance/maintenance-common", async (load) => ({
  ...(await load<object>()),
  OptionSelect: ({
    id,
    value,
    onChange,
    options,
    noneLabel,
  }: {
    id: string;
    value: string | null;
    onChange: (value: string | null) => void;
    options: { value: string; label: string }[];
    noneLabel: string;
  }) => (
    <select
      id={id}
      value={value ?? ""}
      onChange={(event) => onChange(event.target.value || null)}
    >
      <option value="">{noneLabel}</option>
      {options.map((one) => (
        <option key={one.value} value={one.value}>
          {one.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock("@/hooks/queries/production/use-extras", () => ({
  useReworkRoutings: () => m.list,
}));
vi.mock("@/hooks/mutations/production/use-extras-mutations", () => ({
  useReworkRoutingMutations: () => ({
    add: { mutate: vi.fn(), isPending: false },
    update: { mutate: m.update, isPending: false },
    remove: { mutate: m.remove, isPending: false },
  }),
}));

const show = () =>
  render(
    <ReworkRoutingsSection
      workspaceId="w1"
      detail={
        { method: { id: "m1" }, operations: [] } as unknown as ItemMethodDetail
      }
      editable
    />,
  );
const field = (name: string) =>
  screen.getByLabelText(`itemMethods:operations.${name}`) as HTMLInputElement;
const type = (name: string, value: string) =>
  fireEvent.change(field(name), { target: { value } });
const sent = () => {
  press("itemMethods:reworks.save");
  return m.update.mock.calls[0]?.[0].operations;
};
const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  vi.clearAllMocks();
  m.options = {
    processes: [{ id: "proc1", name: "Grinding" }],
    workCenters: [
      { id: "wc1", name: "Bench" },
      { id: "wc2", name: "Oven" },
    ],
  };
  m.list = {
    isPending: false,
    isError: false,
    data: {
      reworks: [
        {
          id: "r1",
          name: "Grind again",
          operationId: null,
          operations: [saved],
        },
      ],
    },
  };
});
afterEach(cleanup);

describe("a rework routing", () => {
  it("shows and changes where, how and with what instruction a step runs", () => {
    show();
    press(/reworks.edit /);
    expect(field("process").value).toBe("proc1");
    expect(field("workCenter").value).toBe("wc1");
    expect(field("setupMinutes").value).toBe("5");
    expect(field("instruction").value).toBe("Wear a mask");
    type("workCenter", "wc2");
    type("setupMinutes", "7,5");
    type("instruction", " Mask and gloves ");
    expect(sent()).toEqual([
      {
        ...saved,
        workCenterId: "wc2",
        setupMinutes: "7.5",
        instruction: "Mask and gloves",
      },
    ]);
  });

  it("saves a cleared field empty", () => {
    show();
    press(/reworks.edit /);
    for (const name of [
      "process",
      "workCenter",
      "setupMinutes",
      "instruction",
    ]) {
      type(name, "");
    }
    expect(sent()).toEqual([
      {
        name: "Grind",
        processId: null,
        workCenterId: null,
        setupMinutes: "0",
        runMinutes: "2",
        instruction: null,
      },
    ]);
  });

  it("keeps an archived work center, and names it so", () => {
    m.options = { processes: [], workCenters: [{ id: "wc2", name: "Oven" }] };
    show();
    press(/reworks.edit /);
    expect(
      screen.getByRole("option", { name: "itemMethods:status.archived" }),
    ).toHaveValue("wc1");
    expect(sent()).toEqual([saved]);
  });

  it("refuses a setup time that is no number", () => {
    show();
    press(/reworks.edit /);
    type("setupMinutes", "soon");
    expect(
      screen.getByRole("button", { name: "itemMethods:reworks.save" }),
    ).toBeDisabled();
  });

  it("keeps what it can't show, and takes a decimal comma", () => {
    m.options = undefined;
    show();
    press(/reworks.edit /);
    fireEvent.change(screen.getByLabelText(/reworks.stepMinutes/), {
      target: { value: "2,5" },
    });
    press("itemMethods:reworks.save");
    expect(m.update.mock.calls[0]?.[0]).toEqual({
      reworkId: "r1",
      name: "Grind again",
      operationId: null,
      operations: [{ ...saved, runMinutes: "2.5" }],
    });
  });

  it("asks before removing", () => {
    show();
    press(/reworks.remove /);
    expect(m.remove).not.toHaveBeenCalled();
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "itemMethods:reworks.removeAction",
      }),
    );
    expect(m.remove.mock.calls[0]?.[0]).toBe("r1");
  });
});

it("doesn't call a list empty that is loading or failed", () => {
  const refetch = vi.fn();
  m.list = { isPending: true, isError: false };
  show();
  expect(screen.queryByText("itemMethods:reworks.empty")).toBeNull();
  cleanup();
  m.list = { isPending: false, isError: true, refetch };
  show();
  expect(screen.queryByText("itemMethods:reworks.empty")).toBeNull();
  fireEvent.click(within(screen.getByRole("alert")).getByRole("button"));
  expect(refetch).toHaveBeenCalled();
});
