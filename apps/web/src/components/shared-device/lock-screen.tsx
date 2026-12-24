import { Link } from "@tanstack/react-router";
import {
  Delete,
  Lock,
  MonitorSmartphone,
  ScanLine,
  Search,
} from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { Logo } from "@/components/common/logo";
import PageTitle from "@/components/page-title";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  findSharedDeviceBadge,
  forgetSharedDevice,
  type SharedDeviceLockScreen as LockScreenData,
  SharedDeviceAuthError,
  unlockSharedDevice,
} from "@/fetchers/shared-device/shared-devices";
import { useSharedDeviceLockScreen } from "@/hooks/queries/shared-device/use-shared-devices";
import { HttpError } from "@/lib/http-error";
import { clearPendingLock } from "@/lib/lock-shared-device";
import {
  forgetSharedDeviceBrowser,
  markSharedDeviceBrowser,
  recentDevicePeople,
  rememberDevicePerson,
  sharedDeviceLandingPath,
} from "@/lib/shared-device";

type Person = { id: string; name: string };

const MAX_PIN = 8;
// A chosen name with no PIN typed goes back to the list, so the next person
// doesn't find someone else picked.
const PIN_STEP_IDLE_MS = 45_000;
const SEARCH_FROM = 12;

/**
 * A shared device's lock screen: pick yourself (or scan your badge), type
 * your PIN, and the device opens as you. Large targets for gloves and
 * tablets; works from phone width up.
 */
export function SharedDeviceLockScreen() {
  const { t } = useTranslation();
  const { data, isLoading, error } = useSharedDeviceLockScreen();
  const notEnrolled = error instanceof HttpError && error.status === 401;

  useEffect(() => {
    if (data) markSharedDeviceBrowser();
    if (notEnrolled) forgetSharedDeviceBrowser();
  }, [data, notEnrolled]);

  return (
    <div className="flex h-svh w-full flex-col overflow-y-auto bg-background">
      <PageTitle
        title={data?.device.name ?? t("settings:sharedDeviceLock.title")}
      />
      <header className="flex items-center justify-between gap-3 border-b px-4 py-3 sm:px-6">
        <Logo className="flex items-end" />
        {data ? (
          <div className="min-w-0 text-end">
            <p className="truncate font-medium text-sm">{data.device.name}</p>
            <p className="truncate text-muted-foreground text-xs">
              {[data.device.location, data.device.workspaceName]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
        ) : null}
      </header>
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 py-6 sm:px-6">
        {isLoading ? (
          <div className="grid gap-3 sm:grid-cols-3" aria-busy="true">
            {[0, 1, 2, 3, 4, 5].map((key) => (
              <Skeleton key={key} className="h-16 w-full" />
            ))}
          </div>
        ) : notEnrolled ? (
          <NotEnrolled />
        ) : error || !data ? (
          <Alert variant="error">
            <AlertDescription>
              {t("settings:sharedDeviceLock.loadError")}
            </AlertDescription>
          </Alert>
        ) : !data.enabled ? (
          <Alert variant="warning">
            <Lock />
            <AlertDescription>
              {t("settings:sharedDeviceLock.turnedOff")}
            </AlertDescription>
          </Alert>
        ) : (
          <Unlock data={data} />
        )}
      </main>
      {data ? <ForgetDevice /> : null}
    </div>
  );
}

function NotEnrolled() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center gap-3 py-12 text-center">
      <MonitorSmartphone
        aria-hidden
        className="size-10 text-muted-foreground"
      />
      <h1 className="font-semibold text-lg">
        {t("settings:sharedDeviceLock.notEnrolledTitle")}
      </h1>
      <p className="max-w-sm text-muted-foreground text-sm">
        {t("settings:sharedDeviceLock.notEnrolledDescription")}
      </p>
      <Button render={<Link to="/auth/sign-in" />} className="h-11 sm:h-11">
        {t("settings:sharedDeviceLock.signIn")}
      </Button>
    </div>
  );
}

function Unlock({ data }: { data: LockScreenData }) {
  const [person, setPerson] = useState<Person | null>(null);
  const back = useCallback(() => setPerson(null), []);
  return person ? (
    <PinStep person={person} onBack={back} />
  ) : (
    <PersonStep people={data.people} onPick={setPerson} />
  );
}

