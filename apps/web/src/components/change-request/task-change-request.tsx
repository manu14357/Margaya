import {
  ChevronDown,
  ChevronRight,
  FileDiff,
  FileDown,
  Trash2,
} from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ConfirmDelete,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { useRecordPdfDownload } from "@/components/pdf/download-pdf-button";
import { RecordSignatures } from "@/components/signatures/record-signatures";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import type { ChangeRequest } from "@/fetchers/change-request/change-request";
import {
  useDeleteChangeRequest,
  useUpdateChangeRequest,
} from "@/hooks/mutations/change-request/use-change-request-mutations";
import {
  useChangeRequestCategories,
  useTaskChangeRequest,
} from "@/hooks/queries/change-request/use-change-requests";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateTime } from "@/lib/format";
import { toast } from "@/lib/toast";
import { ChangeRequestActions } from "./change-request-actions";
import { ChangeRequestApproval } from "./change-request-approval";
import { ChangeRequestItems } from "./change-request-items";
import {
  ChangeRequestDiffView,
  ChangeRequestImpactView,
} from "./change-request-review";
import { errorMessage, StageBar, StageChip } from "./change-request-ui";

/**
 * The change request on a task, in the task panel: stage bar and moves,
 * category and reason, affected items with their drafts, and the review
 * views (changes and where used). Renders nothing for a plain task, while
 * the Items app is off, or without change_request:read, so other tasks pay
 * no more than one cached lookup.
 */
export function TaskChangeRequestSection({
  taskId,
  workspaceId,
}: {
  taskId: string;
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const apps = useWorkspaceApps(workspaceId);
  const { canReadChangeRequests } = useWorkspacePermission();
  const readable = apps.isEnabled("items") && canReadChangeRequests();
  const { data } = useTaskChangeRequest(workspaceId, taskId, readable);
  const [open, setOpen] = useState(true);
  const changeRequest = data?.changeRequest ?? null;
  if (!readable || !changeRequest) return null;

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="w-full">
      <div className="flex flex-wrap items-center gap-1.5">
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="flex items-center gap-1 text-muted-foreground text-sm transition-colors hover:text-foreground pointer-coarse:min-h-11"
          >
            {open ? (
              <ChevronDown aria-hidden className="size-4" />
            ) : (
              <ChevronRight aria-hidden className="size-4" />
            )}
            <span>{t("changeRequests:task.title")}</span>
          </button>
        </CollapsibleTrigger>
        <span className="font-mono text-muted-foreground text-xs">
          {changeRequest.number}
        </span>
        <StageChip stage={changeRequest.stage} />
      </div>
      <CollapsibleContent>
        <ChangeRequestPanel
          changeRequest={changeRequest}
          workspaceId={workspaceId}
        />
      </CollapsibleContent>
    </Collapsible>
  );
}

