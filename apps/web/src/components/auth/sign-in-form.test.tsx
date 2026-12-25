import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toast } from "@/lib/toast";
import { SignInForm } from "./sign-in-form";
import { SignUpForm } from "./sign-up-form";
import { TwoFactorChallenge } from "./two-factor-challenge";

const auth = vi.hoisted(() => ({
  signInEmail: vi.fn(),
  verifyTotp: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  useRouter: () => ({ history: {}, navigate: vi.fn() }),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    // A count shows after the key, so tests can read the wait.
    t: (key: string, options?: { count?: number }) =>
      options?.count === undefined ? key : `${key}:${options.count}`,
  }),
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    signIn: { email: auth.signInEmail },
    signUp: {},
    twoFactor: { verifyTotp: auth.verifyTotp },
  },
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("password fields", () => {
  it("names the sign-in password input by its label", () => {
    render(<SignInForm onSuccess={vi.fn()} />);
    const input = screen.getByLabelText("auth:forms.password");
    expect(input.tagName).toBe("INPUT");
    expect(input).toHaveAttribute("autocomplete", "current-password");
  });

  it("names the sign-up password input by its label", () => {
    render(<SignUpForm />);
    const input = screen.getByLabelText("auth:forms.password");
    expect(input.tagName).toBe("INPUT");
    expect(input).toHaveAttribute("autocomplete", "new-password");
  });

  it("gives the show-password toggle a focus ring and a 44px touch target", () => {
    for (const form of [
      <SignInForm key="in" onSuccess={vi.fn()} />,
      <SignUpForm key="up" />,
    ]) {
      render(form);
      const toggle = screen.getByRole("button", {
        name: "auth:forms.showPassword",
      });
      expect(toggle).toHaveClass(
        "size-8",
        "focus-visible:ring-2",
        "pointer-coarse:size-10",
        "pointer-coarse:after:-inset-0.5",
      );
      cleanup();
    }
  });
});

describe("two-factor code", () => {
  it("tells the page while a code is asked for, so it can hide the rest", async () => {
    auth.signInEmail.mockResolvedValue({ data: { twoFactorRedirect: true } });
    const onCodeStep = vi.fn();
    render(<SignInForm defaultEmail="a@b.test" onCodeStep={onCodeStep} />);
    fireEvent.change(screen.getByLabelText("auth:forms.password"), {
      target: { value: "secret-password" },
    });
    fireEvent.submit(
      screen.getByLabelText("auth:forms.password").closest("form") as Element,
    );
    await waitFor(() => expect(onCodeStep).toHaveBeenLastCalledWith(true));
    fireEvent.click(
      screen.getByRole("button", {
        name: "accountSecurity:platform.challenge.back",
      }),
    );
    expect(onCodeStep).toHaveBeenLastCalledWith(false);
    expect(screen.getByLabelText("auth:forms.password")).toHaveValue("");
  });

  it("takes a pasted code with a space in it", () => {
    render(<TwoFactorChallenge onSuccess={vi.fn()} onBack={vi.fn()} />);
    const input = screen.getByRole("textbox");
    expect(input).not.toHaveAttribute("maxlength");
    fireEvent.change(input, { target: { value: "123 456" } });
    expect(input).toHaveValue("123456");
  });
});

describe("missing fields", () => {
  it("asks for the password instead of sending an empty one", async () => {
    render(<SignInForm defaultEmail="a@margaya.test" onSuccess={vi.fn()} />);
    fireEvent.click(
      screen.getByRole("button", { name: "auth:signInForm.signIn" }),
    );
    expect(
      await screen.findByText("auth:signInForm.passwordRequired"),
    ).toBeInTheDocument();
    expect(auth.signInEmail).not.toHaveBeenCalled();
  });

  it("asks for a name before creating an account", async () => {
    render(<SignUpForm />);
    fireEvent.click(
      screen.getByRole("button", { name: "auth:signUpForm.createAccount" }),
    );
    expect(
      await screen.findByText("auth:profileSetup.validation.nameRequired"),
    ).toBeInTheDocument();
  });
});

describe("forgotten password link", () => {
  it("is offered only when the server can send reset emails", () => {
    const { rerender } = render(<SignInForm onSuccess={vi.fn()} />);
    expect(screen.queryByText("auth:signInForm.forgotPassword")).toBeNull();

    rerender(<SignInForm onSuccess={vi.fn()} showForgotPassword />);
    expect(
      screen.getByRole("link", { name: "auth:signInForm.forgotPassword" }),
    ).toHaveAttribute("href", "/auth/forgot-password");
  });
});

