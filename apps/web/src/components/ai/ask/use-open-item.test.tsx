import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { AskContextItem } from "./use-ask-session";
import { openItemOf, useOpenItem, withOpenItem } from "./use-open-item";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const BASE = "/dashboard/workspace/w1/project/p1";

describe("openItemOf", () => {
  it("reads the task, page, cycle or module on screen, else its project", () => {
    expect(openItemOf(`${BASE}/task/t1`)).toMatchObject({
      kind: "task",
      id: "t1",
    });
    expect(openItemOf(`${BASE}/pages/pg1?v=2`)).toMatchObject({
      kind: "page",
      id: "pg1",
    });
    expect(openItemOf(`${BASE}/cycles/c1`)).toMatchObject({
      kind: "cycle",
      id: "c1",
    });
    expect(openItemOf(`${BASE}/modules/m1`)).toMatchObject({
      kind: "module",
      id: "m1",
    });
    for (const path of [
      BASE,
      `${BASE}/board`,
      `${BASE}/cycles`,
      `${BASE}/views/v1`,
    ]) {
      expect(openItemOf(path), path).toEqual({
        kind: "project",
        id: "p1",
        projectId: "p1",
      });
    }
    for (const path of [
      "",
      "/dashboard/workspace/w1/inbox",
      "/dashboard/settings/projects/p1/workflow",
    ]) {
      expect(openItemOf(path), path).toBeNull();
    }
  });
});

describe("withOpenItem", () => {
  const item = (kind: AskContextItem["kind"], id: string) => ({
    kind,
    id,
    label: id,
  });
  it("adds what is open once, within what the API takes", () => {
    const task = item("task", "t1");
    expect(withOpenItem([], task, 10)).toEqual([task]);
    expect(withOpenItem([task], task, 10)).toEqual([task]);
    expect(withOpenItem([item("task", "t2")], task, 10)).toHaveLength(2);
    expect(withOpenItem([item("task", "t2")], task, 1)).toEqual([
      item("task", "t2"),
    ]);
    expect(withOpenItem([item("page", "a")], null, 10)).toHaveLength(1);
  });
  it("leaves the open project out when another one was picked", () => {
    const other = item("project", "p2");
    expect(withOpenItem([other], item("project", "p1"), 10)).toEqual([other]);
  });
});

describe("useOpenItem", () => {
  function setup(initial: Partial<Parameters<typeof useOpenItem>[0]> = {}) {
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const base = {
      path: `${BASE}/task/t1`,
      readableProjectId: "p1",
      scopeProjectId: "p1",
      projects: [{ id: "p1", name: "Website", slug: "web" }],
      ...initial,
    };
    const view = renderHook(
      (props: Parameters<typeof useOpenItem>[0]) => useOpenItem(props),
      {
        wrapper,
        initialProps: base,
      },
    );
    return { client, base, ...view };
  }

  it("names it as the screen loaded it, without a request of its own", async () => {
    const { result, client } = setup();
    expect(result.current.item?.label).toBe("ai:ask.commands.this.task");
    act(() => {
      client.setQueryData(["task", "t1"], { title: "Fix login", number: 7 });
    });
    await waitFor(() =>
      expect(result.current.item).toMatchObject({
        kind: "task",
        id: "t1",
        label: "WEB-7 Fix login",
      }),
    );
  });

  it("stays off once removed, until something else is opened", () => {
    const { result, rerender, base } = setup();
    act(() => result.current.dismiss());
    expect(result.current.item).toBeNull();
    rerender({ ...base, path: `${BASE}/board` });
    expect(result.current.item).toMatchObject({
      kind: "project",
      label: "Website",
    });
    rerender(base);
    expect(result.current.item).toMatchObject({ kind: "task", id: "t1" });
  });

  it("offers nothing of a project AI may not read, nor a second project", () => {
    expect(setup({ readableProjectId: null }).result.current.item).toBeNull();
    expect(
      setup({ path: `${BASE}/board`, scopeProjectId: "p2" }).result.current
        .item,
    ).toBeNull();
    expect(setup({ scopeProjectId: "p2" }).result.current.item).toMatchObject({
      kind: "task",
    });
  });
});
