import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http-error";
import { TaskLoadProblem } from "./task-load-problem";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/ui/error-display", () => ({
  ErrorDisplay: ({ onRetry }: { onRetry: () => void }) => (
    <button type="button" onClick={onRetry}>
      retry
    </button>
  ),
}));

afterEach(cleanup);

function renderProblem(error: unknown) {
  const onRetry = vi.fn();
  const onBack = vi.fn();
  render(
    <TaskLoadProblem
      error={error}
      onRetry={onRetry}
      backLabel="back"
      onBack={onBack}
    />,
  );
  return { onRetry, onBack };
}

describe("TaskLoadProblem", () => {
  it("says a task is gone when the server says so", () => {
    const { onBack } = renderProblem(new HttpError(404, "Task not found"));
    expect(screen.getByText("tasks:common.taskNotFound")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "back" }));
    expect(onBack).toHaveBeenCalledOnce();
  });

  it("offers a retry, not a missing task, when the server can't be reached", () => {
    const { onRetry } = renderProblem(new TypeError("Failed to fetch"));
    expect(screen.queryByText("tasks:common.taskNotFound")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "retry" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
