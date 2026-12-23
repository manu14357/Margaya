import { PenLine, Trash2, TriangleAlert } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ConfirmDelete,
  errorText,
  LoadError,
  RecordSection,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { ServiceJob } from "@/fetchers/service/jobs";
import { useSignatureMutations } from "@/hooks/mutations/service/use-contract-mutations";
import { useJobSignatureImage } from "@/hooks/queries/service/use-contracts";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateTime } from "@/lib/format";
import { toast } from "@/lib/toast";
import { SignaturePad, type SignaturePadHandle } from "./signature-pad";

/** The customer's signature: drawn here, or on the job's customer link. */
export function JobSignatureSection({
  workspaceId,
  job,
  big = false,
}: {
  workspaceId: string;
  job: ServiceJob;
  /** On the floor pages: buttons for a thumb. */
  big?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { canUpdateServiceJobs } = useWorkspacePermission();
  const signature = job.signature;
  const image = useJobSignatureImage(
    workspaceId,
    job.id,
    signature?.signedAt ?? null,
  );
  const mutations = useSignatureMutations(workspaceId, job.id);
  const [signing, setSigning] = useState(false);
  const [removing, setRemoving] = useState(false);
  // What the customer signed on their own link is theirs: reopening the job
  // is the way to a new one.
  const canSign =
    canUpdateServiceJobs() &&
    job.status !== "cancelled" &&
    signature?.via !== "link";

  return (
    <RecordSection
      id="job-signature"
      title={t("service:signature.title")}
      actions={
        canSign && (
          <>
            {signature && (
              <Button
                variant="ghost"
                size={big ? "lg" : "xs"}
                onClick={() => setRemoving(true)}
              >
                <Trash2 aria-hidden />
                {t("service:signature.remove")}
              </Button>
            )}
            <Button
              variant={big ? "outline" : "ghost"}
              size={big ? "lg" : "xs"}
              onClick={() => setSigning(true)}
            >
              <PenLine aria-hidden />
              {signature
                ? t("service:signature.again")
                : t("service:signature.sign")}
            </Button>
          </>
        )
      }
    >
      {!signature ? (
        <SectionEmpty>
          {job.status === "completed"
            ? t("service:signature.emptyCompleted")
            : t("service:signature.empty")}
        </SectionEmpty>
      ) : (
        <div className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-card px-3 py-3 sm:flex-row sm:items-center sm:gap-4">
          <div className="w-full max-w-72 shrink-0 rounded-md bg-white p-1">
            {image.isPending ? (
              <Skeleton className="h-20 w-full" />
            ) : image.isError ? (
              <LoadError onRetry={() => void image.refetch()} />
            ) : (
              <img
                src={image.data}
                alt={t("service:signature.imageAlt", { name: signature.name })}
                className="h-20 w-full object-contain"
              />
            )}
          </div>
          <div className="min-w-0 text-sm">
            <p className="break-words font-medium">{signature.name}</p>
            <p className="text-muted-foreground text-xs">
              {signature.via === "link"
                ? t("service:signature.byLink", {
                    time: formatDateTime(signature.signedAt, i18n.language),
                  })
                : t("service:signature.onScreen", {
                    time: formatDateTime(signature.signedAt, i18n.language),
                  })}
            </p>
            {signature.outOfDate && (
              <p className="mt-1 flex items-start gap-1.5 text-xs">
                <TriangleAlert
                  aria-hidden
                  className="mt-0.5 size-3.5 shrink-0 text-warning-foreground"
                />
                {t("service:signature.outOfDate")}
              </p>
            )}
          </div>
        </div>
      )}
      {canSign && (
        <>
          <SignDialog
            job={job}
            mutations={mutations}
            open={signing}
            onOpenChange={setSigning}
          />
          <ConfirmDelete
            name={signature?.name ?? ""}
            title={t("service:signature.removeTitle")}
            action={t("service:signature.remove")}
            description={t("service:signature.removeDescription")}
            pending={mutations.remove.isPending}
            open={removing}
            onOpenChange={setRemoving}
            onConfirm={() =>
              mutations.remove.mutate(undefined, {
                onSuccess: () => {
                  setRemoving(false);
                  toast.success(t("service:signature.toast.removed"));
                },
                onError: (caught) =>
                  toast.error(errorText(caught, t("service:signature.error"))),
              })
            }
          />
        </>
      )}
    </RecordSection>
  );
}

function SignDialog({
  job,
  mutations,
  open,
  onOpenChange,
}: {
  job: ServiceJob;
  mutations: ReturnType<typeof useSignatureMutations>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const pad = useRef<SignaturePadHandle | null>(null);
  const [name, setName] = useState("");
  const [drawn, setDrawn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens
  useEffect(() => {
    if (!open) return;
    setName(job.contact?.name ?? job.signedByName ?? "");
    setDrawn(false);
    setError(null);
  }, [open]);

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("service:signature.dialog.title", { number: job.number })}
      description={t("service:signature.dialog.description")}
      submitLabel={t("service:signature.dialog.save")}
      submitDisabled={!name.trim() || !drawn}
      pending={mutations.sign.isPending}
      error={error}
      onSubmit={() => {
        const data = pad.current?.toDataUrl();
        if (!data) return;
        mutations.sign.mutate(
          { name: name.trim(), data },
          {
            onSuccess: () => {
              toast.success(t("service:signature.toast.signed"));
              onOpenChange(false);
            },
            onError: (caught) =>
              setError(errorText(caught, t("service:signature.error"))),
          },
        );
      }}
    >
      <FormField id={id} label={t("service:signature.dialog.name")}>
        <Input
          id={id}
          maxLength={200}
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </FormField>
      <SignaturePad
        name={name}
        padRef={pad}
        onChange={setDrawn}
        disabled={mutations.sign.isPending}
      />
    </FormDialog>
  );
}
