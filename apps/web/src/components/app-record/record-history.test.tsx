import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import RecordHistory from "./record-history";

const { state } = vi.hoisted(() => ({
  state: { events: [] as unknown[] },
}));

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
  }),
}));

const actor = { id: "u1", name: "Quinn Ashford", image: null };
const at = "2026-12-09T09:46:14.867Z";

describe("RecordHistory", () => {
  afterEach(cleanup);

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
