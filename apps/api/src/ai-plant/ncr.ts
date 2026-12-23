import { and, desc, eq, inArray, ne, or, sql } from "drizzle-orm";
import {
  assertProjectInScope,
  loadTaskContext,
  projectDataTier,
} from "../ai/context";
import { hybridSearchWorkspace } from "../ai-memory/semantic-search";
import db from "../database";
import {
  itemTable,
  qualityIssueLineTable,
  qualityIssueTable,
  taskTable,
} from "../database/schema";
import { z } from "../openapi";
import { notHiddenProject } from "../project/visibility";
import type { IssueRow } from "../quality/access";
import {
  issueDetail,
  loadActions,
  selectIssueSummaries,
} from "../quality/queries";
import { ACTION_KINDS } from "../quality/types";
import { searchWorkspace } from "../search/search-workspace";
import {
  askPlant,
  type Evidence,
  factLines,
  line,
  type PlantReader,
  prose,
} from "./ask";
import { nameScrubber } from "./names";
import { numbersIn, unknownNumbers } from "./numbers";
import { CONFIDENCE } from "./types";

// Help with an NCR: past cases like it, questions to find the cause with,
// proposed actions, and the draft of an 8D report. It decides nothing: an
// action becomes one when a person adds it, and the report is theirs to
// complete and save.

const READ = { quality_issue: ["read"] };
const MAX_CASES = 8;

export const CASE_REASONS = ["item", "supplier", "type", "text"] as const;
export type CaseReason = (typeof CASE_REASONS)[number];

