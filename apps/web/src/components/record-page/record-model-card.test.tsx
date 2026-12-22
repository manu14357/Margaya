import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  RecordFile,
  RecordFileModel,
} from "@/fetchers/record-file/record-files";
import { RecordModelCard } from "./record-model-card";

const m = vi.hoisted(() => ({
  files: { data: undefined as unknown },
  viewer: vi.fn(),
  upload: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  convert: vi.fn(),
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US" },
  }),
}));
vi.mock("@margaya/file-preview", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@margaya/file-preview")>()),
  ModelViewer: (props: { source: { name: string } }) => {
    m.viewer(props);
    return <div data-testid="viewer">{props.source.name}</div>;
  },
}));
vi.mock("@/hooks/queries/record-file/use-record-services", () => ({
  useRecordFiles: () => m.files,
}));
vi.mock("@/hooks/mutations/record-file/use-record-service-mutations", () => ({
  useUploadRecordFile: () => ({ mutateAsync: m.upload }),
  useUpdateRecordFile: () => ({ mutateAsync: m.update }),
  useDeleteRecordFile: () => ({
    mutate: m.remove,
    mutateAsync: m.remove,
    isPending: false,
  }),
  useConvertRecordFileModel: () => ({ mutate: m.convert, isPending: false }),
}));
vi.mock("./use-record-thumbnail", () => ({
  useSaveRecordThumbnail: () => vi.fn(),
}));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));

const model = (over: Partial<RecordFileModel> = {}): RecordFileModel => ({
  status: "ready",
  reason: null,
  webUrl: "http://localhost:3000/api/workspace/w1/record-files/f1/model?v=1",
  webSize: 100,
  posterUrl: "http://localhost:3000/api/workspace/w1/record-files/f1/poster",
  size: [10, 20, 30],
  area: 2200,
  volume: 6000,
  triangles: 12,
  parts: 1,
  geometry: null,
  ...over,
});

const file = (over: Partial<RecordFile> = {}): RecordFile =>
  ({
    id: "f1",
    recordType: "item",
    recordId: "it1",
    fileName: "bracket.step",
    mimeType: "application/octet-stream",
    size: 2048,
    kind: "file",
    url: "http://localhost:3000/api/workspace/w1/record-files/f1",
    model: model(),
    role: "model",
    revisionLabel: "B",
    released: false,
    releasedAt: null,
    readRoles: ["admin"],
    writeRoles: [],
    canEdit: true,
    createdBy: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    ...over,
  }) as RecordFile;

function show(files: RecordFile[], canEdit = true) {
  m.files = {
    data: {
      files,
      canEdit,
      maxFiles: 200,
      maxBytes: 1024 * 1024,
      maxModelBytes: 1000,
    },
  };
  return render(
    <RecordModelCard workspaceId="w1" recordType="item" recordId="it1" />,
  );
}
const pick = (...files: File[]) =>
  fireEvent.change(screen.getByTestId("record-model-input"), {
    target: { files },
  });
const viewer = () => m.viewer.mock.calls.at(-1)?.[0];

beforeEach(() => {
  for (const mock of [m.viewer, m.upload, m.update, m.remove, m.convert]) {
    mock.mockReset();
  }
  for (const mock of Object.values(m.toast)) mock.mockReset();
  m.update.mockResolvedValue({});
  m.remove.mockResolvedValue({});
});
afterEach(cleanup);

