import { useQueryClient } from "@tanstack/react-query";
import { Link2, Pencil } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { JobSummaryDraft } from "@/components/ai-people/job-summary";
import {
  errorText,
  LoadError,
  OptionSelect,
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { LinkRow } from "@/components/purchasing/share-link-dialog";
import { ShareLinkOnce } from "@/components/purchasing/share-link-once";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type { CreatedShareLink } from "@/fetchers/purchasing/share-links";
import type { ServiceJob } from "@/fetchers/service/jobs";
import type { JobMutations } from "@/hooks/mutations/service/use-job-mutations";
import {
  useCreateShareLink,
  useRevokeShareLink,
  useShareLinks,
} from "@/hooks/queries/purchasing/use-share-links";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";
import { toast } from "@/lib/toast";
import { JOB_RECORD, useJobError } from "./job-ui";

const DAY_CHOICES = [7, 14, 30, 60, 90] as const;
const MAX_MESSAGE = 10_000;

/**
 * What the customer sees: the one message on their status page and the links
 * to that page. The page never shows prices, names of staff or why it waits.
 */
export function JobCustomerSection({
  workspaceId,
  job,
  mutations,
}: {
  workspaceId: string;
  job: ServiceJob;
  mutations: JobMutations;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const { canUpdateServiceJobs } = useWorkspacePermission();
  const [editing, setEditing] = useState(false);
  const canEdit = canUpdateServiceJobs() && job.status !== "cancelled";
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <RecordSection
        id={`${baseId}-message`}
        title={t("service:jobs.customer.messageTitle")}
        actions={
          canEdit && (
            <Button variant="ghost" size="xs" onClick={() => setEditing(true)}>
              <Pencil aria-hidden />
              {t("service:jobs.actions.edit")}
            </Button>
          )
        }
      >
        <p className="text-muted-foreground text-sm">
          {t("service:jobs.customer.messageHint")}
        </p>
        {job.customerMessage ? (
          <p className="whitespace-pre-line break-words rounded-lg border border-border bg-card px-3 py-2 text-sm">
            {job.customerMessage}
          </p>
        ) : (
          <SectionEmpty>{t("service:jobs.customer.noMessage")}</SectionEmpty>
        )}
      </RecordSection>
      <StatusLinks workspaceId={workspaceId} job={job} />
      <MessageDialog
        workspaceId={workspaceId}
        job={job}
        mutations={mutations}
        open={editing}
        onOpenChange={setEditing}
      />
    </div>
  );
}

function MessageDialog({
  workspaceId,
  job,
  mutations,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  job: ServiceJob;
  mutations: JobMutations;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const explain = useJobError();
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setMessage(job.customerMessage ?? "");
    setError(null);
  }, [open, job.customerMessage]);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("service:jobs.customer.messageTitle")}
      description={t("service:jobs.customer.messageHint")}
      submitLabel={t("service:jobs.actions.save")}
      pending={mutations.update.isPending}
      error={error}
      onSubmit={() => {
        setError(null);
        mutations.update.mutate(
          { customerMessage: message.trim() || null },
          {
            onSuccess: () => onOpenChange(false),
            onError: (caught) => setError(explain(caught)),
          },
        );
      }}
    >
      <FormField id={id} label={t("service:jobs.fields.customerMessage")}>
        <Textarea
          id={id}
          value={message}
          rows={5}
          maxLength={MAX_MESSAGE}
          onChange={(event) => setMessage(event.target.value)}
        />
      </FormField>
      <JobSummaryDraft
        workspaceId={workspaceId}
        jobId={job.id}
        projectId={job.task?.projectId}
        onUse={(text) => setMessage(text.slice(0, MAX_MESSAGE))}
      />
    </FormDialog>
  );
}

