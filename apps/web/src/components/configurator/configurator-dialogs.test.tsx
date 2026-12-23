import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ConfiguratorFamily,
  ConfiguratorParameter,
  ConfiguratorRule,
  Declaration,
} from "@/fetchers/configurator/configurator";
import { AnswerForm, initialAnswers, toAnswers } from "./configurator-ui";
import { ItemComplianceSection } from "./item-compliance-section";
import { positiveDecimal } from "./item-formula-section";
import { ParameterDialog } from "./parameter-dialog";
import { RuleDialog } from "./rule-dialog";
import { SalesOrderConfiguredLines } from "./sales-order-configured-lines";

const api = vi.hoisted(() => ({
  saveDeclaration: vi.fn(),
  saveParameter: vi.fn(),
  saveRule: vi.fn(),
}));
vi.mock("@/fetchers/configurator/configurator", () => api);

const queries = vi.hoisted(() => ({
  substances: {} as Record<string, unknown>,
  declarations: [] as unknown[],
  onOrder: {} as Record<string, unknown>,
}));
vi.mock("@/hooks/queries/configurator/use-configurator", () => ({
  engineeringKeys: { declarations: () => ["declarations"] },
  useSubstances: () => queries.substances,
  useItemDeclarations: () => ({ data: queries.declarations }),
  useComplianceReport: () => ({ data: { regulations: [], truncated: false } }),
  useItemFormula: () => ({ isPending: true }),
  useSalesOrderConfigurations: () => ({ data: queries.onOrder }),
}));
vi.mock("@/hooks/queries/purchasing/use-suppliers", () => ({
  useItemSuppliers: () => ({ data: undefined }),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({ isEnabled: () => false }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canReadSuppliers: () => false,
    canReadSalesPrices: () => true,
  }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));

beforeEach(() => {
  vi.clearAllMocks();
  for (const send of Object.values(api)) send.mockResolvedValue({});
});
afterEach(cleanup);

const show = (children: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      {children}
    </QueryClientProvider>,
  );
const saveButton = () =>
  screen.getByRole<HTMLButtonElement>("button", {
    name: "configurator:actions.save",
  });

describe("declarations", () => {
  const substance = (id: string, name: string) => ({
    id,
    regulation: "rohs",
    name,
    casNumber: null,
    note: null,
    archivedAt: null,
  });
  const loaded = {
    isPending: false,
    data: [substance("s1", "Lead"), substance("s2", "Mercury")],
  };
  const declaration = {
    id: "d1",
    regulation: "rohs",
    itemId: "i1",
    supplierId: null,
    supplierName: null,
    status: "exempt",
    exemption: "6(c)",
    validUntil: null,
    documentUrl: null,
    note: null,
    substances: [
      { substanceId: "s1", name: "Lead", casNumber: null, ppm: "850.5" },
    ],
  } as unknown as Declaration;
  const section = (
    <ItemComplianceSection workspaceId="w1" itemId="i1" canEdit />
  );

  beforeEach(() => {
    queries.substances = loaded;
    queries.declarations = [declaration];
  });

  it("keeps the substances and their ppm when something else changes", async () => {
    show(section);
    fireEvent.click(screen.getByLabelText("configurator:actions.edit"));
    fireEvent.change(screen.getByLabelText("configurator:compliance.note"), {
      target: { value: "Checked" },
    });
    fireEvent.click(screen.getByText("Mercury"));
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.saveDeclaration).toHaveBeenCalled());
    expect(api.saveDeclaration.mock.calls[0]?.[1]).toMatchObject({
      note: "Checked",
      exemption: "6(c)",
      substances: [
        { substanceId: "s1", ppm: "850.5" },
        { substanceId: "s2", ppm: null },
      ],
    });
  });

  it("takes a decimal comma in the ppm, and only 0 to 1,000,000", async () => {
    show(section);
    fireEvent.click(screen.getByLabelText("configurator:actions.edit"));
    const ppm = () =>
      screen.getByLabelText<HTMLInputElement>("configurator:compliance.ppmOf");
    expect(ppm().value).toBe("850.5");
    for (const wrong of ["1000001", "-1", "abc", "0,0005"]) {
      fireEvent.change(ppm(), { target: { value: wrong } });
      fireEvent.click(saveButton());
      expect(
        await screen.findByText("configurator:compliance.ppmInvalid"),
      ).toBeTruthy();
      expect(ppm().getAttribute("aria-invalid")).toBe("true");
    }
    expect(api.saveDeclaration).not.toHaveBeenCalled();
    fireEvent.change(ppm(), { target: { value: "0,5" } });
    expect(ppm().getAttribute("aria-invalid")).toBeNull();
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.saveDeclaration).toHaveBeenCalled());
    expect(api.saveDeclaration.mock.calls[0]?.[1]).toMatchObject({
      substances: [{ substanceId: "s1", ppm: "0.5" }],
    });
  });

  it("stays open until the list has what was saved", async () => {
    const client = new QueryClient();
    let refreshed = () => {};
    const refetch = vi.spyOn(client, "refetchQueries").mockReturnValue(
      new Promise((done) => {
        refreshed = () => done(undefined);
      }),
    );
    render(
      <QueryClientProvider client={client}>{section}</QueryClientProvider>,
    );
    fireEvent.click(screen.getByLabelText("configurator:actions.edit"));
    fireEvent.click(saveButton());
    await waitFor(() => expect(refetch).toHaveBeenCalled());
    expect(screen.getByRole("dialog")).toBeTruthy();
    refreshed();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("can't be saved while the substances load or after they failed", () => {
    for (const state of [
      { isPending: true, data: undefined },
      { isPending: false, isError: true, data: undefined, refetch: vi.fn() },
    ]) {
      queries.substances = state;
      show(section);
      fireEvent.click(screen.getByLabelText("configurator:actions.edit"));
      expect(saveButton().disabled).toBe(true);
      fireEvent.submit(saveButton().closest("form") as HTMLFormElement);
      cleanup();
    }
    expect(api.saveDeclaration).not.toHaveBeenCalled();
  });

  it("starts a new one on a regulation not declared yet", async () => {
    show(section);
    fireEvent.click(screen.getByText("configurator:compliance.declare"));
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.saveDeclaration).toHaveBeenCalled());
    expect(api.saveDeclaration.mock.calls[0]?.[1]).toMatchObject({
      regulation: "reach",
      substances: [],
    });
  });

  it("moves on when the list arrives after the dialog opened", async () => {
    const view = show(section);
    fireEvent.click(screen.getByText("configurator:compliance.declare"));
    queries.declarations = [
      declaration,
      { ...declaration, id: "d2", regulation: "reach" },
    ];
    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ItemComplianceSection workspaceId="w1" itemId="i1" canEdit />
      </QueryClientProvider>,
    );
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.saveDeclaration).toHaveBeenCalled());
    expect(api.saveDeclaration.mock.calls[0]?.[1]).toMatchObject({
      regulation: "conflict_minerals",
    });
  });

  it("never replaces an earlier declaration with a new one", () => {
    queries.declarations = ["rohs", "reach", "conflict_minerals"].map(
      (regulation) => ({ ...declaration, id: regulation, regulation }),
    );
    show(section);
    fireEvent.click(screen.getByText("configurator:compliance.declare"));
    expect(
      screen.getByText("configurator:compliance.alreadyDeclared"),
    ).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
  });
});

