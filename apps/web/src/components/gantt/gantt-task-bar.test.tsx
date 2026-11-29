import { cleanup, render, screen } from "@testing-library/react";
import { addDays } from "date-fns";
import { afterEach, describe, expect, it, vi } from "vitest";
import type Task from "@/types/task";
import { GanttTaskBar } from "./gantt-task-bar";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/hooks/mutations/task/use-update-task-dates", () => ({
  useUpdateTaskDates: () => ({ mutateAsync: vi.fn() }),
}));

afterEach(() => cleanup());

const rangeStart = new Date(2026, 10, 1);
const days = Array.from({ length: 14 }, (_, index) =>
  addDays(rangeStart, index),
);
const timeline = {
  days,
  rangeStart,
  gridTemplateColumns: `repeat(${days.length}, 24px)`,
};

// A one-day bar is too short for its title, which then sits beside it.
const task = {
  id: "task-1",
  title: "Set up staging environment",
  priority: "high",
  scheduleStart: addDays(rangeStart, 2),
  scheduleEnd: addDays(rangeStart, 2),
} as unknown as Task & { scheduleStart: Date; scheduleEnd: Date };

function renderBar(props: { isMobile?: boolean; withLink?: boolean }) {
  render(
    <GanttTaskBar
      task={task}
      timeline={timeline}
      pixelsPerDay={24}
      isMobile={props.isMobile}
      onOpenTask={vi.fn()}
      onLinkPointerDown={props.withLink ? vi.fn() : undefined}
    />,
  );
  return screen.getByText("Set up staging environment");
}

describe("GanttTaskBar title beside the bar", () => {
  it("starts after the always-shown link dot on touch screens", () => {
    expect(renderBar({ withLink: true })).toHaveClass(
      "ml-1.5",
      "[@media(hover:none)]:ml-5",
    );
    cleanup();
    expect(renderBar({ withLink: true, isMobile: true })).toHaveClass(
      "[@media(hover:none)]:ml-8",
    );
  });

  it("keeps its usual gap when there is no link dot", () => {
    const label = renderBar({ withLink: false });
    expect(label).toHaveClass("ml-1.5");
    expect(label.className).not.toContain("hover:none");
  });
});
