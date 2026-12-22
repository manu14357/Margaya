import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http-error";

const fetchers = vi.hoisted(() => ({
  getSignatureSettings: vi.fn(),
  listRecordSignatures: vi.fn(),
}));
vi.mock("@/fetchers/signature/signature", () => fetchers);
const passkey = vi.hoisted(() => ({
  offered: false,
  answer: {
    id: "cred",
    rawId: "cred",
    type: "public-key" as const,
    response: { clientDataJSON: "a", authenticatorData: "b", signature: "c" },
  },
}));
vi.mock("./passkey-sign", () => ({
  usePasskeySigning: () => passkey.offered,
  PasskeySignButton: ({
    onAnswer,
  }: {
    onAnswer: (answer: typeof passkey.answer) => void;
  }) => (
    <button type="button" onClick={() => onAnswer(passkey.answer)}>
      signatures:dialog.usePasskey
    </button>
  ),
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { name: "Dana" } } }) },
}));
vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US" },
  }),
}));

import { RecordSignatures } from "./record-signatures";
import { signatureErrorKey } from "./signature-errors";
import { useInlineSignature } from "./signature-fields";
import { useSignatureStep } from "./use-signature-step";

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const settings = (required: boolean) => ({
  kinds: [{ kind: "change_request", appKey: "items", required }],
  updatedAt: null,
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  passkey.offered = false;
});

describe("signature refusals", () => {
  it("maps the API codes to messages, and nothing else", () => {
    const refusal = (status: number, code: string) =>
      new HttpError(status, JSON.stringify({ code, message: "x" }));
    expect(signatureErrorKey(refusal(403, "SIGNATURE_INVALID"))).toBe(
      "signatures:errors.invalid",
    );
    expect(signatureErrorKey(refusal(400, "SIGNATURE_REQUIRED"))).toBe(
      "signatures:errors.required",
    );
    expect(signatureErrorKey(new HttpError(429, "slow down"))).toBe(
      "signatures:errors.tooMany",
    );
    expect(signatureErrorKey(refusal(403, "SIGNATURE_PASSKEY_INVALID"))).toBe(
      "signatures:errors.passkeyInvalid",
    );
    expect(signatureErrorKey(refusal(400, "SIGNATURE_NO_PASSKEY"))).toBe(
      "signatures:errors.noPasskey",
    );
    // Closing the browser's passkey prompt.
    expect(
      signatureErrorKey(new DOMException("closed", "NotAllowedError")),
    ).toBe("signatures:errors.passkeyCancelled");
    expect(signatureErrorKey(refusal(409, "STATUS_CONFLICT"))).toBeNull();
    expect(signatureErrorKey(new Error("boom"))).toBeNull();
  });
});

describe("useInlineSignature", () => {
  it("asks nothing while signatures are off", async () => {
    fetchers.getSignatureSettings.mockResolvedValue(settings(false));
    const { result } = renderHook(
      () => useInlineSignature("w1", "change_request", ["released"]),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.required).toBe(false);
    expect(result.current.ready).toBe(true);
    expect(result.current.signature).toBeUndefined();
    expect(result.current.fields).toBeNull();
  });

  it("needs the password while signatures are on, and shows a wrong one", async () => {
    fetchers.getSignatureSettings.mockResolvedValue(settings(true));
    const { result } = renderHook(
      () => useInlineSignature("w1", "change_request", ["released"]),
      { wrapper },
    );
    await waitFor(() => expect(result.current.required).toBe(true));
    expect(result.current.ready).toBe(false);
    render(<div>{result.current.fields}</div>, { wrapper });
    fireEvent.change(screen.getByLabelText("signatures:dialog.password"), {
      target: { value: "secret" },
    });
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.signature).toEqual({
      password: "secret",
      meaning: "released",
    });
    let handled = false;
    act(() => {
      handled = result.current.showError(
        new HttpError(403, JSON.stringify({ code: "SIGNATURE_INVALID" })),
      );
    });
    expect(handled).toBe(true);
    // The password is cleared after a refusal.
    expect(result.current.ready).toBe(false);
  });

  it("signs with a passkey instead of the password when one is offered", async () => {
    passkey.offered = true;
    fetchers.getSignatureSettings.mockResolvedValue(settings(true));
    const { result } = renderHook(
      () => useInlineSignature("w1", "change_request", ["released"]),
      { wrapper },
    );
    await waitFor(() => expect(result.current.required).toBe(true));
    const view = render(<div>{result.current.fields}</div>, { wrapper });
    fireEvent.click(screen.getByText("signatures:dialog.usePasskey"));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.signature).toEqual({
      passkey: passkey.answer,
      meaning: "released",
    });
    view.rerender(<div>{result.current.fields}</div>);
    expect(screen.getByText("signatures:dialog.passkeyConfirmed")).toBeTruthy();
    // A refused passkey answer is never sent again.
    act(() => {
      result.current.showError(
        new HttpError(
          403,
          JSON.stringify({ code: "SIGNATURE_PASSKEY_INVALID" }),
        ),
      );
    });
    expect(result.current.ready).toBe(false);
    expect(result.current.signature).toEqual({
      password: "",
      meaning: "released",
    });
  });

  it("is not ready until it knows, and offers another try", async () => {
    fetchers.getSignatureSettings.mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(
      () => useInlineSignature("w1", "change_request", ["released"]),
      { wrapper },
    );
    expect(result.current.ready).toBe(false);
    await waitFor(() => expect(result.current.fields).not.toBeNull());
    expect(result.current.ready).toBe(false);
    render(<div>{result.current.fields}</div>, { wrapper });
    expect(screen.getByText("signatures:errors.settingsFailed")).toBeTruthy();
    fetchers.getSignatureSettings.mockResolvedValue(settings(false));
    fireEvent.click(screen.getByText("signatures:errors.retry"));
    await waitFor(() => expect(result.current.ready).toBe(true));
  });

  it("shows the fields when the API asks for a signature nobody expected", async () => {
    fetchers.getSignatureSettings.mockResolvedValue(settings(false));
    const { result } = renderHook(
      () => useInlineSignature("w1", "change_request", ["released"]),
      { wrapper },
    );
    await waitFor(() => expect(result.current.ready).toBe(true));
    fetchers.getSignatureSettings.mockResolvedValue(settings(true));
    act(() => {
      result.current.showError(
        new HttpError(400, JSON.stringify({ code: "SIGNATURE_REQUIRED" })),
      );
    });
    expect(result.current.ready).toBe(false);
    render(<div>{result.current.fields}</div>, { wrapper });
    expect(screen.getByLabelText("signatures:dialog.password")).toBeTruthy();
    expect(screen.getByText("signatures:errors.required")).toBeTruthy();
  });
});

