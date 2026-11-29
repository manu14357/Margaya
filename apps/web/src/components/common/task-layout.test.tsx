import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TaskLayout from "./task-layout";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: ({
    children,
    to,
    params,
    ...props
  }: {
    children?: ReactNode;
    to: string;
    params: Record<string, string>;
  }) => (
    <a
      {...props}
      href={Object.entries(params).reduce(
        (path, [key, value]) => path.replace(`$${key}`, value),
        to,
      )}
    >
      {children}
    </a>
  ),
}));
vi.mock("@/components/common/layout", () => {
  const Layout = ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  );
  Layout.TopBar = ({ back, place }: { back?: ReactNode; place: ReactNode }) => (
    <div data-testid="top-bar">
      {back}
      {place}
    </div>
  );
  return { default: Layout };
});
vi.mock("@/components/common/header/task-crumb-select", () => ({
  default: ({ taskLabel }: { taskLabel: string }) => <span>{taskLabel}</span>,
}));
vi.mock("@/components/common/header/top-bar-label", () => ({
  TopBarRoomy: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/context-panel/panel-primitives", () => ({
  ProjectTile: () => null,
}));
vi.mock("@/hooks/queries/project/use-get-project", () => ({
  default: () => ({ data: { name: "Apollo", slug: "APO" } }),
}));
vi.mock("@/hooks/queries/task/use-get-task", () => ({
  default: () => ({ data: { number: 7 } }),
}));
vi.mock("@/hooks/use-project-websocket", () => ({
  useProjectWebSocket: () => {},
}));

afterEach(cleanup);

describe("TaskLayout", () => {
  it("leads back to the project's board from the top bar", () => {
    render(
      <TaskLayout taskId="t" projectId="p" workspaceId="w">
        body
      </TaskLayout>,
    );
    const back = screen.getByRole("link", {
      name: "navigation:sidebar.backToBoard",
    });
    expect(back).toHaveAttribute(
      "href",
      "/dashboard/workspace/w/project/p/board",
    );
    expect(screen.getByTestId("top-bar").firstElementChild).toBe(back);
    expect(screen.getByText("APO-7")).toBeInTheDocument();
  });
});
