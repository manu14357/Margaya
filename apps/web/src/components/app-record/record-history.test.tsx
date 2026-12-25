import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import RecordHistory from "./record-history";

const { state, saved, toastError } = vi.hoisted(() => ({
  toastError: vi.fn(),
  state: {
    events: [] as unknown[],
    older: [] as unknown[],
    refreshError: null as Error | null,
  },
  saved: [] as { name: string; text: string }[],
}));

vi.mock("@/lib/analytics/export", () => ({
  downloadCsv: (name: string, text: string) => saved.push({ name, text }),
}));

vi.mock("@/lib/toast", () => ({ toast: { error: toastError } }));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US" },
  }),
}));
vi.mock("@/hooks/queries/app-record/use-app-record", () => ({
  useRecordHistory: () => ({
    isLoading: false,
    isError: false,
    hasNextPage: false,
    data: { pages: [{ events: state.events, nextCursor: null }] },
    // The download reads from the first page again, then every older one.
    refetch: async () => ({
      error: state.refreshError,
      data: {
        pages: [
          {
            events: state.events,
            nextCursor: state.older.length > 0 ? "older" : null,
          },
        ],
      },
    }),
    fetchNextPage: async () => ({
      data: {
        pages: [
          { events: state.events, nextCursor: "older" },
          { events: state.older, nextCursor: null },
        ],
      },
    }),
  }),
}));

const actor = { id: "u1", name: "Quinn Ashford", image: null };
const at = "2026-12-09T09:46:14.867Z";

