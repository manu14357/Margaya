import { beforeEach, describe, expect, it, vi } from "vitest";

const { getSession, handleUnauthorized } = vi.hoisted(() => ({
  getSession: vi.fn(),
  handleUnauthorized: vi.fn(),
}));
vi.mock("./auth-client", () => ({ authClient: { getSession } }));
vi.mock("./http-error", () => ({ handleUnauthorized }));

import { SESSION_ENDED_CLOSE_CODE, stillSignedIn } from "./realtime-session";

beforeEach(() => {
  getSession.mockReset();
  handleUnauthorized.mockReset();
});

describe("stillSignedIn", () => {
  it("matches the API's close code", () => {
    expect(SESSION_ENDED_CLOSE_CODE).toBe(4401);
  });

  it("sends a signed-out tab to the sign-in page", async () => {
    getSession.mockResolvedValue({ data: null, error: null });
    expect(await stillSignedIn()).toBe(false);
    expect(handleUnauthorized).toHaveBeenCalledOnce();
  });

  it("lets the socket reconnect when a session still holds", async () => {
    getSession.mockResolvedValue({
      data: { user: { id: "user-a" }, session: { id: "new" } },
      error: null,
    });
    expect(await stillSignedIn()).toBe(true);
    expect(handleUnauthorized).not.toHaveBeenCalled();
  });

  it("signs nobody out when the server could not be asked", async () => {
    getSession.mockResolvedValueOnce({ data: null, error: { status: 500 } });
    expect(await stillSignedIn()).toBe(true);
    getSession.mockRejectedValueOnce(new Error("offline"));
    expect(await stillSignedIn()).toBe(true);
    expect(handleUnauthorized).not.toHaveBeenCalled();
  });

  it("asks once for sockets that close together, and again later", async () => {
    getSession.mockResolvedValue({ data: null, error: null });
    const [first, second] = await Promise.all([
      stillSignedIn(),
      stillSignedIn(),
    ]);
    expect([first, second]).toEqual([false, false]);
    expect(getSession).toHaveBeenCalledOnce();
    expect(handleUnauthorized).toHaveBeenCalledOnce();

    await stillSignedIn();
    expect(getSession).toHaveBeenCalledTimes(2);
  });
});
