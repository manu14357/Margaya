import { Link } from "@tanstack/react-router";
import { Printer, Tag, Unlink } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { AssetLabelsDialog } from "@/components/asset-register/asset-labels-dialog";
import { CustomerLink } from "@/components/customers/customer-parts";
import { stockItemCode } from "@/components/inventory/pickers";
import {
  ConfirmDelete,
  errorText,
  MetaLine,
  PropertyPanel,
  PropertyRow,
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { useDay } from "@/components/purchasing/quote-ui";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { UnitDetail } from "@/fetchers/service/units";
import type { UnitMutations } from "@/hooks/mutations/service/use-unit-mutations";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";
import { toast } from "@/lib/toast";
import {
  ReturnStatusBadge,
  returnLink,
  useDispositionLabels,
} from "./return-ui";
import { ServiceJobStatusBadge } from "./status";
import { UnitAssetDialog } from "./unit-dialogs";
import { WarrantyBadge } from "./unit-picker";
import { jobLink, unitAllows } from "./unit-ui";

type UnitProps = { workspaceId: string; unit: UnitDetail };

const ROW =
  "wrap-anywhere flex min-h-11 min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2";

/** Every service job of the unit, newest first. */
export function UnitJobs({
  workspaceId,
  unit,
  actions,
}: UnitProps & { actions?: ReactNode }) {
  const { t, i18n } = useTranslation();
  const { canReadServiceJobs } = useWorkspacePermission();
  if (!canReadServiceJobs()) return null;
  return (
    <RecordSection
      id="unit-jobs"
      title={t("service:tabs.jobs")}
      actions={actions}
    >
      {unit.jobs.length === 0 ? (
        <SectionEmpty>{t("service:units.page.noJobs")}</SectionEmpty>
      ) : (
        <SectionList>
          {unit.jobs.map((job) => (
            <li key={job.id} className={ROW}>
              <div className="min-w-0 flex-1 basis-48">
                {jobLink(workspaceId, job.id, job.title, TEXT_LINK)}
                <MetaLine
                  className="flex"
                  parts={[
                    <span key="number" className="font-mono">
                      {job.number}
                    </span>,
                    job.coverage === "warranty" &&
                      t("service:units.page.underWarranty"),
                    job.completedAt
                      ? t("service:units.page.doneOn", {
                          date: formatDateMedium(
                            job.completedAt,
                            i18n.language,
                          ),
                        })
                      : formatDateMedium(job.createdAt, i18n.language),
                  ]}
                />
              </div>
              <ServiceJobStatusBadge status={job.status} />
            </li>
          ))}
        </SectionList>
      )}
    </RecordSection>
  );
}

/** Every time the customer sent it back. */
export function UnitReturns({
  workspaceId,
  unit,
  actions,
}: UnitProps & { actions?: ReactNode }) {
  const { t, i18n } = useTranslation();
  const dispositions = useDispositionLabels();
  const { canReadServiceReturns } = useWorkspacePermission();
  if (!canReadServiceReturns()) return null;
  return (
    <RecordSection
      id="unit-returns"
      title={t("service:tabs.returns")}
      actions={actions}
    >
      {unit.returns.length === 0 ? (
        <SectionEmpty>{t("service:units.page.noReturns")}</SectionEmpty>
      ) : (
        <SectionList>
          {unit.returns.map((row) => (
            <li key={row.id} className={ROW}>
              <div className="min-w-0 flex-1 basis-48">
                {returnLink(workspaceId, row.id, row.number, TEXT_LINK)}
                <MetaLine
                  className="flex"
                  parts={[
                    row.reason,
                    row.disposition && dispositions[row.disposition],
                    formatDateMedium(row.createdAt, i18n.language),
                  ]}
                />
              </div>
              <ReturnStatusBadge status={row.status} />
            </li>
          ))}
        </SectionList>
      )}
    </RecordSection>
  );
}

/** When it was shipped, to whom, and when it came back into stock. */
export function UnitShipments({ workspaceId, unit }: UnitProps) {
  const { t } = useTranslation();
  const day = useDay();
  if (unit.shipments.length === 0) return null;
  return (
    <RecordSection
      id="unit-shipments"
      title={t("service:units.page.shipments")}
    >
      <SectionList>
        {unit.shipments.map((document) => (
          <li key={document.id} className={ROW}>
            <div className="min-w-0 flex-1 basis-48">
              <Link
                to="/dashboard/workspace/$workspaceId/inventory/documents/$documentId"
                params={{ workspaceId, documentId: document.id }}
                className={TEXT_LINK}
              >
                {document.number}
              </Link>
              <MetaLine
                className="flex"
                parts={[
                  document.kind === "shipment"
                    ? t("service:units.page.shippedTo")
                    : t("service:units.page.cameBackFrom"),
                  document.partnerName,
                  document.postingDate && day(document.postingDate),
                ]}
              />
            </div>
            {document.voided && (
              <Badge variant="outline">
                {t("inventory:documents.status.voided")}
              </Badge>
            )}
          </li>
        ))}
      </SectionList>
    </RecordSection>
  );
}

export function UnitNotes({ unit }: { unit: UnitDetail }) {
  const { t } = useTranslation();
  if (!unit.notes) return null;
  return (
    <RecordSection id="unit-notes" title={t("service:units.fields.notes")}>
      <p className="whitespace-pre-line break-words text-sm">{unit.notes}</p>
    </RecordSection>
  );
}

/**
 * The unit's asset in the register: what its printed label opens, or what
 * "report a problem" on the label is about.
 */
export function UnitLabel({
  workspaceId,
  unit,
  mutations,
}: UnitProps & { mutations: UnitMutations }) {
  const { t } = useTranslation();
  const { canReadAssets } = useWorkspacePermission();
  const [giving, setGiving] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [dropping, setDropping] = useState(false);
  const canChange = unitAllows(unit, "update");
  const { asset } = unit;
  if (!canReadAssets() || (!asset && !canChange)) return null;
  return (
    <RecordSection id="unit-label" title={t("service:units.asset.section")}>
      {asset ? (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-card px-3 py-2.5">
          <div className="min-w-0 flex-1 basis-48">
            <Link
              to="/dashboard/workspace/$workspaceId/assets/$assetId"
              params={{ workspaceId, assetId: asset.id }}
              className={TEXT_LINK}
            >
              <span className="font-mono text-sm">{asset.code}</span>{" "}
              <span className="break-words text-sm">{asset.name}</span>
            </Link>
            <p className="text-muted-foreground text-xs">
              {t("service:units.asset.hint")}
            </p>
          </div>
          <span className="flex shrink-0 gap-1.5">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setPrinting(true)}
            >
              <Printer aria-hidden />
              {t("service:units.asset.print")}
            </Button>
            {canChange && (
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t("service:units.asset.drop")}
                title={t("service:units.asset.drop")}
                onClick={() => setDropping(true)}
              >
                <Unlink aria-hidden />
              </Button>
            )}
          </span>
        </div>
      ) : (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-md border border-border border-dashed px-3 py-2.5">
          <p className="min-w-0 flex-1 basis-56 text-muted-foreground text-sm">
            {t("service:units.asset.none")}
          </p>
          <Button size="sm" variant="outline" onClick={() => setGiving(true)}>
            <Tag aria-hidden />
            {t("service:units.asset.submit")}
          </Button>
        </div>
      )}
      <UnitAssetDialog
        workspaceId={workspaceId}
        unit={unit}
        giveAsset={mutations.giveAsset}
        open={giving}
        onOpenChange={setGiving}
        onDone={() => setPrinting(true)}
      />
      {asset && (
        <>
          <AssetLabelsDialog
            workspaceId={workspaceId}
            assets={[asset]}
            open={printing}
            onOpenChange={setPrinting}
          />
          <ConfirmDelete
            name={asset.code}
            title={t("service:units.asset.dropTitle", { code: asset.code })}
            action={t("service:units.asset.dropAction")}
            description={t("service:units.asset.dropDescription")}
            open={dropping}
            onOpenChange={setDropping}
            pending={mutations.dropAsset.isPending}
            onConfirm={() =>
              mutations.dropAsset.mutate(undefined, {
                onSuccess: () => setDropping(false),
                onError: (caught) =>
                  toast.error(errorText(caught, t("service:units.saveError"))),
              })
            }
          />
        </>
      )}
    </RecordSection>
  );
}

