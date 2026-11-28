import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const { createElement } = await import(
  "../../../apps/api/src/whiteboard/board"
);
const { boardFile, boardOutline, boardSummary, boardSvg } = await import(
  "../../../apps/api/src/workspace-export/whiteboards"
);

type Board = Parameters<typeof boardOutline>[0];

const NOW = new Date("2026-11-20T10:00:00Z");

function board(overrides: Partial<Board> = {}): Board {
  const frame = createElement("frame", {
    id: "f1",
    name: "Launch",
    order: "a0",
  });
  return {
    id: "wb1",
    projectId: "p1",
    title: "Sprint plan",
    icon: null,
    isLocked: false,
    archivedAt: null,
    createdById: "u1",
    updatedById: "u1",
    createdAt: NOW,
    updatedAt: NOW,
    elementCount: 4,
    elements: [
      frame,
      createElement("sticky", {
        id: "s1",
        text: "Write the\nrelease notes",
        frameId: "f1",
        order: "a1",
      }),
      createElement("task", {
        id: "t1",
        taskId: "task-1",
        frameId: "f1",
        order: "a2",
      }),
      createElement("text", { id: "x1", text: "Open questions", order: "a3" }),
      createElement("rectangle", { id: "r1", order: "a4" }),
    ],
    settings: {
      background: "#ffffff",
      gridSize: 0,
      pattern: "plain",
      patternSize: 24,
    },
    taskCards: {
      "task-1": {
        key: "WEB-12",
        title: "Ship the banner",
        statusName: "To do",
        statusColor: null,
        assigneeName: null,
        dueDate: null,
        priority: null,
        done: false,
      },
    },
    ...overrides,
  };
}

describe("whiteboards in the workspace export", () => {
  it("outlines the text by frame, with task cards by key and title", () => {
    expect(boardOutline(board())).toBe(
      [
        "# Sprint plan",
        "",
        "## Launch",
        "",
        "- Write the release notes",
        "- Task WEB-12 Ship the banner",
        "",
        "## Outside frames",
        "",
        "- Open questions",
        "",
      ].join("\n"),
    );
  });

  it("names an untitled board and leaves out empty shapes and unknown tasks", () => {
    const outline = boardOutline(
      board({
        title: "  ",
        elements: [
          createElement("rectangle", { id: "r1" }),
          createElement("task", { id: "t2", taskId: "gone" }),
        ],
        taskCards: {},
      }),
    );
    expect(outline).toBe("# Untitled\n");
  });

  it("writes a board file that reads back with every element", () => {
    const parsed = JSON.parse(boardFile(board())) as {
      type: string;
      elements: { id: string }[];
    };
    expect(parsed.type).toBe("margaya-board");
    expect(parsed.elements.map((element) => element.id).sort()).toEqual([
      "f1",
      "r1",
      "s1",
      "t1",
      "x1",
    ]);
  });

  it("draws an SVG with the live task card", () => {
    const svg = boardSvg(board());
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain("Ship the banner");
  });

  it("lists the board without its elements, with its file paths", () => {
    const summary = boardSummary(board(), {
      board: "projects/web/whiteboards/wb1.margaya-board",
      svg: "projects/web/whiteboards/wb1.svg",
      outline: "projects/web/whiteboards/wb1.md",
    });
    expect(summary).toMatchObject({
      id: "wb1",
      title: "Sprint plan",
      elementCount: 5,
      files: { svg: "projects/web/whiteboards/wb1.svg" },
    });
    expect(summary).not.toHaveProperty("elements");
    expect(summary).not.toHaveProperty("taskCards");
  });
});