function PersonStep({
  people,
  onPick,
}: {
  people: Person[];
  onPick: (person: Person) => void;
}) {
  const { t } = useTranslation();
  const ids = useId();
  const [query, setQuery] = useState("");
  const [badge, setBadge] = useState("");
  const [badgeProblem, setBadgeProblem] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const badgeInput = useRef<HTMLInputElement>(null);

  const shown = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return needle
      ? people.filter((person) =>
          person.name.toLocaleLowerCase().includes(needle),
        )
      : people;
  }, [people, query]);

  // A long list starts with who used this device last. A short one keeps its
  // order, so people find themselves in the same place every time.
  const recent = useMemo(() => {
    if (people.length < SEARCH_FROM || query.trim()) return [];
    return recentDevicePeople().flatMap(
      (id) => people.find((person) => person.id === id) ?? [],
    );
  }, [people, query]);

  // A badge scanner types like a keyboard and ends with Enter.
  const lookUp = async () => {
    const code = badge.trim();
    if (!code) return;
    setLooking(true);
    setBadgeProblem(null);
    try {
      const match = await findSharedDeviceBadge(code);
      setBadge("");
      onPick(match);
    } catch (error) {
      setBadge("");
      setBadgeProblem(
        error instanceof HttpError && error.status === 429
          ? t("settings:sharedDeviceLock.tooManyTries")
          : t("settings:sharedDeviceLock.badgeUnknown"),
      );
      badgeInput.current?.focus();
    } finally {
      setLooking(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <h1 className="font-semibold text-xl sm:text-2xl">
        {t("settings:sharedDeviceLock.whoIsThis")}
      </h1>

      <form
        className="flex flex-col gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          void lookUp();
        }}
      >
        <label htmlFor={`${ids}-badge`} className="font-medium text-sm">
          {t("settings:sharedDeviceLock.badgeLabel")}
        </label>
        <div className="flex gap-2">
          <Input
            ref={badgeInput}
            id={`${ids}-badge`}
            type="password"
            autoComplete="off"
            value={badge}
            maxLength={256}
            className="h-12 text-base"
            onChange={(event) => setBadge(event.target.value)}
          />
          <Button
            type="submit"
            variant="outline"
            className="h-12 shrink-0 sm:h-12"
            loading={looking}
            disabled={!badge.trim() || looking}
          >
            <ScanLine aria-hidden />
            {t("settings:sharedDeviceLock.badgeFind")}
          </Button>
        </div>
        {badgeProblem ? (
          <p role="alert" className="text-destructive text-sm">
            {badgeProblem}
          </p>
        ) : null}
      </form>

      {people.length === 0 ? (
        <Alert>
          <AlertDescription>
            {t("settings:sharedDeviceLock.noPeople")}
          </AlertDescription>
        </Alert>
      ) : (
        <section className="flex flex-col gap-3">
          {people.length >= SEARCH_FROM ? (
            <div className="relative">
              <Search
                aria-hidden
                className="pointer-events-none absolute z-10 start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                type="search"
                value={query}
                aria-label={t("settings:sharedDeviceLock.search")}
                placeholder={t("settings:sharedDeviceLock.search")}
                className="h-12 ps-9 text-base"
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
          ) : null}
          {recent.length > 0 ? (
            <>
              <h2 className="font-medium text-muted-foreground text-sm">
                {t("settings:sharedDeviceLock.recent")}
              </h2>
              <PeopleGrid
                people={recent}
                label={t("settings:sharedDeviceLock.recent")}
                onPick={onPick}
              />
              <h2 className="mt-3 font-medium text-muted-foreground text-sm">
                {t("settings:sharedDeviceLock.everyone")}
              </h2>
            </>
          ) : null}
          <PeopleGrid
            people={shown}
            label={t("settings:sharedDeviceLock.peopleLabel")}
            onPick={onPick}
          />
        </section>
      )}
    </div>
  );
}

