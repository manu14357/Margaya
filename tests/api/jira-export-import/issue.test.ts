import { describe, expect, it } from "vitest";
import {
  EXPORT_LIMITS,
  issueFromJson,
  NO_EXPORT_USERS,
  parseExportDay,
  parseExportTime,
} from "../../../apps/api/src/jira-export-import/issue";
import { API_JSON, FLAT_JSON } from "./fixtures";

const quiet = { truncated: () => {} };
const noUsers = NO_EXPORT_USERS;

describe("parseExportDay", () => {
  const day = (value: unknown) =>
    parseExportDay(value)?.date.toISOString().slice(0, 10) ?? null;

  it("keeps the day as written, whatever the exporter's time zone", () => {
    expect(day("Wed, 4 Mar 2026 00:00:00 +0530")).toBe("2026-03-04");
    expect(day("Wed, 4 Mar 2026 00:00:00 -0800")).toBe("2026-03-04");
    expect(day("2026-03-04T00:00:00.000+0530")).toBe("2026-03-04");
    expect(day("2026-03-04")).toBe("2026-03-04");
  });

  it("refuses days the calendar doesn't have", () => {
    for (const bad of ["31 Feb 2026", "2026-02-30", "4 Foo 2026", "soon", 0]) {
      expect(parseExportDay(bad), String(bad)).toBeNull();
    }
  });
});

describe("parseExportTime", () => {
  it("reads the date forms exports write", () => {
    const iso = (value: unknown) =>
      parseExportTime(value)?.date.toISOString() ?? null;
    expect(iso("2024-01-15T10:00:00.000+0000")).toBe(
      "2024-01-15T10:00:00.000Z",
    );
    expect(iso("2024-02-01T08:30:00.000+0100")).toBe(
      "2024-02-01T07:30:00.000Z",
    );
    expect(iso("2024-01-10T10:00:00Z")).toBe("2024-01-10T10:00:00.000Z");
    expect(iso("Mon, 15 Jan 2024 10:00:00 +0000")).toBe(
      "2024-01-15T10:00:00.000Z",
    );
    expect(iso(1705312800000)).toBe("2024-01-15T10:00:00.000Z");
    expect(iso("1705312800000")).toBe("2024-01-15T10:00:00.000Z");
    expect(parseExportTime("2024-03-01")).toEqual({
      date: new Date("2024-03-01T00:00:00.000Z"),
      dateOnly: true,
    });
  });

  it("answers null for what is not a date", () => {
    for (const bad of [
      "",
      "soon",
      "not a date",
      null,
      {},
      -5,
      9e20,
      "0001-01-01T00:00:00Z",
      "x".repeat(80),
    ]) {
      expect(parseExportTime(bad)).toBeNull();
    }
  });
});