/** Most alike first. Only a shared type says too little to be a case. */
export function rankCases(
  candidates: readonly { id: string; reasons: readonly CaseReason[] }[],
  byText: readonly string[],
) {
  const weight = { item: 4, text: 3, supplier: 2, type: 1 } as const;
  const place = new Map(byText.map((id, index) => [id, index]));
  return candidates
    .filter(({ reasons }) => reasons.some((reason) => reason !== "type"))
    .map((entry) => ({
      ...entry,
      score:
        entry.reasons.reduce((sum, reason) => sum + weight[reason], 0) +
        1 / (2 + (place.get(entry.id) ?? 1_000)),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_CASES);
}

/** Past NCRs like this one that the caller, and AI, may read. */
export async function similarCases(reader: PlantReader, issue: IssueRow) {
  const { workspaceId, scope } = reader;
  assertProjectInScope(scope, issue.projectId);
  const hidden = await reader.leftOut(READ);
  const visible = and(
    eq(qualityIssueTable.workspaceId, workspaceId),
    ne(qualityIssueTable.id, issue.id),
    notHiddenProject(taskTable.projectId, hidden),
  );
  const [task] = await db
    .select({ title: taskTable.title })
    .from(taskTable)
    .where(eq(taskTable.id, issue.taskId))
    .limit(1);
  const lines = await db
    .select({
      itemId: qualityIssueLineTable.itemId,
      description: qualityIssueLineTable.description,
    })
    .from(qualityIssueLineTable)
    .where(eq(qualityIssueLineTable.issueId, issue.id))
    .limit(50);
  const itemIds = [...new Set(lines.flatMap(({ itemId }) => itemId ?? []))];
  const title = task?.title ?? "";

  // Tasks close in words and, with semantic search on, in meaning. The hits
  // are read again below as NCRs, with the caller's own limits.
  // A restricted project's words don't go to the embedding service.
  const search = {
    userId: reader.userId,
    workspaceId,
    query: title.slice(0, 200),
    types: ["task" as const],
    limit: 40,
    can: reader.can,
  };
  const hits = !reader.can({ task: ["read"] })
    ? []
    : projectDataTier(scope, issue.projectId) === "restricted"
      ? await searchWorkspace(search)
      : await hybridSearchWorkspace({
          ...search,
          semanticQuery: [title, ...lines.map(({ description }) => description)]
            .join("\n")
            .slice(0, 2_000),
        });
  const taskIds = hits.flatMap((hit) =>
    hit.id === issue.taskId ? [] : [hit.id],
  );

  const sameItem = itemIds.length
    ? sql<boolean>`exists (select 1 from ${qualityIssueLineTable} where ${qualityIssueLineTable.issueId} = ${qualityIssueTable.id} and ${inArray(qualityIssueLineTable.itemId, itemIds)})`
    : undefined;
  const alike = or(
    taskIds.length ? inArray(qualityIssueTable.taskId, taskIds) : undefined,
    sameItem,
    issue.supplierId
      ? eq(qualityIssueTable.supplierId, issue.supplierId)
      : undefined,
  );
  if (!alike) return [];
  const rows = await selectIssueSummaries(and(visible, alike))
    .orderBy(desc(qualityIssueTable.createdAt))
    .limit(120);
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.issue.id);
  const theirItems = itemIds.length
    ? new Set(
        (
          await db
            .selectDistinct({ issueId: qualityIssueLineTable.issueId })
            .from(qualityIssueLineTable)
            .where(
              and(
                inArray(qualityIssueLineTable.issueId, ids),
                inArray(qualityIssueLineTable.itemId, itemIds),
              ),
            )
        ).map(({ issueId }) => issueId),
      )
    : new Set<string>();
  const found = new Set(taskIds);
  const ranked = rankCases(
    rows.map((row) => ({
      id: row.issue.id,
      reasons: [
        ...(theirItems.has(row.issue.id) ? (["item"] as const) : []),
        ...(found.has(row.issue.taskId) ? (["text"] as const) : []),
        ...(issue.supplierId && row.issue.supplierId === issue.supplierId
          ? (["supplier"] as const)
          : []),
        ...(issue.issueTypeId && row.issue.issueTypeId === issue.issueTypeId
          ? (["type"] as const)
          : []),
      ],
    })),
    taskIds.flatMap(
      (id) => rows.find((row) => row.issue.taskId === id)?.issue.id ?? [],
    ),
  );
  const kept = ranked.map(({ id }) => id);
  const actions = kept.length
    ? await loadActions(inArray(qualityIssueTable.id, kept), db, { limit: 200 })
    : [];
  const byId = new Map(rows.map((row) => [row.issue.id, row]));
  return ranked.flatMap(({ id, reasons }) => {
    const row = byId.get(id);
    if (!row) return [];
    return [
      {
        id,
        number: row.issue.number,
        title: row.taskTitle,
        projectId: row.taskProjectId,
        severity: row.issue.severity,
        closed: row.issue.closedAt !== null,
        createdAt: row.issue.createdAt,
        reasons: [...reasons],
        // A sub-task moved to a project out of reach is left out.
        actions: actions
          .filter(
            (action) =>
              action.issue.id === id &&
              !action.cancelled &&
              !hidden.includes(action.projectId),
          )
          .slice(0, 8)
          .map(({ kind, title: name, done }) => ({ kind, title: name, done })),
      },
    ];
  });
}

export type SimilarCase = Awaited<ReturnType<typeof similarCases>>[number];

/** The NCR itself, its discussion and the cases like it. */
async function issueEvidence(
  reader: PlantReader,
  issue: IssueRow,
  cases: readonly SimilarCase[],
): Promise<{ evidence: Evidence[]; actionTitles: string[] }> {
  assertProjectInScope(reader.scope, issue.projectId);
  const hidden = await reader.leftOut(READ);
  const detail = await issueDetail(issue.id, hidden);
  const itemIds = [
    ...new Set(detail.lineItems.flatMap((row) => row.itemId ?? [])),
  ];
  const items =
    itemIds.length && reader.can({ item: ["read"] })
      ? await db
          .select({
            id: itemTable.id,
            number: itemTable.number,
            name: itemTable.name,
          })
          .from(itemTable)
          .where(inArray(itemTable.id, itemIds))
      : [];
  const itemName = new Map(
    items.map((item) => [item.id, `${item.number} ${item.name}`]),
  );
  const { projectId } = detail;
  const evidence: Evidence[] = [
    {
      id: "ncr",
      projectId,
      text: factLines({
        "Non-conformance": `${detail.number} ${detail.task.title}`,
        Source: detail.source,
        Severity: detail.severity,
        Type: detail.issueType?.name,
        Quantity: detail.quantity,
        Opened: detail.createdAt.toISOString().slice(0, 10),
        Closed: detail.closedAt?.toISOString().slice(0, 10),
      }),
    },
  ];
  if (detail.lineItems.length > 0) {
    evidence.push({
      id: "affected",
      projectId,
      text: detail.lineItems
        .map((row) =>
          factLines({
            "- Affected": row.description,
            Item: row.itemId ? itemName.get(row.itemId) : null,
            Batch: row.lotOrSerial,
            Quantity: row.quantity,
            Decision: row.disposition,
            Note: row.note,
          }).replace(/\n/g, "; "),
        )
        .join("\n"),
    });
  }
  const own = detail.actions.filter(
    (action) => !action.cancelled && !hidden.includes(action.projectId),
  );
  if (own.length > 0) {
    evidence.push({
      id: "actions",
      projectId,
      text: own
        .map(
          (action) =>
            `- ${action.kind} (${action.done ? "done" : "open"}): ${action.title}`,
        )
        .join("\n"),
    });
  }
  if (reader.can({ task: ["read"] })) {
    const [task, ...comments] = await loadTaskContext(
      reader.scope,
      issue.taskId,
      { comments: 20 },
    );
    // Without names: a cause is looked for, not a culprit.
    const scrub = await nameScrubber(reader.workspaceId);
    if (task) {
      evidence.push({
        id: "description",
        projectId,
        text: scrub(task.text) ?? "",
      });
    }
    if (comments.length > 0) {
      evidence.push({
        id: "comments",
        projectId,
        maxChars: 10_000,
        text: comments.map(({ text }) => `- ${scrub(text) ?? ""}`).join("\n"),
      });
    }
  }
  for (const entry of cases) {
    evidence.push({
      id: `case:${entry.number}`,
      projectId: entry.projectId,
      maxChars: 1_500,
      text: factLines({
        "Past case": `${entry.number} ${entry.title}`,
        State: entry.closed ? "closed" : "open",
        "Alike in": entry.reasons.join(", "),
        Actions: entry.actions
          .map((action) => `${action.kind}: ${action.title}`)
          .join("; "),
      }),
    });
  }
  return { evidence, actionTitles: own.map(({ title }) => title) };
}

const HELP_INSTRUCTIONS = `You help a quality engineer find the cause of a non-conformance.
- "questions": up to 8 short questions to ask at the machine, about the material, the method, the measuring and the surroundings, that would confirm or rule out a cause. Not questions the evidence already answers, and never about who did it.
- "actions": up to 6 next steps not in the list of actions yet, each with its kind: containment, correction, root_cause, corrective, preventive, verification or communication.
- "basis" lists the ids of the blocks it rests on (the source attributes, such as case:NCR-1). An idea with no ground in the evidence has "confidence" low.
- Say what to check, never that something is the cause.`;

const helpAnswer = z.object({
  questions: z.array(
    z.object({ text: z.string(), basis: z.array(z.string()) }),
  ),
  actions: z.array(
    z.object({
      kind: z.enum(ACTION_KINDS),
      title: z.string(),
      why: z.string(),
      basis: z.array(z.string()),
      confidence: z.enum(CONFIDENCE),
    }),
  ),
});

export async function investigateIssue(
  reader: PlantReader,
  issue: IssueRow,
  input: { locale?: string },
) {
  const cases = await similarCases(reader, issue);
  const { evidence, actionTitles } = await issueEvidence(reader, issue, cases);
  const { value, evidence: sent } = await askPlant(reader, {
    feature: "quality_assist",
    instructions: HELP_INSTRUCTIONS,
    request: "Help find the cause of this non-conformance.",
    evidence,
    answer: helpAnswer,
    locale: input.locale,
    maxTokens: 4_000,
  });
  const ids = new Set(sent.map(({ id }) => id));
  const basis = (named: readonly string[]) => [
    ...new Set(named.map((id) => id.trim()).filter((id) => ids.has(id))),
  ];
  const taken = new Set(actionTitles.map((title) => title.toLocaleLowerCase()));
  return {
    questions: value.questions.slice(0, 8).flatMap((question) => {
      const text = line(question.text, 400);
      return text ? [{ text, basis: basis(question.basis) }] : [];
    }),
    actions: value.actions.slice(0, 6).flatMap((action) => {
      const title = line(action.title, 200);
      if (!title || taken.has(title.toLocaleLowerCase())) return [];
      const grounds = basis(action.basis);
      return [
        {
          kind: action.kind,
          title,
          why: line(action.why, 400),
          basis: grounds,
          confidence: grounds.length ? action.confidence : ("low" as const),
        },
      ];
    }),
  };
}

export const REPORT_SECTIONS = [
  "team",
  "problem",
  "containment",
  "root_cause",
  "chosen_actions",
  "implemented_actions",
  "prevention",
  "closure",
] as const;

const REPORT_INSTRUCTIONS = `You draft the parts of an 8D report from the record of a non-conformance. A person completes it.
- Write only what the evidence says. Leave a part an empty string when the evidence says nothing about it: an empty part is right, a guess is wrong.
- "problem": what is wrong, on what, how many, since when. "containment": what was done at once. "rootCause": only a cause the evidence states as found; a suspicion is written as one. "chosenActions": corrective actions that are planned. "implementedActions": corrective actions that are done. "prevention": what keeps it from coming back.
- Past cases are for comparison only: never report what was done there as done here.
- Never name a person. Plain sentences or a short Markdown list.`;

const reportAnswer = z.object({
  problem: z.string(),
  containment: z.string(),
  rootCause: z.string(),
  chosenActions: z.string(),
  implementedActions: z.string(),
  prevention: z.string(),
});

export async function draftReport(
  reader: PlantReader,
  issue: IssueRow,
  input: { locale?: string },
) {
  const { evidence } = await issueEvidence(reader, issue, []);
  const { value, evidence: sent } = await askPlant(reader, {
    feature: "quality_assist",
    instructions: REPORT_INSTRUCTIONS,
    request: "Draft the 8D report of this non-conformance.",
    evidence,
    answer: reportAnswer,
    locale: input.locale,
    maxTokens: 5_000,
  });
  const known = new Set(sent.flatMap(({ text }) => numbersIn(text)));
  const text: Record<(typeof REPORT_SECTIONS)[number], string> = {
    // The team and the closing words are people's to write.
    team: "",
    problem: value.problem,
    containment: value.containment,
    root_cause: value.rootCause,
    chosen_actions: value.chosenActions,
    implemented_actions: value.implementedActions,
    prevention: value.prevention,
    closure: "",
  };
  return {
    sections: REPORT_SECTIONS.map((key) => {
      const body = prose(text[key], 6_000);
      return { key, text: body, unknownNumbers: unknownNumbers(body, known) };
    }),
  };
}
