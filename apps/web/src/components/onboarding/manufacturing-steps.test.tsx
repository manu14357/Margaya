import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CompanyStep,
  defaultCurrency,
  PlantStep,
  StartStep,
  siteCodeFor,
} from "./manufacturing-steps";

const state = vi.hoisted(() => ({
  saveCompanyProfile: vi.fn(),
  createSite: vi.fn(),
  createWorkCenter: vi.fn(),
  createItem: vi.fn(),
  loadSample: vi.fn(),
  samplePending: false,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/hooks/use-locale", () => ({
  useLocale: () => ({ locale: "en-GB" }),
}));
vi.mock("@/fetchers/company-profile/company-profile", () => ({
  saveCompanyProfile: state.saveCompanyProfile,
}));
vi.mock("@/fetchers/site/site", () => ({ createSite: state.createSite }));
vi.mock("@/fetchers/maintenance/maintenance", () => ({
  createWorkCenter: state.createWorkCenter,
}));
vi.mock("@/fetchers/item/item", () => ({ createItem: state.createItem }));
vi.mock("@/hooks/queries/module-help/use-sample-plant", () => ({
  useLoadSamplePlant: () => ({
    mutate: state.loadSample,
    isPending: state.samplePending,
    isError: false,
  }),
}));

const base = {
  workspaceId: "ws1",
  headingRef: { current: null },
  announce: vi.fn(),
  onBack: vi.fn(),
  onContinue: vi.fn(),
};

beforeEach(() => {
  for (const mock of [
    state.saveCompanyProfile,
    state.createSite,
    state.createWorkCenter,
    state.createItem,
    state.loadSample,
  ]) {
    mock.mockReset();
  }
});
afterEach(cleanup);

describe("defaultCurrency and siteCodeFor", () => {
  it("starts with the region's currency", () => {
    expect(defaultCurrency("en-GB")).toBe("GBP");
    expect(defaultCurrency("de-DE")).toBe("EUR");
    expect(defaultCurrency("fr")).toBe("EUR");
    expect(defaultCurrency("en-US")).toBe("USD");
    expect(defaultCurrency("xx")).toBe("USD");
  });

  it("makes a short site code from the name", () => {
    expect(siteCodeFor("Main plant")).toBe("MAINPLAN");
    expect(siteCodeFor("Usine Sud")).toBe("USINESUD");
    expect(siteCodeFor("工場")).toBe("SITE1");
  });
});

describe("CompanyStep", () => {
  it("saves the company name and currency", async () => {
    const onSaved = vi.fn();
    state.saveCompanyProfile.mockResolvedValue({});
    render(
      <CompanyStep
        {...base}
        workspaceName="Acme"
        setup={{}}
        onSaved={onSaved}
      />,
    );
    expect(
      screen.getByLabelText("onboarding:manufacturing.company.currency"),
    ).toHaveProperty("value", "GBP");
    fireEvent.click(screen.getByText("onboarding:manufacturing.saveContinue"));
    await waitFor(() =>
      expect(onSaved).toHaveBeenCalledWith({ company: "Acme" }),
    );
    expect(state.saveCompanyProfile).toHaveBeenCalledWith("ws1", {
      legalName: "Acme",
      currency: "GBP",
    });
  });

  it("refuses a currency that is not three letters", () => {
    render(
      <CompanyStep
        {...base}
        workspaceName="Acme"
        setup={{}}
        onSaved={vi.fn()}
      />,
    );
    fireEvent.change(
      screen.getByLabelText("onboarding:manufacturing.company.currency"),
      { target: { value: "E1" } },
    );
    fireEvent.click(screen.getByText("onboarding:manufacturing.saveContinue"));
    expect(
      screen.getByText("onboarding:manufacturing.company.currencyInvalid"),
    ).toBeTruthy();
    expect(state.saveCompanyProfile).not.toHaveBeenCalled();
  });

  it("shows what was saved when the person comes back", () => {
    render(
      <CompanyStep
        {...base}
        workspaceName="Acme"
        setup={{ company: "Acme Ltd" }}
        onSaved={vi.fn()}
      />,
    );
    expect(screen.getByText("Acme Ltd")).toBeTruthy();
    expect(
      screen.queryByText("onboarding:manufacturing.saveContinue"),
    ).toBeNull();
  });
});