const question = (
  type: ConfiguratorParameter["type"],
  extra: Partial<ConfiguratorParameter> = {},
): ConfiguratorParameter => ({
  id: "p1",
  key: "size",
  label: "Size",
  type,
  groupId: null,
  options: [],
  unit: null,
  min: null,
  max: null,
  defaultValue: null,
  required: true,
  help: null,
  position: 0,
  ...extra,
});
const familyOf = (parameters: ConfiguratorParameter[]) =>
  ({
    parameters,
    groups: [],
    rules: [],
    lines: [],
    operations: [],
  }) as unknown as ConfiguratorFamily;

describe("ParameterDialog", () => {
  const save = async (parameter: ConfiguratorParameter, change: () => void) => {
    show(
      <ParameterDialog
        workspaceId="w1"
        itemId="i1"
        family={familyOf([parameter])}
        parameter={parameter}
        open
        onOpenChange={vi.fn()}
      />,
    );
    change();
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.saveParameter).toHaveBeenCalled());
    return api.saveParameter.mock.calls[0]?.[1];
  };

  it("splits choices on lines only, and keeps the help text", async () => {
    const sent = await save(
      question("choice", { options: ["2,5 mm", "4 mm"], help: "Wall" }),
      () => undefined,
    );
    expect(sent).toMatchObject({ options: ["2,5 mm", "4 mm"], help: "Wall" });
  });

  it("takes a decimal comma for the limits and the default", async () => {
    const sent = await save(question("number"), () => {
      for (const [label, value] of [
        ["min", "0,5"],
        ["max", "12,25"],
        ["defaultValue", "2,5"],
      ]) {
        fireEvent.change(
          screen.getByLabelText(`configurator:parameters.${label}`),
          { target: { value } },
        );
      }
    });
    expect(sent).toMatchObject({
      min: "0.5",
      max: "12.25",
      defaultValue: "2.5",
    });
  });
});