// Better Auth's own words for a ban are English; every sign-in step shows the
// translated message the sign-in page uses for the same code.
describe("a banned account", () => {
  const banned = {
    data: null,
    error: {
      code: "BANNED_USER",
      message: "You have been banned from this application",
    },
  };

  it("is told so in its language at the password step", async () => {
    auth.signInEmail.mockResolvedValue(banned);
    render(<SignInForm onSuccess={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("auth:forms.email"), {
      target: { value: "banned@example.com" },
    });
    fireEvent.change(screen.getByLabelText("auth:forms.password"), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "auth:signInForm.signIn" }),
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "auth:signIn.errors.banned_user",
      ),
    );
  });

  it("is told so at the two-factor step, where a wrong code stays a wrong code", async () => {
    auth.verifyTotp.mockResolvedValueOnce(banned).mockResolvedValueOnce({
      data: null,
      error: { code: "INVALID_CODE", message: "Invalid code" },
    });
    render(<TwoFactorChallenge onSuccess={vi.fn()} onBack={vi.fn()} />);
    const code = screen.getByLabelText(
      "accountSecurity:platform.twoFactor.code",
    );
    const verify = screen.getByRole("button", {
      name: "accountSecurity:platform.twoFactor.verify",
    });
    fireEvent.change(code, { target: { value: "123456" } });
    fireEvent.click(verify);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "auth:signIn.errors.banned_user",
    );

    fireEvent.click(verify);
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "accountSecurity:platform.challenge.invalid",
      ),
    );
  });
});

// The server refuses further attempts for an account for a while after too
// many wrong passwords or codes, and says how long (retryAfter, in seconds).
describe("an account that has to wait", () => {
  const locked = (retryAfter?: number) => ({
    data: null,
    error: {
      code: "SIGN_IN_LOCKED",
      message: "Too many failed attempts. Try again in 2 minutes.",
      status: 429,
      retryAfter,
    },
  });

  it("is told how long under the password field, not in a toast", async () => {
    auth.signInEmail.mockResolvedValue(locked(95));
    render(<SignInForm onSuccess={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("auth:forms.email"), {
      target: { value: "ada@example.com" },
    });
    fireEvent.change(screen.getByLabelText("auth:forms.password"), {
      target: { value: "a wrong guess" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "auth:signInForm.signIn" }),
    );

    expect(
      await screen.findByText("auth:signInForm.locked:2"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("auth:forms.password")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("is told how long at the two-factor step", async () => {
    auth.verifyTotp
      .mockResolvedValueOnce(locked(60))
      .mockResolvedValueOnce(locked())
      .mockResolvedValueOnce({
        data: null,
        error: { code: "ACCOUNT_TEMPORARILY_LOCKED", message: "Locked" },
      });
    render(<TwoFactorChallenge onSuccess={vi.fn()} onBack={vi.fn()} />);
    fireEvent.change(
      screen.getByLabelText("accountSecurity:platform.twoFactor.code"),
      { target: { value: "123456" } },
    );
    const verify = screen.getByRole("button", {
      name: "accountSecurity:platform.twoFactor.verify",
    });

    fireEvent.click(verify);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "accountSecurity:platform.challenge.locked:1",
    );
    // No wait in the answer: at least a minute.
    fireEvent.click(verify);
    await waitFor(() => expect(auth.verifyTotp).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "accountSecurity:platform.challenge.locked:1",
    );
    // Better Auth's own lock gives no time; it lasts 15 minutes.
    fireEvent.click(verify);
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "accountSecurity:platform.challenge.locked:15",
      ),
    );
  });

  it("is sent back to sign-in once the code step can no longer finish", async () => {
    for (const code of [
      "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE",
      "INVALID_TWO_FACTOR_COOKIE",
    ]) {
      auth.verifyTotp.mockResolvedValueOnce({
        data: null,
        error: { code, message: "English from the server" },
      });
      render(<TwoFactorChallenge onSuccess={vi.fn()} onBack={vi.fn()} />);
      fireEvent.change(
        screen.getByLabelText("accountSecurity:platform.twoFactor.code"),
        { target: { value: "123456" } },
      );
      fireEvent.click(
        screen.getByRole("button", {
          name: "accountSecurity:platform.twoFactor.verify",
        }),
      );
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "accountSecurity:platform.challenge.expired",
      );
      expect(
        screen.getByRole("button", {
          name: "accountSecurity:platform.challenge.back",
        }),
      ).toBeInTheDocument();
      cleanup();
    }
  });
});
