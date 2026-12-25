import type { UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FileQuestion } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import PageTitle from "@/components/page-title";
import { CollapsibleProperties } from "@/components/record-page/collapsible-properties";
import { HttpError } from "@/lib/http-error";
import type { QualityTab } from "./quality-sections";
import {
  QualityEmpty,
  QualityLoadError,
  RecordPageSkeleton,
} from "./quality-states";

/** "Back" in the top bar, to the Quality tab a record is listed on. */
export function QualityBack({
  workspaceId,
  tab,
  label,
}: {
  workspaceId: string;
  tab: QualityTab;
  label: string;
}) {
  return (
    <TopBarBack
      label={label}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/quality"
          params={{ workspaceId }}
          search={{ tab }}
        />
      }
    />
  );
}

/**
 * One record loading, missing, refused or failed; `children` gets it once it
 * is there. A 404 also answers for a record the caller may not see.
 */
export function QualityRecordFrame<T>({
  query,
  back,
  children,
}: {
  query: UseQueryResult<T>;
  back: ReactNode;
  children: (record: T) => ReactNode;
}) {
  const { t } = useTranslation();
  const status = query.error instanceof HttpError ? query.error.status : 0;
  // A failed refresh keeps the page; a record that is gone doesn't stay open.
  if (query.data !== undefined && status !== 404 && status !== 403) {
    return <>{children(query.data)}</>;
  }
  return (
    <>
      <PageTitle title={t("quality:title")} />
      <WorkspaceLayout title={t("quality:title")} back={back}>
        {query.isPending ? (
          <RecordPageSkeleton />
        ) : status === 404 ? (
          <QualityEmpty
            icon={<FileQuestion aria-hidden />}
            title={t("quality:record.missingTitle")}
            description={t("quality:record.missingDescription")}
          />
        ) : status === 403 ? (
          <QualityEmpty
            icon={<FileQuestion aria-hidden />}
            title={t("quality:record.noAccessTitle")}
            description={t("quality:record.noAccessDescription")}
          />
        ) : (
          <QualityLoadError onRetry={() => void query.refetch()} />
        )}
      </WorkspaceLayout>
    </>
  );
}

/** A record page's body: header, properties beside (or folded above) the sections. */
export function QualityRecordBody({
  header,
  properties,
  children,
}: {
  header: ReactNode;
  properties: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-4 md:px-6 md:py-6">
      {header}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-8">
        <aside className="min-w-0 lg:sticky lg:top-0 lg:order-2">
          <CollapsibleProperties>{properties}</CollapsibleProperties>
        </aside>
        <div className="flex min-w-0 flex-col gap-8 lg:order-1">{children}</div>
      </div>
    </div>
  );
}

/** Number and chips, then the record's title. */
export function QualityRecordHeader({
  number,
  chips,
  title,
  sub,
}: {
  number: string;
  chips?: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
}) {
  return (
    <header className="min-w-0 space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-muted-foreground text-xs">
          {number}
        </span>
        {chips}
      </div>
      <h1 className="break-words font-semibold text-foreground text-xl leading-7 tracking-tight">
        {title}
      </h1>
      {sub && <p className="text-muted-foreground text-xs">{sub}</p>}
    </header>
  );
}

/**
 * The record's title as an input that looks like the heading; it saves on
 * Enter or when you leave it. A half-typed title is kept when a live change
 * arrives. Plain text for readers.
 */
export function EditableTitle({
  value,
  canEdit,
  label,
  onSave,
}: {
  value: string;
  canEdit: boolean;
  label: string;
  onSave: (title: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (document.activeElement !== input.current) setDraft(value);
  }, [value]);
  if (!canEdit) return <>{value}</>;
  return (
    <textarea
      ref={input}
      aria-label={label}
      value={draft}
      maxLength={200}
      rows={1}
      onChange={(event) => setDraft(event.target.value.replace(/\n/g, " "))}
      onBlur={() => {
        const next = draft.trim();
        if (!next) setDraft(value);
        else if (next !== value) onSave(next);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          setDraft(value);
        }
      }}
      className="-mx-1.5 field-sizing-content block w-[calc(100%+0.75rem)] resize-none rounded-md border border-transparent bg-transparent px-1.5 outline-none hover:border-input focus-visible:border-ring"
    />
  );
}
