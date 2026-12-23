import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http-error";
import {
  CONTEXT_MESSAGE,
  EXTENSION_SANDBOX,
  ExtensionFrame,
  TOKEN_REQUEST_MESSAGE,
} from "./extension-frame";

const mocks = vi.hoisted(() => ({ launch: vi.fn() }));

vi.mock("@/fetchers/workspace-extension/extensions", () => ({
  launchExtension: mocks.launch,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const LAUNCH = {
  url: "https://apps.example.test/handover",
  origin: "https://apps.example.test",
  token: "head.body.sig",
  expiresAt: "2026-12-12T10:05:00.000Z",
};

function renderFrame() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ExtensionFrame
        workspaceId="ws"
        extension={{ id: "ext1", name: "XN Handover" }}
        context={{ projectId: "p1" }}
      />
    </QueryClientProvider>,
  );
}

async function frame() {
  return (await screen.findByTitle(
    "settings:extensions.frame.title",
  )) as HTMLIFrameElement;
}

describe("ExtensionFrame", () => {
  it("opens the page sandboxed, with the token kept out of the address", async () => {
    mocks.launch.mockResolvedValue(LAUNCH);
    renderFrame();
    const iframe = await frame();
    expect(mocks.launch).toHaveBeenCalledWith("ws", "ext1", {
      projectId: "p1",
      taskId: undefined,
    });
    expect(iframe.getAttribute("src")).toBe(LAUNCH.url);
    expect(iframe.getAttribute("sandbox")).toBe(EXTENSION_SANDBOX);
    expect(iframe.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(iframe.getAttribute("src")).not.toContain(LAUNCH.token);
  });

  it("posts the token only to the extension's own origin once it loads", async () => {
    mocks.launch.mockResolvedValue(LAUNCH);
    renderFrame();
    const iframe = await frame();
    const target = iframe.contentWindow as Window;
    const post = vi.spyOn(target, "postMessage").mockImplementation(() => {});
    fireEvent.load(iframe);
    expect(post).toHaveBeenCalledWith(
      {
        type: CONTEXT_MESSAGE,
        token: LAUNCH.token,
        expiresAt: LAUNCH.expiresAt,
      },
      LAUNCH.origin,
    );
  });

  it("answers a token request from the frame, and ignores other senders", async () => {
    mocks.launch
      .mockResolvedValueOnce(LAUNCH)
      .mockResolvedValueOnce({ ...LAUNCH, token: "fresh" });
    renderFrame();
    const iframe = await frame();
    const target = iframe.contentWindow as Window;
    const post = vi.spyOn(target, "postMessage").mockImplementation(() => {});

    // Wrong origin, and a sender that isn't the frame: ignored.
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { type: TOKEN_REQUEST_MESSAGE },
        origin: "https://evil.example.test",
        source: target,
      }),
    );
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { type: TOKEN_REQUEST_MESSAGE },
        origin: LAUNCH.origin,
        source: window,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.launch).toHaveBeenCalledTimes(1);

    window.dispatchEvent(
      new MessageEvent("message", {
        data: { type: TOKEN_REQUEST_MESSAGE },
        origin: LAUNCH.origin,
        source: target,
      }),
    );
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        expect.objectContaining({ token: "fresh" }),
        LAUNCH.origin,
      ),
    );
  });

  it("keeps the open page when a new token can't be had", async () => {
    mocks.launch
      .mockResolvedValueOnce(LAUNCH)
      .mockRejectedValueOnce(new HttpError(500, "off"));
    renderFrame();
    const iframe = await frame();
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { type: TOKEN_REQUEST_MESSAGE },
        origin: LAUNCH.origin,
        source: iframe.contentWindow,
      }),
    );
    await waitFor(() => expect(mocks.launch).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await frame()).toBe(iframe);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says so when this server's page policy keeps the address out", async () => {
    mocks.launch.mockResolvedValue(LAUNCH);
    renderFrame();
    await frame();
    const refuse = (effectiveDirective: string, blockedURI: string) =>
      fireEvent(
        document,
        Object.assign(new Event("securitypolicyviolation"), {
          effectiveDirective,
          blockedURI,
        }),
      );
    refuse("img-src", LAUNCH.url);
    refuse("frame-src", "https://other.example.test/x");
    expect(screen.queryByRole("alert")).toBeNull();
    refuse("frame-src", LAUNCH.url);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "settings:extensions.frame.blocked",
    );
    expect(screen.queryByTitle("settings:extensions.frame.title")).toBeNull();
  });

  it("says the extension is unavailable when it is off or not for you", async () => {
    mocks.launch.mockRejectedValue(new HttpError(404, "Not found"));
    renderFrame();
    expect(
      await screen.findByText("settings:extensions.frame.unavailable"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