describe("RuleDialog", () => {
  it("offers the question's choices, also those with a comma", async () => {
    const parameter = question("choice", {
      options: ["2,5 mm", "4 mm", "6 mm"],
    });
    show(
      <RuleDialog
        workspaceId="w1"
        itemId="i1"
        family={familyOf([parameter])}
        rule={
          {
            id: "r1",
            kind: "allowed",
            label: null,
            componentItemId: null,
            operationName: null,
            parameterId: "p1",
            expressions: {},
            options: ["6 mm", "Gone"],
            message: null,
          } as unknown as ConfiguratorRule
        }
        open
        onOpenChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText("2,5 mm"));
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.saveRule).toHaveBeenCalled());
    expect(api.saveRule.mock.calls[0]?.[1]).toMatchObject({
      options: ["2,5 mm", "6 mm"],
    });
  });
});

describe("SalesOrderConfiguredLines", () => {
  const order = {
    id: "o1",
    lines: [
      { id: "l1", item: { number: "FRAME", name: "Frame" } },
      { id: "l2", item: { number: "BOLT", name: "Bolt" } },
    ],
  };

  it("shows the options of the lines that have any, and nothing otherwise", () => {
    queries.onOrder = {};
    show(<SalesOrderConfiguredLines workspaceId="w1" order={order} />);
    expect(screen.queryByText("configurator:order.title")).toBeNull();
    cleanup();

    queries.onOrder = {
      l1: {
        id: "c1",
        summary: "Length 2500 mm",
        priceLines: null,
        priceAdjustment: null,
      },
    };
    show(<SalesOrderConfiguredLines workspaceId="w1" order={order} />);
    expect(screen.getByText("configurator:order.title")).toBeTruthy();
    expect(screen.getByText("FRAME")).toBeTruthy();
    expect(screen.getByText(/Length/)).toBeTruthy();
    expect(screen.queryByText("BOLT")).toBeNull();
  });
});

describe("decimal comma", () => {
  it("works in quantities and answers", () => {
    expect(positiveDecimal("2,5")).toBe("2.5");
    expect(positiveDecimal("0,0")).toBeNull();
    const number = question("number");
    expect(toAnswers([number], { size: "2,5" })).toEqual({ size: 2.5 });
    const onChange = vi.fn();
    render(
      <AnswerForm
        idPrefix="t"
        family={{ parameters: [number], groups: [] }}
        draft={initialAnswers([number])}
        onChange={onChange}
      />,
    );
    // A number field would drop the comma and answer 25.
    fireEvent.change(screen.getByLabelText("Size"), {
      target: { value: "2,5" },
    });
    expect(onChange).toHaveBeenCalledWith({ size: "2,5" });
  });
});
