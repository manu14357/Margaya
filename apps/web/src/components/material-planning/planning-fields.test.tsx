import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyPlanningActions,
  decidePlanningActions,
  inChunks,
} from "@/fetchers/planning/planning";
import { ForecastCell, ImportDialog } from "./forecast-tab";
import { AmountField } from "./item-planning-section";
import { isBadQuantity, readQuantity } from "./planning-words";

const { apply, decide, importCsv } = vi.hoisted(() => ({
  apply: vi.fn(),
  decide: vi.fn(),
  importCsv: vi.fn(),
}));

// AI help needs a workspace and an AI provider; these tests are about the import.
vi.mock("@/components/ai-people/import-match", () => ({
  ImportMatch: () => null,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@margaya/libs", async (original) => {
  // Other fetchers name their routes while loading: any of those will do.
  const anyRoute: object = new Proxy(() => undefined, {
    get: (_, key) => (key === "then" ? undefined : anyRoute),
  });
  const routes: Record<PropertyKey, unknown> = {
    planning: {
      ":workspaceId": {
        actions: { apply: { $post: apply }, decide: { $post: decide } },
        forecast: { import: { $post: importCsv } },
      },
    },
  };
  return {
    ...(await original<object>()),
    client: new Proxy(routes, {
      get: (target, key) => target[key] ?? anyRoute,
    }),
  };
});

const ids = Array.from({ length: 450 }, (_, index) => `row-${index}`);
const answer = (body: unknown, status = 200) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  document.documentElement.lang = "";
});

describe("bulk actions over 200 rows", () => {
  it("sends 450 rows as 200, 200 and 50, and joins the outcomes", async () => {
    apply.mockImplementation(async ({ json }: { json: { ids: string[] } }) =>
      answer({
        results: json.ids.map((id) => ({
          id,
          outcome: "applied",
          message: null,
          order: null,
        })),
      }),
    );
    const results = await applyPlanningActions("ws", ids);
    expect(apply.mock.calls.map(([call]) => call.json.ids.length)).toEqual([
      200, 200, 50,
    ]);
    expect(results.map((one) => one.id)).toEqual(ids);

    decide.mockImplementation(async ({ json }: { json: { ids: string[] } }) =>
      answer({ changed: json.ids.length }),
    );
    expect(await decidePlanningActions("ws", ids, "dismissed")).toEqual({
      changed: 450,
      left: 0,
      error: null,
    });
  });

  it("keeps what went through when a later request fails", async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce("first")
      .mockRejectedValueOnce(new Error("No connection"));
    const result = await inChunks(ids, send);
    expect(result.answers).toEqual(["first"]);
    expect(result.rest).toEqual(ids.slice(200));
    expect(send).toHaveBeenCalledTimes(2);
    // Nothing went through at all: the caller sees the error itself.
    await expect(
      inChunks(ids, vi.fn().mockRejectedValue(new Error("Refused"))),
    ).rejects.toThrow("Refused");
  });
});

describe("typed quantities", () => {
  it("reads a decimal comma, and refuses 1,000 where it is ambiguous", () => {
    expect(readQuantity("2,5")).toBe("2.5");
    expect(readQuantity(" 1000 ")).toBe("1000");
    expect(readQuantity("1.5")).toBe("1.5");
    expect(readQuantity("1,000")).toBeNull();
    expect(readQuantity("ten")).toBeNull();
    expect(isBadQuantity("1,000")).toBe(true);
    expect(isBadQuantity("2,")).toBe(false);
    expect(isBadQuantity("")).toBe(false);
    document.documentElement.lang = "de-DE";
    expect(readQuantity("1,000")).toBe("1.000");
  });

  it("saves 2,5 in a week of the grid and says why 1,000 is not saved", () => {
    const onSave = vi.fn();
    render(
      <ForecastCell
        label="week"
        value="4"
        consumed={null}
        disabled={false}
        onSave={onSave}
      />,
    );
    const input = screen.getByLabelText("week") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "1,000" } });
    fireEvent.blur(input);
    expect(onSave).not.toHaveBeenCalled();
    expect(input.value).toBe("1,000");
    expect(screen.getByRole("alert").textContent).toBe(
      "planning:common.quantityProblem",
    );
    fireEvent.change(input, { target: { value: "2,5" } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.blur(input);
    expect(onSave).toHaveBeenCalledWith("2.5");
  });

  it("keeps a wrong item setting on screen instead of the old value", () => {
    const onSave = vi.fn();
    const field = (whole: boolean) => (
      <AmountField
        id="amount"
        label="amount"
        value="10"
        whole={whole}
        disabled={false}
        onSave={onSave}
      />
    );
    const { rerender } = render(field(false));
    const input = screen.getByLabelText("amount") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "x5" } });
    fireEvent.blur(input);
    expect(input.value).toBe("x5");
    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.change(input, { target: { value: "12,5" } });
    fireEvent.blur(input);
    expect(onSave).toHaveBeenLastCalledWith("12.5");

    rerender(field(true));
    onSave.mockClear();
    fireEvent.change(input, { target: { value: "99" } });
    fireEvent.blur(input);
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(
      "planning:common.wholeProblem",
    );
    fireEvent.change(input, { target: { value: "8" } });
    fireEvent.blur(input);
    expect(onSave).toHaveBeenLastCalledWith("8");
  });
});

describe("importing a corrected file", () => {
  it("takes a second file of the same name", async () => {
    importCsv.mockImplementation(async () =>
      answer({
        imported: 0,
        problems: [{ line: 2, code: "quantity_invalid", value: "1,000" }],
      }),
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ImportDialog workspaceId="ws" onClose={vi.fn()} />
      </QueryClientProvider>,
    );
    const input = document.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    const cleared = vi.fn();
    Object.defineProperty(input, "value", {
      configurable: true,
      get: () => "",
      set: cleared,
    });
    const choose = async (text: string) => {
      const file = new File([text], "demand.csv", { type: "text/csv" });
      file.text = async () => text;
      await act(async () => {
        fireEvent.change(input, { target: { files: [file] } });
      });
    };
    const submit = () =>
      fireEvent.click(
        screen.getByRole("button", { name: "planning:forecast.importSubmit" }),
      );
    await choose("old");
    // Emptied, so the browser reports the same name again.
    expect(cleared).toHaveBeenLastCalledWith("");
    submit();
    await waitFor(() =>
      expect(importCsv.mock.calls[0]?.[0].json.csv).toBe("old"),
    );
    await screen.findByRole("alert");
    await choose("new");
    expect(screen.queryByRole("alert")).toBeNull();
    submit();
    await waitFor(() =>
      expect(importCsv.mock.calls[1]?.[0].json.csv).toBe("new"),
    );
  });
});
