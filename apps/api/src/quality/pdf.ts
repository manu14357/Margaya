import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { plainText } from "../ai-memory/chunk";
import {
  type RecordViewer,
  registerRecordPdfDocument,
} from "../app-record/registry";
import db from "../database";
import { taskTable } from "../database/schema";
import type { PdfBlock, PdfKeyValue, PdfLabel, PdfSpec } from "../pdf/spec";
import { ISSUE_NOT_FOUND } from "./access";
import { RECORD_TYPE } from "./platform";
import { issueDetail } from "./queries";
import type {
  ActionKind,
  ContainmentState,
  Disposition,
  IssueSeverity,
  IssueSource,
  LinkTargetType,
} from "./types";

// The NCR report: what was found, what it covers, what was decided and what
// was done about it, for a supplier, a customer or the file. It prints what
// the NCR page shows the person who asks for it, in their language.

const SEVERITY: Record<IssueSeverity, PdfLabel> = {
  minor: { t: "quality:severity.minor" },
  major: { t: "quality:severity.major" },
  critical: { t: "quality:severity.critical" },
};
const SOURCE: Record<IssueSource, PdfLabel> = {
  internal: { t: "quality:source.internal" },
  supplier: { t: "quality:source.supplier" },
  customer: { t: "quality:source.customer" },
};
const CONTAINMENT: Record<ContainmentState, PdfLabel> = {
  not_needed: { t: "quality:containment.not_needed" },
  uncontained: { t: "quality:containment.uncontained" },
  contained: { t: "quality:containment.contained" },
};
const DISPOSITION: Record<Disposition, PdfLabel> = {
  pending: { t: "quality:disposition.pending" },
  use_as_is: { t: "quality:disposition.use_as_is" },
  rework: { t: "quality:disposition.rework" },
  repair: { t: "quality:disposition.repair" },
  scrap: { t: "quality:disposition.scrap" },
  return_to_supplier: { t: "quality:disposition.return_to_supplier" },
  return_to_customer: { t: "quality:disposition.return_to_customer" },
  concession: { t: "quality:disposition.concession" },
};
const ACTION_KIND: Record<ActionKind, PdfLabel> = {
  containment: { t: "quality:actionKind.containment" },
  correction: { t: "quality:actionKind.correction" },
  root_cause: { t: "quality:actionKind.root_cause" },
  corrective: { t: "quality:actionKind.corrective" },
  preventive: { t: "quality:actionKind.preventive" },
  verification: { t: "quality:actionKind.verification" },
  communication: { t: "quality:actionKind.communication" },
};
const LINK_TARGET: Record<LinkTargetType, PdfLabel> = {
  project: { t: "quality:linkTarget.project" },
  asset: { t: "quality:linkTarget.asset" },
  inspection_run: { t: "quality:linkTarget.inspection_run" },
  // A record's name is not printed: the report carries no reader's rights
  // to the record's own app.
  record: { t: "quality:linkTarget.record" },
  reference: { t: "quality:linkTarget.reference" },
};

const names = (people: readonly { name: string }[]) =>
  people.map((person) => person.name).join(", ");
const date = (value: Date | null) => (value ? { date: value } : "");

