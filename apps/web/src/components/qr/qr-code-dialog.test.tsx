import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QrCodeDialog } from "./qr-code-dialog";

const mocks = vi.hoisted(() => ({
  saveFile: vi.fn(),
  copy: vi.fn(async () => true),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options && "title" in options ? `${key}:${options.title}` : key,
  }),
}));
vi.mock("@/lib/generate-link", () => ({
  generateLink: (path = "") => `https://margaya.example${path}`,
}));
vi.mock("@/lib/save-file", () => ({ saveFile: mocks.saveFile }));
vi.mock("@/lib/copy-to-clipboard", () => ({ copyToClipboard: mocks.copy }));
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.success, error: mocks.error },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("QrCodeDialog", () => {
  it("shows the code, the link and the task key", () => {
    render(
      <QrCodeDialog
        open
        onOpenChange={() => {}}
        target={{
          kind: "task",
          url: "https://margaya.example/t/WEB-6",
          title: "Replace belt",
          taskKey: "WEB-6",
        }}
      />,
    );

    expect(
      screen.getByRole("img", { name: "common:qr.codeAlt:Replace belt" }),
    ).toBeTruthy();
    expect(screen.getByText("https://margaya.example/t/WEB-6")).toBeTruthy();
    expect(screen.getByText("WEB-6")).toBeTruthy();
    expect(screen.getByText("common:qr.description")).toBeTruthy();
  });

  it("builds a form's link on this server and explains it is public", () => {
    render(
      <QrCodeDialog
        open
        onOpenChange={() => {}}
        target={{
          kind: "intake-form",
          path: "/request-form/abc?preset=p1",
          title: "Line 3",
        }}
      />,
    );

    expect(
      screen.getByText("https://margaya.example/request-form/abc?preset=p1"),
    ).toBeTruthy();
    expect(screen.getByText("common:qr.formDescription")).toBeTruthy();
  });

  it("copies the link and downloads an SVG named after the title", async () => {
    render(
      <QrCodeDialog
        open
        onOpenChange={() => {}}
        target={{ kind: "view", path: "/w/views/v1", title: "Night shift" }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "common:qr.copyLink" }));
    await waitFor(() =>
      expect(mocks.copy).toHaveBeenCalledWith(
        "https://margaya.example/w/views/v1",
      ),
    );
    await waitFor(() =>
      expect(mocks.success).toHaveBeenCalledWith("common:qr.linkCopied"),
    );

    fireEvent.click(screen.getByText("common:qr.downloadSvg"));
    await waitFor(() => expect(mocks.saveFile).toHaveBeenCalledOnce());
    const [blob, name] = mocks.saveFile.mock.calls[0] as [Blob, string];
    expect(name).toBe("night-shift.svg");
    expect(blob.type).toBe("image/svg+xml");
  });

  it("says so when a PNG can't be drawn", async () => {
    render(
      <QrCodeDialog
        open
        onOpenChange={() => {}}
        target={{ kind: "view", path: "/v", title: "V" }}
      />,
    );

    // jsdom has no canvas drawing context.
    fireEvent.click(screen.getByText("common:qr.downloadPng"));
    await waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith("common:qr.downloadFailed"),
    );
    expect(mocks.saveFile).not.toHaveBeenCalled();
  });

  it("replaces itself with the label sheet for this one code", async () => {
    const onOpenChange = vi.fn();
    const { rerender } = render(
      <QrCodeDialog
        open
        onOpenChange={onOpenChange}
        target={{ kind: "view", path: "/v", title: "Dock 2" }}
      />,
    );

    fireEvent.click(screen.getByText("common:qr.printLabel"));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(await screen.findByText("common:qr.sheet.title")).toBeTruthy();
    expect(screen.getAllByText("Dock 2").length).toBeGreaterThan(0);

    // A caller that drops the target on close keeps the sheet open.
    rerender(
      <QrCodeDialog open={false} onOpenChange={onOpenChange} target={null} />,
    );
    expect(screen.getByText("common:qr.sheet.title")).toBeTruthy();
    expect(
      screen.queryByRole("img", { name: "common:qr.codeAlt:Dock 2" }),
    ).toBeNull();
  });

  it("renders nothing without a target", () => {
    const { container } = render(
      <QrCodeDialog open onOpenChange={() => {}} target={null} />,
    );
    expect(container.innerHTML).toBe("");
  });
});
