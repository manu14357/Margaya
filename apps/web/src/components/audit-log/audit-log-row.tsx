import { isAppKey } from "@margaya/apps";
import { Bot, ChevronRight, KeyRound, ServerCog } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  SettingsTableCell,
  SettingsTableMeta,
  SettingsTableRow,
} from "@/components/settings/settings-table";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { CompactDate } from "@/components/ui/compact-date";
import { TruncatedText } from "@/components/ui/truncated-text";
import { auditActionSentence } from "@/lib/audit-log/actions";
import { cn } from "@/lib/cn";
import { getInitials } from "@/lib/get-initials";
import { APP_NAME_KEYS } from "@/lib/workspace-apps";
import type { AuditLogEntry } from "@/types/audit-log";
import { AuditLogDetails } from "./audit-log-details";

const TARGET_TYPE_KEYS: Record<string, string> = {
  invitation: "settings:workspaceAuditLog.targets.invitation",
  user: "settings:workspaceAuditLog.targets.user",
  role: "settings:workspaceAuditLog.targets.role",
  api_key: "settings:workspaceAuditLog.targets.apiKey",
  webhook: "settings:workspaceAuditLog.targets.webhook",
  integration: "settings:workspaceAuditLog.targets.integration",
  workspace: "settings:workspaceAuditLog.targets.workspace",
  project: "settings:workspaceAuditLog.targets.project",
  export: "settings:workspaceAuditLog.targets.export",
  page: "settings:workspaceAuditLog.targets.page",
  whiteboard: "settings:workspaceAuditLog.targets.whiteboard",
  agent: "settings:workspaceAuditLog.targets.agent",
  agent_run: "settings:workspaceAuditLog.targets.agentRun",
  task: "settings:workspaceAuditLog.targets.task",
  coding_agent_profile: "settings:workspaceAuditLog.targets.codingAgentProfile",
  cost_rate: "settings:workspaceAuditLog.targets.costRate",
  expense: "settings:workspaceAuditLog.targets.expense",
  site: "settings:workspaceAuditLog.targets.site",
  quality_issue: "settings:workspaceAuditLog.targets.qualityIssue",
  inspection_run: "settings:workspaceAuditLog.targets.inspectionRun",
  inspection_plan: "quality:audit.targets.inspectionPlan",
  inspection_lot: "quality:audit.targets.inspectionLot",
  drawing: "quality:audit.targets.drawing",
  supplier_car: "quality:audit.targets.scar",
  gauge: "settings:workspaceAuditLog.targets.gauge",
  controlled_document: "quality:documents.audit.target",
  risk: "quality:risks.audit.target",
  fmea: "quality:fmea.audit.target",
  maintenance_order: "settings:workspaceAuditLog.targets.maintenanceOrder",
  inventory_count: "inventory:counts.audit.target",
  inventory_document: "inventory:documents.audit.target",
  work_instruction: "production:instructions.audit.target",
  floor_operator: "settings:workspaceAuditLog.targets.floorOperator",
  shared_device: "settings:workspaceAuditLog.targets.sharedDevice",
};

/**
 * What a row names as its target. Module switches are recorded against the
 * workspace with the module in `appKey`: they name the module instead.
 */
export function auditTarget(
  entry: AuditLogEntry,
  t: (key: string) => string,
): { label: string | null; typeKey?: string } | null {
  const appKey = (entry.metadata as Record<string, unknown> | null)?.appKey;
  if (entry.action.startsWith("workspace.app_") && isAppKey(appKey)) {
    return {
      label: t(APP_NAME_KEYS[appKey]),
      typeKey: "settings:workspaceAuditLog.targets.module",
    };
  }
  if (!entry.target) return null;
  return {
    label: entry.target.label,
    typeKey: TARGET_TYPE_KEYS[entry.target.type],
  };
}

const COLUMN_COUNT = 5;

