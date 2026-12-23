import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArchiveX,
  LogIn,
  LogOut,
  Pencil,
  RotateCcw,
  SearchX,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import PageTitle from "@/components/page-title";
import { useLabelPrinting } from "@/components/printing/print-label-button";
import { Badge } from "@/components/ui/badge";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type {
  ToolCheckout,
  ToolDetail,
  ToolStatus,
} from "@/fetchers/tool/tools";
import {
  useDeleteTool,
  useUpdateTool,
} from "@/hooks/mutations/tool/use-tool-mutations";
import { useTool } from "@/hooks/queries/tool/use-tools";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { HttpError } from "@/lib/http-error";
import { formatWhen } from "@/lib/maintenance/datetime";
import { toast } from "@/lib/toast";
import {
  ConfirmDelete,
  EmptyState,
  errorText,
  HeaderAction,
  LoadError,
  MetaLine,
  type MoreAction,
  MoreActions,
  PropertyPanel,
  PropertyRow,
  RecordHeader,
  RecordLayout,
  RecordSection,
  RecordSkeleton,
  SectionEmpty,
  SectionList,
} from "./maintenance-common";
import {
  CheckInDialog,
  CheckOutDialog,
  ToolFormDialog,
  ToolStateBadge,
  useHolderName,
  useToolLabels,
} from "./tool-dialogs";
import { ToolLifeBadge, ToolLifeSection } from "./tool-life";

const LINK =
  "rounded-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export default function ToolDetailPage({
  workspaceId,
  toolId,
}: {
  workspaceId: string;
  toolId: string;
}) {
  return (
    <AppGate workspaceId={workspaceId} appKey="maintenance">
      <ToolPage workspaceId={workspaceId} toolId={toolId} />
    </AppGate>
  );
}

function ToolPage({
  workspaceId,
  toolId,
}: {
  workspaceId: string;
  toolId: string;
}) {
  const { t } = useTranslation();
  const tool = useTool(toolId);
  const back = (
    <TopBarBack
      label={t("maintenance:tools.backToTools")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/maintenance"
          params={{ workspaceId }}
          search={{ tab: "tools" }}
        />
      }
    />
  );
  if (tool.isPending) {
    return (
      <WorkspaceLayout title={t("maintenance:title")} back={back}>
        <RecordSkeleton />
      </WorkspaceLayout>
    );
  }
  const status = tool.error instanceof HttpError ? tool.error.status : 0;
  // A failed refresh keeps the page and what is typed in it.
  if (tool.isError && (status === 404 || status === 403 || !tool.data)) {
    return (
      <WorkspaceLayout title={t("maintenance:title")} back={back}>
        {status === 404 ? (
          <EmptyState
            title={t("maintenance:tools.missingTitle")}
            description={t("maintenance:tools.missingDescription")}
          />
        ) : status === 403 ? (
          <EmptyState
            title={t("maintenance:common.noAccessTitle")}
            description={t("maintenance:common.noAccess")}
          />
        ) : (
          <LoadError onRetry={() => void tool.refetch()} />
        )}
      </WorkspaceLayout>
    );
  }
  return <ToolView workspaceId={workspaceId} tool={tool.data} back={back} />;
}

