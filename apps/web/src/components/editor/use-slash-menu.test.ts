import { describe, expect, it } from "vitest";
import {
  filterSlashCommands,
  groupSlashCommands,
  type SlashCommand,
  slashMatchScore,
} from "./use-slash-menu";

const noop = () => {};

function command(
  id: string,
  label: string,
  group: SlashCommand["group"],
  extra: Partial<SlashCommand> = {},
): SlashCommand {
  return { id, label, group, search: "", run: noop, ...extra };
}

const COMMANDS: SlashCommand[] = [
  command("table", "Table", "content"),
  command("paragraph", "Text", "basic", { search: "paragraph plain" }),
  command("heading-1", "Heading 1", "basic", { aliases: ["h1", "#"] }),
  command("bullet", "Bulleted list", "list", { aliases: ["ul"] }),
  command("todo", "To-do list", "list", { search: "checklist checkbox" }),
  command("color", "Text colour", "style", {
    children: [
      command("red", "Red text", "style", { aliases: ["red"] }),
      command("blue", "Blue text", "style"),
    ],
  }),
  command("legacy", "Old insert", "insert"),
];

describe("filterSlashCommands", () => {
  it("lists every top-level command by group order without a query", () => {
    expect(filterSlashCommands(COMMANDS, "").map((item) => item.id)).toEqual([
      "paragraph",
      "heading-1",
      "bullet",
      "todo",
      "color",
      "table",
      "legacy",
    ]);
  });

  it("matches labels, aliases and search words", () => {
    expect(filterSlashCommands(COMMANDS, "h1").map((item) => item.id)).toEqual([
      "heading-1",
    ]);
    expect(filterSlashCommands(COMMANDS, "ul").map((item) => item.id)).toEqual([
      "bullet",
    ]);
    expect(
      filterSlashCommands(COMMANDS, "check").map((item) => item.id),
    ).toEqual(["todo"]);
  });

  it("puts the best match first, across groups", () => {
    // "Text colour" has a word starting with "c"; the to-do only an alias.
    const ids = filterSlashCommands(COMMANDS, "c").map((item) => item.id);
    expect(ids[0]).toBe("color");
    expect(ids).toContain("todo");
    expect(ids.indexOf("color")).toBeLessThan(ids.indexOf("todo"));
  });

  it("finds a submenu's items directly when searching", () => {
    expect(filterSlashCommands(COMMANDS, "red").map((item) => item.id)).toEqual(
      ["red"],
    );
    const [blue] = filterSlashCommands(COMMANDS, "blue");
    expect(blue?.group).toBe("style");
  });

  it("needs every word of the query to match", () => {
    expect(
      filterSlashCommands(COMMANDS, "bulleted list").map((item) => item.id),
    ).toEqual(["bullet"]);
    expect(filterSlashCommands(COMMANDS, "bulleted table")).toEqual([]);
  });

  it("hides commands whose condition fails", () => {
    const hidden = [
      command("align", "Align center", "align", { when: () => false }),
    ];
    const editor = {} as Parameters<typeof filterSlashCommands>[2];
    expect(filterSlashCommands(hidden, "", editor)).toEqual([]);
    expect(filterSlashCommands(hidden, "")).toHaveLength(1);
  });

  it("scores a label prefix above an alias above a substring", () => {
    const heading = COMMANDS[2] as SlashCommand;
    expect(slashMatchScore(heading, "head")).toBe(0);
    expect(slashMatchScore(heading, "h1")).toBe(1);
    expect(slashMatchScore(heading, "ead")).toBe(3);
    expect(slashMatchScore(heading, "zzz")).toBeNull();
  });
});

describe("groupSlashCommands", () => {
  it("groups consecutive commands in their order", () => {
    const groups = groupSlashCommands(filterSlashCommands(COMMANDS, ""));
    expect(groups.map((group) => group.group)).toEqual([
      "basic",
      "list",
      "style",
      "content",
      "insert",
    ]);
  });
});