function ActorCell({ entry }: { entry: AuditLogEntry }) {
  const { t } = useTranslation();
  const { actor } = entry;
  if (actor.type === "system") {
    return (
      <span className="flex items-center gap-2 text-muted-foreground">
        <ServerCog className="size-4" aria-hidden />
        {t("settings:workspaceAuditLog.actor.system")}
      </span>
    );
  }
  if (actor.type === "api_key") {
    return (
      <span className="flex min-w-0 items-center gap-2">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted">
          <KeyRound className="size-3.5" aria-hidden />
        </span>
        <span className="min-w-0">
          <span className="block truncate">
            {actor.name ?? t("settings:workspaceAuditLog.actor.unknownKey")}
          </span>
          <span className="block text-muted-foreground text-xs">
            {t("settings:workspaceAuditLog.actor.apiKey")}
          </span>
        </span>
      </span>
    );
  }
  if (actor.type === "automation") {
    // A project automation rule: "Automation", with the rule's name.
    const meta = (entry.metadata ?? {}) as Record<string, unknown>;
    const ruleName = typeof meta.ruleName === "string" ? meta.ruleName : null;
    return (
      <span className="flex min-w-0 items-center gap-2">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted">
          <Bot className="size-3.5" aria-hidden />
        </span>
        <span className="min-w-0">
          <span className="block truncate">
            {t("settings:workspaceAuditLog.actor.automation")}
          </span>
          {ruleName && (
            <span className="block truncate text-muted-foreground text-xs">
              {ruleName}
            </span>
          )}
        </span>
      </span>
    );
  }
  const name = actor.name ?? t("settings:workspaceAuditLog.actor.deletedUser");
  if (actor.type === "agent") {
    // "Agent X on behalf of Y".
    const meta = (entry.metadata ?? {}) as Record<string, unknown>;
    const onBehalfOf =
      typeof meta.onBehalfOfName === "string" ? meta.onBehalfOfName : null;
    return (
      <span className="flex min-w-0 items-center gap-2">
        <Avatar className="size-6">
          {actor.image && <AvatarImage src={actor.image} alt="" />}
          <AvatarFallback className="text-[10px]">
            <Bot className="size-3.5" aria-hidden />
          </AvatarFallback>
        </Avatar>
        <span className="min-w-0">
          <span className="block truncate">{name}</span>
          <span className="block truncate text-muted-foreground text-xs">
            {onBehalfOf
              ? t("settings:workspaceAuditLog.actor.agentFor", {
                  name: onBehalfOf,
                })
              : t("settings:workspaceAuditLog.actor.agent")}
          </span>
        </span>
      </span>
    );
  }
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Avatar className="size-6">
        {actor.image && <AvatarImage src={actor.image} alt="" />}
        <AvatarFallback className="text-[10px]">
          {getInitials(name)}
        </AvatarFallback>
      </Avatar>
      <span className="truncate">{name}</span>
    </span>
  );
}

type AuditLogRowProps = {
  entry: AuditLogEntry;
  expanded: boolean;
  onToggle: () => void;
};

export function AuditLogRow({ entry, expanded, onToggle }: AuditLogRowProps) {
  const { t } = useTranslation();
  const sentence = auditActionSentence(entry.action);
  const detailsId = `audit-details-${entry.id}`;
  const target = auditTarget(entry, t);
  const targetTypeKey = target?.typeKey;

  return (
    <>
      <SettingsTableRow className={cn(expanded && "border-b-0")}>
        <SettingsTableCell
          label={t("settings:workspaceAuditLog.columns.time")}
          className="text-muted-foreground"
        >
          <CompactDate value={entry.createdAt} />
        </SettingsTableCell>
        <SettingsTableCell
          label={t("settings:workspaceAuditLog.columns.actor")}
        >
          <ActorCell entry={entry} />
        </SettingsTableCell>
        <SettingsTableCell kind="primary" className="leading-5">
          {t(sentence.key, sentence.values)}
          {target && (
            <SettingsTableMeta hideAbove="md">
              <span className="min-w-0 wrap-break-word">
                {target.label ?? "—"}
                {targetTypeKey && <> ({t(targetTypeKey)})</>}
              </span>
            </SettingsTableMeta>
          )}
        </SettingsTableCell>
        <SettingsTableCell hideBelow="md">
          {target ? (
            <span className="block min-w-0">
              <TruncatedText text={target.label ?? "—"} />
              {targetTypeKey && (
                <span className="block text-muted-foreground text-xs">
                  {t(targetTypeKey)}
                </span>
              )}
            </span>
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
        </SettingsTableCell>
        <SettingsTableCell kind="actions">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-expanded={expanded}
            aria-controls={detailsId}
            aria-label={
              expanded
                ? t("settings:workspaceAuditLog.hideDetails")
                : t("settings:workspaceAuditLog.showDetails")
            }
            onClick={onToggle}
          >
            <ChevronRight
              className={cn("transition-transform", expanded && "rotate-90")}
            />
          </Button>
        </SettingsTableCell>
      </SettingsTableRow>
      {expanded && (
        <SettingsTableRow
          id={detailsId}
          className="[tbody>&]:hover:bg-transparent"
        >
          <SettingsTableCell
            colSpan={COLUMN_COUNT}
            className="bg-muted/30 px-4 py-3 @max-[40rem]/settings-table:rounded-md @max-[40rem]/settings-table:p-3"
          >
            <AuditLogDetails entry={entry} />
          </SettingsTableCell>
        </SettingsTableRow>
      )}
    </>
  );
}

export default AuditLogRow;
