import { LogOut } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Logo } from "@/components/common/logo";
import { Button } from "@/components/ui/button";
import useSignOut from "@/hooks/mutations/use-sign-out";
import { cn } from "@/lib/cn";

type SetupLayoutProps = {
  children: React.ReactNode;
  /** 1-based step of a multi-step flow; draws the progress rail. */
  progress?: { current: number; total: number };
  /** Shown beside the progress on phones, e.g. "First project". */
  stepName?: string;
  /** `lg` widens the column for the template gallery. */
  width?: "sm" | "md" | "lg";
};

/**
 * Full-screen frame for first-run setup (profile, invitations, onboarding):
 * a slim top bar with the logo and the step rail, then one centred column.
 */
export function SetupLayout({
  children,
  progress,
  stepName,
  width = "md",
}: SetupLayoutProps) {
  const { t } = useTranslation();
  return (
    <div className="flex h-svh w-full flex-col overflow-y-auto bg-background">
      <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border bg-background/95 px-4 backdrop-blur sm:gap-4 sm:px-6">
        <Logo className="flex items-end" />
        <div className="flex min-w-0 items-center gap-2 sm:gap-4">
          {progress ? (
            // Tighter on phones, so "Step 2 of 3 · First project" fits.
            <div className="flex min-w-0 items-center gap-2 sm:gap-3">
              <span className="min-w-0 truncate whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                {t("auth:onboarding.progress", {
                  current: progress.current,
                  total: progress.total,
                })}
                {stepName ? (
                  <span className="sm:hidden"> · {stepName}</span>
                ) : null}
              </span>
              <span className="flex shrink-0 items-center gap-1.5" aria-hidden>
                {Array.from({ length: progress.total }, (_, index) => {
                  const step = index + 1;
                  return (
                    <span
                      // biome-ignore lint/suspicious/noArrayIndexKey: fixed-length rail
                      key={index}
                      className={cn(
                        "h-1 rounded-full transition-all duration-200",
                        // Shorter on phones, so the step name fits on one line.
                        step < progress.current && "w-3 bg-primary sm:w-6",
                        step === progress.current && "w-6 bg-primary sm:w-10",
                        step > progress.current && "w-3 bg-border sm:w-6",
                      )}
                    />
                  );
                })}
              </span>
            </div>
          ) : null}
          <SetupSignOut />
        </div>
      </header>
      <main className="flex flex-1 flex-col items-center px-4 py-8 sm:px-6 sm:py-12">
        <div
          className={cn(
            "w-full sm:my-auto",
            width === "sm"
              ? "max-w-sm"
              : width === "lg"
                ? "max-w-3xl"
                : "max-w-lg",
          )}
        >
          {children}
        </div>
      </main>
    </div>
  );
}

/**
 * The way out of a setup flow that isn't for this account (a shared computer,
 * the wrong email): text from `sm` up, an icon with its name on phones.
 */
function SetupSignOut() {
  const { t } = useTranslation();
  const signOut = useSignOut();
  return (
    <Button
      aria-label={t("auth:onboarding.signOut")}
      className="shrink-0 text-muted-foreground hover:text-foreground"
      loading={signOut.isPending}
      onClick={() => signOut.mutate()}
      size="sm"
      variant="ghost"
    >
      <LogOut />
      <span className="hidden sm:inline">{t("auth:onboarding.signOut")}</span>
    </Button>
  );
}

/**
 * Heading block shared by the setup steps. The heading takes focus when its
 * step opens (tabindex -1), and a visually hidden prefix says which step it
 * is, so a screen reader hears "Step 2 of 3: Start your first project" once.
 */
export function SetupHeading({
  title,
  description,
  stepPrefix,
  headingRef,
}: {
  title: string;
  description?: React.ReactNode;
  stepPrefix?: string;
  headingRef?: React.Ref<HTMLHeadingElement>;
}) {
  return (
    <div className="space-y-1.5">
      <h1
        ref={headingRef}
        tabIndex={headingRef ? -1 : undefined}
        // Focus only moves the screen reader here; a heading isn't a control,
        // so it gets no ring (it showed on every page load).
        className="text-2xl text-foreground outline-none"
      >
        {stepPrefix ? <span className="sr-only">{stepPrefix} </span> : null}
        {title}
      </h1>
      {description ? (
        <p className="text-sm text-muted-foreground">{description}</p>
      ) : null}
    </div>
  );
}
