import type { UseQueryResult } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http-error";
import { QualityRecordFrame } from "./record-frame";

vi.mock("react-i18next", async (original) => ({
  ...(await original<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/common/workspace-layout", () => ({
  default: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock("@/components/page-title", () => ({ default: () => null }));

afterEach(cleanup);

const show = (status: number | null) =>
  render(
    <QualityRecordFrame
      back={null}
      query={
        {
          data: { title: "Old milling centre" },
          error: status === null ? null : new HttpError(status, "gone"),
          isPending: false,
        } as UseQueryResult<{ title: string }>
      }
    >
      {(risk) => <p>{risk.title}</p>}
    </QualityRecordFrame>,
  );

it("keeps the record when only the refresh failed", () => {
  show(500);
  expect(screen.getByText("Old milling centre")).toBeInTheDocument();
});

it("lets go of a record that was deleted or closed off meanwhile", () => {
  show(404);
  expect(screen.getByText("quality:record.missingTitle")).toBeInTheDocument();
  expect(screen.queryByText("Old milling centre")).toBeNull();
  cleanup();
  show(403);
  expect(screen.getByText("quality:record.noAccessTitle")).toBeInTheDocument();
});
