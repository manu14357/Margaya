import enUS from "@i18n/en-US.json";
import { TEMPLATE_LABEL_KEYS } from "@margaya/whiteboard";
import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";
import {
  buildTemplateElements,
  templateLabelKey,
  WHITEBOARD_TEMPLATES,
} from "./whiteboard-templates";

function lookup(key: string): string | undefined {
  const [namespace, path] = key.split(":");
  let node: unknown = (enUS as Record<string, unknown>)[namespace];
  for (const part of path.split(".")) {
    node =
      node && typeof node === "object"
        ? (node as Record<string, unknown>)[part]
        : undefined;
  }
  return typeof node === "string" ? node : undefined;
}

const t = ((key: string) => lookup(key) ?? key) as unknown as TFunction;

describe("whiteboard templates", () => {
  it("offers the improvement layouts after the original eight", () => {
    expect(WHITEBOARD_TEMPLATES.map((template) => template.id)).toEqual([
      "blank",
      "brainstorm",
      "retrospective",
      "sprint-planning",
      "user-story-map",
      "roadmap",
      "flowchart",
      "kanban",
      "fishbone",
      "sipoc",
      "value-stream-map",
      "5s-area-map",
    ]);
  });

  it("has a name, a description and every label in en-US", () => {
    for (const template of WHITEBOARD_TEMPLATES) {
      expect(lookup(template.nameKey), template.nameKey).toBeTruthy();
      expect(
        lookup(template.descriptionKey),
        template.descriptionKey,
      ).toBeTruthy();
      expect(template.icon).toBeTruthy();
      for (const key of TEMPLATE_LABEL_KEYS[template.id]) {
        expect(lookup(templateLabelKey(key)), key).toBeTruthy();
      }
    }
  });

  it("builds a fishbone with translated bone labels", () => {
    const text = JSON.stringify(buildTemplateElements("fishbone", t));
    for (const label of [
      "Problem",
      "Machine",
      "Method",
      "Material",
      "People",
      "Measurement",
      "Environment",
    ]) {
      expect(text).toContain(label);
    }
    expect(text).not.toContain("fishbone.machine");
  });
});