describe("PlantStep", () => {
  it("makes the site, then the work center on it", async () => {
    const onSaved = vi.fn();
    state.createSite.mockResolvedValue({ id: "s1", name: "Main plant" });
    state.createWorkCenter.mockResolvedValue({ id: "w1", name: "CNC mill" });
    render(<PlantStep {...base} setup={{}} onSaved={onSaved} />);
    fireEvent.change(
      screen.getByLabelText("onboarding:manufacturing.plant.siteName"),
      { target: { value: "Main plant" } },
    );
    fireEvent.change(
      screen.getByLabelText("onboarding:manufacturing.plant.workCenter"),
      { target: { value: "CNC mill" } },
    );
    fireEvent.click(screen.getByText("onboarding:manufacturing.saveContinue"));
    await waitFor(() =>
      expect(onSaved).toHaveBeenLastCalledWith({
        site: { id: "s1", name: "Main plant" },
        workCenter: { id: "w1", name: "CNC mill" },
      }),
    );
    expect(state.createSite).toHaveBeenCalledWith("ws1", {
      code: "MAINPLAN",
      name: "Main plant",
    });
    expect(state.createWorkCenter).toHaveBeenCalledWith("ws1", {
      name: "CNC mill",
      siteId: "s1",
    });
  });

  it("keeps a site made on an earlier try", async () => {
    const onSaved = vi.fn();
    state.createWorkCenter.mockResolvedValue({ id: "w1", name: "Lathe" });
    render(
      <PlantStep
        {...base}
        setup={{ site: { id: "s1", name: "Main plant" } }}
        onSaved={onSaved}
      />,
    );
    fireEvent.change(
      screen.getByLabelText("onboarding:manufacturing.plant.workCenter"),
      { target: { value: "Lathe" } },
    );
    fireEvent.click(screen.getByText("onboarding:manufacturing.saveContinue"));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(state.createSite).not.toHaveBeenCalled();
  });

  it("asks for a work center name", () => {
    render(<PlantStep {...base} setup={{}} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByText("onboarding:manufacturing.saveContinue"));
    expect(
      screen.getByText("onboarding:manufacturing.plant.workCenterRequired"),
    ).toBeTruthy();
    expect(state.createSite).not.toHaveBeenCalled();
  });
});

describe("StartStep", () => {
  it("adds the first item as made or bought", async () => {
    const onSaved = vi.fn();
    state.createItem.mockResolvedValue({ id: "i1", name: "Bracket" });
    render(<StartStep {...base} setup={{}} onSaved={onSaved} />);
    fireEvent.change(
      screen.getByLabelText("onboarding:manufacturing.start.itemName"),
      { target: { value: "Bracket" } },
    );
    fireEvent.click(
      screen.getByText("onboarding:manufacturing.start.supplyBuy"),
    );
    fireEvent.click(screen.getByText("onboarding:manufacturing.start.addItem"));
    await waitFor(() =>
      expect(onSaved).toHaveBeenCalledWith({
        item: { id: "i1", name: "Bracket" },
      }),
    );
    expect(state.createItem).toHaveBeenCalledWith("ws1", {
      kind: "part",
      name: "Bracket",
      supply: "buy",
    });
  });

  it("loads the sample plant in the person's language", () => {
    const onSaved = vi.fn();
    state.loadSample.mockImplementation(
      (_locale: string, options: { onSuccess: () => void }) =>
        options.onSuccess(),
    );
    render(<StartStep {...base} setup={{}} onSaved={onSaved} />);
    fireEvent.click(screen.getByText("onboarding:manufacturing.sample.load"));
    expect(state.loadSample).toHaveBeenCalledWith("en-GB", expect.anything());
    expect(onSaved).toHaveBeenCalledWith({ sample: true });
  });
});
