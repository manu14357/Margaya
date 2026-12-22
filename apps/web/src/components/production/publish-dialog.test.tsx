import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PublishDialog } from "./instruction-page";

// The page around the dialog shows the version, which the build fills in.
vi.hoisted(() => vi.stubGlobal("__APP_VERSION__", "test"));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/queries/signature/use-signatures", () => ({
  useSignatureSettings: () => ({
    isPending: false,
    data: { kinds: [{ kind: "work_instruction", required: true }] },
  }),
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { name: "Mia" } } }) },
}));

afterEach(cleanup);

it("keeps no signing password and no note after it is closed", () => {
  const publish = vi.fn();
  const queries = new QueryClient();
  const dialog = (open: boolean) => (
    <QueryClientProvider client={queries}>
      <PublishDialog
        workspaceId="w1"
        version={2}
        open={open}
        onOpenChange={vi.fn()}
        pending={false}
        onPublish={publish}
      />
    </QueryClientProvider>
  );
  const { rerender } = render(dialog(true));
  const password = () =>
    screen.getByLabelText("signatures:dialog.password") as HTMLInputElement;
  const note = () =>
    screen.getByLabelText(
      "production:instructions.publishDialog.note",
    ) as HTMLTextAreaElement;
  fireEvent.change(password(), { target: { value: "secret words" } });
  fireEvent.change(note(), { target: { value: "new torque" } });
  expect(password().value).toBe("secret words");
  rerender(dialog(false));
  rerender(dialog(true));
  expect(password().value).toBe("");
  expect(note().value).toBe("");
  expect(
    screen.getByRole("button", {
      name: "production:instructions.publishDialog.confirm",
    }),
  ).toBeDisabled();
});
