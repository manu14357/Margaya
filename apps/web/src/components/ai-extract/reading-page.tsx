import { Link } from "@tanstack/react-router";
import {
  CheckCircle2,
  FileX,
  ShieldAlert,
  Sparkles,
  Undo2,
} from "lucide-react";
import { type ReactElement, useState } from "react";
import { useTranslation } from "react-i18next";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import Layout from "@/components/common/layout";
import {
  EmptyState,
  LoadError,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormError } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type {
  DocumentReading,
  DocumentReadingKind,
} from "@/fetchers/ai-extract/readings";
import {
  useReadDocument,
  useUndoReadingDraft,
} from "@/hooks/mutations/ai-extract/use-reading-mutations";
import { useReading } from "@/hooks/queries/ai-extract/use-readings";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import { DocumentView } from "./document-view";
import { useReadingError } from "./reading-error";
import { ReadingProgress } from "./reading-progress";
import { ReadingReview } from "./reading-review";

/** Where each kind's records are listed: the way back from the review. */
function backLink(
  workspaceId: string,
  kind: DocumentReadingKind,
): ReactElement {
  const base = `/dashboard/workspace/${workspaceId}`;
  switch (kind) {
    case "supplier_bill":
      return (
        <Link to={`${base}/purchasing`} search={{ tab: "bills" } as never} />
      );
    case "supplier_quote":
      return (
        <Link
          to={`${base}/purchasing`}
          search={{ tab: "quotes", kind: "quotes" } as never}
        />
      );
    case "customer_request":
      return <Link to={`${base}/sales`} search={{ tab: "quotes" } as never} />;
    case "customer_order":
      return <Link to={`${base}/sales`} search={{ tab: "orders" } as never} />;
    case "certificate":
      return <Link to={`${base}/lots`} />;
    case "packing_slip":
      return (
        <Link to={`${base}/inventory`} search={{ tab: "documents" } as never} />
      );
  }
}

export function ReadingPage({
  workspaceId,
  readingId,
}: {
  workspaceId: string;
  readingId: string;
}) {
  const { t } = useTranslation();
  const reading = useReading(workspaceId, readingId);
  const status = reading.error instanceof HttpError ? reading.error.status : 0;
  const title = reading.data
    ? t(`ai:extract.kind.${reading.data.kind}`)
    : t("ai:extract.entry.title");
  const back = reading.data ? (
    <TopBarBack
      label={t("ai:extract.review.back")}
      link={backLink(workspaceId, reading.data.kind)}
    />
  ) : undefined;

  let body: ReactElement;
  if (reading.data) {
    const data = reading.data;
    body =
      data.status === "uploaded" ? (
        <NotRead workspaceId={workspaceId} reading={data} />
      ) : data.status === "done" ? (
        <Done workspaceId={workspaceId} reading={data} />
      ) : (
        <ReadingReview
          // A new reading of the same file starts the form afresh.
          key={data.updatedAt}
          workspaceId={workspaceId}
          reading={data}
        />
      );
  } else if (reading.isPending) {
    body = <RecordSkeleton />;
  } else if (status === 403) {
    body = (
      <EmptyState
        icon={<ShieldAlert aria-hidden />}
        title={t("ai:extract.review.noAccessTitle")}
        description={t("ai:extract.review.noAccessDescription")}
      />
    );
  } else if (status === 404) {
    body = (
      <EmptyState
        icon={<FileX aria-hidden />}
        title={t("ai:extract.review.notFoundTitle")}
        description={t("ai:extract.review.notFoundDescription")}
      />
    );
  } else {
    body = <LoadError onRetry={() => void reading.refetch()} />;
  }

  return (
    <Layout>
      <Layout.TopBar title={title} back={back} />
      <Layout.Content>
        <div className="mx-auto w-full max-w-7xl p-4 sm:p-6">
          {reading.data && (
            <p className="mb-4 truncate text-muted-foreground text-sm">
              {reading.data.fileName}
            </p>
          )}
          {body}
        </div>
      </Layout.Content>
    </Layout>
  );
}