function CategoryAndReason({
  changeRequest,
  workspaceId,
}: {
  changeRequest: ChangeRequest;
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { canUpdateChangeRequests } = useWorkspacePermission();
  const canUpdate =
    canUpdateChangeRequests() && changeRequest.stage !== "released";
  const reasonEditable = canUpdate && changeRequest.stage === "draft";
  const categories = useChangeRequestCategories(workspaceId, canUpdate);
  const update = useUpdateChangeRequest(workspaceId, changeRequest.id);
  const [reason, setReason] = useState(changeRequest.reason ?? "");
  useEffect(
    () => setReason(changeRequest.reason ?? ""),
    [changeRequest.reason],
  );
  const save = (body: Parameters<typeof update.mutate>[0]) =>
    update.mutate(body, {
      onError: (caught) =>
        toast.error(errorMessage(caught, t("changeRequests:toast.saveError"))),
    });

  return (
    <div className="grid gap-3 sm:grid-cols-[minmax(10rem,14rem)_1fr]">
      <div className="space-y-1">
        <Label htmlFor={`${id}-category`} className="text-xs">
          {t("changeRequests:fields.category")}
        </Label>
        {canUpdate ? (
          <OptionSelect
            id={`${id}-category`}
            value={changeRequest.category?.id ?? null}
            noneLabel={t("changeRequests:fields.noCategory")}
            options={(categories.data?.categories ?? []).map((category) => ({
              value: category.id,
              label: category.name,
            }))}
            onChange={(categoryId) => save({ categoryId })}
          />
        ) : (
          <p id={`${id}-category`} className="text-sm">
            {changeRequest.category?.name ??
              t("changeRequests:fields.noCategory")}
          </p>
        )}
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-reason`} className="text-xs">
          {t("changeRequests:fields.reason")}
        </Label>
        {reasonEditable ? (
          <Textarea
            id={`${id}-reason`}
            value={reason}
            maxLength={10000}
            rows={2}
            placeholder={t("changeRequests:fields.reasonPlaceholder")}
            onChange={(event) => setReason(event.target.value)}
            onBlur={() => {
              const next = reason.trim() || null;
              if (next !== (changeRequest.reason ?? null))
                save({ reason: next });
            }}
          />
        ) : (
          <p
            id={`${id}-reason`}
            className="whitespace-pre-wrap break-words text-sm"
          >
            {changeRequest.reason || (
              <span className="text-muted-foreground">
                {t("changeRequests:fields.noReason")}
              </span>
            )}
          </p>
        )}
      </div>
    </div>
  );
}

/** Everything about one change request, for the task panel. */
export function ChangeRequestPanel({
  changeRequest,
  workspaceId,
}: {
  changeRequest: ChangeRequest;
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState("items");
  const [deleting, setDeleting] = useState(false);
  const remove = useDeleteChangeRequest(workspaceId);
  const { canReadItemMethods } = useWorkspacePermission();
  const pdf = useRecordPdfDownload({
    workspaceId,
    recordType: "change_request",
    recordId: changeRequest.id,
    document: "summary",
  });
  const frozen =
    changeRequest.stage === "in_review" || changeRequest.stage === "approved";

  return (
    <div className="mt-2 flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-3">
      <div className="flex min-w-0 flex-col gap-2.5">
        <StageBar stage={changeRequest.stage} />
        <ChangeRequestActions
          changeRequest={changeRequest}
          workspaceId={workspaceId}
        />
      </div>
      <ChangeRequestApproval changeRequest={changeRequest} />
      {frozen && (
        <p className="rounded-md bg-muted px-2.5 py-1.5 text-muted-foreground text-xs">
          {t("changeRequests:task.frozen")}
        </p>
      )}
      {changeRequest.stage === "released" && changeRequest.releasedAt && (
        <p className="text-muted-foreground text-xs">
          {t("changeRequests:task.releasedBy", {
            name: changeRequest.releasedBy?.name ?? "",
            date: formatDateTime(changeRequest.releasedAt),
          })}
        </p>
      )}
      {changeRequest.stage === "released" && (
        <RecordSignatures
          workspaceId={workspaceId}
          recordType="change_request"
          recordId={changeRequest.id}
        />
      )}
      <CategoryAndReason
        changeRequest={changeRequest}
        workspaceId={workspaceId}
      />
      <Tabs value={tab} onValueChange={(value) => setTab(String(value))}>
        <TabsList className="max-w-full overflow-x-auto">
          <TabsTab value="items">
            {t("changeRequests:tabs.items")}
            <span className="ms-1 text-muted-foreground text-xs">
              {changeRequest.items.length}
            </span>
          </TabsTab>
          <TabsTab value="changes">
            <FileDiff aria-hidden className="size-3.5" />
            {t("changeRequests:tabs.changes")}
          </TabsTab>
          <TabsTab value="impact">{t("changeRequests:tabs.impact")}</TabsTab>
        </TabsList>
        <TabsPanel value="items" className="pt-3">
          <ChangeRequestItems
            changeRequest={changeRequest}
            workspaceId={workspaceId}
          />
        </TabsPanel>
        <TabsPanel value="changes" className="pt-3">
          {tab === "changes" && (
            <ChangeRequestDiffView
              workspaceId={workspaceId}
              changeRequestId={changeRequest.id}
            />
          )}
        </TabsPanel>
        <TabsPanel value="impact" className="pt-3">
          {tab === "impact" && (
            <ChangeRequestImpactView
              workspaceId={workspaceId}
              changeRequestId={changeRequest.id}
            />
          )}
        </TabsPanel>
      </Tabs>
      {(canReadItemMethods() || changeRequest.canDelete) && (
        <div className="flex flex-wrap items-center justify-between gap-1">
          {canReadItemMethods() && (
            <Button
              variant="ghost"
              size="xs"
              loading={pdf.busy}
              onClick={() => void pdf.download()}
            >
              <FileDown aria-hidden />
              {pdf.label}
            </Button>
          )}
          {changeRequest.canDelete && (
            <Button
              variant="ghost"
              size="xs"
              className="ms-auto text-muted-foreground"
              onClick={() => setDeleting(true)}
            >
              <Trash2 aria-hidden />
              {t("changeRequests:delete.action")}
            </Button>
          )}
        </div>
      )}
      <ConfirmDelete
        name={changeRequest.number}
        description={t("changeRequests:delete.description")}
        open={deleting}
        onOpenChange={setDeleting}
        pending={remove.isPending}
        onConfirm={() =>
          remove.mutate(
            { id: changeRequest.id, keepTask: false },
            {
              onSuccess: () => {
                toast.success(
                  t("changeRequests:toast.deleted", {
                    number: changeRequest.number,
                  }),
                );
                setDeleting(false);
              },
              onError: (caught) =>
                toast.error(
                  errorMessage(caught, t("changeRequests:toast.saveError")),
                ),
            },
          )
        }
      />
    </div>
  );
}
