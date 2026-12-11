import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QrLabel } from "@/lib/qr/targets";
import { LabelSheetDialog } from "./label-sheet-dialog";

const saveFile = vi.hoisted(() => vi.fn());
vi.mock("@/lib/save-file", () => ({ saveFile }));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options && "count" in options ? `${key}:${options.count}` : key,
  }),
}));

const labels: QrLabel[] = [
  { id: "form", url: "https://m.example/request-form/a", title: "Plain form" },
  {
    id: "p1",
    url: "https://m.example/request-form/a?preset=p1",
    title: "Press 4",
  },
  {
    id: "p2",
    url: "https://m.example/request-form/a?preset=p2",
    title: "Dock 2",
  },
];

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function renderDialog(props: Partial<Parameters<typeof LabelSheetDialog>[0]>) {
  return render(
    <LabelSheetDialog
      labels={labels}
      open
      onOpenChange={() => {}}
      {...props}
    />,
  );
}

describe("LabelSheetDialog", () => {
  it("starts with the caller's choice and counts labels and sheets", () => {
    renderDialog({ initialSelectedIds: ["p1", "p2"] });

    const boxes = screen.getAllByRole("checkbox");
    expect(boxes.map((box) => box.getAttribute("aria-checked"))).toEqual([
      "false",
      "true",
      "true",
    ]);
    expect(screen.getByText(/common:qr\.sheet\.labelCount:2/)).toBeTruthy();
    expect(screen.getByText(/common:qr\.sheet\.sheetCount:1/)).toBeTruthy();
  });

  it("counts copies and keeps the person's ticks", () => {
    renderDialog({});

    fireEvent.click(screen.getAllByRole("checkbox")[0] as HTMLElement);
    fireEvent.change(screen.getByLabelText("common:qr.sheet.copies"), {
      target: { value: "12" },
    });

    // Two codes, 12 copies each, on a 21-label sheet: 24 labels, 2 sheets.
    expect(screen.getByText(/labelCount:24/)).toBeTruthy();
    expect(screen.getByText(/sheetCount:2/)).toBeTruthy();
  });

  it("can't print with nothing chosen", () => {
    renderDialog({ initialSelectedIds: [] });

    expect(screen.getByText(/labelCount:0/)).toBeTruthy();
    const print = screen.getByRole("button", {
      name: "common:qr.sheet.print",
    });
    expect(print.hasAttribute("disabled")).toBe(true);
  });

  it("mounts the printable sheet and opens the print dialog", () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    renderDialog({ initialSelectedIds: ["p1"] });

    fireEvent.click(
      screen.getByRole("button", { name: "common:qr.sheet.print" }),
    );
    act(() => {
      vi.advanceTimersByTime(60);
    });

    expect(print).toHaveBeenCalledOnce();
    const sheet = document.querySelector('[data-slot="qr-label-sheet"]');
    expect(sheet).toBeTruthy();
    expect(sheet?.textContent).toContain("Press 4");
    expect(sheet?.querySelectorAll('[role="img"]')).toHaveLength(1);

    act(() => {
      window.dispatchEvent(new Event("afterprint"));
    });
    expect(document.querySelector('[data-slot="qr-label-sheet"]')).toBeNull();
  });

  it("saves a file for a label printer instead of printing", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    renderDialog({ initialSelectedIds: ["p1", "p2"] });

    fireEvent.click(screen.getByLabelText("common:qr.sheet.sheet"));
    const option = await screen.findByRole("option", {
      name: "common:qr.sheet.sizes.roll-50x25-203",
    });
    fireEvent.pointerDown(option);
    fireEvent.click(option);

    const save = await screen.findByRole("button", {
      name: "common:qr.sheet.downloadFile",
    });
    expect(screen.queryByLabelText("common:qr.sheet.skip")).toBeNull();
    expect(screen.queryByText(/sheetCount/)).toBeNull();
    fireEvent.click(save);

    expect(print).not.toHaveBeenCalled();
    expect(saveFile).toHaveBeenCalledOnce();
    const [blob, name] = saveFile.mock.calls[0] as [Blob, string];
    expect(name).toBe("labels.zpl");
    expect(blob.size).toBeGreaterThan(100);
  });

  it("says when there are no codes to choose from", () => {
    renderDialog({ labels: [] });
    expect(screen.getByText("common:qr.sheet.empty")).toBeTruthy();
  });
});
