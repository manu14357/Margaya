import { sql } from "drizzle-orm";
import db from "../database";
import { lotInView } from "../inspection-lot/project";
import { getWorkspaceTimezone, workspaceToday } from "../utils/timezone";

// The supplier scorecard: per period, how good, how punctual and how
// responsive each supplier was. Counts and rates only; no money and nothing
// about people. Quality comes from receipt inspections (lines passed or
// failed, and decided inspection lots), delivery from receipt lines against
// their order line's promised date (else its required date), and
// responsiveness from SCARs answered by their due date. A SCAR counts there
// once it is answered or its date has passed: until then the supplier still
// has time, and is not late.

export type ScorecardPeriod = "month" | "quarter";

/** The period that holds `day` (YYYY-MM-DD): its first day and the next's. */
export function periodWindow(
  day: string,
  period: ScorecardPeriod,
): { start: string; end: string } {
  const [year = 1970, month = 1] = day.split("-").map(Number);
  const first =
    period === "month" ? month : Math.floor((month - 1) / 3) * 3 + 1;
  const length = period === "month" ? 1 : 3;
  const pad = (n: number) => String(n).padStart(2, "0");
  const endMonth = first + length;
  const endYear = year + Math.floor((endMonth - 1) / 12);
  const endMonthInYear = ((endMonth - 1) % 12) + 1;
  return {
    start: `${year}-${pad(first)}-01`,
    end: `${endYear}-${pad(endMonthInYear)}-01`,
  };
}

