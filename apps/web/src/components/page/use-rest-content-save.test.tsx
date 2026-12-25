import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  REST_SAVE_DEBOUNCE_MS,
  useRestContentSave,
} from "./use-rest-content-save";

const mocks = vi.hoisted(() => ({
  getPage: vi.fn(),
  replace: vi.fn(),
  copy: vi.fn(async () => true),
  error: vi.fn(),
  success: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/fetchers/page/get-page", () => ({ default: mocks.getPage }));
vi.mock("@/fetchers/page/replace-page-content", () => ({
  default: mocks.replace,
}));
vi.mock("@/lib/copy-to-clipboard", () => ({ copyToClipboard: mocks.copy }));
vi.mock("@/lib/toast", () => ({
  toast: { error: mocks.error, success: mocks.success },
}));

function setup() {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(
    () =>
      useRestContentSave({
        page: { id: "page-1", contentVersion: 3 },
        enabled: true,
      }),
    { wrapper },
  );
}

const pause = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(REST_SAVE_DEBOUNCE_MS);
  });

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useRestContentSave", () => {
  it("offers the text that wasn't saved when the page changed elsewhere", async () => {
    mocks.getPage.mockResolvedValue({ id: "page-1", contentVersion: 4 });
    const { result } = setup();
    act(() => result.current.schedule("my text"));
    await pause();

    expect(mocks.replace).not.toHaveBeenCalled();
    expect(result.current.reloadKey).toBe(1);
    const [title, options] = mocks.error.mock.calls[0] ?? [];
    expect(title).toBe("pages:toasts.contentConflict");
    expect(options.persistent).toBe(true);
    await act(async () => options.action.onClick());
    expect(mocks.copy).toHaveBeenCalledWith("my text");
  });

  it("keeps the text of a save that didn't arrive and sends it when back online", async () => {
    mocks.getPage.mockRejectedValueOnce(new Error("Failed to fetch"));
    const { result } = setup();
    act(() => result.current.schedule("my text"));
    await pause();
    expect(mocks.replace).not.toHaveBeenCalled();

    mocks.getPage.mockResolvedValue({ id: "page-1", contentVersion: 3 });
    mocks.replace.mockResolvedValue({ id: "page-1", contentVersion: 4 });
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mocks.replace).toHaveBeenCalledWith("page-1", "my text");
  });
});
