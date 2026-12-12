import { useMutation, useQuery } from "@tanstack/react-query";
import { Download, FileText, Image, Mail } from "lucide-react";
import { type ReactNode, useId } from "react";
import { useTranslation } from "react-i18next";
import {
  StateNote,
  SupplierFrame,
  SupplierHeader,
} from "@/components/purchasing/public-supplier-frame";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  getPublicServiceFile,
  getPublicServiceJob,
  type PublicServiceFile,
  type PublicServiceJob,
} from "@/fetchers/service/public-service";
import { formatDateMedium } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { saveFile } from "@/lib/save-file";
import { toast } from "@/lib/toast";

/**
 * Where a customer sees how far their repair is, from a link: the status,
 * the company's message and the files it shared. No prices, no staff names
 * and no reason why it waits.
 */
export function PublicServiceStatusPage({ token }: { token: string }) {
  const { t } = useTranslation();
  const job = useQuery({
    // No token in the key: a key can end up in a saved cache or an error
    // report. One page shows one link, and leaves nothing cached behind.
    queryKey: ["public-service-job"],
    queryFn: () => getPublicServiceJob(token),
    gcTime: 0,
    retry: (count, error) =>
      count < 2 && !(error instanceof HttpError && error.status < 500),
    meta: { persist: false },
  });
  return (
    <SupplierFrame
      title={
        job.data
          ? t("publicService:status.title", { number: job.data.number })
          : undefined
      }
      query={{
        isPending: job.isPending,
        error: job.error,
        hasData: Boolean(job.data),
        refetch: () => void job.refetch(),
      }}
    >
      {job.data && <JobStatus token={token} job={job.data} />}
    </SupplierFrame>
  );
}

function JobStatus({ token, job }: { token: string; job: PublicServiceJob }) {
  const { t, i18n } = useTranslation();
  const date = (value: string) => formatDateMedium(value, i18n.language);
  const status = {
    open: t("publicService:status.open"),
    in_progress: t("publicService:status.inProgress"),
    on_hold: t("publicService:status.onHold"),
    completed: t("publicService:status.completed"),
  }[job.status];
  const unit = job.unit
    ? [job.unit.name, job.unit.serialNumber].filter(Boolean).join(" · ")
    : null;
  return (
    <>
      <SupplierHeader
        company={job.company}
        eyebrow={t("publicService:status.eyebrow")}
        title={job.number}
        to={t("publicService:for", { customer: job.customerName })}
      >
        <Badge variant={job.status === "completed" ? "success" : "outline"}>
          {status}
        </Badge>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 pt-2 sm:grid-cols-3">
          {unit && <Fact label={t("publicService:unit")}>{unit}</Fact>}
          {job.customerReference && (
            <Fact label={t("publicService:yourReference")}>
              {job.customerReference}
            </Fact>
          )}
          <Fact label={t("publicService:status.opened")}>
            {date(job.openedAt)}
          </Fact>
          {job.startedAt && (
            <Fact label={t("publicService:status.started")}>
              {date(job.startedAt)}
            </Fact>
          )}
          {job.completedAt && (
            <Fact label={t("publicService:status.completedOn")}>
              {date(job.completedAt)}
            </Fact>
          )}
        </dl>
      </SupplierHeader>
      {job.estimateWaiting && (
        <StateNote
          icon={<Mail />}
          title={t("publicService:status.estimateTitle")}
        >
          {t("publicService:status.estimateWaiting")}
        </StateNote>
      )}
      {job.message && (
        <Section title={t("publicService:status.message")}>
          <p className="whitespace-pre-wrap break-words rounded-lg border border-border bg-card px-4 py-3 text-sm">
            {job.message}
          </p>
        </Section>
      )}
      {job.files.length > 0 && (
        <Section title={t("publicService:files")}>
          <div className="flex flex-col gap-2">
            {job.files.map((file) => (
              <FileRow key={file.id} token={token} file={file} />
            ))}
          </div>
        </Section>
      )}
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="whitespace-pre-wrap break-words text-sm">{children}</dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="font-semibold text-base">
        {title}
      </h2>
      {children}
    </section>
  );
}

function FileRow({ token, file }: { token: string; file: PublicServiceFile }) {
  const { t, i18n } = useTranslation();
  const open = useMutation({
    mutationFn: () => getPublicServiceFile(token, file.id),
    onSuccess: (blob) => saveFile(blob, file.name),
    onError: () => toast.error(t("publicService:fileFailed")),
  });
  const Icon = file.type === "image" ? Image : FileText;
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-lg border border-border bg-card px-4 py-2.5">
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="break-words text-sm">{file.name}</p>
        <p className="text-muted-foreground text-xs">
          {formatDateMedium(file.sharedAt, i18n.language)}
        </p>
      </div>
      <Button
        variant="outline"
        size="sm"
        loading={open.isPending}
        aria-label={t("publicService:downloadNamed", { name: file.name })}
        onClick={() => open.mutate()}
      >
        <Download aria-hidden />
        <span className="max-sm:sr-only">{t("publicService:download")}</span>
      </Button>
    </div>
  );
}