/** The period before the one starting on `start`. */
export function previousPeriodDay(start: string, period: ScorecardPeriod) {
  const [year = 1970, month = 1] = start.split("-").map(Number);
  const back = period === "month" ? 1 : 3;
  const index = year * 12 + (month - 1) - back;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}-01`;
}

export type ScoreInput = {
  inspectedQuantity: number;
  rejectedQuantity: number;
  dueLines: number;
  onTimeLines: number;
  scarsDue: number;
  scarsAnsweredOnTime: number;
};

const ratio = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 1000) / 1000 : null;

/**
 * The three rates (0 to 1, null without data) and their plain average as a
 * score from 0 to 100. A missing rate is left out of the average, not
 * counted as zero; with no rate at all there is no score.
 */
export function scoreOf(input: ScoreInput) {
  const rejectRate = ratio(input.rejectedQuantity, input.inspectedQuantity);
  const onTimeRate = ratio(input.onTimeLines, input.dueLines);
  const responseRate = ratio(input.scarsAnsweredOnTime, input.scarsDue);
  const parts = [
    rejectRate === null ? null : 1 - rejectRate,
    onTimeRate,
    responseRate,
  ].filter((value): value is number => value !== null);
  const score =
    parts.length > 0
      ? Math.round(
          (parts.reduce((sum, value) => sum + value, 0) / parts.length) * 100,
        )
      : null;
  return { rejectRate, onTimeRate, responseRate, score };
}

/** Best first; suppliers without a score last, then by name. */
export function rankRows<
  T extends { score: number | null; supplier: { name: string } },
>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => {
    if (a.score !== b.score) {
      if (a.score === null) return 1;
      if (b.score === null) return -1;
      return b.score - a.score;
    }
    return a.supplier.name.localeCompare(b.supplier.name);
  });
}

type Row = Record<string, unknown>;
const num = (value: unknown) => {
  const parsed = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

async function rowsOf(query: ReturnType<typeof sql>): Promise<Row[]> {
  const result = await db.execute(query);
  return (
    Array.isArray(result) ? result : (result as { rows: Row[] }).rows
  ) as Row[];
}

/**
 * Every supplier with something in the window, or only `supplierId`.
 * Receipts, lots, NCRs and SCARs of projects in `hidden` are left out, as
 * everywhere else.
 */
export async function computeScorecard(input: {
  workspaceId: string;
  hidden: readonly string[];
  start: string;
  end: string;
  supplierId?: string;
}) {
  const tz = await getWorkspaceTimezone(input.workspaceId);
  const ws = input.workspaceId;
  const one = input.supplierId ?? null;
  const hidden = input.hidden.length > 0 ? input.hidden : ["-"];
  const hiddenList = sql.join(
    hidden.map((id) => sql`${id}`),
    sql`, `,
  );
  const inWindow = (column: ReturnType<typeof sql>) =>
    sql`(${column} at time zone ${tz})::date >= ${input.start}::date and (${column} at time zone ${tz})::date < ${input.end}::date`;

  // The day everywhere else on an order: a line's own date before the whole
  // order's, a promise before a wish. Compared with the day the goods arrived,
  // not the day somebody typed the receipt in.
  const dueDay = sql`coalesce(pol.promised_date, po.promised_date, pol.required_date, po.required_date)`;
  const [receipts, lots, issues, scars] = await Promise.all([
    rowsOf(sql`
      select po.supplier_id as "supplierId",
        count(*)::int as "lines",
        coalesce(sum(case when l.inspection in ('passed', 'failed') then coalesce(l.corrected_quantity, l.quantity) end), 0)::float8 as "inspected",
        coalesce(sum(case when l.inspection = 'failed' then coalesce(l.corrected_quantity, l.quantity) end), 0)::float8 as "rejected",
        count(*) filter (where ${dueDay} is not null)::int as "dueLines",
        count(*) filter (where d.posting_date <= ${dueDay})::int as "onTime"
      from inventory_document_line l
      join inventory_document d on d.id = l.document_id
      join purchase_order po on po.id = d.source_id
      left join purchase_order_line pol on pol.id = l.source_line_id
      where d.workspace_id = ${ws} and d.kind = 'receipt' and d.status = 'posted'
        and d.source_type = 'purchase_order'
        and coalesce(l.corrected_quantity, l.quantity) <> 0
        and (po.project_id is null or po.project_id not in (${hiddenList}))
        and ${inWindow(sql`d.posted_at`)}
        and (${one}::text is null or po.supplier_id = ${one})
      group by po.supplier_id`),
    rowsOf(sql`
      select supplier_id as "supplierId",
        count(*) filter (where status = 'accepted')::int as "accepted",
        count(*) filter (where status = 'rejected')::int as "rejected"
      from inspection_lot
      where workspace_id = ${ws} and supplier_id is not null
        and status in ('accepted', 'rejected') and decided_at is not null
        and ${inWindow(sql`decided_at`)}
        and ${lotInView(input.hidden) ?? sql`true`}
        and (${one}::text is null or supplier_id = ${one})
      group by supplier_id`),
    rowsOf(sql`
      select qi.supplier_id as "supplierId", count(*)::int as "count"
      from quality_issue qi join task t on t.id = qi.task_id
      where qi.workspace_id = ${ws} and qi.supplier_id is not null
        and t.deleted_at is null and t.project_id not in (${hiddenList})
        and ${inWindow(sql`qi.created_at`)}
        and (${one}::text is null or qi.supplier_id = ${one})
      group by qi.supplier_id`),
    rowsOf(sql`
      select s.supplier_id as "supplierId",
        count(*)::int as "sent",
        count(*) filter (where s.responded_at is not null)::int as "answered",
        count(*) filter (where s.responded_at is not null or s.due_date < (now() at time zone ${tz})::date)::int as "due",
        count(*) filter (where s.responded_at is not null and (s.due_date is null or (s.responded_at at time zone ${tz})::date <= s.due_date))::int as "answeredOnTime",
        avg(extract(epoch from (s.responded_at - s.sent_at)) / 86400) filter (where s.responded_at is not null)::float8 as "avgDays"
      from supplier_car s
      join quality_issue qi on qi.id = s.issue_id
      join task t on t.id = qi.task_id
      where s.workspace_id = ${ws} and s.sent_at is not null
        and t.project_id not in (${hiddenList})
        and ${inWindow(sql`s.sent_at`)}
        and (${one}::text is null or s.supplier_id = ${one})
      group by s.supplier_id`),
  ]);

  const ids = new Set<string>();
  for (const list of [receipts, lots, issues, scars]) {
    for (const row of list) ids.add(String(row.supplierId));
  }
  if (one) ids.add(one);
  if (ids.size === 0) return [];
  const suppliers = await rowsOf(sql`
    select id, number, name from supplier
    where workspace_id = ${ws} and id in (${sql.join(
      [...ids].map((id) => sql`${id}`),
      sql`, `,
    )})`);
  const by = (list: Row[]) =>
    new Map(list.map((row) => [String(row.supplierId), row] as const));
  const receiptOf = by(receipts);
  const lotOf = by(lots);
  const issueOf = by(issues);
  const scarOf = by(scars);

  return suppliers.map((supplier) => {
    const id = String(supplier.id);
    const receipt = receiptOf.get(id) ?? {};
    const lot = lotOf.get(id) ?? {};
    const scar = scarOf.get(id) ?? {};
    const counts = {
      receiptLines: num(receipt.lines),
      inspectedQuantity: num(receipt.inspected),
      rejectedQuantity: num(receipt.rejected),
      lotsAccepted: num(lot.accepted),
      lotsRejected: num(lot.rejected),
      dueLines: num(receipt.dueLines),
      onTimeLines: num(receipt.onTime),
      ncrs: num(issueOf.get(id)?.count),
      scarsSent: num(scar.sent),
      scarsAnswered: num(scar.answered),
      scarsDue: num(scar.due),
      scarsAnsweredOnTime: num(scar.answeredOnTime),
      averageResponseDays:
        scar.avgDays === null || scar.avgDays === undefined
          ? null
          : Math.round(num(scar.avgDays) * 10) / 10,
    };
    return {
      supplier: {
        id,
        number: String(supplier.number),
        name: String(supplier.name),
      },
      ...counts,
      ...scoreOf(counts),
    };
  });
}

/** The ranked scorecard of the period holding `date` (default today). */
export async function supplierScorecard(input: {
  workspaceId: string;
  hidden: readonly string[];
  period: ScorecardPeriod;
  date?: string;
}) {
  const day = input.date ?? (await workspaceToday(input.workspaceId));
  const window = periodWindow(day, input.period);
  const rows = await computeScorecard({ ...input, ...window });
  return {
    period: input.period,
    start: window.start,
    end: window.end,
    rows: rankRows(rows),
  };
}

/** One supplier over its last six periods, oldest first. */
export async function supplierTrend(input: {
  workspaceId: string;
  hidden: readonly string[];
  supplierId: string;
  period: ScorecardPeriod;
}) {
  const today = await workspaceToday(input.workspaceId);
  const windows: { start: string; end: string }[] = [];
  let day = today;
  for (let i = 0; i < 6; i++) {
    const window = periodWindow(day, input.period);
    windows.unshift(window);
    day = previousPeriodDay(window.start, input.period);
  }
  const periods = [];
  for (const window of windows) {
    const [row] = await computeScorecard({ ...input, ...window });
    periods.push({ ...window, row: row ?? null });
  }
  return { period: input.period, supplierId: input.supplierId, periods };
}