/** Links to the job's status page: make one, see who opened it, turn it off. */
function StatusLinks({
  workspaceId,
  job,
}: {
  workspaceId: string;
  job: ServiceJob;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const queryClient = useQueryClient();
  const { canUpdateServiceJobs } = useWorkspacePermission();
  // The job's status link needs service_job:update only (service-job/share.ts).
  const allowed = canUpdateServiceJobs();
  const record = { recordType: JOB_RECORD, recordId: job.id } as const;
  const links = useShareLinks(workspaceId, record, allowed);
  const create = useCreateShareLink(workspaceId);
  const revoke = useRevokeShareLink(workspaceId);
  const [days, setDays] = useState<string | null>(null);
  const [made, setMade] = useState<CreatedShareLink | null>(null);
  // A second click arrives before the button is busy, and would leave a
  // working link whose address nobody saw.
  const making = useRef(false);
  if (!allowed) return null;
  const changed = () =>
    void queryClient.invalidateQueries({
      queryKey: ["service", workspaceId],
    });

  const make = () => {
    if (making.current) return;
    making.current = true;
    create.mutate(
      {
        ...record,
        kind: "service_status",
        recipientName: job.contact?.name ?? null,
        recipientEmail: job.contact?.email ?? null,
        ...(days ? { expiresInDays: Number(days) } : {}),
      },
      {
        onSuccess: (link) => {
          setMade(link);
          changed();
        },
        onError: (error) =>
          toast.error(errorText(error, t("purchasing:links.createFailed"))),
        onSettled: () => {
          making.current = false;
        },
      },
    );
  };
  const statusLinks =
    links.data?.links.filter((link) => link.kind === "service_status") ?? [];

  return (
    <RecordSection
      id={`${baseId}-links`}
      title={t("service:jobs.customer.linksTitle")}
    >
      <div className="flex min-w-0 flex-col gap-4">
        <p className="text-muted-foreground text-sm">
          {t("service:jobs.customer.linksHint")}
        </p>
        {made && (
          <div className="flex flex-col gap-1.5" role="status">
            <ShareLinkOnce
              url={made.url}
              label={t("purchasing:links.newLink")}
            />
            <p className="text-muted-foreground text-xs">
              {t("purchasing:links.once", {
                date: formatDateMedium(made.expiresAt),
              })}
            </p>
          </div>
        )}
        {job.status === "cancelled" ? (
          <p className="text-muted-foreground text-sm">
            {t("service:jobs.customer.cancelled")}
          </p>
        ) : (
          !made && (
            <div className="flex flex-wrap items-end gap-2">
              <div className="flex w-full flex-col gap-1.5 sm:w-60">
                <Label htmlFor={`${baseId}-days`}>
                  {t("purchasing:links.worksFor")}
                </Label>
                <OptionSelect
                  id={`${baseId}-days`}
                  value={days}
                  onChange={setDays}
                  noneLabel={t("purchasing:links.workspaceDefault")}
                  options={DAY_CHOICES.map((count) => ({
                    value: String(count),
                    label: t("purchasing:links.days", { count }),
                  }))}
                />
              </div>
              <Button onClick={make} loading={create.isPending}>
                <Link2 aria-hidden />
                {t("purchasing:links.create")}
              </Button>
            </div>
          )
        )}
        {links.isPending ? (
          <Skeleton className="h-14 w-full" />
        ) : links.isError ? (
          <LoadError onRetry={() => void links.refetch()} />
        ) : statusLinks.length === 0 ? (
          <SectionEmpty>{t("purchasing:links.empty")}</SectionEmpty>
        ) : (
          <SectionList>
            {statusLinks.map((link) => (
              <LinkRow
                key={link.id}
                link={link}
                pending={revoke.isPending && revoke.variables === link.id}
                onTurnOff={() =>
                  revoke.mutate(link.id, {
                    onSuccess: () => {
                      if (made?.id === link.id) setMade(null);
                      changed();
                      toast.success(t("purchasing:links.turnedOff"));
                    },
                    onError: (error) =>
                      toast.error(
                        errorText(error, t("purchasing:links.turnOffFailed")),
                      ),
                  })
                }
              />
            ))}
          </SectionList>
        )}
        {made && (
          <Button
            variant="outline"
            size="sm"
            className="w-fit"
            onClick={() => setMade(null)}
          >
            {t("service:jobs.customer.another")}
          </Button>
        )}
      </div>
    </RecordSection>
  );
}