/** Uploaded but not read, or reading failed: read on request only. */
function NotRead({
  workspaceId,
  reading,
}: {
  workspaceId: string;
  reading: DocumentReading;
}) {
  const { t } = useTranslation();
  const problemOf = useReadingError();
  const read = useReadDocument(workspaceId, reading.id);
  if (read.isPending || reading.progress) {
    return (
      <div className="flex justify-center py-10 text-muted-foreground">
        <ReadingProgress workspaceId={workspaceId} readingId={reading.id} />
      </div>
    );
  }
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-10 text-center">
      <p className="text-muted-foreground text-sm">
        {t("ai:extract.review.notRead")}
      </p>
      <Button onClick={() => read.mutate()}>
        <Sparkles aria-hidden />
        {t("ai:extract.review.read")}
      </Button>
      <FormError>
        {read.error
          ? problemOf(read.error, t("ai:extract.entry.readFailed"))
          : null}
      </FormError>
    </div>
  );
}

/** The draft exists: a link to it, and a way to take it back. */
function Done({
  workspaceId,
  reading,
}: {
  workspaceId: string;
  reading: DocumentReading;
}) {
  const { t } = useTranslation();
  const problemOf = useReadingError();
  const [undoing, setUndoing] = useState(false);
  const [reason, setReason] = useState("");
  const undo = useUndoReadingDraft(workspaceId, reading.id);
  const bill = reading.kind === "supplier_bill";
  const result = reading.result;

  return (
    <div className="grid gap-5 lg:grid-cols-2 lg:items-start">
      <div className="order-2 lg:order-1">
        <DocumentView
          workspaceId={workspaceId}
          readingId={reading.id}
          pageCount={reading.pageCount ?? reading.pages.length}
          page={1}
          onPage={() => undefined}
          place={null}
        />
      </div>
      <div className="order-1 flex flex-col gap-3 rounded-lg border bg-card p-4 lg:order-2">
        <p className="flex items-center gap-2 font-medium text-sm">
          <CheckCircle2 aria-hidden className="size-4 text-success" />
          {t("ai:extract.done.title")}
        </p>
        {result ? (
          <Link
            to={`/dashboard/workspace/${workspaceId}/${result.path}`}
            className="text-sm underline underline-offset-4"
            data-testid="reading-result"
          >
            {[result.number, result.title].filter(Boolean).join(" · ")}
          </Link>
        ) : (
          <p className="text-muted-foreground text-sm">
            {t("ai:extract.done.hidden")}
          </p>
        )}
        {reading.canUndo && (
          <div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setUndoing(true)}
              data-testid="reading-undo"
            >
              <Undo2 aria-hidden />
              {t("ai:extract.done.undo")}
            </Button>
          </div>
        )}
      </div>
      <FormDialog
        open={undoing}
        onOpenChange={(open) => {
          setUndoing(open);
          if (!open) undo.reset();
        }}
        title={t("ai:extract.done.undoTitle")}
        description={
          bill
            ? t("ai:extract.done.undoBill")
            : t("ai:extract.done.undoDescription")
        }
        submitLabel={t("ai:extract.done.undo")}
        destructive
        pending={undo.isPending}
        error={
          undo.error
            ? problemOf(undo.error, t("ai:extract.done.undoFailed"))
            : null
        }
        onSubmit={() =>
          undo.mutate(bill ? reason.trim() || null : null, {
            onSuccess: () => {
              setUndoing(false);
              toast.success(t("ai:extract.done.undone"));
            },
          })
        }
      >
        {bill && (
          <div className="space-y-1.5">
            <Label htmlFor="reading-undo-reason">
              {t("ai:extract.done.reason")}
            </Label>
            <Textarea
              id="reading-undo-reason"
              value={reason}
              maxLength={500}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
        )}
      </FormDialog>
    </div>
  );
}
