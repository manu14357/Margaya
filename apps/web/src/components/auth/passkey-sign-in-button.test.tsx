import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PasskeySignInButton } from "./passkey-sign-in-button";

const m = vi.hoisted(() => ({
  fetch: vi.fn(),
  notify: vi.fn(),
  refetch: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    $fetch: m.fetch,
    $store: {
      notify: m.notify,
      atoms: { session: { value: { refetch: m.refetch } } },
    },
  },
}));
vi.mock("@/lib/webauthn", () => ({
  passkeysSupported: () => true,
  isPasskeyCancel: () => false,
  askForPasskey: async () => ({ id: "key" }),
}));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const press = () => fireEvent.click(screen.getByRole("button"));

describe("PasskeySignInButton", () => {
  it("goes on only once the app knows the new session", async () => {
    m.fetch
      .mockResolvedValueOnce({ data: { challenge: "c" }, error: null })
      .mockResolvedValueOnce({ data: { user: { id: "u1" } }, error: null });
    let arrive = () => {};
    m.refetch.mockReturnValue(
      new Promise<void>((resolve) => {
        arrive = resolve;
      }),
    );
    const onSuccess = vi.fn();
    render(<PasskeySignInButton onSuccess={onSuccess} />);
    press();
    await waitFor(() => expect(m.refetch).toHaveBeenCalledTimes(1));
    expect(m.notify).toHaveBeenCalledWith("$sessionSignal");
    expect(onSuccess).not.toHaveBeenCalled();
    arrive();
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
  });

  it("stays on the page when the passkey is refused", async () => {
    m.fetch.mockResolvedValue({ data: null, error: { message: "No" } });
    const onSuccess = vi.fn();
    render(<PasskeySignInButton onSuccess={onSuccess} />);
    press();
    await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith("No"));
    expect(m.refetch).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
