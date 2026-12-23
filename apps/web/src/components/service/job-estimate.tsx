import {
  ArrowDown,
  ArrowUp,
  CircleCheck,
  CircleX,
  Clock,
  Download,
  MoreHorizontal,
  Pencil,
  Plus,
  Send,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { ConfirmStep } from "@/components/purchasing/quote-ui";
import { SalesMoney } from "@/components/sales/money";
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import type { ServiceJob, ServiceJobLine } from "@/fetchers/service/jobs";
import type { JobMutations } from "@/hooks/mutations/service/use-job-mutations";
import { formatDateMedium, formatDateTime } from "@/lib/format";
import { toast } from "@/lib/toast";
import { AnswerDialog, SendEstimateDialog } from "./estimate-dialogs";
import { EstimateLineDialog, estimateInput } from "./job-part-dialogs";
import { LineRow } from "./job-sections";
import { allows, useJobError } from "./job-ui";
import { EstimateStatusBadge } from "./status";
import { useEstimatePdf } from "./use-estimate-pdf";

/**
 * What the customer is asked to approve before the work starts. While they
 * have it, or have approved it, it can't change; "New version" frees it.
 */
export function JobEstimateSection({
  workspaceId,
  job,
  mutations,
}: {
  workspaceId: string;
  job: ServiceJob;
  mutations: JobMutations;
}) {
  const { t } = useTranslation();
  const explain = useJobError();
  const pdf = useEstimatePdf(workspaceId, job);
  const [line, setLine] = useState<ServiceJobLine | null>(null);
  const [editing, setEditing] = useState(false);
  const [sending, setSending] = useState(false);
  const [answering, setAnswering] = useState<"approved" | "declined" | null>(
    null,
  );
  const [revising, setRevising] = useState(false);
  const { estimate } = job;
  const editable = allows(job, "change_estimate");
  const failed = (caught: unknown) => toast.error(explain(caught));
  const save = (lines: readonly ServiceJobLine[]) =>
    mutations.saveEstimate.mutate(
      { lines: estimateInput(lines) },
      { onError: failed },
    );
  const move = (index: number, by: -1 | 1) => {
    const lines = [...estimate.lines];
    const [moved] = lines.splice(index, 1);
    if (!moved) return;
    lines.splice(index + by, 0, moved);
    save(lines);
  };
  const edit = (next: ServiceJobLine | null) => {
    setLine(next);
    setEditing(true);
  };

  const menu = (one: ServiceJobLine, index: number) => (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("service:jobs.parts.actionsFor", {
              name: one.description,
            })}
          />
        }
      >
        <MoreHorizontal aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem onClick={() => edit(one)}>
          <Pencil aria-hidden />
          {t("service:jobs.parts.edit")}
        </MenuItem>
        {index > 0 && (
          <MenuItem onClick={() => move(index, -1)}>
            <ArrowUp aria-hidden />
            {t("service:jobs.estimate.up")}
          </MenuItem>
        )}
        {index < estimate.lines.length - 1 && (
          <MenuItem onClick={() => move(index, 1)}>
            <ArrowDown aria-hidden />
            {t("service:jobs.estimate.down")}
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuItem
          variant="destructive"
          onClick={() =>
            save(estimate.lines.filter((other) => other.id !== one.id))
          }
        >
          <Trash2 aria-hidden />
          {t("service:jobs.parts.remove")}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <EstimateState
        job={job}
        onAnswer={setAnswering}
        onRevise={() => setRevising(true)}
      />
      <RecordSection
        id="job-estimate"
        title={
          <span className="inline-flex items-center gap-2">
            {t("service:jobs.estimate.title")}
            {estimate.status !== "none" && (
              <EstimateStatusBadge status={estimate.status} />
            )}
          </span>
        }
        actions={
          <>
            {estimate.lines.length > 0 && job.pricesShown && (
              <Button
                variant="ghost"
                size="xs"
                loading={pdf.busy}
                onClick={() => void pdf.download()}
              >
                <Download aria-hidden />
                {t("service:jobs.estimate.download")}
              </Button>
            )}
            {editable && (
              <Button variant="outline" size="xs" onClick={() => edit(null)}>
                <Plus aria-hidden />
                {t("service:jobs.estimate.addLine")}
              </Button>
            )}
            {allows(job, "send_estimate") && (
              <Button size="xs" onClick={() => setSending(true)}>
                <Send aria-hidden />
                {t("service:jobs.estimate.send")}
              </Button>
            )}
          </>
        }
      >
        {estimate.lines.length === 0 ? (
          <SectionEmpty>
            {editable
              ? t("service:jobs.estimate.start")
              : t("service:jobs.estimate.nothing")}
          </SectionEmpty>
        ) : (
          <>
            <SectionList>
              {estimate.lines.map((one, index) => (
                <LineRow
                  key={one.id}
                  job={job}
                  line={one}
                  actions={editable ? menu(one, index) : undefined}
                />
              ))}
            </SectionList>
            <Totals job={job} />
          </>
        )}
      </RecordSection>
      <EstimateLineDialog
        workspaceId={workspaceId}
        job={job}
        line={line}
        mutations={mutations}
        open={editing}
        onOpenChange={setEditing}
      />
      <SendEstimateDialog
        workspaceId={workspaceId}
        job={job}
        mutations={mutations}
        open={sending}
        onOpenChange={setSending}
      />
      <AnswerDialog
        job={job}
        mutations={mutations}
        answer={answering}
        onClose={() => setAnswering(null)}
      />
      <ConfirmStep
        open={revising}
        onOpenChange={setRevising}
        title={t("service:jobs.estimate.revise.title")}
        description={
          estimate.status === "sent"
            ? t("service:jobs.estimate.revise.sentDescription")
            : t("service:jobs.estimate.revise.approvedDescription")
        }
        action={t("service:jobs.estimate.revise.action")}
        pending={mutations.reviseEstimate.isPending}
        onConfirm={() =>
          mutations.reviseEstimate.mutate(undefined, {
            onSuccess: () => setRevising(false),
            onError: failed,
          })
        }
      />
    </div>
  );
}

/** A fixed price is not the sum of the lines; they only explain it. */
function Totals({ job }: { job: ServiceJob }) {
  const { t } = useTranslation();
  const { totals, taxPercent } = job.estimate;
  const fixed = job.billing === "fixed";
  const taxed = !fixed && totals !== null && Number(totals.tax) > 0;
  const rows = [
    ...(taxed
      ? [
          {
            label: t("service:jobs.totals.subtotal"),
            value: totals.subtotal,
          },
          {
            label: t("service:jobs.totals.tax", {
              percent: Number(taxPercent),
            }),
            value: totals.tax,
          },
        ]
      : []),
    {
      label: fixed
        ? t("service:jobs.fields.fixedPrice")
        : t("service:jobs.totals.total"),
      value: fixed ? job.fixedPrice : (totals?.total ?? null),
    },
  ];
  return (
    <dl className="ms-auto flex w-full max-w-72 flex-col gap-1 px-3 text-sm">
      {rows.map((row, index) => (
        <div
          key={row.label}
          className={
            index === rows.length - 1
              ? "flex justify-between gap-4 font-medium"
              : "flex justify-between gap-4 text-muted-foreground"
          }
        >
          <dt>{row.label}</dt>
          <dd className="text-right">
            <SalesMoney value={row.value} currency={job.currency} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Where the estimate stands with the customer, and what can be done. */
function EstimateState({
  job,
  onAnswer,
  onRevise,
}: {
  job: ServiceJob;
  onAnswer: (answer: "approved" | "declined") => void;
  onRevise: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { estimate } = job;
  const revise = allows(job, "revise_estimate") && (
    <Button variant="ghost" size="xs" onClick={onRevise}>
      {t("service:jobs.estimate.revise.action")}
    </Button>
  );
  if (estimate.status === "sent") {
    return (
      <Alert variant="info">
        <Clock aria-hidden />
        <AlertTitle>{t("service:jobs.estimate.waitingTitle")}</AlertTitle>
        <AlertDescription>
          {t("service:jobs.estimate.waitingDescription", {
            date: formatDateMedium(estimate.sentAt ?? "", i18n.language),
          })}
        </AlertDescription>
        <AlertAction className="flex-wrap">
          {revise}
          {allows(job, "answer_estimate") && (
            <>
              <Button
                variant="outline"
                size="xs"
                onClick={() => onAnswer("declined")}
              >
                {t("service:jobs.estimate.answer.declined")}
              </Button>
              <Button size="xs" onClick={() => onAnswer("approved")}>
                {t("service:jobs.estimate.answer.approved")}
              </Button>
            </>
          )}
        </AlertAction>
      </Alert>
    );
  }
  if (estimate.status !== "approved" && estimate.status !== "declined") {
    return null;
  }
  const approved = estimate.status === "approved";
  const when = formatDateTime(estimate.answeredAt ?? "", i18n.language);
  const name = estimate.answeredByName ?? "";
  return (
    <Alert variant={approved ? "success" : "warning"}>
      {approved ? <CircleCheck aria-hidden /> : <CircleX aria-hidden />}
      <AlertTitle>
        {approved
          ? t("service:jobs.estimate.approvedTitle", { name })
          : t("service:jobs.estimate.declinedTitle", { name })}
      </AlertTitle>
      <AlertDescription>
        <span>
          {estimate.recordedBy
            ? t("service:jobs.estimate.recordedBy", {
                name: estimate.recordedBy.name,
                date: when,
              })
            : when}
        </span>
        {estimate.answerNote && (
          <span className="whitespace-pre-line break-words">
            {estimate.answerNote}
          </span>
        )}
      </AlertDescription>
      {revise && <AlertAction>{revise}</AlertAction>}
    </Alert>
  );
}