function ToolView({
  workspaceId,
  tool,
  back,
}: {
  workspaceId: string;
  tool: ToolDetail;
  back: React.ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const labels = useToolLabels();
  const holderName = useHolderName();
  const {
    canUpdateTools,
    canIssueTools,
    canReadGauges,
    canReadItems,
    canReadWorkOrders,
  } = useWorkspacePermission();
  const update = useUpdateTool();
  const remove = useDeleteTool();
  const [editing, setEditing] = useState(false);
  const [lending, setLending] = useState(false);
  const [returning, setReturning] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const labelPrinting = useLabelPrinting({
    workspaceId,
    kind: "tool",
    recordId: tool.id,
    fileName: tool.number,
  });
  const when = (iso: string | null) => formatWhen(iso, i18n.language);
  const out = tool.checkout;
  const active = tool.status === "active";

  const setStatus = async (next: ToolStatus) => {
    try {
      await update.mutateAsync({ id: tool.id, input: { status: next } });
      const done = {
        active: t("maintenance:tools.markedActive", { number: tool.number }),
        lost: t("maintenance:tools.markedLost", { number: tool.number }),
        retired: t("maintenance:tools.markedRetired", { number: tool.number }),
      };
      toast.success(done[next]);
    } catch (caught) {
      toast.error(errorText(caught, t("maintenance:tools.statusError")));
    }
  };
  const onDelete = async () => {
    try {
      await remove.mutateAsync(tool.id);
      toast.success(t("maintenance:tools.deleted", { number: tool.number }));
      void navigate({
        to: "/dashboard/workspace/$workspaceId/maintenance",
        params: { workspaceId },
        search: { tab: "tools" },
      });
    } catch (caught) {
      setDeleting(false);
      toast.error(errorText(caught, t("maintenance:tools.deleteError")));
    }
  };

  const more: MoreAction[] = [];
  if (labelPrinting.action) more.push(labelPrinting.action);
  if (canUpdateTools()) {
    more.push({
      id: "edit",
      label: t("maintenance:common.edit"),
      icon: Pencil,
      onSelect: () => setEditing(true),
    });
    if (active) {
      more.push(
        {
          id: "lost",
          label: t("maintenance:tools.markLost"),
          icon: SearchX,
          disabled: out !== null,
          onSelect: () => void setStatus("lost"),
        },
        {
          id: "retire",
          label: t("maintenance:tools.retire"),
          icon: ArchiveX,
          disabled: out !== null,
          onSelect: () => void setStatus("retired"),
        },
      );
    } else {
      more.push({
        id: "active",
        label:
          tool.status === "lost"
            ? t("maintenance:tools.markFound")
            : t("maintenance:tools.reactivate"),
        icon: RotateCcw,
        onSelect: () => void setStatus("active"),
      });
    }
    more.push({
      id: "delete",
      label: t("maintenance:common.delete"),
      icon: Trash2,
      destructive: true,
      onSelect: () => setDeleting(true),
    });
  }

  const gaugeStatus: Record<
    NonNullable<ToolDetail["gauge"]>["status"],
    string
  > = {
    pending: t("maintenance:tools.gaugeStatus.pending"),
    in_calibration: t("maintenance:tools.gaugeStatus.inCalibration"),
    due_soon: t("maintenance:tools.gaugeStatus.dueSoon"),
    overdue: t("maintenance:tools.gaugeStatus.overdue"),
    failed: t("maintenance:tools.gaugeStatus.failed"),
  };

  return (
    <>
      <PageTitle title={`${tool.number} · ${tool.name}`} />
      <WorkspaceLayout
        title={tool.name}
        back={back}
        headerActions={
          <>
            {canIssueTools() && active && (
              <HeaderAction
                icon={out ? LogIn : LogOut}
                label={
                  out
                    ? t("maintenance:tools.checkIn")
                    : t("maintenance:tools.checkOut")
                }
                onClick={() => (out ? setReturning(true) : setLending(true))}
              />
            )}
            <MoreActions actions={more} />
            {labelPrinting.dialog}
          </>
        }
      >
        <RecordLayout
          header={
            <RecordHeader
              eyebrow={
                <>
                  <span className="font-mono text-muted-foreground text-xs">
                    {tool.number}
                  </span>
                  <ToolStateBadge tool={tool} />
                  <ToolLifeBadge life={tool.life} />
                  {tool.status !== "active" && out && (
                    <Badge variant="secondary">
                      {labels.status[tool.status]}
                    </Badge>
                  )}
                </>
              }
              title={tool.name}
              meta={
                out ? (
                  <MetaLine
                    className="text-sm"
                    parts={[
                      t("maintenance:tools.heldBy", {
                        name: holderName(out.holder),
                      }),
                      out.dueBackAt
                        ? out.overdue
                          ? t("maintenance:tools.overdueSince", {
                              when: when(out.dueBackAt),
                            })
                          : t("maintenance:tools.backBy", {
                              when: when(out.dueBackAt),
                            })
                        : t("maintenance:tools.noDueBack"),
                    ]}
                  />
                ) : undefined
              }
            />
          }
          aside={
            <PropertyPanel title={t("maintenance:detail.properties")}>
              <PropertyRow label={t("maintenance:tools.statusLabel")}>
                {labels.status[tool.status]}
              </PropertyRow>
              <PropertyRow label={t("maintenance:tools.serial")}>
                {tool.serialNumber ? (
                  <span className="font-mono">{tool.serialNumber}</span>
                ) : (
                  "—"
                )}
              </PropertyRow>
              <PropertyRow label={t("maintenance:tools.item")}>
                {tool.item ? (
                  canReadItems() ? (
                    <Link
                      className={LINK}
                      to="/dashboard/workspace/$workspaceId/items/item/$itemId"
                      params={{ workspaceId, itemId: tool.item.id }}
                    >
                      {`${tool.item.number} · ${tool.item.name}`}
                    </Link>
                  ) : (
                    `${tool.item.number} · ${tool.item.name}`
                  )
                ) : (
                  "—"
                )}
              </PropertyRow>
              <PropertyRow label={t("maintenance:tools.gauge")}>
                {tool.gauge ? (
                  <span className="flex min-w-0 flex-col">
                    {canReadGauges() ? (
                      <Link
                        className={LINK}
                        to="/dashboard/workspace/$workspaceId/quality/gauges/$gaugeId"
                        params={{ workspaceId, gaugeId: tool.gauge.id }}
                      >
                        {`${tool.gauge.number} · ${tool.gauge.name}`}
                      </Link>
                    ) : (
                      `${tool.gauge.number} · ${tool.gauge.name}`
                    )}
                    <span className="text-muted-foreground text-xs">
                      {gaugeStatus[tool.gauge.status]}
                      {tool.gauge.nextCalibrationDue
                        ? ` · ${t("maintenance:tools.calibrationDue", {
                            when: when(tool.gauge.nextCalibrationDue),
                          })}`
                        : ""}
                    </span>
                  </span>
                ) : (
                  "—"
                )}
              </PropertyRow>
              <PropertyRow label={t("maintenance:tools.site")}>
                {tool.site?.name ?? "—"}
              </PropertyRow>
              <PropertyRow label={t("maintenance:tools.location")}>
                {tool.location ?? "—"}
              </PropertyRow>
            </PropertyPanel>
          }
        >
          {out && (
            <RecordSection
              id="tool-holder"
              title={t("maintenance:tools.whoHasIt")}
            >
              <SectionList>
                <CheckoutRow checkout={out} />
              </SectionList>
            </RecordSection>
          )}
          <ToolLifeSection
            workspaceId={workspaceId}
            tool={tool}
            canIssue={canIssueTools() && active}
            canUpdate={canUpdateTools()}
            canReadOrders={canReadWorkOrders()}
          />
          {tool.notes && (
            <RecordSection id="tool-notes" title={t("maintenance:tools.notes")}>
              <p className="whitespace-pre-wrap break-words rounded-lg border border-border bg-card px-3 py-2.5 text-sm">
                {tool.notes}
              </p>
            </RecordSection>
          )}
          <div data-tip="tool.history">
            <RecordSection
              id="tool-history"
              title={t("maintenance:tools.history")}
            >
              {tool.history.length === 0 ? (
                <SectionEmpty>
                  {t("maintenance:tools.historyEmpty")}
                </SectionEmpty>
              ) : (
                <SectionList>
                  {tool.history.map((checkout) => (
                    <CheckoutRow key={checkout.id} checkout={checkout} />
                  ))}
                </SectionList>
              )}
            </RecordSection>
          </div>
        </RecordLayout>
      </WorkspaceLayout>

      <ToolFormDialog
        workspaceId={workspaceId}
        tool={tool}
        open={editing}
        onOpenChange={setEditing}
      />
      <CheckOutDialog
        workspaceId={workspaceId}
        tool={lending ? tool : null}
        onOpenChange={setLending}
      />
      <CheckInDialog
        tool={returning ? tool : null}
        onOpenChange={setReturning}
      />
      <ConfirmDelete
        name={tool.name}
        description={t("maintenance:tools.deleteDescription")}
        open={deleting}
        onOpenChange={setDeleting}
        onConfirm={() => void onDelete()}
        pending={remove.isPending}
      />
    </>
  );
}

/** One checkout: who had it, when it went and came back, and the notes. */
function CheckoutRow({ checkout }: { checkout: ToolCheckout }) {
  const { t, i18n } = useTranslation();
  const labels = useToolLabels();
  const holderName = useHolderName();
  const when = (iso: string | null) => formatWhen(iso, i18n.language);
  return (
    <li className="flex min-w-0 flex-col gap-1 px-3 py-2.5">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="min-w-0 truncate font-medium text-sm">
          {holderName(checkout.holder)}
        </span>
        <Badge variant="outline">
          {labels.holderKind[checkout.holder.kind]}
        </Badge>
        {checkout.overdue && (
          <Badge variant="outline">
            {t("maintenance:tools.state.overdue")}
          </Badge>
        )}
      </div>
      <MetaLine
        parts={[
          checkout.checkedOutBy
            ? t("maintenance:tools.outBy", {
                when: when(checkout.checkedOutAt),
                name: checkout.checkedOutBy.name,
              })
            : t("maintenance:tools.outAt", {
                when: when(checkout.checkedOutAt),
              }),
          checkout.returnedAt
            ? checkout.returnedBy
              ? t("maintenance:tools.backAtBy", {
                  when: when(checkout.returnedAt),
                  name: checkout.returnedBy.name,
                })
              : t("maintenance:tools.backAt", {
                  when: when(checkout.returnedAt),
                })
            : checkout.dueBackAt
              ? t("maintenance:tools.backBy", {
                  when: when(checkout.dueBackAt),
                })
              : t("maintenance:tools.stillOut"),
        ]}
      />
      {checkout.note && (
        <p className="whitespace-pre-wrap break-words text-muted-foreground text-xs">
          {checkout.note}
        </p>
      )}
      {checkout.returnNote && (
        <p className="whitespace-pre-wrap break-words text-muted-foreground text-xs">
          {t("maintenance:tools.returnNote", { note: checkout.returnNote })}
        </p>
      )}
    </li>
  );
}
