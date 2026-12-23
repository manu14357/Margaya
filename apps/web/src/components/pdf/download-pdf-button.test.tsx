import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http-error";
import { DownloadPdfButton } from "./download-pdf-button";

const m = vi.hoisted(() => ({
  download: vi.fn(),
  save: vi.fn(),
  toast: { loading: vi.fn(() => "t1"), dismiss: vi.fn(), error: vi.fn() },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "de-DE" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/fetchers/pdf/record-pdf", () => ({ downloadRecordPdf: m.download }));
vi.mock("@/lib/save-file", () => ({ saveFile: m.save }));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));

const props = {
  workspaceId: "w1",
  recordType: "item",
  recordId: "i1",
  document: "sheet",
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("DownloadPdfButton", () => {
  it("downloads the document in the reader's language", async () => {
    const blob = new Blob(["%PDF-"]);
    m.download.mockResolvedValue({ blob, fileName: "item-IT-1.pdf" });
    render(<DownloadPdfButton {...props} />);
    fireEvent.click(
      screen.getByRole("button", { name: "pdf:ui.documents.sheet" }),
    );
    await waitFor(() =>
      expect(m.save).toHaveBeenCalledWith(blob, "item-IT-1.pdf"),
    );
    expect(m.download).toHaveBeenCalledWith({ ...props, locale: "de-DE" });
    expect(m.toast.dismiss).toHaveBeenCalledWith("t1");
  });

  it("explains a refused document", async () => {
    m.download.mockRejectedValue(new HttpError(403, "Forbidden"));
    render(<DownloadPdfButton {...props} document="bom" />);
    fireEvent.click(
      screen.getByRole("button", { name: "pdf:ui.documents.bom" }),
    );
    await waitFor(() =>
      expect(m.toast.error).toHaveBeenCalledWith("pdf:ui.forbidden"),
    );
    expect(m.save).not.toHaveBeenCalled();
  });

  it("reports other failures", async () => {
    m.download.mockRejectedValue(new Error("network"));
    render(<DownloadPdfButton {...props} document="unknown" />);
    fireEvent.click(screen.getByRole("button", { name: "pdf:ui.download" }));
    await waitFor(() =>
      expect(m.toast.error).toHaveBeenCalledWith("pdf:ui.error"),
    );
  });
});
