import { Link, useNavigate } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { SupplierPicker } from "@/components/purchasing/supplier-picker";
import { Button } from "@/components/ui/button";
import type { IssueDetail } from "@/fetchers/quality/quality";
import {
  useCreateScar,
  useSetIssueSupplier,
} from "@/hooks/mutations/quality/use-supplier-quality-mutations";
import { useScars } from "@/hooks/queries/quality/use-supplier-quality";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import {
  errorText,
  QualityLoadError,
  QualityRowsSkeleton,
  shortDate,
} from "../quality-states";
import {
  MetaLine,
  PropertyRow,
  QualitySection,
  SectionEmpty,
  SectionList,
} from "../quality-ui";
import { ScarStatusChip } from "./scar-ui";

/** Supplier quality needs the Purchasing app and the right to see suppliers. */
function useSupplierQuality(workspaceId: string): boolean {
  const apps = useWorkspaceApps(workspaceId);
  const { canReadSuppliers, isCheckingPermissions } = useWorkspacePermission();
  return (
    apps.isEnabled("purchasing") && !isCheckingPermissions && canReadSuppliers()
  );
}

/** The NCR's supplier, in its properties: naming one makes it a supplier NCR. */
export function IssueSupplierRow({
  workspaceId,
  issue,
  canEdit,
}: {
  workspaceId: string;
  issue: IssueDetail;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const shown = useSupplierQuality(workspaceId);
  const save = useSetIssueSupplier(workspaceId, issue.id);
  if (!shown) return null;
  return (
    <PropertyRow label={t("quality:scar.fields.supplier")} htmlFor={id}>
      <SupplierPicker
        id={id}
        size="sm"
        className="w-full"
        workspaceId={workspaceId}
        value={issue.supplierId}
        disabled={!canEdit || save.isPending}
        noneLabel={t("quality:suppliers.noSupplier")}
        onChange={(supplierId) =>
          save.mutate(supplierId, {
            onError: (caught) =>
              toast.error(errorText(caught, t("quality:toast.saveError"))),
          })
        }
      />
    </PropertyRow>
  );
}

/** The corrective action requests of a supplier NCR. */
export function IssueScarsSection({
  workspaceId,
  issue,
  canEdit,
}: {
  workspaceId: string;
  issue: IssueDetail;
  canEdit: boolean;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const shown = useSupplierQuality(workspaceId) && issue.supplierId !== null;
  const scars = useScars(workspaceId, { issueId: issue.id }, shown);
  const create = useCreateScar(workspaceId, issue.id);
  if (!shown) return null;
  const rows = scars.data?.pages.flatMap((page) => page.scars) ?? [];
  const mayAsk =
    canEdit &&
    scars.isSuccess &&
    !rows.some(
      (row) => row.status !== "closed" && row.supplier.id === issue.supplierId,
    );
  return (
    <QualitySection
      id="quality-scars"
      title={t("quality:suppliers.requests")}
      actions={
        mayAsk ? (
          <Button
            variant="ghost"
            size="xs"
            className="gap-1"
            loading={create.isPending}
            onClick={() =>
              create.mutate(
                {},
                {
                  onSuccess: (scar) =>
                    void navigate({
                      to: "/dashboard/workspace/$workspaceId/quality/scars/$scarId",
                      params: { workspaceId, scarId: scar.id },
                    }),
                  onError: (caught) =>
                    toast.error(
                      errorText(caught, t("quality:toast.saveError")),
                    ),
                },
              )
            }
          >
            <Plus aria-hidden className="size-3" />
            {t("quality:suppliers.ask")}
          </Button>
        ) : undefined
      }
    >
      {scars.isPending ? (
        <QualityRowsSkeleton rows={1} />
      ) : scars.isError ? (
        <QualityLoadError onRetry={() => void scars.refetch()} />
      ) : rows.length === 0 ? (
        <SectionEmpty>{t("quality:suppliers.noRequests")}</SectionEmpty>
      ) : (
        <SectionList>
          {rows.map((scar) => (
            <li
              key={scar.id}
              className="flex min-h-10 flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5"
            >
              <Link
                to="/dashboard/workspace/$workspaceId/quality/scars/$scarId"
                params={{ workspaceId, scarId: scar.id }}
                className="rounded-sm font-mono text-xs hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {scar.number}
              </Link>
              <ScarStatusChip status={scar.status} />
              <MetaLine
                parts={[
                  scar.supplier.name,
                  scar.dueDate &&
                    t("quality:suppliers.due", {
                      date: shortDate(
                        `${scar.dueDate}T00:00:00`,
                        i18n.language,
                      ),
                    }),
                ]}
              />
            </li>
          ))}
        </SectionList>
      )}
    </QualitySection>
  );
}
