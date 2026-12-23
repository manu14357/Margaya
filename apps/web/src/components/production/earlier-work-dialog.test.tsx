import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type {
  WorkOrder,
  WorkOrderOperation,
} from "@/fetchers/production/work-orders";
import { HttpError } from "@/lib/http-error";
import { EarlierWorkDialog, timesProblem } from "./earlier-work-dialog";

const m = vi.hoisted(() => ({
  send: vi.fn(),
  floor: undefined as unknown,
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("react-i18next", async (original) => ({
  ...(await original<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en" },
  }),
}));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@/hooks/mutations/production/use-floor-mutations", () => ({
  useEnterEarlierWork: () => ({ mutateAsync: m.send, isPending: false }),
}));
vi.mock("@/hooks/queries/production/use-floor", () => ({
  useFloorOperation: () => ({ data: m.floor }),
}));
vi.mock("@/hooks/queries/production/use-work-orders", () => ({
  useProductionReasons: () => ({
    data: [{ id: "r1", name: "Bent", active: true }],
  }),
}));
vi.mock(
  "@/hooks/queries/workspace-users/use-get-active-workspace-users",
  () => ({
    useGetActiveWorkspaceUsers: () => ({
      data: { members: [{ userId: "u1", user: { name: "Olga" } }] },
    }),
  }),
);
vi.mock("./floor-ui", () => ({
  useDescribeFloorProblem: () => (one: { message: string }) => one.message,
}));

const order = {
  id: "o1",
  number: "WO-1",
  item: { unit: "EA", decimals: 0 },
  task: { id: "t1" },
} as unknown as WorkOrder;
const operation = {
  id: "op1",
  name: "Cut",
  assignee: { id: "u1", name: "Olga" },
  workCenter: { id: "w1", name: "Saw" },
  goodQuantity: "0",
  targetQuantity: "10",
} as unknown as WorkOrderOperation;

const E = "production:orders.earlier";
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const save = () =>
  screen.getByRole("button", { name: `${E}.submit` }) as HTMLButtonElement;

beforeEach(() => {
  m.floor = undefined;
  m.send.mockReset().mockResolvedValue({ orderStatus: "in_progress" });
});
afterEach(cleanup);

const open = (onClose = vi.fn()) => {
  render(
    <EarlierWorkDialog
      workspaceId="ws"
      order={order}
      operation={operation}
      onClose={onClose}
    />,
  );
  return onClose;
};

it("sends who, when and how many, with a new key after a refusal", async () => {
  const onClose = open();
  expect(save().disabled).toBe(true);
  type(`${E}.from`, "2026-01-05T06:00");
  // The end starts on the same day; an end before the start is said at once.
  expect((screen.getByLabelText(`${E}.to`) as HTMLInputElement).value).toBe(
    "2026-01-05T06:00",
  );
  vi.setSystemTime(new Date("2026-01-08T12:00:00Z"));
  type(`${E}.to`, "2026-01-05T14:00");
  type("production:floor.report.good", "8");
  m.send.mockRejectedValueOnce(new HttpError(409, "This week is approved"));
  fireEvent.click(save());
  expect(await screen.findByText("This week is approved")).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(save());
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  const [first, second] = m.send.mock.calls.map(([sent]) => sent);
  expect(first.key).not.toBe(second.key);
  expect(second).toMatchObject({
    operationId: "op1",
    input: {
      userId: "u1",
      kind: "labour",
      start: new Date("2026-01-05T06:00").toISOString(),
      end: new Date("2026-01-05T14:00").toISOString(),
      good: "8",
      finish: false,
    },
  });
  vi.useRealTimers();
});

it("wants a reason for scrap", () => {
  open();
  vi.setSystemTime(new Date("2026-01-08T12:00:00Z"));
  type(`${E}.from`, "2026-01-05T06:00");
  type(`${E}.to`, "2026-01-05T14:00");
  type("production:floor.report.scrap", "1");
  expect(save().disabled).toBe(true);
  type("production:orders.sendBack.note", "Bent on the clamp");
  expect(save().disabled).toBe(false);
  vi.useRealTimers();
});

it("knows times that can't be right", () => {
  const now = Date.parse("2026-01-08T12:00:00Z");
  const check = (start: string, end: string) => timesProblem(start, end, now);
  expect(check("2026-01-05T06:00Z", "2026-01-05T06:00Z")).toBe("order");
  expect(check("2026-01-08T06:00Z", "2026-01-08T13:00Z")).toBe("future");
  expect(check("2026-01-05T06:00Z", "2026-01-06T07:00Z")).toBe("long");
  expect(check("2025-09-05T06:00Z", "2025-09-05T07:00Z")).toBe("old");
  // A night shift is one stretch.
  expect(check("2026-01-05T22:00Z", "2026-01-06T06:00Z")).toBeNull();
});
