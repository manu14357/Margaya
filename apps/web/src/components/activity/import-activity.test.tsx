import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Timeline } from "@/components/ui/timeline";
import Activity from "./index";

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options?.key
        ? `${key}:${options.key}`
        : options?.field || options?.change
          ? `${key} ${JSON.stringify(options)}`
          : key,
  }),
}));

vi.mock("@/hooks/queries/workspace/use-active-workspace", () => ({
  default: () => ({ data: { id: "ws-1" } }),
}));

vi.mock("@/hooks/queries/workspace-users/use-get-workspace-users", () => ({
  default: () => ({
    data: [{ user: { id: "user-1", name: "Ada", image: null } }],
  }),
}));

afterEach(() => cleanup());

describe("import activity entries", () => {
  it("names the Jira issue a task was imported from", () => {
    render(
      <Timeline>
        <Activity
          step={1}
          activity={{
            id: "activity-1",
            type: "imported",
            content: "Imported from Jira WEB-12",
            eventData: { source: "jira", key: "WEB-12" },
            createdAt: "2026-03-01T10:00:00.000Z",
            userId: "user-1",
            taskId: "task-1",
          }}
        />
      </Timeline>,
    );
    expect(
      screen.getByText("activity:importedFromJira:WEB-12"),
    ).toBeInTheDocument();
  });

  it("shows an imported change as imported, under its original author", () => {
    const change = (eventData: Record<string, unknown>, author?: string) => {
      cleanup();
      render(
        <Timeline>
          <Activity
            step={1}
            activity={{
              id: "activity-2",
              type: "imported",
              content: "status: To Do → Done",
              eventData,
              createdAt: "2024-01-15T11:00:00.000Z",
              userId: "user-1",
              taskId: "task-1",
              externalSource: "jira",
              externalUserName: author,
            }}
          />
        </Timeline>,
      );
    };
    const inner = (key: string, values: Record<string, string>) =>
      `activity:importedHistory ${JSON.stringify({
        change: `${key} ${JSON.stringify(values)}`,
      })}`;

    change(
      {
        source: "jira",
        history: { field: "status", from: "To Do", to: "Done" },
        importHistory: "abc",
      },
      "Sam Outside",
    );
    expect(
      screen.getByText(
        inner("activity:importedChange", {
          author: "Sam Outside",
          field: "status",
          from: "To Do",
          to: "Done",
        }),
      ),
    ).toBeInTheDocument();
    // The importer, not the original author, is the row's actor.
    expect(screen.getByText("Ada")).toBeInTheDocument();
    expect(screen.queryByText(/importedFromJira/)).toBeNull();

    change(
      { source: "jira", history: { field: "assignee", to: "Ada" } },
      "Sam",
    );
    expect(
      screen.getByText(
        inner("activity:importedChangeSet", {
          author: "Sam",
          field: "assignee",
          from: "",
          to: "Ada",
        }),
      ),
    ).toBeInTheDocument();

    change({ source: "jira", history: { field: "due", from: "1 March" } });
    expect(
      screen.getByText(
        inner("activity:importedChangeCleared", {
          author: "common:people.someone",
          field: "due",
          from: "1 March",
          to: "",
        }),
      ),
    ).toBeInTheDocument();
  });

  it("reads an imported task's create row as created, not as the raw type", () => {
    render(
      <Timeline>
        <Activity
          step={1}
          activity={{
            id: "activity-3",
            type: "create",
            content: null,
            eventData: {},
            createdAt: "2026-03-01T10:00:00.000Z",
            userId: "user-1",
            taskId: "task-1",
          }}
        />
      </Timeline>,
    );
    expect(screen.getByText("activity:created")).toBeInTheDocument();
    expect(screen.queryByText("Create")).toBeNull();
  });
});
