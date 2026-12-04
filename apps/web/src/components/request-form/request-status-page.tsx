import {
  CheckCircle2,
  CircleDashed,
  CircleSlash,
  Copy,
  Hammer,
  Inbox,
  Link2Off,
  XCircle,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import PageTitle from "@/components/page-title";
import { Skeleton } from "@/components/ui/skeleton";
import type { ReporterStatus } from "@/fetchers/intake-sources/intake-sources";
import { useReporterStatus } from "@/hooks/queries/intake-sources/use-intake-sources";
import { formatDate } from "@/lib/format";
import { Shell } from "./public-form-shell";

type State = ReporterStatus["state"];

const ICONS: Record<State, typeof Inbox> = {
  received: Inbox,
  accepted: Hammer,
  done: CheckCircle2,
  closed: CircleSlash,
  declined: XCircle,
  duplicate: Copy,
};

// Status colour carries meaning next to the word, never alone.
const TONES: Record<State, string> = {
  received: "text-[var(--status-unstarted)]",
  accepted: "text-[var(--status-started)]",
  done: "text-[var(--status-done)]",
  closed: "text-muted-foreground",
  declined: "text-muted-foreground",
  duplicate: "text-muted-foreground",
};

/** Static keys per state, for the i18n checks. */
function useStateText() {
  const { t } = useTranslation();
  const titles: Record<State, string> = {
    received: t("intake:reporterStatus.states.received"),
    accepted: t("intake:reporterStatus.states.accepted"),
    done: t("intake:reporterStatus.states.done"),
    closed: t("intake:reporterStatus.states.closed"),
    declined: t("intake:reporterStatus.states.declined"),
    duplicate: t("intake:reporterStatus.states.duplicate"),
  };
  const bodies: Record<State, string> = {
    received: t("intake:reporterStatus.bodies.received"),
    accepted: t("intake:reporterStatus.bodies.accepted"),
    done: t("intake:reporterStatus.bodies.done"),
    closed: t("intake:reporterStatus.bodies.closed"),
    declined: t("intake:reporterStatus.bodies.declined"),
    duplicate: t("intake:reporterStatus.bodies.duplicate"),
  };
  return { titles, bodies };
}

/** A reporter's private status link: the status and the team's note. */
export default function RequestStatusPage({ token }: { token: string }) {
  const { t } = useTranslation();
  const { data, isLoading, isError } = useReporterStatus(token);
  const { titles, bodies } = useStateText();

  if (isLoading) {
    return (
      <Shell>
        <div className="space-y-4" aria-busy="true">
          <Skeleton className="h-8 w-1/2" />
          <Skeleton className="h-20 w-full" />
        </div>
      </Shell>
    );
  }

  if (isError || !data) {
    return (
      <Shell>
        <PageTitle title={t("intake:reporterStatus.notFoundTitle")} />
        <div className="flex flex-col items-center gap-4 pt-16 text-center">
          <Link2Off
            className="size-8 text-muted-foreground"
            aria-hidden="true"
          />
          <h1 className="font-heading font-semibold text-2xl">
            {t("intake:reporterStatus.notFoundTitle")}
          </h1>
          <p className="text-muted-foreground text-sm">
            {t("intake:reporterStatus.notFoundBody")}
          </p>
        </div>
      </Shell>
    );
  }

  const Icon = ICONS[data.state] ?? CircleDashed;
  return (
    <Shell>
      <PageTitle title={t("intake:reporterStatus.pageTitle")} />
      <div className="space-y-6">
        <h1 className="font-heading font-semibold text-2xl">
          {t("intake:reporterStatus.heading")}
        </h1>
        <div className="flex items-start gap-3 rounded-md border p-4">
          <Icon
            className={`mt-0.5 size-6 shrink-0 ${TONES[data.state]}`}
            aria-hidden="true"
          />
          <div className="space-y-1" role="status">
            <p className="font-semibold text-lg">{titles[data.state]}</p>
            <p className="text-muted-foreground text-sm">
              {bodies[data.state]}
            </p>
          </div>
        </div>
        {data.note && (
          <div className="space-y-1">
            <h2 className="font-medium text-sm">
              {t("intake:reporterStatus.note")}
            </h2>
            <p className="whitespace-pre-line text-sm">{data.note}</p>
          </div>
        )}
        <p className="text-muted-foreground text-xs">
          {t("intake:reporterStatus.submitted", {
            date: formatDate(data.submittedAt, { dateStyle: "medium" }),
          })}
          {data.updatedAt !== data.submittedAt && (
            <>
              {" · "}
              {t("intake:reporterStatus.updated", {
                date: formatDate(data.updatedAt, { dateStyle: "medium" }),
              })}
            </>
          )}
        </p>
      </div>
    </Shell>
  );
}