function PeopleGrid({
  people,
  label,
  onPick,
}: {
  people: Person[];
  label: string;
  onPick: (person: Person) => void;
}) {
  return (
    <ul
      className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 md:grid-cols-3"
      aria-label={label}
    >
      {people.map((person) => (
        <li key={person.id}>
          <button
            type="button"
            className="flex min-h-16 w-full items-center gap-3 rounded-xl border bg-card px-4 py-3 text-start shadow-xs/5 outline-none transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.99]"
            onClick={() => onPick(person)}
          >
            <span
              aria-hidden
              className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary"
            >
              {initials(person.name)}
            </span>
            <span className="min-w-0 truncate font-medium text-base">
              {person.name}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function PinStep({ person, onBack }: { person: Person; onBack: () => void }) {
  const { t } = useTranslation();
  const ids = useId();
  const [pin, setPin] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const lastTouch = useRef(Date.now());

  useEffect(() => {
    input.current?.focus();
    const timer = window.setInterval(() => {
      if (Date.now() - lastTouch.current > PIN_STEP_IDLE_MS) onBack();
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [onBack]);

  const type = (next: string) => {
    lastTouch.current = Date.now();
    setProblem(null);
    setPin(next.replace(/\D/g, "").slice(0, MAX_PIN));
  };

  const submit = async () => {
    if (pin.length < 6 || working) return;
    setWorking(true);
    try {
      const result = await unlockSharedDevice({ userId: person.id, pin });
      rememberDevicePerson(person.id);
      clearPendingLock();
      // A reload, so the app starts fresh as this person.
      window.location.replace(sharedDeviceLandingPath(result));
    } catch (error) {
      setPin("");
      setWorking(false);
      setProblem(unlockProblem(error, t));
      input.current?.focus();
    }
  };

  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

  return (
    <form
      className="mx-auto flex w-full max-w-sm flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="flex flex-col items-center gap-2 text-center">
        <span
          aria-hidden
          className="flex size-14 items-center justify-center rounded-full bg-primary/10 font-semibold text-lg text-primary"
        >
          {initials(person.name)}
        </span>
        <h1 className="font-semibold text-xl">{person.name}</h1>
        <label htmlFor={`${ids}-pin`} className="text-muted-foreground text-sm">
          {t("settings:sharedDeviceLock.enterPin")}
        </label>
      </div>
      <Input
        ref={input}
        id={`${ids}-pin`}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={MAX_PIN}
        value={pin}
        className="h-14 font-mono text-2xl sm:text-2xl [&_input]:h-full [&_input]:text-center [&_input]:leading-none [&_input]:tracking-[0.5em]"
        onChange={(event) => type(event.target.value)}
      />
      {problem ? (
        <p role="alert" className="text-center text-destructive text-sm">
          {problem}
        </p>
      ) : null}
      <div className="grid grid-cols-3 gap-3">
        {keys.map((digit) => (
          <PadKey key={digit} onPress={() => type(pin + digit)}>
            {digit}
          </PadKey>
        ))}
        <PadKey
          onPress={() => type(pin.slice(0, -1))}
          label={t("settings:sharedDeviceLock.backspace")}
        >
          <Delete aria-hidden className="size-6" />
        </PadKey>
        <PadKey onPress={() => type(`${pin}0`)}>0</PadKey>
        <PadKey
          onPress={() => type("")}
          label={t("settings:sharedDeviceLock.clear")}
        >
          <span className="text-base">
            {t("settings:sharedDeviceLock.clear")}
          </span>
        </PadKey>
      </div>
      <Button
        type="submit"
        className="h-14 text-lg sm:h-14 sm:text-lg"
        loading={working}
        disabled={pin.length < 6 || working}
      >
        {t("settings:sharedDeviceLock.unlock")}
      </Button>
      <Button
        type="button"
        variant="ghost"
        className="h-12 sm:h-12"
        onClick={onBack}
      >
        {t("settings:sharedDeviceLock.notMe")}
      </Button>
    </form>
  );
}

function PadKey({
  children,
  label,
  onPress,
}: {
  children: ReactNode;
  label?: string;
  onPress: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      className="flex h-16 items-center justify-center rounded-xl border bg-card font-medium text-2xl shadow-xs/5 outline-none transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97] sm:h-18"
      onClick={onPress}
    >
      {children}
    </button>
  );
}

function ForgetDevice() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const forget = async () => {
    try {
      await forgetSharedDevice();
    } finally {
      forgetSharedDeviceBrowser();
      window.location.replace("/auth/sign-in");
    }
  };
  return (
    <footer className="flex justify-center px-4 pb-4">
      <Button variant="link" size="sm" onClick={() => setOpen(true)}>
        {t("settings:sharedDeviceLock.forget")}
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("settings:sharedDeviceLock.forgetConfirm.title")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("settings:sharedDeviceLock.forgetConfirm.description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" size="sm" />}>
              {t("common:actions.cancel")}
            </AlertDialogClose>
            <AlertDialogClose
              render={
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => void forget()}
                />
              }
            >
              {t("settings:sharedDeviceLock.forgetConfirm.confirm")}
            </AlertDialogClose>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </footer>
  );
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? [parts[0], parts.at(-1)] : parts;
  return letters
    .map((part) => Array.from(part ?? "")[0] ?? "")
    .join("")
    .toLocaleUpperCase();
}

function unlockProblem(
  error: unknown,
  t: (key: string, options?: Record<string, unknown>) => string,
) {
  if (!(error instanceof SharedDeviceAuthError)) {
    return t("settings:sharedDeviceLock.errors.generic");
  }
  switch (error.code) {
    case "WRONG_PIN":
      return t("settings:sharedDeviceLock.errors.wrongPin");
    case "LOCKED_OUT": {
      const minutes = Math.max(
        1,
        Math.ceil((error.retryAfterSeconds ?? 60) / 60),
      );
      // The daily cap can keep someone out for up to a day.
      return minutes >= 60
        ? t("settings:sharedDeviceLock.errors.lockedOutHours", {
            count: Math.ceil(minutes / 60),
          })
        : t("settings:sharedDeviceLock.errors.lockedOut", { count: minutes });
    }
    case "TURNED_OFF":
      return t("settings:sharedDeviceLock.turnedOff");
    case "NOT_ENROLLED":
      return t("settings:sharedDeviceLock.notEnrolledTitle");
    case "TWO_FACTOR_SETUP_NEEDED":
      return t("settings:sharedDeviceLock.errors.twoFactor");
    default:
      return error.status === 429
        ? t("settings:sharedDeviceLock.tooManyTries")
        : t("settings:sharedDeviceLock.errors.generic");
  }
}
