import { Link } from "@tanstack/react-router";
import useGetConfig from "@/hooks/queries/config/use-get-config";

type AuthToggleProps = {
  message: string;
  linkText: string;
  linkTo: string;
  /** Carried to the other auth screen so it returns to the same place. */
  redirect?: string;
  /** Carried too: it lets the invited person in and fills in their email. */
  invitation?: { invitationId?: string; email?: string };
};

export function AuthToggle({
  message,
  linkText,
  linkTo,
  redirect,
  invitation,
}: AuthToggleProps) {
  const { data: config } = useGetConfig();

  // Only the way to sign-up closes with registration; the way back to
  // sign-in must stay, or the sign-up screen is a dead end.
  if (
    linkTo === "/auth/sign-up" &&
    !invitation?.invitationId &&
    (config?.disableRegistration || config?.disablePasswordRegistration)
  ) {
    return null;
  }

  return (
    <div className="text-center text-sm text-muted-foreground mt-3">
      {message}{" "}
      <Link
        to={linkTo}
        search={{
          ...(redirect ? { redirect } : {}),
          ...(invitation?.invitationId ? invitation : {}),
        }}
        className="relative underline underline-offset-4 hover:text-primary pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-3.5"
      >
        {linkText}
      </Link>
    </div>
  );
}