/** The unit beside its sections: the warranty first, then where it is. */
export function UnitProperties({ workspaceId, unit }: UnitProps) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const { canReadItems, canReadLots } = useWorkspacePermission();
  const { item, lot } = unit;
  const ends = (value: string | null, covered: boolean) =>
    value === null ? (
      <span className="text-muted-foreground">
        {t("service:units.page.noWarranty")}
      </span>
    ) : covered ? (
      t("service:units.page.until", { date: day(value) })
    ) : (
      t("service:units.page.endedOn", { date: day(value) })
    );
  return (
    <PropertyPanel title={t("service:units.page.details")}>
      <PropertyRow label={t("service:units.fields.warranty")}>
        <WarrantyBadge unit={unit} />
      </PropertyRow>
      <PropertyRow label={t("service:units.fields.labour")}>
        {ends(unit.labourWarrantyEnds, unit.warranty.labour)}
      </PropertyRow>
      <PropertyRow label={t("service:units.fields.parts")}>
        {ends(unit.partsWarrantyEnds, unit.warranty.parts)}
      </PropertyRow>
      <PropertyRow label={t("service:units.fields.customer")}>
        <CustomerLink
          workspaceId={workspaceId}
          customerId={unit.customer.id}
          name={unit.customer.name}
          app="service"
        />
      </PropertyRow>
      {unit.site && (
        <PropertyRow label={t("service:units.fields.address")}>
          {unit.site.name}
        </PropertyRow>
      )}
      {item && (
        <PropertyRow label={t("service:units.fields.item")}>
          {canReadItems() ? (
            <Link
              to="/dashboard/workspace/$workspaceId/items/item/$itemId"
              params={{ workspaceId, itemId: item.id }}
              className={TEXT_LINK}
            >
              {stockItemCode(item)} {item.name}
            </Link>
          ) : (
            `${stockItemCode(item)} ${item.name}`
          )}
        </PropertyRow>
      )}
      {unit.serialNumber && (
        <PropertyRow label={t("service:units.fields.serialNumber")}>
          {lot && canReadLots() ? (
            <Link
              to="/dashboard/workspace/$workspaceId/lots/lot/$lotId"
              params={{ workspaceId, lotId: lot.id }}
              className={TEXT_LINK}
            >
              {unit.serialNumber}
            </Link>
          ) : (
            <span className="break-all">{unit.serialNumber}</span>
          )}
        </PropertyRow>
      )}
      {unit.shippedOn && (
        <PropertyRow label={t("service:units.fields.shippedOn")}>
          {day(unit.shippedOn)}
        </PropertyRow>
      )}
      <PropertyRow label={t("service:units.fields.added")}>
        {formatDateMedium(unit.createdAt, i18n.language)}
      </PropertyRow>
    </PropertyPanel>
  );
}
