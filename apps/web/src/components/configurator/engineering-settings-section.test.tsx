import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { EngineeringSettingsSection } from "./engineering-settings-section";

const { get, patch } = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn() }));
vi.mock("@margaya/libs", () => ({
  client: {
    configurator: {
      ":workspaceId": { settings: { $get: get, $patch: patch } },
    },
  },
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));

afterEach(cleanup);

// The real fetcher runs here, so what reaches the API is checked.
it("saves the material number pattern, and clears it", async () => {
  let saved: string | null = null;
  const answer = () =>
    new Response(JSON.stringify({ materialNumberPattern: saved }));
  get.mockImplementation(async () => answer());
  patch.mockImplementation(async ({ json }) => {
    saved = json.materialNumberPattern;
    return answer();
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <EngineeringSettingsSection workspaceId="w1" />
    </QueryClientProvider>,
  );
  const field = () =>
    screen.findByPlaceholderText<HTMLInputElement>(/substance/);
  const save = async (value: string) => {
    fireEvent.change(await field(), { target: { value } });
    fireEvent.click(screen.getByText("configurator:actions.save"));
    await waitFor(() =>
      expect(screen.queryByText("configurator:actions.save")).toBeNull(),
    );
  };
  await save(" {substance}-{form} ");
  expect(patch).toHaveBeenLastCalledWith({
    param: { workspaceId: "w1" },
    json: { materialNumberPattern: "{substance}-{form}" },
  });
  await waitFor(async () =>
    expect((await field()).value).toBe("{substance}-{form}"),
  );
  await save("");
  expect(patch).toHaveBeenLastCalledWith({
    param: { workspaceId: "w1" },
    json: { materialNumberPattern: null },
  });
});
