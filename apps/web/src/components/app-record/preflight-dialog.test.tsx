import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http-error";

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { PreflightDialog, usePreflight } from "./preflight-dialog";

afterEach(cleanup);

const warning = new HttpError(
  409,
  JSON.stringify({
    code: "PREFLIGHT_WARNINGS",
    message: "Check first",
    problems: [
      { code: "low_stock", severity: "warn", message: "Not enough stock" },
    ],
  }),
);

/** A caller the way screens write them: what happens comes after `run`. */
function Caller({
  send,
  log,
}: {
  send: (codes: string[]) => Promise<string>;
  log: (entry: string) => void;
}) {
  const preflight = usePreflight<string>();
  const post = async () => {
    try {
      const result = await preflight.run(send);
      log(result ? `toast ${result}` : "nothing");
    } catch (error) {
      log(`error ${(error as Error).message}`);
    }
  };
  return (
    <>
      <button type="button" onClick={() => void post()}>
        post
      </button>
      <PreflightDialog {...preflight.dialogProps} />
    </>
  );
}

const start = async (send: (codes: string[]) => Promise<string>) => {
  const log = vi.fn();
  render(<Caller send={send} log={log} />);
  await act(async () => fireEvent.click(screen.getByText("post")));
  return log;
};
const click = (name: string) =>
  act(async () => fireEvent.click(await screen.findByText(name)));

describe("usePreflight", () => {
  it("gives the caller the result after the warnings were acknowledged", async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(warning)
      .mockResolvedValueOnce("posted");
    const log = await start(send);
    expect(screen.getByText("Not enough stock")).toBeTruthy();
    expect(log).not.toHaveBeenCalled();
    await click("records:preflight.acknowledge");
    expect(send).toHaveBeenLastCalledWith(["low_stock"]);
    expect(log.mock.calls).toEqual([["toast posted"]]);
  });

  it("gives the caller a failure after the warnings were acknowledged", async () => {
    const log = await start(
      vi
        .fn()
        .mockRejectedValueOnce(warning)
        .mockRejectedValueOnce(new Error("offline")),
    );
    await click("records:preflight.acknowledge");
    expect(log.mock.calls).toEqual([["error offline"]]);
  });

  it("answers nothing when the person closes the dialog", async () => {
    const send = vi.fn().mockRejectedValue(warning);
    const log = await start(send);
    await click("records:preflight.cancel");
    expect(log.mock.calls).toEqual([["nothing"]]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("passes other failures on at once", async () => {
    const log = await start(vi.fn().mockRejectedValue(new Error("offline")));
    expect(log.mock.calls).toEqual([["error offline"]]);
  });
});