describe("useSignatureStep", () => {
  it("runs the action at once while signatures are off", async () => {
    fetchers.getSignatureSettings.mockResolvedValue(settings(false));
    const action = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(
      () => useSignatureStep("w1", "change_request"),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    let ran = false;
    await act(async () => {
      ran = await result.current.run(["released"], action);
    });
    expect(ran).toBe(true);
    expect(action).toHaveBeenCalledWith(undefined);
  });

  it("never runs unsigned while it can't tell whether to ask", async () => {
    fetchers.getSignatureSettings.mockRejectedValue(new Error("offline"));
    const action = vi.fn();
    const { result } = renderHook(
      () => useSignatureStep("w1", "change_request"),
      { wrapper },
    );
    await act(async () => {
      await expect(result.current.run(["released"], action)).rejects.toThrow(
        "offline",
      );
    });
    expect(action).not.toHaveBeenCalled();
  });

  it("asks when the API wants a signature after all", async () => {
    fetchers.getSignatureSettings.mockResolvedValue(settings(false));
    const action = vi
      .fn()
      .mockRejectedValueOnce(
        new HttpError(400, JSON.stringify({ code: "SIGNATURE_REQUIRED" })),
      );
    const { result } = renderHook(
      () => useSignatureStep("w1", "change_request"),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    await act(async () => {
      void result.current.run(["released"], action);
    });
    await waitFor(() => expect(result.current.dialog).not.toBeNull());
  });
});

describe("RecordSignatures", () => {
  it("shows nothing for a record without signatures", async () => {
    fetchers.listRecordSignatures.mockResolvedValue({ signatures: [] });
    const { container } = render(
      <RecordSignatures
        workspaceId="w1"
        recordType="change_request"
        recordId="c1"
      />,
      { wrapper },
    );
    await waitFor(() =>
      expect(fetchers.listRecordSignatures).toHaveBeenCalled(),
    );
    await waitFor(() => expect(container.textContent).toBe(""));
  });

  it("lists who signed, the meaning and the fingerprint", async () => {
    fetchers.listRecordSignatures.mockResolvedValue({
      signatures: [
        {
          id: "s1",
          kind: "change_request",
          recordType: "change_request",
          recordId: "c1",
          meaning: "released",
          userId: "u1",
          signerName: "Dana Lee",
          method: "password",
          contentHash: "abcdef0123456789abcdef",
          comment: "Checked",
          signedAt: "2026-12-12T10:00:00.000Z",
        },
      ],
    });
    render(
      <RecordSignatures
        workspaceId="w1"
        recordType="change_request"
        recordId="c1"
      />,
      { wrapper },
    );
    expect(await screen.findByText("Dana Lee")).toBeTruthy();
    expect(screen.getByText("signatures:meanings.released")).toBeTruthy();
    expect(screen.getByText("abcdef012345")).toBeTruthy();
    expect(screen.getByText("Checked")).toBeTruthy();
    expect(screen.queryByText("signatures:methods.passkey")).toBeNull();
  });

  it("marks a signature made with a passkey", async () => {
    fetchers.listRecordSignatures.mockResolvedValue({
      signatures: [
        {
          id: "s2",
          kind: "quality_issue_close",
          recordType: "quality_issue",
          recordId: "q1",
          meaning: "approved",
          userId: "u1",
          signerName: "Dana Lee",
          method: "passkey",
          contentHash: "0123456789abcdef0123",
          comment: null,
          signedAt: "2026-12-12T10:00:00.000Z",
        },
      ],
    });
    render(
      <RecordSignatures
        workspaceId="w1"
        recordType="quality_issue"
        recordId="q1"
      />,
      { wrapper },
    );
    expect(await screen.findByText("signatures:methods.passkey")).toBeTruthy();
  });

  it("hides itself when the record can't be read", async () => {
    fetchers.listRecordSignatures.mockRejectedValue(new HttpError(404, "no"));
    const { container } = render(
      <RecordSignatures
        workspaceId="w1"
        recordType="change_request"
        recordId="c1"
      />,
      { wrapper },
    );
    await waitFor(() =>
      expect(fetchers.listRecordSignatures).toHaveBeenCalled(),
    );
    await waitFor(() => expect(container.textContent).toBe(""));
  });
});
