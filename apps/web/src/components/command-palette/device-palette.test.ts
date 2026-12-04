import { describe, expect, it } from "vitest";
import { devicePaletteItem, limitPaletteToDevice } from "./device-palette";

const item = (value: string) => ({ value, label: value, onRun: () => {} });

describe("limitPaletteToDevice", () => {
  it("keeps the places and commands a shared device can use", () => {
    for (const value of [
      "projects",
      "all-tasks",
      "search",
      "create-task",
      "keyboard-shortcuts",
      "theme-dark",
      "project:p1",
      "task:t1",
      "view:v1",
      "task-command:assign",
    ]) {
      expect(devicePaletteItem(value), value).toBe(true);
    }
  });

  it("drops pages a device can't open and actions it can't run", () => {
    for (const value of [
      "home",
      "inbox",
      "my-work",
      "stickies",
      "drafts",
      "archives",
      "project-archives",
      "members",
      "analytics",
      "settings",
      "new-request",
      "create-project",
      "create-workspace",
      "new-sticky",
      "new-view",
      "page:p1",
      "whiteboard:w1",
      "cycle:c1",
      "person:m1",
      "recent:task:t1",
      "ask-ai",
      "build-with-ai",
      "send-feedback",
      "preference-language",
      "entity:favorite",
    ]) {
      expect(devicePaletteItem(value), value).toBe(false);
    }
  });

  it("removes groups left empty", () => {
    expect(
      limitPaletteToDevice([
        { value: "a", label: "A", items: [item("home"), item("projects")] },
        { value: "b", label: "B", items: [item("ask-ai")] },
      ]).map((group) => [group.value, group.items.map((i) => i.value)]),
    ).toEqual([["a", ["projects"]]]);
  });
});