describe("issueFromJson", () => {
  const [first, second, third] = API_JSON.issues.map((raw, index) =>
    issueFromJson(raw as Record<string, unknown>, index + 1, noUsers, quiet),
  );

  it("reads the fields of an issue with a fields object", () => {
    expect(first).toMatchObject({
      line: 1,
      key: "OPS-1",
      id: "10001",
      summary: "Login page times out",
      description: "h2. Steps\n\nOpen the *login* page.",
      issueType: "Bug",
      status: "In Review",
      statusCategory: "In Progress",
      priority: "High",
      assignee: "ada@example.com",
      reporter: "sam@elsewhere.example",
      labels: ["auth", "urgent"],
      components: ["Web"],
      sprints: ["Sprint 4"],
      originalEstimateSeconds: 7200,
      markdown: false,
      badDates: [],
    });
    expect(first?.created?.date.toISOString()).toBe("2024-01-15T10:00:00.000Z");
    expect(first?.dueDate).toEqual({
      date: new Date("2024-03-01T00:00:00.000Z"),
      dateOnly: true,
    });
    expect(first?.resolved).toBeNull();
  });

  it("keeps the links it can import and the parent", () => {
    expect(first?.links).toEqual([
      { kind: "blocks", direction: "outward", key: "OPS-2" },
    ]);
    expect(second?.parent).toBe("OPS-1");
  });

  it("reads comments with their author and time, skipping empty ones", () => {
    expect(first?.comments).toHaveLength(1);
    expect(first?.comments[0]).toMatchObject({
      author: "Sam Outside",
      body: "Seen on *staging* too.",
      createdAt: new Date("2024-01-16T09:00:00.000Z"),
    });
    expect(first?.comments[0]?.hash).toMatch(/^[0-9a-f]{32}$/);
  });

  it("lists attachments, keeping only web addresses as links", () => {
    expect(first?.attachments).toEqual([
      {
        name: "trace.log",
        url: "https://tracker.example/secure/attachment/1/trace.log",
      },
      { name: "local.png", url: null },
    ]);
  });

  it("reads the change history, one entry per changed field", () => {
    expect(first?.history.map(({ hash: _hash, ...entry }) => entry)).toEqual([
      {
        createdAt: new Date("2024-01-15T11:00:00.000Z"),
        author: "Sam Outside",
        field: "status",
        from: "To Do",
        to: "In Progress",
      },
      {
        createdAt: new Date("2024-01-15T11:00:00.000Z"),
        author: "Sam Outside",
        field: "assignee",
        from: "",
        to: "Ada Lovelace",
      },
      {
        createdAt: new Date("2024-01-20T12:00:00.000Z"),
        author: "Ada Lovelace",
        field: "status",
        from: "In Progress",
        to: "In Review",
      },
    ]);
    const hashes = new Set(first?.history.map((entry) => entry.hash));
    expect(hashes.size).toBe(3);
    // The same entry hashes the same on a second read.
    const again = issueFromJson(
      API_JSON.issues[0] as Record<string, unknown>,
      9,
      noUsers,
      quiet,
    );
    expect(again.history.map((entry) => entry.hash)).toEqual(
      first?.history.map((entry) => entry.hash),
    );
  });

  it("flattens a rich-text description to its text", () => {
    expect(second?.description).toBe("First part.\n\nSecond part.");
    expect(second?.resolved?.date.toISOString()).toBe(
      "2024-01-12T10:00:00.000Z",
    );
  });

  it("names an unreadable date instead of guessing", () => {
    expect(third).toMatchObject({ summary: "", badDates: ["created"] });
    expect(third?.created).toBeNull();
  });

  it("reads the flat layout, naming people through the file's users", () => {
    const users = {
      emails: new Map([["ada", "ada@example.com"]]),
      names: new Map([
        ["ada", "Ada Lovelace"],
        ["sam", "Sam Outside"],
      ]),
    };
    const issue = issueFromJson(
      FLAT_JSON.projects[0]?.issues[0] as Record<string, unknown>,
      1,
      users,
      quiet,
    );
    expect(issue).toMatchObject({
      key: "OPS-11",
      id: "1",
      summary: "Parent task",
      issueType: "Task",
      status: "Open",
      priority: "Major",
      assignee: "ada@example.com",
      reporter: "Sam Outside",
      labels: ["ops"],
      storyPoints: 5,
      sprints: ["Sprint 9"],
      attachments: [
        { name: "plan.pdf", url: "https://tracker.example/files/plan.pdf" },
      ],
    });
    expect(issue.comments[0]).toMatchObject({
      author: "Sam Outside",
      body: "From the flat file.",
    });
    expect(issue.history[0]).toMatchObject({
      author: "Ada Lovelace",
      field: "status",
      from: "Open",
      to: "Closed",
    });
  });

  it("stops at the limits and says so", () => {
    const truncated: string[] = [];
    const many = {
      key: "BIG-1",
      fields: {
        summary: "Big",
        comment: {
          comments: Array.from(
            { length: EXPORT_LIMITS.comments + 5 },
            (_, n) => ({
              body: `c${n}`,
            }),
          ),
        },
        attachment: Array.from(
          { length: EXPORT_LIMITS.attachments + 1 },
          (_, n) => ({
            filename: `f${n}`,
          }),
        ),
      },
      changelog: {
        histories: Array.from(
          { length: EXPORT_LIMITS.history + 1 },
          (_, n) => ({
            items: [
              { field: "status", fromString: `a${n}`, toString: `b${n}` },
            ],
          }),
        ),
      },
    };
    const issue = issueFromJson(many, 1, noUsers, {
      truncated: (what) => truncated.push(what),
    });
    expect(issue.comments).toHaveLength(EXPORT_LIMITS.comments);
    expect(issue.attachments).toHaveLength(EXPORT_LIMITS.attachments);
    expect(issue.history).toHaveLength(EXPORT_LIMITS.history);
    expect(truncated.sort()).toEqual(["attachments", "comments", "history"]);
  });

  it("bounds names and drops times that lie in the future", () => {
    const long = "n".repeat(5000);
    const future = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
    const issue = issueFromJson(
      {
        key: "CAP-1",
        fields: {
          summary: "Capped",
          status: { name: long },
          priority: { name: long },
          assignee: { displayName: long },
          created: future,
          duedate: future,
          comment: {
            comments: [
              { body: "x".repeat(200_000), author: long, created: future },
            ],
          },
        },
        changelog: {
          histories: [
            {
              author: { displayName: long },
              created: future,
              items: [{ field: "status", fromString: "a", toString: "b" }],
            },
          ],
        },
      },
      1,
      noUsers,
      quiet,
    );
    expect(issue.status).toHaveLength(EXPORT_LIMITS.nameChars);
    expect(issue.priority).toHaveLength(EXPORT_LIMITS.nameChars);
    expect(issue.assignee).toHaveLength(EXPORT_LIMITS.personChars);
    expect(issue.comments[0]?.body).toHaveLength(EXPORT_LIMITS.commentChars);
    expect(issue.comments[0]?.createdAt).toBeNull();
    expect(issue.history[0]?.author).toHaveLength(120);
    expect(issue.history[0]?.createdAt).toBeNull();
    // A creation time in the future is not kept; a due date may be.
    expect(issue.created).toBeNull();
    expect(issue.badDates).toEqual(["created"]);
    expect(issue.dueDate).not.toBeNull();
  });

  it("survives values of the wrong kind", () => {
    const issue = issueFromJson(
      {
        key: 7,
        fields: {
          summary: ["x"],
          status: 4,
          labels: "one two",
          comment: { comments: "none" },
          issuelinks: [null, 3, { type: null }],
          attachment: [{ filename: 5 }],
        },
        changelog: { histories: [null, { items: [null, { field: {} }] }] },
      },
      1,
      noUsers,
      quiet,
    );
    expect(issue).toMatchObject({
      key: "7",
      summary: "",
      status: "",
      labels: [],
      comments: [],
      links: [],
      history: [],
    });
  });
});
