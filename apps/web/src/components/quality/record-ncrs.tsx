import { Link } from "@tanstack/react-router";
import { ShieldAlert } from "lucide-react";
import { type ComponentProps, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { addLink } from "@/fetchers/quality/quality";
import { useIssues } from "@/hooks/queries/quality/use-quality";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { OpenNcrDialog } from "./open-ncr-dialog";
import type { LinkRecordType } from "./quality-labels";
import { QualityLoadError, QualityRowsSkeleton } from "./quality-states";
import {
  IssueStatusChip,
  QualitySection,
  SectionEmpty,
  SectionList,
  SeverityMark,
} from "./quality-ui";

type Defaults = ComponentProps<typeof OpenNcrDialog>["defaults"];

/**
 * The NCRs that name a record, on the record's own page, with "Open NCR"
 * filled from the record. A new NCR links to the record, so it lists here.
 * Nothing shows while Quality is off or the caller can't read NCRs.
 */
export function RecordNcrs({
  workspaceId,
  recordType,
  recordId,
  defaults,
  supplierId,
  onCreated,
}: {
  workspaceId: string;
  recordType: LinkRecordType;
  recordId: string;
  /** What a new NCR starts with; without it there is no "Open NCR". */
  defaults?: Defaults;
  supplierId?: string | null;
  /** More to do once the NCR exists, such as linking it on the record. */
  onCreated?: (issueId: string) => Promise<unknown> | undefined;
}) {
  const { t } = useTranslation();
  const qualityOn = useWorkspaceApps(workspaceId).isEnabled("quality");
  const {
    canReadQualityIssues,
    canCreateQualityIssues,
    isCheckingPermissions,
  } = useWorkspacePermission();
  const shown = qualityOn && !isCheckingPermissions && canReadQualityIssues();
  const issues = useIssues(
    workspaceId,
    { recordType, recordId, limit: "20" } as Parameters<typeof useIssues>[1],
    shown,
  );
  const [opening, setOpening] = useState(false);
  if (!shown) return null;
  const rows = issues.data?.issues ?? [];
  const mayOpen = Boolean(defaults) && canCreateQualityIssues();

  return (
    <QualitySection
      id={`record-ncrs-${recordId}`}
      title={t("quality:recordNcrs.title")}
      actions={
        mayOpen ? (
          <Button
            variant="ghost"
            size="xs"
            className="gap-1"
            onClick={() => setOpening(true)}
          >
            <ShieldAlert aria-hidden className="size-3" />
            {t("quality:recordNcrs.open")}
          </Button>
        ) : undefined
      }
    >
      {issues.isPending ? (
        <QualityRowsSkeleton rows={1} />
      ) : issues.isError ? (
        <QualityLoadError onRetry={() => void issues.refetch()} />
      ) : rows.length === 0 ? (
        <SectionEmpty>{t("quality:recordNcrs.empty")}</SectionEmpty>
      ) : (
        <SectionList>
          {rows.map((issue) => (
            <li
              key={issue.id}
              className="flex min-h-10 flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5"
            >
              <Link
                to="/dashboard/workspace/$workspaceId/quality/issues/$issueId"
                params={{ workspaceId, issueId: issue.id }}
                className="rounded-sm font-mono text-xs hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {issue.number}
              </Link>
              <span className="min-w-0 flex-1 break-words text-[13px]">
                {issue.task.title}
              </span>
              <SeverityMark severity={issue.severity} />
              <IssueStatusChip closed={Boolean(issue.closedAt)} />
            </li>
          ))}
        </SectionList>
      )}
      {defaults && (
        <OpenNcrDialog
          workspaceId={workspaceId}
          open={opening}
          onOpenChange={setOpening}
          defaults={defaults}
          supplierId={supplierId}
          onCreated={async (issueId) => {
            await addLink(issueId, {
              targetType: "record",
              recordType,
              recordId,
            }).catch(() => undefined);
            await onCreated?.(issueId);
          }}
        />
      )}
    </QualitySection>
  );
}