describe("RecordHistory", () => {
  afterEach(cleanup);

  it("downloads every page as CSV, with the sentences on screen", async () => {
    saved.length = 0;
    state.events = [
      {
        id: "e2",
        action: "updated",
        changes: { name: { from: "Bolt", to: "Bolt, M8" } },
        createdAt: at,
        actor,
      },
    ];
    state.older = [
      { id: "e1", action: "created", changes: {}, createdAt: at, actor: null },
    ];
    render(<RecordHistory workspaceId="w1" recordType="item" recordId="i1" />);
    fireEvent.click(screen.getByText("records:history.csv.download"));
    await waitFor(() => expect(saved).toHaveLength(1));
    const [file] = saved;
    expect(file?.name).toMatch(/^item-history-\d{4}-\d{2}-\d{2}\.csv$/);
    const lines = file?.text.replace("\uFEFF", "").trim().split("\r\n") ?? [];
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(
      '"records:history.csv.when","records:history.csv.who","records:history.csv.what","records:history.csv.details"',
    );
    expect(lines[1]).toContain(
      '"Quinn Ashford","records:history.actions.updated"',
    );
    expect(lines[1]).toContain('""field"":""Name""');
    expect(lines[2]).toContain(
      '"records:history.someone","records:history.actions.created",""',
    );
  });

  it("makes no file from events it couldn't refresh", async () => {
    saved.length = 0;
    state.events = [
      { id: "e2", action: "created", changes: {}, createdAt: at, actor },
    ];
    // The older page still loads: the file would miss the newest events.
    state.older = [
      { id: "e1", action: "created", changes: {}, createdAt: at, actor },
    ];
    state.refreshError = new Error("offline");
    render(<RecordHistory workspaceId="w1" recordType="item" recordId="i1" />);
    fireEvent.click(screen.getByText("records:history.csv.download"));
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("records:history.csv.failed"),
    );
    expect(saved).toHaveLength(0);
    state.refreshError = null;
    state.older = [];
  });

  it("shows which fields an update changed, in both saved shapes", () => {
    state.events = [
      {
        id: "e1",
        action: "updated",
        changes: {
          severity: "critical",
          impact: { from: "planned", to: "down" },
          workCenterId: { from: "wc1", to: "wc2" },
        },
        createdAt: at,
        actor,
      },
    ];
    render(
      <RecordHistory
        workspaceId="w1"
        recordType="quality_issue"
        recordId="r1"
        describeField={(field) => (field === "severity" ? "Severity" : null)}
        describeValue={(_field, value) =>
          value === "critical" ? "Critical" : null
        }
      />,
    );
    expect(screen.getByText("records:history.actions.updated")).toBeTruthy();
    expect(
      screen.getByText(
        'records:history.fieldSet {"field":"Severity","to":"Critical"}',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'records:history.field {"field":"Impact","from":"planned","to":"down"}',
      ),
    ).toBeTruthy();
    // An id-only field says it changed, never the raw ids.
    expect(
      screen.getByText('records:history.fieldChanged {"field":"Work center"}'),
    ).toBeTruthy();
    expect(screen.queryByText("wc2")).toBeNull();
  });

  it("names the file an entry is about", () => {
    state.events = [
      {
        id: "e1",
        action: "file_added",
        changes: { fileName: "certificate.pdf", size: 12 },
        createdAt: at,
        actor,
      },
    ];
    render(<RecordHistory workspaceId="w1" recordType="gauge" recordId="g1" />);
    expect(
      screen.getByText(
        'records:history.actions.fileAdded {"file":"certificate.pdf"}',
      ),
    ).toBeTruthy();
  });

  it("says so when the file is one the reader can't open", () => {
    state.events = [
      { id: "e1", action: "file_removed", changes: {}, createdAt: at, actor },
    ];
    render(<RecordHistory workspaceId="w1" recordType="gauge" recordId="g1" />);
    expect(screen.getByText("records:history.actions.fileHidden")).toBeTruthy();
  });

  it("describes the share-link, custom-field and tag entries on any record", () => {
    state.events = [
      {
        id: "e1",
        action: "link_created",
        changes: { recipient: "buyer@example.test" },
        createdAt: at,
        actor,
      },
      { id: "e2", action: "link_created", changes: null, createdAt: at, actor },
      {
        id: "e3",
        action: "link_revoked",
        changes: { count: 2 },
        createdAt: at,
        actor,
      },
      {
        id: "e4",
        action: "fields_updated",
        changes: { "Customer PO": { from: null, to: "PO-77" } },
        createdAt: at,
        actor,
      },
      {
        id: "e5",
        action: "tags_updated",
        changes: { tags: { from: ["old"], to: ["urgent", "export"] } },
        createdAt: at,
        actor,
      },
      {
        id: "e6",
        action: "tags_updated",
        changes: { tags: { from: ["old"], to: [] } },
        createdAt: at,
        actor,
      },
    ];
    render(
      <RecordHistory workspaceId="w1" recordType="customer" recordId="c1" />,
    );
    expect(
      screen.getByText(
        'records:history.actions.linkCreatedFor {"recipient":"buyer@example.test"}',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("records:history.actions.linkCreated"),
    ).toBeTruthy();
    expect(
      screen.getByText('records:history.actions.linkRevoked {"count":2}'),
    ).toBeTruthy();
    expect(
      screen.getByText("records:history.actions.fieldsUpdated"),
    ).toBeTruthy();
    // The custom field keeps its own name, not a humanized one.
    expect(
      screen.getByText(
        'records:history.field {"field":"Customer PO","from":"records:history.none","to":"PO-77"}',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'records:history.actions.tagsUpdated {"tags":"urgent, export"}',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("records:history.actions.tagsCleared"),
    ).toBeTruthy();
    expect(screen.queryByText(/records:history\.actions\.other/)).toBeNull();
  });

  it("lets an app's own sentence win over the shared one", () => {
    state.events = [
      { id: "e1", action: "link_created", changes: {}, createdAt: at, actor },
    ];
    render(
      <RecordHistory
        workspaceId="w1"
        recordType="sales_order"
        recordId="s1"
        describeAction={(action) =>
          action === "link_created" ? "made a customer link" : null
        }
      />,
    );
    expect(screen.getByText("made a customer link")).toBeTruthy();
  });

  it("leaves empty values and ids out of a new record's details", () => {
    state.events = [
      {
        id: "e2",
        action: "created",
        changes: { source: "reactive", assetId: null, note: "" },
        createdAt: at,
        actor,
      },
    ];
    render(<RecordHistory workspaceId="w1" recordType="order" recordId="r2" />);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(
      screen.getByText(
        'records:history.fieldSet {"field":"Source","to":"reactive"}',
      ),
    ).toBeTruthy();
  });
});
