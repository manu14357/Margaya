import { afterEach, describe, expect, it, vi } from "vitest";
import {
  forgetPortalToken,
  portalToken,
  signInToPortal,
} from "./supplier-portal-public";

const m = vi.hoisted(() => ({ signIn: vi.fn() }));
vi.mock("@margaya/libs", () => ({
  client: {
    "public-supplier": { portal: { "sign-in": { $post: m.signIn } } },
  },
}));

const session = (token: string) =>
  new Response(
    JSON.stringify({
      session: { token, expiresAt: "2027-01-01" },
      choices: null,
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );

afterEach(() => {
  vi.restoreAllMocks();
  forgetPortalToken();
});

describe("the supplier portal's token", () => {
  it("lasts the page when the browser refuses storage", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    m.signIn.mockResolvedValue(session("T1"));
    await signInToPortal({ email: "a@b.example", password: "x" });
    expect(portalToken()).toBe("T1");
    forgetPortalToken();
    expect(portalToken()).toBeNull();
  });

  it("is gone here too once another tab signs out", async () => {
    m.signIn.mockResolvedValue(session("T2"));
    await signInToPortal({ email: "a@b.example", password: "x" });
    expect(portalToken()).toBe("T2");
    window.localStorage.clear();
    expect(portalToken()).toBeNull();
  });
});
