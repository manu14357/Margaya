import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StorageTypePicker } from "./storage-type-picker";
import { StorageTypeSettings } from "./storage-type-settings";

const m = vi.hoisted(() => ({
  listStorageTypes: vi.fn(),
  createStorageType: vi.fn(),
  renameStorageType: vi.fn(),
  deleteStorageType: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/fetchers/inventory/stock", async (original) => ({
  ...(await original<object>()),
  ...m,
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const list = {
  storageTypes: [
    { id: "t1", name: "cold", locations: 2, rules: 1 },
    { id: "t2", name: "dry", locations: 0, rules: 0 },
  ],
};

function renderWith(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{node}</QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("StorageTypePicker", () => {
  it("toggles listed types and keeps an unlisted one the record has", async () => {
    m.listStorageTypes.mockResolvedValue(list);
    const onChange = vi.fn();
    renderWith(
      <StorageTypePicker
        id="types"
        workspaceId="w1"
        label="Storage types"
        value={["old"]}
        onChange={onChange}
      />,
    );
    const cold = await screen.findByRole("button", { name: "cold" });
    expect(cold.getAttribute("aria-pressed")).toBe("false");
    expect(
      screen.getByRole("button", { name: "old" }).getAttribute("aria-pressed"),
    ).toBe("true");
    fireEvent.click(cold);
    expect(onChange).toHaveBeenCalledWith(["old", "cold"]);
    fireEvent.click(screen.getByRole("button", { name: "old" }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it("says when the list is empty", async () => {
    m.listStorageTypes.mockResolvedValue({ storageTypes: [] });
    renderWith(
      <StorageTypePicker
        id="types"
        workspaceId="w1"
        label="Storage types"
        value={[]}
        onChange={vi.fn()}
      />,
    );
    expect(await screen.findByText("inventory:storageTypes.none")).toBeTruthy();
  });
});

describe("StorageTypeSettings", () => {
  it("adds, renames and only deletes an unused type", async () => {
    m.listStorageTypes.mockResolvedValue(list);
    m.createStorageType.mockResolvedValue(list);
    m.renameStorageType.mockResolvedValue(list);
    m.deleteStorageType.mockResolvedValue(list);
    renderWith(<StorageTypeSettings workspaceId="w1" />);
    await screen.findByText("cold");
    const deletes = screen.getAllByRole("button", {
      name: /inventory:settings.deleteNamed/,
    });
    expect((deletes[0] as HTMLButtonElement).disabled).toBe(true);
    expect((deletes[1] as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(deletes[1] as HTMLElement);
    await waitFor(() =>
      expect(m.deleteStorageType).toHaveBeenCalledWith("w1", "t2"),
    );

    fireEvent.change(
      screen.getByPlaceholderText("inventory:storageTypes.placeholder"),
      { target: { value: "hazmat" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "inventory:storageTypes.add" }),
    );
    await waitFor(() =>
      expect(m.createStorageType).toHaveBeenCalledWith("w1", "hazmat"),
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: 'inventory:storageTypes.renameNamed {"name":"cold"}',
      }),
    );
    const input = screen.getByDisplayValue("cold");
    fireEvent.change(input, { target: { value: "chilled" } });
    fireEvent.click(
      screen.getByRole("button", { name: "inventory:documents.save" }),
    );
    await waitFor(() =>
      expect(m.renameStorageType).toHaveBeenCalledWith("w1", "t1", "chilled"),
    );
  });
});