export async function buildIssueReport(
  viewer: RecordViewer,
  issueId: string,
): Promise<PdfSpec> {
  const issue = await issueDetail(issueId, [...viewer.hiddenProjectIds]);
  // The route checked the record; this keeps a direct caller in bounds too.
  if (
    issue.workspaceId !== viewer.workspaceId ||
    viewer.hiddenProjectIds.has(issue.projectId)
  ) {
    throw new HTTPException(404, { message: ISSUE_NOT_FOUND });
  }
  const [task] = await db
    .select({ description: taskTable.description })
    .from(taskTable)
    .where(eq(taskTable.id, issue.task.id))
    .limit(1);
  const closed = issue.closedAt !== null;

  const details: PdfKeyValue[] = [
    {
      label: { t: "quality:fields.severity" },
      value: SEVERITY[issue.severity],
    },
    { label: { t: "quality:fields.source" }, value: SOURCE[issue.source] },
    {
      label: { t: "quality:fields.type" },
      value: issue.issueType?.name ?? { t: "quality:fields.noType" },
    },
    {
      label: { t: "quality:fields.quantity" },
      value: issue.quantity === null ? "" : { number: String(issue.quantity) },
    },
    {
      label: { t: "quality:fields.containment" },
      value: CONTAINMENT[issue.containment],
    },
    { label: { t: "quality:fields.task" }, value: issue.task.key },
    {
      label: { t: "quality:fields.assignees" },
      value: names(issue.task.assignees),
    },
    { label: { t: "quality:fields.dueDate" }, value: date(issue.task.dueDate) },
    {
      label: { t: "quality:report.openedBy" },
      value: issue.createdBy?.name ?? "",
    },
    { label: { t: "quality:report.opened" }, value: { date: issue.createdAt } },
  ];
  if (closed) {
    details.push(
      {
        label: { t: "quality:report.closedBy" },
        value: issue.closedBy?.name ?? "",
      },
      { label: { t: "quality:report.closed" }, value: date(issue.closedAt) },
    );
  }

  const blocks: PdfBlock[] = [{ type: "keyValue", rows: details, columns: 2 }];
  // Pictures in the text can't print here; they stay on the NCR's page.
  const description = plainText(
    task?.description?.replace(/!\[[^\]]*\]\([^)]*\)/g, ""),
  );
  if (description) {
    blocks.push(
      { type: "heading", text: { t: "quality:issue.descriptionTitle" } },
      { type: "text", text: description },
    );
  }
  blocks.push(
    { type: "heading", text: { t: "quality:lines.title" } },
    {
      type: "table",
      columns: [
        { header: { t: "quality:lines.description" }, width: 0.34 },
        { header: { t: "quality:lines.lot" }, width: 0.16 },
        {
          header: { t: "quality:lines.quantity" },
          width: 0.12,
          align: "right",
        },
        { header: { t: "quality:report.disposition" }, width: 0.18 },
        { header: { t: "quality:report.decidedBy" } },
      ],
      rows: issue.lineItems.map((line) => [
        line.note ? `${line.description}\n${line.note}` : line.description,
        line.lotOrSerial ?? "",
        line.quantity === null ? "" : { number: String(line.quantity) },
        DISPOSITION[line.disposition],
        line.decidedBy?.name ?? "",
      ]),
      empty: { t: "quality:lines.empty" },
    },
    { type: "heading", text: { t: "quality:actions.title" } },
    {
      type: "table",
      columns: [
        { header: { t: "quality:actions.kind" }, width: 0.2 },
        { header: { t: "quality:report.action" }, width: 0.36 },
        { header: { t: "quality:fields.assignees" }, width: 0.18 },
        { header: { t: "quality:fields.dueDate" }, width: 0.13 },
        { header: { t: "quality:actions.stateFilter" } },
      ],
      rows: issue.actions
        .filter((action) => !action.cancelled)
        .map((action) => [
          ACTION_KIND[action.kind],
          `${action.key} ${action.title}`,
          names(action.assignees),
          date(action.dueDate),
          action.done
            ? { t: "quality:actions.done" }
            : { t: "quality:actions.open" },
        ]),
      empty: { t: "quality:report.noActions" },
    },
  );
  // Links the reader can't see stay out, as on the page.
  const links = issue.links.filter((link) => !link.hidden);
  if (links.length > 0) {
    blocks.push(
      { type: "heading", text: { t: "quality:links.title" } },
      {
        type: "keyValue",
        rows: links.map((link) => ({
          label: LINK_TARGET[link.targetType],
          value: link.label ?? link.referenceText ?? "",
        })),
      },
    );
  }

  return {
    title: { t: "quality:report.title" },
    subtitle: `${issue.number} · ${issue.task.title}`,
    meta: [
      {
        label: { t: "quality:report.status" },
        value: closed
          ? { t: "quality:issue.closed" }
          : { t: "quality:issue.open" },
      },
    ],
    headerQr: issue.number,
    blocks,
    fileName: `ncr-${issue.number}`,
  };
}

registerRecordPdfDocument(RECORD_TYPE.issue, {
  key: "report",
  build: buildIssueReport,
});
