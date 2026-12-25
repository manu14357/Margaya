import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScarDetail } from "@/fetchers/quality/supplier-quality";
import { IssueScarsSection } from "./issue-supplier";
import ScarPage from "./scar-page";

const m = vi.hoisted(() => ({
  scar: null as unknown,
  scars: null as unknown,
  saving: false,
  update: vi.fn(),
  refetch: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US" },
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/x">{children}</a>,
  useNavigate: () => vi.fn(),
}));
vi.mock("@/components/common/workspace-layout", () => ({
  default: (props: { headerActions: ReactNode; children: ReactNode }) => (
    <>
      {props.headerActions}
      {props.children}
    </>
  ),
}));
vi.mock("@/components/workspace-apps/app-gate", () => ({
  AppGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("@/components/app-record/record-history", () => ({
  default: () => null,
}));
vi.mock("@/components/record-page", () => ({ RecordFiles: () => null }));
vi.mock("@/components/pdf/download-pdf-button", () => ({
  useRecordPdfDownload: () => ({ busy: false, download: vi.fn() }),
}));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@/components/purchasing/supplier-picker", () => ({
  SupplierPicker: () => null,
}));
vi.mock("@/components/purchasing/share-link-dialog", () => ({
  ShareLinkDialog: (props: {
    open: boolean;
    wording: { title: string; canCreate: boolean; cannotCreate: string };
  }) =>
    props.open ? (
      <p>
        {props.wording.canCreate
          ? props.wording.title
          : props.wording.cannotCreate}
      </p>
    ) : null,
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({ isEnabled: () => true }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canUpdateQualityIssues: () => true,
    canCloseQualityIssues: () => true,
    canReadSuppliers: () => true,
    isCheckingPermissions: false,
  }),
}));
vi.mock("@/hooks/queries/quality/use-supplier-quality", () => ({
  useScar: () => ({ data: m.scar, isPending: false, refetch: m.refetch }),
  useScars: () => m.scars,
}));
vi.mock("@/hooks/mutations/quality/use-supplier-quality-mutations", () => {
  const mutation = () => ({ mutate: vi.fn(), isPending: false });
  return {
    useUpdateScar: () => ({ mutateAsync: m.update, isPending: m.saving }),
    useCloseScar: mutation,
    useCreateScar: mutation,
    useDecideScar: mutation,
    useDeleteScar: mutation,
    useSendScar: mutation,
    useSetIssueSupplier: mutation,
  };
});

const scar = (values: Partial<ScarDetail> = {}) =>
  ({
    id: "s1",
    number: "SCAR-1",
    status: "sent",
    revision: 1,
    supplier: { id: "sup", name: "Acme" },
    issue: { id: "i1", number: "NCR-1", title: "Bent" },
    request: "Why?",
    sections: ["containment"],
    responses: {},
    responseCount: 0,
    dueDate: null,
    sentAt: null,
    respondedAt: null,
    decidedAt: null,
    closedAt: null,
    ...values,
  }) as unknown as ScarDetail;

const page = () => <ScarPage workspaceId="w" scarId="s1" />;
const ticked = () =>
  screen
    .getAllByRole("checkbox")
    .filter((box) => box.getAttribute("aria-checked") === "true").length;

beforeEach(() => {
  m.scar = scar();
  m.saving = false;
  m.update.mockReset().mockResolvedValue({});
  m.refetch.mockReset();
});
afterEach(cleanup);

describe("SCAR page", () => {
  it("keeps every tick when two are made before the first is saved", () => {
    const view = render(page());
    const before = ticked();
    const free = () =>
      screen
        .getAllByRole("checkbox")
        .filter((box) => box.getAttribute("aria-checked") !== "true");
    fireEvent.click(free()[0] as HTMLElement);
    m.saving = true;
    view.rerender(page());
    fireEvent.click(free()[0] as HTMLElement);
    expect(ticked()).toBe(before + 2);
    expect(m.update.mock.calls[1]?.[0].sections).toHaveLength(before + 2);
    // Once nothing is on its way, the saved parts show.
    m.saving = false;
    view.rerender(page());
    expect(ticked()).toBe(before);
  });

  it("sends no request without a word about the problem", () => {
    m.scar = scar({ status: "draft", request: null });
    render(page());
    const send = screen.getByRole("button", {
      name: "quality:scar.actions.sendLink",
    });
    fireEvent.click(send);
    expect(m.toast.error).toHaveBeenCalledWith("quality:scar.requestMissing");
    expect(screen.queryByText("quality:scar.links.title")).toBeNull();
    const field = screen.getByPlaceholderText(
      "quality:scar.requestPlaceholder",
    );
    expect(document.activeElement).toBe(field);
    // What was typed counts before the server has it.
    fireEvent.change(field, { target: { value: "It flakes off" } });
    fireEvent.click(send);
    expect(screen.getByText("quality:scar.links.title")).toBeTruthy();
  });

  it("still lists the supplier's links after the answer", async () => {
    m.scar = scar({
      status: "responded",
      respondedAt: "2026-12-02T08:00:00.000Z",
    });
    render(page());
    expect(
      screen.queryByRole("button", { name: "quality:scar.actions.sendLink" }),
    ).toBeNull();
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "common:actions.moreActions" }),
      );
    });
    await act(async () => {
      fireEvent.click(
        screen.getByRole("menuitem", { name: "quality:scar.actions.links" }),
      );
    });
    expect(screen.getByText("quality:scar.links.answered")).toBeTruthy();
  });
});

describe("a NCR's supplier requests", () => {
  const section = () => (
    <IssueScarsSection
      workspaceId="w"
      issue={{ id: "i1", supplierId: "sup" } as never}
      canEdit
    />
  );

  it("shows loading and a failed load, not an empty list", () => {
    const refetch = vi.fn();
    m.scars = { isPending: true, isError: false, isSuccess: false, refetch };
    const view = render(section());
    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.queryByText("quality:suppliers.noRequests")).toBeNull();
    m.scars = { isPending: false, isError: true, isSuccess: false, refetch };
    view.rerender(section());
    fireEvent.click(
      screen.getByRole("button", { name: "quality:states.retry" }),
    );
    expect(refetch).toHaveBeenCalled();
    expect(screen.queryByText("quality:suppliers.noRequests")).toBeNull();
  });
});