describe("RecordModelCard", () => {
  it("shows nothing to a reader of a record without a model", () => {
    const { container } = show([file({ fileName: "a.pdf" })], false);
    expect(container.innerHTML).toBe("");
  });

  it("invites a file when the record has none", () => {
    show([file({ kind: "thumbnail", fileName: "t.png" })]);
    expect(screen.getByTestId("record-model-empty")).toBeTruthy();
    expect(screen.queryByTestId("viewer")).toBeNull();
  });

  it("shows the converted model with its poster and measurements", () => {
    show([file()]);
    expect(viewer()).toMatchObject({
      preparing: false,
      poster: expect.stringContaining("/poster"),
      measures: { size: [10, 20, 30], area: 2200, volume: 6000 },
      source: { webModel: { url: expect.stringContaining("/model?v=1") } },
    });
    expect(screen.getByText(/recordFiles:model.sizes /)).toBeTruthy();
  });

  it("opens the original while there is no web model, and says why", () => {
    show([
      file({
        model: model({
          status: "failed",
          reason: "timeout",
          webUrl: null,
          webSize: null,
          posterUrl: null,
          size: null,
        }),
      }),
    ]);
    expect(viewer().source.webModel).toBeUndefined();
    expect(viewer().source.url).toContain("/record-files/f1");
    expect(screen.getByText("recordFiles:model.reasons.timeout")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "recordFiles:model.retry" }),
    );
    expect(m.convert.mock.calls[0]?.[0]).toBe("f1");
  });

  it("starts with the newest model that can be shown", () => {
    show([
      file({ id: "old", fileName: "old.stl" }),
      file({
        id: "good",
        fileName: "good.stl",
        createdAt: "2026-12-03T00:00:00.000Z",
      }),
      file({
        id: "bad",
        fileName: "bad.stl",
        createdAt: "2026-12-05T00:00:00.000Z",
        model: model({ status: "failed", reason: "unreadable" }),
      }),
    ]);
    expect(screen.getByTestId("viewer").textContent).toBe("good.stl");
    expect(
      screen.getByRole("combobox", { name: "recordFiles:model.pick" }),
    ).toBeTruthy();
  });

  it("gives readers the model without the controls that change it", () => {
    show([file()], false);
    expect(screen.getByTestId("viewer")).toBeTruthy();
    expect(screen.queryByTestId("record-model-input")).toBeNull();
    expect(viewer().onCaptureThumbnail).toBeUndefined();
  });

  it("refuses what isn't a model or is too large", async () => {
    show([]);
    pick(new File(["x"], "notes.txt"));
    expect(m.toast.error).toHaveBeenCalledWith(
      'recordFiles:model.notModel {"name":"notes.txt"}',
    );
    pick(new File(["x".repeat(1001)], "big.stl"));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "common:uploads.tooLarge",
    );
    expect(m.upload).not.toHaveBeenCalled();
  });

  it("shows progress, keeps a failed upload and tries it again", async () => {
    show([]);
    let fail: (error: Error) => void = () => undefined;
    m.upload.mockImplementationOnce(
      ({ onProgress }: { onProgress: (sent: number) => void }) => {
        onProgress(2);
        return new Promise((_resolve, reject) => {
          fail = reject;
        });
      },
    );
    pick(new File(["abcd"], "a.stl"));
    expect(
      await screen.findByText('recordFiles:model.progress {"percent":50}'),
    ).toBeTruthy();
    fail(new Error("no"));
    await screen.findByRole("alert");
    m.upload.mockResolvedValueOnce(file({ id: "new" }));
    fireEvent.click(
      screen.getByRole("button", { name: "recordFiles:model.retry" }),
    );
    await waitFor(() =>
      expect(m.toast.success).toHaveBeenCalledWith("recordFiles:model.added"),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(m.remove).not.toHaveBeenCalled();
  });

  it("gives a replacement the old file's restrictions, then removes it", async () => {
    show([file()]);
    fireEvent.click(
      screen.getByRole("button", { name: "recordFiles:model.actions" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "recordFiles:model.replace",
      }),
    );
    m.upload.mockResolvedValueOnce(file({ id: "new" }));
    pick(new File(["abcd"], "b.stl"));
    await waitFor(() => expect(m.remove).toHaveBeenCalledWith("f1"));
    expect(m.update).toHaveBeenCalledWith({
      fileId: "new",
      patch: {
        role: "model",
        revisionLabel: "B",
        readRoles: ["admin"],
        writeRoles: [],
      },
    });
  });

  it("takes a replacement back when its restrictions can't be set", async () => {
    show([file()]);
    fireEvent.click(
      screen.getByRole("button", { name: "recordFiles:model.actions" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "recordFiles:model.replace",
      }),
    );
    m.upload.mockResolvedValueOnce(file({ id: "new" }));
    m.update.mockRejectedValueOnce(new Error("no"));
    pick(new File(["abcd"], "b.stl"));
    await screen.findByRole("alert");
    expect(m.remove).toHaveBeenCalledTimes(1);
    expect(m.remove).toHaveBeenCalledWith("new");
  });
});
