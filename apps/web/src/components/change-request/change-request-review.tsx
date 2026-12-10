import { Link } from "@tanstack/react-router";
import { Eye } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useFilePreview } from "@/components/file-preview/file-preview-dialog";
import { useItemMethodLabels } from "@/components/item-method/item-method-ui";
import { useItemLabels } from "@/components/items/item-labels";
import {
  LoadError,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import { useRecordFileLabels } from "@/components/record-page/record-file-labels";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type {
  ChangeItemDiff,
  ChangeRequestImpact,
} from "@/fetchers/change-request/change-request";
import { getApiUrl } from "@/fetchers/get-api-url";
import type { ItemKind } from "@/fetchers/item/item";
import type { RecordFileRole } from "@/fetchers/record-file/record-files";
import {
  useChangeRequestDiff,
  useChangeRequestImpact,
} from "@/hooks/queries/change-request/use-change-requests";
import { cn } from "@/lib/cn";
import type { PreviewFile } from "@/lib/file-preview";
import { formatBytes } from "@/lib/format-bytes";
import { itemText, useChangeRequestLabels } from "./change-request-ui";

// What reviewers read before approving: the diff of every draft against what
// it replaces, and where the affected items are used today.

type RowChange = ChangeItemDiff["bomLines"][number];
type FieldChange = RowChange["fields"][number];

const KIND_STYLE: Record<RowChange["kind"], string> = {
  added: "border-s-(--status-completed)",
  removed: "border-s-destructive",
  changed: "border-s-(--status-started)",
};

function useFieldLabel() {
  const { t } = useTranslation();
  return (field: string) =>
    field.startsWith("property:")
      ? field.slice("property:".length)
      : t(`changeRequests:diff.fields.${field}`, { defaultValue: field });
}

/** Fixed words (kind, supply, line type, ...) in the reader's language. */
function useFieldValue() {
  const { t } = useTranslation();
  const item = useItemLabels();
  const method = useItemMethodLabels();
  const file = useRecordFileLabels();
  const words: Record<string, Record<string, string>> = {
    supply: item.supply,
    tracking: item.tracking,
    lineType: method.lineType,
    type: method.operationType,
    parallel: { true: t("pdf:common.yes"), false: t("pdf:common.no") },
  };
  return (
    field: string,
    raw: string | number | boolean | null,
    ofFile: boolean,
  ) => {
    if (raw === null) return null;
    const value = String(raw);
    if (ofFile) {
      if (field === "size") return formatBytes(Number(value));
      if (field === "kind") return file.role(value as RecordFileRole);
    }
    if (field === "kind") return item.kind[value as ItemKind] ?? value;
    if (field === "stepTypes") {
      // One code per step, in step order.
      return value
        .split("; ")
        .map((kind) => method.stepKind[kind as keyof typeof method.stepKind])
        .join("; ");
    }
    return words[field]?.[value] ?? value;
  };
}

function Value({ value }: { value: string | null }) {
  const { t } = useTranslation();
  return value === null || value === "" ? (
    <span className="text-muted-foreground italic">
      {t("changeRequests:diff.empty")}
    </span>
  ) : (
    <span className="break-words">{value}</span>
  );
}

/** Defaults say nothing about a row that was added or removed. */
const isDefault = (field: FieldChange, value: FieldChange["from"]) =>
  value === null ||
  value === "" ||
  (["scrapPercent", "setupMinutes", "runMinutes"].includes(field.field) &&
    Number(value) === 0) ||
  (field.field === "parallel" && String(value) === "false");

function RowChanges({
  title,
  rows,
  ofFiles = false,
  onOpenFile,
}: {
  title: string;
  rows: RowChange[];
  ofFiles?: boolean;
  onOpenFile?: (row: RowChange) => void;
}) {
  const { t } = useTranslation();
  const fieldLabel = useFieldLabel();
  const fieldValue = useFieldValue();
  if (rows.length === 0) return null;
  return (
    <section className="flex min-w-0 flex-col gap-1.5">
      <h4 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
        {title}
      </h4>
      <ul className="flex flex-col gap-1.5">
        {rows.map((row) => (
          <li
            key={`${row.kind}-${row.key}`}
            className={cn(
              "min-w-0 rounded-md border border-s-4 px-2.5 py-1.5 text-sm",
              KIND_STYLE[row.kind],
            )}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="outline" size="sm">
                {t(`changeRequests:diff.${row.kind}`)}
              </Badge>
              <span className="min-w-0 break-words font-medium">
                {row.label}
              </span>
              {row.file && onOpenFile && (
                <Button
                  variant="ghost"
                  size="xs"
                  className="ms-auto"
                  aria-label={t("changeRequests:diff.openFile", {
                    name: row.label,
                  })}
                  onClick={() => onOpenFile(row)}
                >
                  <Eye aria-hidden />
                  {row.kind === "changed"
                    ? t("changeRequests:diff.compare")
                    : t("recordFiles:row.preview")}
                </Button>
              )}
            </div>
            {row.kind !== "changed" && (
              <p className="mt-0.5 min-w-0 break-words text-muted-foreground text-xs">
                {row.fields
                  .flatMap((field) => {
                    const raw = row.kind === "added" ? field.to : field.from;
                    return isDefault(field, raw)
                      ? []
                      : [
                          `${fieldLabel(field.field)}: ${fieldValue(field.field, raw, ofFiles)}`,
                        ];
                  })
                  .join(" · ")}
              </p>
            )}
            {row.kind === "changed" && row.fields.length > 0 && (
              <dl className="mt-1 grid grid-cols-[minmax(6rem,auto)_1fr] gap-x-3 gap-y-0.5 text-xs">
                {row.fields.map((field) => (
                  <div key={field.field} className="contents">
                    <dt className="text-muted-foreground">
                      {fieldLabel(field.field)}
                    </dt>
                    <dd className="min-w-0">
                      <span className="text-muted-foreground line-through decoration-muted-foreground/50">
                        <Value
                          value={fieldValue(field.field, field.from, ofFiles)}
                        />
                      </span>
                      <span aria-hidden className="px-1 text-muted-foreground">
                        →
                      </span>
                      <span className="sr-only">
                        {t("changeRequests:diff.becomes")}
                      </span>
                      <span className="font-medium">
                        <Value
                          value={fieldValue(field.field, field.to, ofFiles)}
                        />
                      </span>
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ChangeRequestDiffView({
  workspaceId,
  changeRequestId,
}: {
  workspaceId: string;
  changeRequestId: string;
}) {
  const { t } = useTranslation();
  const labels = useChangeRequestLabels();
  const fieldLabel = useFieldLabel();
  const fieldValue = useFieldValue();
  const { data, isPending, isError, refetch } = useChangeRequestDiff(
    workspaceId,
    changeRequestId,
  );
  const preview = useFilePreview();
  // The old file beside the new one: the preview pages between the two.
  const openFile = (row: RowChange) => {
    const files = [row.file?.from, row.file?.to].flatMap(
      (file): PreviewFile[] =>
        file
          ? [
              {
                url: getApiUrl(
                  `/workspace/${workspaceId}/record-files/${file.id}`,
                ),
                name: row.label,
                mimeType: file.mimeType,
                size: file.size,
              },
            ]
          : [],
    );
    if (files.length > 0) preview.open(files, files.length - 1);
  };
  if (isPending) return <RowsSkeleton rows={3} />;
  if (isError || !data) return <LoadError onRetry={() => void refetch()} />;
  if (data.items.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        {t("changeRequests:diff.noItems")}
      </p>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {data.items.map((item) => (
        <article
          key={item.changeItemId}
          className="flex min-w-0 flex-col gap-3 rounded-lg border p-3"
        >
          <header className="flex flex-wrap items-center gap-1.5 text-sm">
            <Badge variant="secondary" size="sm">
              {labels.changeType[item.changeType]}
            </Badge>
            <span className="min-w-0 break-words font-medium">
              {itemText(item.newItem ?? item.item)}
            </span>
            {item.draftVersion !== null && (
              <span className="text-muted-foreground text-xs">
                {item.baseVersion === null
                  ? t("changeRequests:items.draftVersion", {
                      version: item.draftVersion,
                    })
                  : t("changeRequests:diff.versions", {
                      from: item.baseVersion,
                      to: item.draftVersion,
                    })}
              </span>
            )}
          </header>
          {item.unchanged ? (
            <p className="text-muted-foreground text-sm">
              {t("changeRequests:diff.unchanged")}
            </p>
          ) : (
            <>
              {item.properties.length > 0 && (
                <section className="flex min-w-0 flex-col gap-1.5">
                  <h4 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
                    {t("changeRequests:diff.properties")}
                  </h4>
                  <dl className="grid grid-cols-[minmax(6rem,auto)_1fr] gap-x-3 gap-y-1 text-sm">
                    {item.properties.map((field) => (
                      <div key={field.field} className="contents">
                        <dt className="text-muted-foreground">
                          {fieldLabel(field.field)}
                        </dt>
                        <dd className="min-w-0">
                          {/* A new part has no old value to show. */}
                          {item.changeType !== "new_part" && (
                            <>
                              <Value
                                value={fieldValue(
                                  field.field,
                                  field.from,
                                  false,
                                )}
                              />
                              <span
                                aria-hidden
                                className="px-1 text-muted-foreground"
                              >
                                →
                              </span>
                              <span className="sr-only">
                                {t("changeRequests:diff.becomes")}
                              </span>
                            </>
                          )}
                          <Value
                            value={fieldValue(field.field, field.to, false)}
                          />
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>
              )}
              <RowChanges
                title={t("changeRequests:diff.bomLines")}
                rows={item.bomLines}
              />
              <RowChanges
                title={t("changeRequests:diff.operations")}
                rows={item.operations}
              />
              <RowChanges
                title={t("changeRequests:diff.files")}
                rows={item.files}
                ofFiles
                onOpenFile={openFile}
              />
            </>
          )}
          {!item.filesAvailable && (
            <p className="text-muted-foreground text-xs">
              {t("changeRequests:diff.filesUnavailable")}
            </p>
          )}
        </article>
      ))}
      {preview.dialog}
    </div>
  );
}

type Usage = ChangeRequestImpact["items"][number]["usages"][number];

function UsageLabel({
  usage,
  workspaceId,
}: {
  usage: Usage;
  workspaceId: string;
}) {
  const className =
    "min-w-0 break-words rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  if ((usage.type === "bom" || usage.type === "tool") && usage.id) {
    return (
      <Link
        to="/dashboard/workspace/$workspaceId/items/item/$itemId"
        params={{ workspaceId, itemId: usage.id }}
        className={className}
      >
        {usage.label}
      </Link>
    );
  }
  if (usage.taskId && usage.projectId) {
    return (
      <Link
        to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
        params={{
          workspaceId,
          projectId: usage.projectId,
          taskId: usage.taskId,
        }}
        className={className}
      >
        {usage.label}
      </Link>
    );
  }
  return <span className="min-w-0 break-words">{usage.label}</span>;
}

/** Which version uses it and how much, or the task's column, in words. */
function useUsageDetail() {
  const { t } = useTranslation();
  const method = useItemMethodLabels();
  const labels = useChangeRequestLabels();
  return (usage: Usage) => {
    if (usage.type === "change_request") {
      return labels.stage[usage.detail as keyof typeof labels.stage] ?? "";
    }
    if (!usage.method) return usage.detail ?? "";
    const { version, quantity, changeNumber } = usage.method;
    const status = method.status[usage.method.status as "draft"];
    return [
      usage.detail,
      quantity === null
        ? t("itemMethods:editor.version", { version })
        : t("itemMethods:usedIn.versionQuantity", { version, quantity }),
      status,
      changeNumber
        ? t("itemMethods:editor.changeRequest", { number: changeNumber })
        : null,
    ]
      .filter(Boolean)
      .join(" · ");
  };
}

export function ChangeRequestImpactView({
  workspaceId,
  changeRequestId,
}: {
  workspaceId: string;
  changeRequestId: string;
}) {
  const { t } = useTranslation();
  const { data, isPending, isError, refetch } = useChangeRequestImpact(
    workspaceId,
    changeRequestId,
  );
  const detailOf = useUsageDetail();
  if (isPending) return <RowsSkeleton rows={3} />;
  if (isError || !data) return <LoadError onRetry={() => void refetch()} />;
  if (data.items.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        {t("changeRequests:impact.noItems")}
      </p>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {data.items.map((entry) => (
        <article
          key={entry.changeItemId}
          className="flex min-w-0 flex-col gap-2 rounded-lg border p-3"
        >
          <h4 className="break-words font-medium text-sm">
            {itemText(entry.item)}
          </h4>
          {entry.usages.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {t("changeRequests:impact.unused")}
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-border/60 text-sm">
              {entry.usages.map((usage) => (
                <li
                  key={`${usage.type}-${usage.id}-${usage.method?.version ?? ""}-${usage.detail ?? ""}`}
                  className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 py-1.5"
                >
                  <Badge variant="outline" size="sm">
                    {t(`changeRequests:impact.types.${usage.type}`)}
                  </Badge>
                  <UsageLabel usage={usage} workspaceId={workspaceId} />
                  <span className="text-muted-foreground text-xs">
                    {detailOf(usage)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {entry.truncated && (
            <p className="text-muted-foreground text-xs">
              {t("changeRequests:impact.truncated")}
            </p>
          )}
        </article>
      ))}
    </div>
  );
}
