import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CustomerLink } from "@/components/customers/customer-parts";
import {
  PropertyPanel,
  PropertyRow,
} from "@/components/maintenance/maintenance-common";
import { Money } from "@/components/purchasing/price";
import { useDay } from "@/components/purchasing/quote-ui";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import { InvoiceLink } from "@/components/sales/invoice-ui";
import type { ServiceJob } from "@/fetchers/service/jobs";
import { formatDateMedium, formatDateTime } from "@/lib/format";
import { contractLink, isPastAllowance, useUseText } from "./contract-ui";
import { peopleText, useJobLabels } from "./job-ui";
import { unitLink } from "./unit-ui";

/** The job beside its work. Empty fields stay out of the way. */
export function JobProperties({
  workspaceId,
  job,
}: {
  workspaceId: string;
  job: ServiceJob;
}) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const labels = useJobLabels();
  const row = (label: string, value: ReactNode) =>
    value ? <PropertyRow label={label}>{value}</PropertyRow> : null;
  const moment = (label: string, at: string | null, name?: string) =>
    row(
      label,
      at && (
        <span className="min-w-0">
          {formatDateMedium(at, i18n.language)}
          {name && (
            <span className="block break-words text-muted-foreground text-xs">
              {name}
            </span>
          )}
        </span>
      ),
    );
  const unit = job.unitDetail;
  const warranty = unit
    ? [
        unit.warranty.labour &&
          unit.labourWarrantyEnds &&
          t("service:jobs.properties.labourUntil", {
            date: day(unit.labourWarrantyEnds),
          }),
        unit.warranty.parts &&
          unit.partsWarrantyEnds &&
          t("service:jobs.properties.partsUntil", {
            date: day(unit.partsWarrantyEnds),
          }),
      ].filter(Boolean)
    : [];
  const fixed = job.billing === "fixed";

  return (
    <PropertyPanel title={t("service:jobs.details")}>
      {row(
        t("service:jobs.fields.customer"),
        <CustomerLink
          workspaceId={workspaceId}
          customerId={job.customer.id}
          name={job.customer.name}
          app="service"
        />,
      )}
      {row(
        t("service:jobs.fields.contact"),
        job.contact && (
          <span className="min-w-0">
            <span className="block break-words">{job.contact.name}</span>
            {[job.contact.email, job.contact.phone].filter(Boolean).length >
              0 && (
              <span className="block break-words text-muted-foreground text-xs">
                {[job.contact.email, job.contact.phone]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            )}
          </span>
        ),
      )}
      {row(
        t("service:jobs.fields.unit"),
        unit && (
          <span className="min-w-0">
            {unitLink(
              workspaceId,
              unit.id,
              [unit.name, unit.serialNumber].filter(Boolean).join(" · "),
              TEXT_LINK,
            )}
            {warranty.length > 0 && (
              <span className="block break-words text-muted-foreground text-xs">
                {warranty.join(" · ")}
              </span>
            )}
          </span>
        ),
      )}
      {row(
        t("service:jobs.fields.coverage"),
        <span className="min-w-0">
          {labels.coverage[job.coverage]}
          {job.suggestedCoverage !== job.coverage && !job.contract && (
            <span className="block break-words text-muted-foreground text-xs">
              {t("service:jobs.properties.suggested", {
                coverage: labels.coverage[job.suggestedCoverage],
              })}
            </span>
          )}
        </span>,
      )}
      {row(
        t("service:jobs.fields.contract"),
        job.contract && <JobContract workspaceId={workspaceId} job={job} />,
      )}
      {row(t("service:jobs.fields.workSite"), labels.workSite[job.workSite])}
      {row(
        t("service:jobs.fields.address"),
        job.address && (
          <span className="whitespace-pre-line break-words">
            {[job.address.name, ...job.address.lines]
              .filter(Boolean)
              .join("\n")}
          </span>
        ),
      )}
      {job.coverage === "billable" &&
        row(t("service:jobs.fields.billing"), labels.billing[job.billing])}
      {job.coverage === "billable" &&
        row(
          fixed
            ? t("service:jobs.fields.fixedPrice")
            : t("service:jobs.fields.billRate"),
          !job.pricesShown || (fixed ? job.fixedPrice : job.billRate) ? (
            <Money
              value={fixed ? job.fixedPrice : job.billRate}
              currency={job.currency}
            />
          ) : (
            <span className="text-muted-foreground">
              {t("service:jobs.properties.notSet")}
            </span>
          ),
        )}
      {row(t("service:jobs.fields.customerReference"), job.customerReference)}
      {row(
        t("service:jobs.fields.dueDate"),
        job.dueDate && (
          <span className={job.overdue ? "text-destructive-foreground" : ""}>
            {day(job.dueDate)}
          </span>
        ),
      )}
      {row(
        t("service:jobs.fields.priority"),
        job.priority &&
          job.priority !== "no-priority" &&
          labels.priority[job.priority],
      )}
      {row(
        t("service:jobs.fields.people"),
        job.assignees.length > 0 && peopleText(job.assignees),
      )}
      {row(
        t("service:jobs.fields.task"),
        <Link
          to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
          params={{
            workspaceId,
            projectId: job.task.projectId,
            taskId: job.task.id,
          }}
          className={TEXT_LINK}
        >
          {job.task.key}
        </Link>,
      )}
      {row(t("service:jobs.fields.project"), job.project.name)}
      {row(
        t("service:jobs.fields.invoice"),
        job.invoice && (
          <InvoiceLink
            workspaceId={workspaceId}
            invoiceId={job.invoice.id}
            number={job.invoice.number}
          />
        ),
      )}
      {moment(
        t("service:jobs.fields.createdAt"),
        job.createdAt,
        job.createdBy?.name,
      )}
      {moment(t("service:jobs.fields.startedAt"), job.startedAt)}
      {moment(
        t("service:jobs.fields.completedAt"),
        job.completedAt,
        job.completedBy?.name,
      )}
      {row(t("service:jobs.fields.signedBy"), job.signedByName)}
      {moment(t("service:jobs.fields.cancelledAt"), job.cancelledAt)}
    </PropertyPanel>
  );
}

/** The contract that covers the job: what is used and when to respond by. */
function JobContract({
  workspaceId,
  job,
}: {
  workspaceId: string;
  job: ServiceJob;
}) {
  const { t, i18n } = useTranslation();
  const describeUse = useUseText();
  const contract = job.contract;
  if (!contract) return null;
  const used = describeUse(contract);
  return (
    <span className="min-w-0">
      {contractLink(
        workspaceId,
        contract.id,
        `${contract.number} · ${contract.name}`,
        TEXT_LINK,
      )}
      {(used.length > 0 || contract.respondBy) && (
        <span
          className={
            isPastAllowance(contract)
              ? "block break-words text-destructive-foreground text-xs"
              : "block break-words text-muted-foreground text-xs"
          }
        >
          {[
            ...used,
            contract.respondBy &&
              t("service:jobs.properties.respondBy", {
                time: formatDateTime(contract.respondBy, i18n.language),
              }),
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      )}
    </span>
  );
}
