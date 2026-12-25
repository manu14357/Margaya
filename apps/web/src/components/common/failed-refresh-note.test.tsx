import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http-error";
import queryClient from "@/query-client";
import { FailedRefreshNote } from "./failed-refresh-note";

const m = vi.hoisted(() => ({
  load: vi.fn(),
  tasks: { enabled: true, online: true },
}));
vi.mock("@sentry/react", () => ({ captureException: vi.fn() }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/lib/offline-tasks/runtime", () => ({
  useOfflineTasks: () => m.tasks,
}));

function List() {
  const list = useQuery({ queryKey: ["l"], queryFn: m.load, retry: false });
  if (list.isError) return <p>error box</p>;
  return <p>{list.data as string}</p>;
}

afterEach(() => {
  cleanup();
  queryClient.clear();
  m.tasks = { enabled: true, online: true };
});

async function failRefresh() {
  m.load.mockReset().mockResolvedValueOnce("old rows");
  m.load.mockRejectedValueOnce(new HttpError(500, "No"));
  const page = (
    <QueryClientProvider client={queryClient}>
      <FailedRefreshNote />
      <List />
    </QueryClientProvider>
  );
  const view = render(page);
  await screen.findByText("old rows");
  await act(() => queryClient.invalidateQueries({ queryKey: ["l"] }));
  return { ...view, page };
}

it("says that the rows on screen are old, until trying again works", async () => {
  await failRefresh();
  await screen.findByText("common:states.refreshFailed.title");
  expect(screen.getByText("old rows")).toBeTruthy();
  m.load.mockResolvedValueOnce("new rows");
  fireEvent.click(
    screen.getByRole("button", { name: "common:states.refreshFailed.retry" }),
  );
  await screen.findByText("new rows");
  await waitFor(() =>
    expect(screen.queryByText("common:states.refreshFailed.title")).toBeNull(),
  );
});

it("leaves it to the offline note while the server is out of reach", async () => {
  const { rerender, page } = await failRefresh();
  await screen.findByText("common:states.refreshFailed.title");
  m.tasks = { enabled: true, online: false };
  rerender(<div>{page}</div>);
  await screen.findByText("old rows");
  expect(screen.queryByText("common:states.refreshFailed.title")).toBeNull();
});
