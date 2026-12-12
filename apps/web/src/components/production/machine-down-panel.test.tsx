import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http-error";
import { MachineDownPanel } from "./machine-down-panel";

const m = vi.hoisted(() => ({
  mutate: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, values?: object) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  }),
}));
vi.mock("@/hooks/mutations/production/use-floor-mutations", () => ({
  useMarkMachineDown: () => ({ mutate: m.mutate, isPending: false }),
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: m.success, error: m.error },
}));

const onClose = vi.fn();
const show = () =>
  render(
    <MachineDownPanel
      workspaceId="w1"
      workCenterId="wc1"
      name="Saw"
      onClose={onClose}
    />,
  );
const send = () =>
  screen.getByRole("button", { name: "production:floor.down.send" });
const type = (text: string) =>
  fireEvent.change(screen.getByLabelText("production:floor.down.note"), {
    target: { value: text },
  });

beforeEach(() => {
  m.mutate.mockReset();
  m.success.mockReset();
  m.error.mockReset();
  onClose.mockReset();
});
afterEach(cleanup);

describe("marking a machine down from the floor (E-7)", () => {
  it("needs a few words on what is wrong", () => {
    show();
    expect(send()).toBeDisabled();
    type("   ");
    expect(send()).toBeDisabled();
  });

  it("sends the note with one key for every retry, then closes", () => {
    show();
    type("  Spindle noise  ");
    fireEvent.click(send());
    fireEvent.click(send());
    const [first, second] = m.mutate.mock.calls;
    expect(first[0]).toEqual(
      expect.objectContaining({ workCenterId: "wc1", note: "Spindle noise" }),
    );
    expect(second[0].key).toBe(first[0].key);
    first[1].onSuccess({ down: true, alreadyDown: false });
    expect(m.success).toHaveBeenCalledWith(
      'production:floor.down.done {"name":"Saw"}',
    );
    second[1].onSuccess({ down: true, alreadyDown: true });
    expect(m.success).toHaveBeenLastCalledWith(
      'production:floor.down.already {"name":"Saw"}',
    );
    expect(onClose).toHaveBeenCalled();
  });

  it("says why it could not tell maintenance", () => {
    show();
    type("Spindle noise");
    fireEvent.click(send());
    m.mutate.mock.calls[0][1].onError(new HttpError(409, "No request project"));
    expect(m.error).toHaveBeenCalledWith("production:floor.down.noProject");
    m.mutate.mock.calls[0][1].onError(new Error("offline"));
    expect(m.error).toHaveBeenLastCalledWith("production:floor.down.failed");
    expect(onClose).not.toHaveBeenCalled();
  });
});
